// The console mode of account-purge: one data request, one address.
//
// The company console (feedback-loop, workers/desk, docs/privacy.md "Accounts") sends
//   POST { action: 'find' | 'erase', email }  with x-console-secret
// and gets { ok: true, user_ids, counts } or { ok: false, error: 'snake_case' }. Ids and counts only: nothing
// that names a person goes back or into the log. No 30 days here: the console has its own waiting time and a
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
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (error: string, status: number) => reply({ ok: false, error }, status);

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
