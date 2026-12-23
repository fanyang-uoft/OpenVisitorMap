import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../test-support/database.js';
import { identity, origin } from '../test-support/access.js';
import { createStage } from '../src/stage.js';
import { ownerPath, inPortal, reportAsset } from '../stage/owner-path.js';
import { mapURL } from '../stage/session.js';

const homepage = 'https://research.example.edu';
const portal = origin + '/api/portal';
const app = createStage({ script: 'private script' });
function fixture(t) {
  const { DB, db } = database(t);
  const env = {
    DB,
    HOMEPAGE_ORIGIN: homepage,
    REPORT_PATH: '/OpenVisitorMap/',
    ASSETS: {
      async fetch(r) {
        assert.equal(r.url, origin + '/');
        return new Response('<html>Public report</html>', { headers: { 'X-Frame-Options': 'DENY' } });
      },
    },
  };
  const call = (path = '', headers = {}, body) =>
    app.fetch(
      new Request(portal + path, {
        headers: { 'Sec-Fetch-Site': 'same-origin', ...headers },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      }),
      env,
    );
  return { call, env, db };
}

test('only the opt-in report page allows its exact configured parent', async (t) => {
  const { call, env } = fixture(t);
  await identity(t, env);
  const page = await call('?parent=https://ignored.example');
  assert.equal(page.status, 200);
  assert.equal(page.headers.has('X-Frame-Options'), false);
  assert.ok(page.headers.get('Content-Security-Policy').endsWith('frame-ancestors ' + homepage));
  assert.match(page.headers.get('Cache-Control'), /no-store/);
  assert.equal(await page.text(), '<html>Public report</html>');
  assert.equal((await call('/owner/visit.js')).status, 401);
  assert.equal((await call('/owner/sites/stage/report')).status, 404);
  for (const value of [undefined, '//external/', '/..//', 'https://elsewhere.test/']) {
    env.REPORT_PATH = value;
    assert.equal((await call()).status, 404);
    assert.equal((await call('/owner/session')).status, 404);
  }
});

test('portal sessions last 30 days, cannot cross into standalone login, and logout revokes them', async (t) => {
  const { env, call, db } = fixture(t);
  const owner = await identity(t, env);
  const post = { Origin: origin, 'Content-Type': 'application/json' };
  const body = { credential: owner.credential };
  assert.equal((await call('/owner/login', { ...post, Origin: homepage }, body)).status, 403);
  assert.equal(
    (await call('/owner/login', { ...post, 'Sec-Fetch-Site': 'cross-site' }, body)).status,
    403,
  );
  const login = await call('/owner/login', post, body);
  assert.equal(login.status, 204);
  const raw = login.headers.get('Set-Cookie');
  assert.match(
    raw,
    /^__Host-ovm-portal=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=2592000$/,
  );
  const auth = { Cookie: raw.split(';')[0] };
  const visit = '/owner/visit.js';
  const read = await call(visit, auth);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(read.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await call(visit, { ...auth, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await call(visit, owner.headers())).status, 401);
  assert.equal((await call(visit, { Cookie: owner.cookie.replace('ovm=', 'ovm-portal=') })).status, 401);
  const standalone = (Cookie) =>
    app.fetch(new Request(origin + '/api' + visit, { headers: { Cookie } }), env);
  assert.equal((await standalone(auth.Cookie.replace('ovm-portal=', 'ovm='))).status, 401);
  const report = await call('/owner/sites/homepage/report?days=all', auth);
  assert.equal(report.status, 200);
  const remaining = (await (await call('/owner/session', auth)).json()).remainingMs;
  assert.ok(remaining > 2591900000 && remaining <= 2592000000);
  const logout = await call('/owner/logout', { ...post, ...auth }, {});
  assert.match(logout.headers.get('Set-Cookie'), /Partitioned; Max-Age=0$/);
  assert.equal((await call(visit, auth)).status, 401);
  assert.equal((await standalone(owner.cookie)).status, 200);
  assert.equal(db.prepare('SELECT count(*) n FROM owner_sessions').get().n, 1);
});

test('portal redirects retain only the allowed map selection', () => {
  assert.equal(mapURL(portal + '?days=7&next=https://elsewhere.test#login').href, portal + '?days=7');
  assert.ok(inPortal('/api/portal'));
  assert.equal(inPortal('/admin'), false);
  assert.equal(ownerPath('session'), '/api/owner/session');
});

test('the all-time widget uses only the configured homepage path', async (t) => {
  const { env } = fixture(t);
  const summary = async (days = 'all') => {
    const url = origin + '/api/sites/homepage/summary?days=' + days;
    const response = await app.fetch(new Request(url), env);
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await summary()).reportURL, homepage + '/OpenVisitorMap/');
  assert.equal((await summary('7')).reportURL, undefined);
  env.REPORT_PATH = '//untrusted.example/';
  assert.equal((await summary()).reportURL, undefined);
  delete env.REPORT_PATH;
  assert.equal((await summary()).reportURL, undefined);
});

test('flags and map assets resolve outside /api/ and inside the demo directory', () => {
  const demo = homepage + '/OpenVisitorMap/demo/';
  for (const file of [
    'flags/ca.svg',
    'flags/us.svg',
    'flags/be.svg',
    'leaflet.css?v=1',
    'leaflet.js?v=1',
  ]) {
    for (const path of ['/', '/?days=7', '/api/portal', '/api/portal?days=30']) {
      assert.equal(reportAsset(file, origin + path), origin + '/' + file);
    }
    assert.equal(reportAsset(file, demo + '?view=admin&days=7'), demo + file);
  }
});
