import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../test-support/database.js';
import { createApp } from '../src/installation.js';
import { nonce, passwordVerifier } from '../src/password.js';
import { workerOwner } from '../src/worker-owner.js';

const origin = 'https://map.example.edu';
const home = 'https://profile.example.edu';
const email = 'owner@example.edu';
const ownerPath = '/api/owner/';
const setupPath = '/api/setup';

function sample(t) {
  const { db, DB } = database(t);
  const password = ' ünicode! ' + randomUUID() + ' ';
  const bindings = {
    DB,
    WEBSITE_URL: home + '/',
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    OWNER_LOGIN_LIMIT: { limit: async () => ({ success: true }) },
  };
  const app = createApp({ script: 'owner-only' });
  const get = (path, Cookie = '') =>
    app.fetch(new Request(origin + path, { headers: { Cookie } }), bindings);
  const post = (path, values, headers = {}, host = origin) =>
    app.fetch(
      new Request(host + path, {
        method: 'POST',
        headers: { Origin: host, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(values),
      }),
      bindings,
    );
  const login = (value = password, headers) => post(ownerPath + 'login', { password: value }, headers);
  return { db, bindings, password, get, post, login };
}
const cookieOf = (response) => response.headers.get('Set-Cookie').split(';')[0];

test('three native Worker secrets initialize a single private owner and never store the password in D1', async (t) => {
  const { db, get, post, password, login } = sample(t);
  const [session, prompt, unauthorized] = await Promise.all([
    get(ownerPath + 'session'),
    get(ownerPath + 'password'),
    get(setupPath),
  ]);
  assert.equal(session.status, 200);
  assert.equal(unauthorized.status, 401);
  assert.deepEqual(await prompt.json(), { method: 'password' });
  const rows = db.prepare('SELECT * FROM owner_setup').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verifier, workerOwner);
  assert.deepEqual(JSON.parse(rows[0].settings), {
    homepage: home,
    email,
    recordIP: true,
    limitIP: true,
  });
  assert.equal(db.prepare('SELECT remaining FROM visit_ip_window').get().remaining, 10000);
  assert.equal(
    (await post('/api/sites/homepage/view', {}, { Origin: home, 'CF-Connecting-IP': '192.0.2.65' }))
      .status,
    204,
  );
  assert.equal((await login(password.trim())).status, 401);
  const auth = await login();
  assert.equal(auth.status, 204);
  assert.equal(auth.headers.has('X-OVM-Setup'), false);
  assert.match(auth.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Strict; Max-Age=2592000/);
  const cookie = cookieOf(auth);
  assert.deepEqual(await (await get(setupPath, cookie)).json(), { homepage: home, email });
  const report = await (
    await get(ownerPath + 'sites/homepage/report?days=all&tz=Asia/Shanghai', cookie)
  ).json();
  assert.equal(report.feed.visits[0].ip, '192.0.2.65');
  assert.equal(report.timeZone, 'Asia/Shanghai');
  for (const route of [
    ownerPath + 'password',
    ownerPath + 'session',
    setupPath,
    '/api/sites/homepage/overview',
    '/api/sites/homepage/summary',
  ]) {
    const body = await (await get(route)).text();
    assert.ok(!body.includes(password) && !body.includes(email));
    assert.doesNotMatch(body, /192\.0\.2\.65|ADMIN_PASSWORD|worker-secret|verifier/);
  }
  for (const table of ['owner_setup', 'owner_sessions', 'visit_events', 'daily_views']) {
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()).includes(password), false);
  }
  assert.equal((await post(ownerPath + 'logout', {}, { Cookie: cookie })).status, 204);
  assert.equal((await get(setupPath, cookie)).status, 401);
  assert.equal((await login('')).status, 401);
});

test('a broken or mixed button setup cannot be claimed from a request or initialized incompletely', async (t) => {
  const { bindings, db, get, post } = sample(t);
  const original = { ...bindings };
  for (const invalid of [
    { WEBSITE_URL: undefined },
    { WEBSITE_URL: 'http://invalid.example.edu' },
    { WEBSITE_URL: origin },
    { ADMIN_EMAIL: undefined },
    { ADMIN_EMAIL: 'a@b' },
    { ADMIN_PASSWORD: undefined },
    { ADMIN_PASSWORD: '' },
    { ADMIN_PASSWORD: ' \n ' },
    { MAP_CONFIG: '{}' },
  ]) {
    Object.assign(bindings, original, invalid);
    assert.equal((await post(setupPath, { homepage: home, email, password: randomUUID() })).status, 405);
    assert.equal((await get(ownerPath + 'session')).status, 428);
    assert.equal((await get('/api/sites/homepage/overview')).status, 503);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM owner_setup').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM visit_ip_window').get().n, 0);
});

test('native login requires secure transport, the exact origin, JSON and rate limiting', async (t) => {
  const { bindings, post, login, password } = sample(t);
  for (const headers of [
    { Origin: home },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Content-Type': 'text/plain' },
  ]) {
    assert.equal((await login(password, headers)).status, 403);
  }
  assert.equal(
    (await post(ownerPath + 'login', { password }, {}, 'http://map.example.edu')).status,
    403,
  );
  for (const bad of [null, {}, [], false, 'wrong', 'a'.repeat(32768)]) {
    const denied = await login(bad);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.has('Set-Cookie'), false);
  }
  assert.equal((await post(ownerPath + 'login', { credential: password })).status, 401);
  bindings.OWNER_LOGIN_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await login()).status, 429);
  delete bindings.OWNER_LOGIN_LIMIT;
  assert.equal((await login()).status, 503);
});

test('rotating the Worker secret invalidates previous sessions while retaining website, visits and owner', async (t) => {
  const { bindings, db, login, post, get } = sample(t);
  const first = await login();
  assert.equal(first.headers.get('X-OVM-Setup'), 'embed');
  const cookie = cookieOf(first);
  assert.equal((await post('/api/sites/homepage/view', {}, { Origin: home })).status, 204);
  const before = db.prepare('SELECT * FROM owner_setup').get();
  const replacement = randomUUID();
  Object.assign(bindings, {
    ADMIN_PASSWORD: replacement,
    ADMIN_EMAIL: 'other@example.edu',
    WEBSITE_URL: 'https://other.example.edu',
  });
  assert.equal((await get(setupPath, cookie)).status, 401);
  assert.equal((await login()).status, 401);
  const fresh = cookieOf(await login(replacement));
  assert.deepEqual(await (await get(setupPath, fresh)).json(), { homepage: home, email });
  delete bindings.ADMIN_PASSWORD;
  assert.equal((await get(setupPath, fresh)).status, 503);
  assert.deepEqual(db.prepare('SELECT * FROM owner_setup').get(), before);
  assert.equal(db.prepare('SELECT count(*) n FROM visit_events').get().n, 1);
});

test('native bindings never replace a previous owner or retrofit retention on a legacy install', async (t) => {
  const { db, get, post, login } = sample(t);
  const credential = nonce(32),
    salt = nonce(16);
  const verifier = await passwordVerifier(credential, salt);
  db.prepare('INSERT INTO owner_setup(id,verifier,settings) VALUES(1,?,?)').run(
    verifier,
    JSON.stringify({ homepage: home, email, recordIP: false }),
  );
  assert.deepEqual(await (await get(ownerPath + 'password')).json(), { salt });
  assert.equal((await login()).status, 401);
  assert.equal((await post(ownerPath + 'login', { credential })).status, 204);
  assert.equal(db.prepare('SELECT count(*) n FROM visit_ip_window').get().n, 0);
  assert.equal(db.prepare('SELECT verifier FROM owner_setup').get().verifier, verifier);
});
