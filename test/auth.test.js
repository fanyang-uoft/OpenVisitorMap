import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../test-support/database.js';
import { identity, origin, send } from '../test-support/access.js';
import { nonce, passwordCredential, passwordSettings, passwordVerifier } from '../src/password.js';
import { sessionSeconds } from '../src/access.js';
import { createStage } from '../src/stage.js';

const app = createStage({ script: 'private module' });
function sample(t) {
  const { DB, db } = database(t);
  const env = { DB };
  const read = (path, headers = {}) =>
    app.fetch(new Request(origin + '/api/owner/' + path, { headers }), env);
  const status = async (headers) => (await read('session', headers)).json();
  return { env, db, read, status };
}

test('the setup tool and password form produce a working salted credential, never accepted as the stored verifier', async (t) => {
  const { env, read } = sample(t);
  await identity(t, env);
  const salt = nonce(16);
  const input = 'Example pąssphrase 你好! ' + nonce(4);
  const credential = await passwordCredential(input, salt);
  env.OWNER_VERIFIER = await passwordVerifier(credential, salt);
  const settings = await (await read('password')).json();
  assert.deepEqual(settings, { salt });
  const tryLogin = (c) => send(env, 'login', { credential: c });
  for (const invalid of [
    null,
    0,
    {},
    input,
    passwordSettings(env.OWNER_VERIFIER).verifier,
    await passwordCredential(input + 'x', salt),
  ]) {
    const denied = await tryLogin(invalid);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.has('Set-Cookie'), false);
  }
  assert.equal((await tryLogin(await passwordCredential(input, settings.salt))).status, 204);
});
test('fixed 30 day session, random secure cookies, hashed storage, independent logout and no replay', async (t) => {
  const { env, db, status, read } = sample(t);
  const owner = await identity(t, env);
  const second = await owner.login();
  const raw = second.headers.get('set-cookie');
  assert.match(
    raw,
    /^__Host-ovm=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000$/,
  );
  const secondCookie = { Cookie: raw.split(';')[0] };
  assert.notEqual(secondCookie.Cookie, owner.cookie);
  const rows = () => db.prepare('SELECT * FROM owner_sessions').all();
  assert.equal(rows().length, 2);
  assert.ok(!JSON.stringify(rows()).includes(owner.cookie.split('=')[1]));
  assert.deepEqual(await status(), { remainingMs: 0 });
  const first = await status(owner.headers());
  assert.ok(
    first.remainingMs > sessionSeconds * 1000 - 5000 && first.remainingMs <= sessionSeconds * 1000,
  );
  const before = rows();
  assert.equal((await read('visit.js', owner.headers())).status, 200);
  assert.deepEqual(rows(), before);
  assert.equal((await read('visit.js', { Cookie: owner.cookie + '; ' + owner.cookie })).status, 401);
  const exit = await send(env, 'logout', {}, owner.headers());
  assert.equal(exit.status, 204);
  assert.equal(
    exit.headers.get('set-cookie'),
    '__Host-ovm=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
  );
  assert.equal(rows().length, 1);
  assert.deepEqual(await status(owner.headers()), { remainingMs: 0 });
  assert.equal((await read('visit.js', owner.headers())).status, 401);
  assert.equal((await read('visit.js', secondCookie)).status, 200);
  assert.equal((await send(env, 'logout', {}, owner.headers())).status, 204);
  assert.equal((await owner.login(secondCookie)).status, 204);
  assert.equal((await read('visit.js', secondCookie)).status, 401);
  assert.equal(rows().length, 1);
});
test('expired sessions fail before cleanup and credential rotation invalidates all old sessions', async (t) => {
  const { env, db, read, status } = sample(t);
  const owner = await identity(t, env);
  db.exec('UPDATE owner_sessions SET expires_at=1');
  assert.equal((await read('visit.js', owner.headers())).status, 401);
  const fresh = await owner.login();
  assert.equal(db.prepare('SELECT count(*) n FROM owner_sessions').get().n, 1);
  const auth = { Cookie: fresh.headers.get('set-cookie').split(';')[0] };
  assert.ok((await status(auth)).remainingMs > 0);
  env.OWNER_VERIFIER = await passwordVerifier(nonce(32), nonce(16));
  assert.equal((await read('visit.js', auth)).status, 401);
  assert.equal((await owner.login()).status, 401);
});
test('require exact origin and JSON for mutations, fail closed on login throttling or missing configuration', async (t) => {
  const { env, read, status } = sample(t);
  const owner = await identity(t, env);
  for (const h of [
    { Origin: 'https://home.example.org' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Content-Type': 'text/plain' },
  ]) {
    assert.equal((await owner.login(h)).status, 403);
    assert.equal((await send(env, 'logout', {}, { ...owner.headers(), ...h })).status, 403);
  }
  assert.equal((await read('login')).status, 405);
  assert.equal((await read('logout', owner.headers())).status, 405);
  assert.equal(
    (await send(env, 'login', { credential: owner.credential, padding: 'a'.repeat(500) })).status,
    401,
  );
  assert.ok((await status(owner.headers())).remainingMs > 0);
  env.OWNER_LOGIN_LIMIT = { limit: async ({ key }) => ({ success: key !== 'owner-password' }) };
  assert.equal((await owner.login()).status, 429);
  assert.equal((await send(env, 'logout', {}, owner.headers())).status, 204);
  delete env.OWNER_LOGIN_LIMIT;
  assert.equal((await owner.login()).status, 503);
  env.OWNER_VERIFIER = '';
  assert.equal((await read('password')).status, 503);
  assert.equal((await owner.login()).status, 503);
});
