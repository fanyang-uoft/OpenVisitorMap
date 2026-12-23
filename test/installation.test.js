import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../test-support/database.js';
import { createApp } from '../src/installation.js';
import { nonce, passwordVerifier } from '../src/password.js';
import { calendarFor, windows } from '../src/calendar.js';
import { overview } from '../src/overview.js';
import { dashboard } from '../src/dashboard.js';
import { countView } from '../src/analytics.js';
import { embedCode } from '../stage/snippet.js';
import { validateConfig } from '../src/config.js';

const base = 'https://map.example.edu';
const home = 'https://research.example.edu';
const email = 'owner@example.edu';
async function sample(t, settings = {}) {
  const { DB, db } = database(t);
  const credential = nonce(32);
  const verifier = await passwordVerifier(credential, nonce(16));
  const env = {
    DB,
    MAP_CONFIG: JSON.stringify({ homepage: home, email, verifier, ...settings }),
    OWNER_LOGIN_LIMIT: { limit: async () => ({ success: true }) },
  };
  const app = createApp({ script: 'protected' });
  const get = (path, headers = {}) => app.fetch(new Request(base + path, { headers }), env);
  const post = (path, body, headers = {}) =>
    app.fetch(
      new Request(base + path, {
        method: 'POST',
        headers: { Origin: base, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
      env,
    );
  return { db, env, get, post, credential, verifier };
}
test('a visitor cannot create an owner, even before installation or with missing secrets', async (t) => {
  const { env, get, post, db, verifier } = await sample(t);
  for (const value of [
    undefined,
    '',
    'not JSON',
    JSON.stringify({ verifier, homepage: home }),
    JSON.stringify({ verifier, email, homepage: base }),
    JSON.stringify({ verifier, email, homepage: home, recordIP: 'true' }),
  ]) {
    env.MAP_CONFIG = value;
    assert.equal((await post('/api/setup', { homepage: home, verifier, email })).status, 405);
    assert.equal((await get('/api/setup')).status, 503);
    assert.equal((await get('/api/sites/homepage/overview')).status, 503);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM owner_setup').get().n, 0);
  assert.equal((await get('/api/locate')).status, 404);
  assert.equal((await get('/api/sites/stage/summary')).status, 404);
});
test('concurrent first requests can only install the preconfigured owner and cannot overwrite it', async (t) => {
  const { env, get, post, db, credential, verifier } = await sample(t);
  const calls = await Promise.all([get('/api/owner/session'), get('/api/setup')]);
  assert.deepEqual(
    calls.map((r) => r.status),
    [200, 401],
  );
  assert.equal(db.prepare('SELECT verifier FROM owner_setup').get().verifier, verifier);
  assert.equal((await post('/api/setup', {})).status, 405);
  assert.equal(
    (await post('/api/owner/login', { credential: nonce(32), timeZone: 'Europe/Paris' })).status,
    401,
  );
  const saved = () => JSON.parse(db.prepare('SELECT settings FROM owner_setup').get().settings);
  assert.deepEqual(saved(), { homepage: home, email, recordIP: true, limitIP: true });
  const initial = saved();
  delete env.MAP_CONFIG;
  const login = await post('/api/owner/login', { credential, timeZone: 'America/Toronto' });
  assert.equal(login.status, 204);
  assert.deepEqual(saved(), initial);
  const Cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.deepEqual(await (await get('/api/setup', { Cookie })).json(), {
    homepage: home,
    email,
  });
  await post('/api/owner/login', { credential, timeZone: 'Europe/Berlin' });
  assert.deepEqual(saved(), initial);
  env.OWNER_VERIFIER = await passwordVerifier(nonce(32), nonce(16));
  assert.equal((await get('/api/owner/visit.js', { Cookie })).status, 401);
  env.OWNER_VERIFIER = 'malformed';
  assert.equal((await get('/api/owner/visit.js', { Cookie })).status, 503);
});
test('an existing visit database cannot be taken over by a fresh deployment', async (t) => {
  const { db, get } = await sample(t);
  db.exec(
    "INSERT INTO daily_views (site_id,day,location,views) VALUES ('homepage','2026-01-02','{}',22)",
  );
  assert.equal((await get('/api/owner/session')).status, 428);
  assert.equal(db.prepare('SELECT views FROM daily_views').get().views, 22);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM owner_setup').get().n, 0);
});

test('a pre-migrated empty database cannot start collecting IPs without the retention triggers', async (t) => {
  const { db, get, post } = await sample(t);
  db.exec('DROP TRIGGER advance_ip_window');
  assert.equal((await get('/api/owner/session')).status, 428);
  assert.equal((await post('/api/sites/homepage/view', {}, { Origin: home })).status, 503);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM visit_events').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM owner_setup').get().n, 0);
});

test('homepage settings reject placeholders, URL paths and credentials', () => {
  for (const origin of [
    'https://example.org',
    'https://a:b@example.edu',
    'http://insecure.example.edu',
    home + '/subpage',
    home + '?q=x',
    'https://*.example.edu',
  ]) {
    assert.throws(() => validateConfig({ HOMEPAGE_ORIGIN: origin }));
  }
  assert.deepEqual(validateConfig({ HOMEPAGE_ORIGIN: home + '/' }), { origin: home });
});

test('public and private days and hourly drilldown agree at a quarter-hour offset', async (t) => {
  const { DB } = database(t);
  const site = { id: 'homepage', name: 'Test', events: true };
  const zone = 'Asia/Kathmandu';
  const start = Date.parse('2026-01-07T18:15:00Z');
  const now = start + 3700000;
  for (const ms of [start - 1, start, start + 3599999, start + 3600000])
    await countView(DB, site, ms, { country: 'CA' });
  const stats = await overview(DB, site, '1', now, zone);
  assert.equal(stats.total, 3);
  assert.deepEqual(
    stats.trend.points.map((p) => p.views),
    [2, 1],
  );
  const params = new URLSearchParams({
    from: '2026-01-08',
    to: '2026-01-08',
    hour: stats.trend.points[0].hour,
  });
  const range = windows(now, '1', params, zone);
  assert.equal(range.since, start);
  const detail = await dashboard(DB, site.id, now, range, { source: null }, null, true);
  assert.equal(detail.total, 2);
  assert.equal(detail.feed.visits.length, 2);
  assert.equal(detail.totals.yesterday, 1);
  assert.equal(detail.totals.today, 3);
  assert.deepEqual(detail.trend.points, stats.trend.points);
  assert.equal((await overview(DB, site, '1', now, 'UTC')).total, 4);
  const berlin = calendarFor('Europe/Berlin');
  assert.equal(berlin.midnight('2026-03-30') - berlin.midnight('2026-03-29'), 23 * 3600000);
});

test('the generated snippet cannot inject attributes or rewrite built-in sources', () => {
  assert.match(embedCode(base, 'lab=lab.example.edu'), /data-sources="lab=lab.example.edu"/);
  for (const bad of [
    'lab=<script>',
    'lab=site.edu"',
    'cv=who.example.org',
    'lab=host.edu\nlab=other.edu',
    'lab=127.0.0.1',
  ])
    assert.throws(() => embedCode(base, bad));
});

test('the owner sees only the website and email, old settings cannot be written', async (t) => {
  const { env, db, get, post, credential } = await sample(t, {
    timeZone: 'America/Toronto',
    recordIP: false,
  });
  const login = await post('/api/owner/login', { credential, timeZone: 'Europe/Berlin' });
  const Cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.deepEqual(await (await get('/api/setup', { Cookie })).json(), { homepage: home, email });
  for (const path of [
    '/api/owner/password',
    '/api/owner/session',
    '/api/setup',
    '/api/sites/homepage/overview',
    '/api/sites/homepage/summary',
  ]) {
    assert.doesNotMatch(await (await get(path)).text(), /owner@example|verifier|recordIP|MAP_CONFIG/);
  }
  const patch = new Request(base + '/api/setup', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie, Origin: base },
    body: JSON.stringify({ timeZone: 'UTC', recordIP: true }),
  });
  assert.equal((await createApp({}).fetch(patch, env)).status, 405);
  assert.equal(
    (await post('/api/sites/homepage/view', {}, { Origin: home, 'CF-Connecting-IP': '192.0.2.16' }))
      .status,
    204,
  );
  assert.equal(db.prepare('SELECT ip_address FROM visit_events').get().ip_address, null);
});

test('new installs retain IP and coordinates for the latest 10,000 visits, including ties and missing IPs', async (t) => {
  const { db, env, get, post, credential } = await sample(t);
  const app = createApp({});
  let now = Date.parse('2026-11-04T15:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const send = async (ip) => {
    const request = new Request(base + '/api/sites/homepage/view', {
      method: 'POST',
      headers: { Origin: home, ...(ip && { 'CF-Connecting-IP': ip }) },
    });
    request.cf = {
      country: 'CA',
      city: 'Toronto',
      latitude: 43.65321,
      longitude: -79.38318,
      asOrganization: 'Campus',
    };
    assert.equal((await app.fetch(request, env)).status, 204);
  };
  const count = () =>
    db.prepare('SELECT COUNT(ip_address) n FROM visit_events WHERE site_id = ?').get('homepage').n;
  const first = () => db.prepare('SELECT * FROM visit_events WHERE id = 1').get();
  await send('192.0.2.16');
  assert.equal(first().ip_address, '192.0.2.16');
  assert.equal(first().ip_latitude, 43.65321);
  const original = first();
  // Seed the middle visits through the actual database trigger, avoiding
  // thousands of simulated HTTP round trips.
  db.exec(`WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n < 9999)
    INSERT INTO visit_events (site_id,occurred_at,location,ip_address,ip_latitude,ip_longitude)
    SELECT 'homepage',${now}, (SELECT location FROM visit_events WHERE id=1), '2001:db8::1',43.65321,-79.38318 FROM rows`);
  db.exec('UPDATE daily_views SET views=10000, detailed_views=10000');
  assert.equal(count(), 10000);
  assert.deepEqual(first(), original);
  await send('192.0.2.18');
  assert.equal(count(), 10000);
  assert.deepEqual(
    { ...first() },
    { ...original, ip_address: null, ip_latitude: null, ip_longitude: null },
  );
  await send();
  assert.equal(count(), 9999);
  assert.equal(db.prepare('SELECT ip_address FROM visit_events WHERE id=2').get().ip_address, null);
  now -= 1000;
  await send('192.0.2.99');
  assert.equal(count(), 9999);
  assert.equal(
    db.prepare('SELECT ip_address FROM visit_events ORDER BY id DESC LIMIT 1').get().ip_address,
    null,
  );
  now += 2000;
  const login = await post('/api/owner/login', { credential });
  const Cookie = login.headers.get('Set-Cookie').split(';')[0];
  const report = await (await get('/api/owner/sites/homepage/report?days=all', { Cookie })).json();
  assert.equal(report.total, 10003);
  assert.equal(report.lifetime, 10003);
  assert.equal(report.feed.visits[1].ip, '192.0.2.18');
  const publicResponse = await (await get('/api/sites/homepage/overview')).text();
  assert.equal(JSON.parse(publicResponse).total, 10003);
  assert.doesNotMatch(publicResponse, /192\.0\.2|2001:db8|43\.65321|ipPoint|Campus/);
});

test('existing owners keep their policy and historical IPs when viewing or recording visits', async (t) => {
  const { db, get, post, verifier, credential } = await sample(t);
  const saved = JSON.stringify({ homepage: home, email, timeZone: 'auto', recordIP: true });
  db.prepare('INSERT INTO owner_setup(id,verifier,settings) VALUES(1,?,?)').run(verifier, saved);
  db.exec(`WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n < 10000)
    INSERT INTO visit_events (site_id,occurred_at,location,ip_address)
    SELECT 'homepage',1609459200000,'{}','192.0.2.16' FROM rows`);
  assert.equal((await post('/api/owner/login', { credential, timeZone: 'Asia/Shanghai' })).status, 204);
  assert.equal((await get('/api/sites/homepage/overview?tz=America/Toronto')).status, 200);
  assert.equal(
    (await post('/api/sites/homepage/view', {}, { Origin: home, 'CF-Connecting-IP': '192.0.2.34' }))
      .status,
    204,
  );
  assert.equal(db.prepare('SELECT COUNT(ip_address) n FROM visit_events').get().n, 10001);
  assert.equal(db.prepare('SELECT settings FROM owner_setup').get().settings, saved);
});

test('existing eight-migration sites keep visits, sessions and calendar without setup', async (t) => {
  const { db, DB } = database(t, 8);
  const { credential, verifier, env } = await sample(t);
  delete env.MAP_CONFIG;
  Object.assign(env, {
    DB,
    HOMEPAGE_ORIGIN: home,
    RECORD_VISITOR_IP: 'true',
    OWNER_VERIFIER: verifier,
    REPORT_TIME_ZONE: 'America/Toronto',
  });
  const call = (path, options) => createApp({}).fetch(new Request(base + path, options), env);
  const report = '/api/owner/sites/homepage/report?days=all&tz=Asia%2FTokyo';
  await countView(DB, { id: 'homepage', events: true }, Date.now() - 1000, { country: 'CA' });
  const schema = () => db.prepare('SELECT name FROM sqlite_schema').all();
  const before = schema();
  assert.equal((await call(report)).status, 401);
  const login = await call('/api/owner/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential }),
  });
  assert.equal(login.status, 204);
  const Cookie = login.headers.get('Set-Cookie').split(';')[0];
  const view = await call('/api/sites/homepage/view', {
    method: 'POST',
    headers: { Origin: home, 'CF-Connecting-IP': '192.0.2.25' },
  });
  assert.equal(view.status, 204);
  const owner = await (await call(report, { headers: { Cookie } })).json();
  assert.equal(owner.lifetime, 2);
  assert.equal(owner.timeZone, 'America/Toronto');
  assert.equal(
    db.prepare('SELECT ip_address FROM visit_events WHERE id=2').get().ip_address,
    '192.0.2.25',
  );
  const overview = await (await call('/api/sites/homepage/overview?tz=UTC')).json();
  assert.equal(overview.total, 2);
  assert.equal(overview.timeZone, owner.timeZone);
  assert.ok(!JSON.stringify(overview).includes('192.0.2.25'));
  assert.deepEqual(schema(), before);
});
