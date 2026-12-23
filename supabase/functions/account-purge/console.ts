// The console mode of account-purge: one data request about one address, or one page of the account list.
//
// The company console (feedback-loop, workers/desk, docs/privacy.md "Accounts") sends
//   POST { action: 'find' | 'erase', email }  with x-console-secret
// and gets { ok: true, user_ids, counts } or { ok: false, error: 'snake_case' }: ids and counts only. For its
// Accounts page (docs/accounts.md there) it sends
//   POST { action: 'list', page, size, query, sort }  and gets  { ok: true, total, page, size, rows }
// the one answer with addresses. Nothing that names a person goes into the log. No 30 days here: the console has its own waiting time and a
// person confirms the request there.
//
// This file has no Deno or Supabase import, so console.test.mjs runs it in Node.

export type Found = {
  user_ids: string[];
  protected: boolean;
  note_ids: number[];
  note_files: string[];
  counts: Record<string, number>;
};

export type ConsoleSteps = {
  /** console_account_list: one page of the accounts, with addresses. */
  list: (ask: ListAsk) => Promise<ListPage>;
  find: (email: string) => Promise<Found>;
  /** Removes the person's BrainTrails data. Throws when it could not. */
  purgeBrain: (email: string) => Promise<'done' | 'not_configured'>;
  /** Google grant, files, then the account itself. */
  removeAccount: (userId: string) => Promise<void>;
  removeNotes: (ids: number[], files: string[]) => Promise<void>;
};

const MIN_SECRET = 24;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const fail = (error: string, status: number) => reply({ ok: false, error }, status);

export type ListAsk = { query: string; sort: string; limit: number; offset: number };
export type ListPage = { total: number; rows: Record<string, unknown>[] };
const SORTS = ['newest', 'oldest', 'last_sign_in', 'email'];
const whole = (v: unknown, or: number, min: number, max: number) =>
  Number.isInteger(v) ? Math.min(max, Math.max(min, v as number)) : or;

/** One page of the accounts: at most 100 rows, whatever is asked. */
async function listAccounts(body: Record<string, unknown>, list: (ask: ListAsk) => Promise<ListPage>): Promise<Response> {
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const sort = body.sort === undefined ? 'newest' : body.sort;
  if (query.length > 100) return fail('bad_query', 400);
  if (typeof sort !== 'string' || !SORTS.includes(sort)) return fail('bad_sort', 400);
  const size = whole(body.size, 50, 1, 100), page = whole(body.page, 0, 0, 10000);
  try {
    const { total, rows } = await list({ query, sort, limit: size, offset: page * size });
    return reply({ ok: true, total, page, size, rows });
  } catch (e) {
    console.error('console request failed', 'list', (e as Error)?.name ?? 'Error');
    return fail('list_failed', 502);
  }
}

/** Compares digests, so neither content nor length shows in the time it takes. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function consoleRequest(req: Request, secret: string | undefined, steps: ConsoleSteps): Promise<Response> {
  if (!secret || secret.length < MIN_SECRET) return fail('not_configured', 503);
  if (!(await sameSecret(req.headers.get('x-console-secret') ?? '', secret))) return fail('unauthorized', 401);
  if (req.method !== 'POST') return fail('method_not_allowed', 405);

  const body = await req.json().catch(() => null);
  if (body?.action === 'list') return listAccounts(body, steps.list);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email)) return fail('bad_email', 400);
  if (body.action !== 'find' && body.action !== 'erase') return fail('bad_action', 400);

  let at = 'find';
  try {
    const found = await steps.find(email);
    const answer = { ok: true, user_ids: found.user_ids, counts: found.counts };
    if (body.action === 'find') return reply(answer);
    if (found.protected) return fail('admin_protected', 409);

    // BrainTrails is keyed by the address of this sign-in: while it still holds data, the sign-in stays.
    at = 'braintrails';
    if (found.user_ids.length) await steps.purgeBrain(email);
    at = 'account';
    for (const id of found.user_ids) await steps.removeAccount(id);
    at = 'feedback';
    if (found.note_ids.length) await steps.removeNotes(found.note_ids, found.note_files);
    return reply(answer);
  } catch (e) {
    console.error('console request failed', at, (e as Error)?.name ?? 'Error');
    return fail(`${at}_failed`, 502);
  }
}
