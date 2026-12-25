// Permanently deletes accounts whose deletion grace period has run out, and the
// account of one address when the company console carries out a data request.
//
// Called daily by .github/workflows/purge-deleted-accounts.yml with a shared
// secret, like google-sync-cron. This function is the only place user data is ever removed
// for good; delete-account only schedules it. Deleting the auth user cascades to
// every table (all reference auth.users on delete cascade), so the one call
// removes the contacts, tags, history, profile and credentials. The private
// `feedback` bucket is not covered by that cascade, so its folder goes first.
//
// Admins are skipped and their pending request is dropped: delete-account refuses
// them, so a row here means something else wrote it.
//
// The response carries counts only. Repository workflow logs may be public, and a
// user id in them is not something to publish.
//
// BrainTrails keeps a library copy, public pages and more on its own server
// (brain-api.xtrails.net) for the same account. Before the sign-in goes, its email
// is sent to brain-api's POST /v1/purge with BRAIN_PURGE_SECRET, which removes all
// of it. If that call fails, the account stays and the next daily run tries again,
// so a sign-in is never removed with BrainTrails data left behind. Without
// BRAIN_PURGE_SECRET the step is skipped and counted (brain_not_configured).
//
// The company console calls the same function for a data request about one address
// (console.ts, header x-console-secret). The daily call is not affected by it.
//
// Deploy:
//   supabase functions deploy account-purge --no-verify-jwt
// and set CRON_SECRET (shared with google-sync-cron), BRAIN_PURGE_SECRET
// (the same value as brain-api's PURGE_SECRET) and, for the console,
// CONSOLE_ERASE_SECRET (the same value as the desk's ACCOUNT_ERASE_SECRET).
// The console also needs the migrations 20261223150000_console_account.sql and 20261223170000_console_account_list.sql.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { consoleRequest, type ConsoleSteps, type Found, type ListPage } from './console.ts';

const BATCH = 25;
const BUCKET = 'feedback';

const BRAIN_PURGE_URL = Deno.env.get('BRAIN_PURGE_URL') ?? 'https://brain-api.xtrails.net/v1/purge';

// -> 'done' or 'not_configured'; throws when brain-api could not remove the data.
async function purgeBrainTrails(email: string | undefined, signal?: AbortSignal): Promise<'done' | 'not_configured'> {
  const secret = Deno.env.get('BRAIN_PURGE_SECRET');
  if (!secret) return 'not_configured';
  if (!email) return 'done'; // no email, no BrainTrails account (it is keyed by email)
  const res = await fetch(BRAIN_PURGE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-purge-secret': secret },
    body: JSON.stringify({ email }),
    signal,
  });
  if (!res.ok) throw new Error(`brain-api purge answered ${res.status}`);
  return 'done';
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

async function removeStorageFolder(userId: string) {
  const bucket = admin.storage.from(BUCKET);
  // Bounded so a remove that silently does nothing cannot spin forever.
  for (let page = 0; page < 10; page++) {
    const { data, error } = await bucket.list(userId, { limit: 1000 });
    if (error) throw error;
    if (!data?.length) return;
    const { error: rmError } = await bucket.remove(data.map((f) => `${userId}/${f.name}`));
    if (rmError) throw rmError;
    if (data.length < 1000) return;
  }
}

// Best effort, as in delete-account: Google refuses a grant the user already removed.
async function revokeGoogle(userId: string) {
  const { data } = await admin
    .from('google_credentials')
    .select('refresh_token')
    .eq('user_id', userId)
    .maybeSingle();
  if (!data?.refresh_token) return;
  await fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: data.refresh_token }),
    signal: AbortSignal.timeout(2000),
  }).catch(() => {});
}

// The console waits 10 seconds for an answer.
const consoleSteps: ConsoleSteps = {
  async list({ query, sort, limit, offset }) {
    const { data, error } = await admin.rpc('console_account_list', { p_query: query, p_sort: sort, p_limit: limit, p_offset: offset });
    if (error) throw error;
    return data as ListPage;
  },
  async find(email) {
    const { data, error } = await admin.rpc('console_account_find', { p_email: email });
    if (error) throw error;
    return data as Found;
  },
  purgeBrain: (email) => purgeBrainTrails(email, AbortSignal.timeout(5000)),
  async removeAccount(userId) {
    await revokeGoogle(userId);
    await removeStorageFolder(userId);
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  },
  async removeNotes(ids, files) {
    if (files.length) {
      const { error } = await admin.storage.from(BUCKET).remove(files);
      if (error) throw error;
    }
    const { error } = await admin.from('feedback').delete().in('id', ids);
    if (error) throw error;
  },
};

Deno.serve(async (req) => {
  if (req.headers.has('x-console-secret')) {
    return consoleRequest(req, Deno.env.get('CONSOLE_ERASE_SECRET'), consoleSteps);
  }
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret) return reply({ ok: false, reason: 'not_configured' }, 500);
  if (req.headers.get('x-cron-secret') !== secret) return reply({ ok: false, reason: 'unauthorized' }, 401);

  const { data: due, error } = await admin
    .from('account_deletions')
    .select('user_id')
    .lte('purge_after', new Date().toISOString())
    .order('purge_after')
    .limit(BATCH);
  if (error) return reply({ ok: false, reason: 'db_error' }, 500);

  const counts = { deleted: 0, skipped_admin: 0, error: 0, brain_not_configured: 0 };
  for (const { user_id: userId } of (due as { user_id: string }[] | null) ?? []) {
    const { data: isAdmin } = await admin
      .from('admins')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (isAdmin) {
      await admin.from('account_deletions').delete().eq('user_id', userId);
      counts.skipped_admin++;
      continue;
    }
    try {
      const { data: got, error: getError } = await admin.auth.admin.getUserById(userId);
      if (getError) throw getError;
      if ((await purgeBrainTrails(got?.user?.email?.toLowerCase())) === 'not_configured') counts.brain_not_configured++;
      await removeStorageFolder(userId);
      const { error: delError } = await admin.auth.admin.deleteUser(userId);
      if (delError) throw delError;
      counts.deleted++;
    } catch (e) {
      console.error('purge failed', (e as Error).message);
      counts.error++;
    }
  }
  return reply({ ok: true, ...counts, remaining_batch_full: (due?.length ?? 0) === BATCH });
});
