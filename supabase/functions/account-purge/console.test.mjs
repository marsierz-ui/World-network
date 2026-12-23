// node --test supabase/functions/account-purge/console.test.mjs  (Node 22.18 or newer reads the .ts file itself)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consoleRequest } from './console.ts';

const SECRET = 'test-only-value-0123456789';
const ID = '22222222-2222-4222-8222-222222222222';
const found = (over = {}) => ({ user_ids: [ID], protected: false, note_ids: [7], note_files: ['anon/a.jpg'], counts: { accounts: 1, contacts: 3, feedback: 1 }, ...over });

function setup(over = {}, steps = {}) {
  const calls = [];
  const log = (name) => async (...args) => { calls.push([name, ...args]); return 'done'; };
  return { calls, steps: { find: async (email) => { calls.push(['find', email]); return found(over); }, purgeBrain: log('brain'), removeAccount: log('account'), removeNotes: log('notes'), ...steps } };
}
const ask = (body, { secret = SECRET, method = 'POST' } = {}) =>
  new Request('https://x.test/', { method, headers: { 'x-console-secret': secret }, body: method === 'POST' ? JSON.stringify(body) : undefined });
const read = async (res) => [res.status, await res.json()];

test('without a long enough secret the mode is off, and a wrong one is refused before anything is read', async () => {
  const { calls, steps } = setup();
  assert.deepEqual(await read(await consoleRequest(ask({}), undefined, steps)), [503, { ok: false, error: 'not_configured' }]);
  assert.deepEqual(await read(await consoleRequest(ask({}, { secret: 'short' }), 'short', steps)), [503, { ok: false, error: 'not_configured' }]);
  assert.deepEqual(await read(await consoleRequest(ask({}, { secret: 'wrong' }), SECRET, steps)), [401, { ok: false, error: 'unauthorized' }]);
  assert.equal(calls.length, 0);
});

test('a bad address or action is refused', async () => {
  const { calls, steps } = setup();
  assert.equal((await consoleRequest(ask({ action: 'erase' }), SECRET, steps)).status, 400);
  assert.equal((await consoleRequest(ask({ action: 'erase', email: '%@x.test, b@x.test' }), SECRET, steps)).status, 400);
  assert.equal((await consoleRequest(ask({ action: 'drop', email: 'a@x.test' }), SECRET, steps)).status, 400);
  assert.equal((await consoleRequest(ask(null, { method: 'GET' }), SECRET, steps)).status, 405);
  assert.equal(calls.length, 0);
});

test('find changes nothing and gives ids and counts only', async () => {
  const { calls, steps } = setup();
  assert.deepEqual(await read(await consoleRequest(ask({ action: 'find', email: ' Ann@X.test ' }), SECRET, steps)),
    [200, { ok: true, user_ids: [ID], counts: { accounts: 1, contacts: 3, feedback: 1 } }]);
  assert.deepEqual(calls, [['find', 'ann@x.test']]);
});

test('erase goes BrainTrails, account, notes', async () => {
  const { calls, steps } = setup();
  assert.equal((await consoleRequest(ask({ action: 'erase', email: 'ann@x.test' }), SECRET, steps)).status, 200);
  assert.deepEqual(calls.slice(1), [['brain', 'ann@x.test'], ['account', ID], ['notes', [7], ['anon/a.jpg']]]);
});

test('an administrator is not erased', async () => {
  const { calls, steps } = setup({ protected: true });
  assert.deepEqual(await read(await consoleRequest(ask({ action: 'erase', email: 'a@x.test' }), SECRET, steps)), [409, { ok: false, error: 'admin_protected' }]);
  assert.equal(calls.length, 1);
});

test('the account stays when BrainTrails could not be emptied', async () => {
  const { calls, steps } = setup({}, { purgeBrain: async () => { throw new Error('ann@x.test'); } });
  assert.deepEqual(await read(await consoleRequest(ask({ action: 'erase', email: 'ann@x.test' }), SECRET, steps)), [502, { ok: false, error: 'braintrails_failed' }]);
  assert.equal(calls.length, 1);
});

test('a second run after a half finished one still removes the notes', async () => {
  const { calls, steps } = setup({ user_ids: [], counts: { accounts: 0, contacts: 0, feedback: 1 } });
  assert.equal((await consoleRequest(ask({ action: 'erase', email: 'ann@x.test' }), SECRET, steps)).status, 200);
  assert.deepEqual(calls.map((c) => c[0]), ['find', 'notes']);
});
