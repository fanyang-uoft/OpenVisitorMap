import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from '../test-support/database.js';
import { identity, origin } from '../test-support/access.js';
import { handle, registry } from '../src/requests.js';
import stage from '../src/stage.js';
import { visitCenter } from '../stage/visit-map.js';

const home = 'https://home.example.org';
const api = '/api/sites/homepage/';
const privateApi = '/api/owner/sites/homepage/';
const ipv4 = '192.0.2.81',
  ipv6 = '2001:db8::92';
const geo = {
  country: 'CA',
  city: 'Toronto',
  region: 'Ontario',
  latitude: '43.65321',
  longitude: '-79.38318',
};

async function fixture(t) {
  const { DB, db } = database(t);
  const env = { DB, HOMEPAGE_ORIGIN: home, RECORD_VISITOR_IP: 'true' };
  const owner = await identity(t, env);
  const send = (ip, cf = geo, extra = {}) => {
    const request = new Request(origin + api + 'view?ip=203.0.113.3', {
      method: 'POST',
      headers: {
        Origin: home,
        'X-Forwarded-For': '203.0.113.4',
        ...(ip && { 'CF-Connecting-IP': ip }),
        ...extra,
      },
      body: 'ref=scholar.google.com',
    });
    request.cf = cf;
    return stage.fetch(request, env);
  };
  const get = async (path) => {
    const response = await stage.fetch(owner.request(origin + privateApi + path), env);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    return response.json();
  };
  return { db, env, send, get };
}

test('only the owner feed and its subsequent pages include opt-in IPs and per-visit fixes', async (t) => {
  const { db, env, send, get } = await fixture(t);
  for (let i = 0; i < 41; i++) assert.equal((await send(ipv4)).status, 204);
  await send(ipv6, { ...geo, latitude: '43.65987' });
  await send(ipv4, geo, { DNT: '1' });
  await send(ipv6, geo, { 'Sec-GPC': '1' });
  assert.equal((await send(ipv6, geo, { Origin: origin })).status, 403);
  const report = await get('report?days=all&country=CA');
  assert.equal(report.total, 42);
  assert.equal(report.feed.visits.length, 20);
  assert.deepEqual(
    report.locations.map((p) => p.point),
    [[-79.4, 43.7]],
  );
  assert.equal(report.feed.visits[0].ip, ipv6);
  assert.deepEqual(report.feed.visits[0].ipPoint, [-79.38318, 43.65987]);
  const page = await get('visits?days=all&country=CA&before=' + report.feed.next);
  assert.equal(page.visits.length, 20);
  const last = await get('visits?days=all&country=CA&before=' + page.next);
  assert.equal(last.visits.length, 2);
  assert.equal(last.next, null);
  for (const v of [...report.feed.visits.slice(1), ...page.visits, ...last.visits]) {
    assert.equal(v.ip, ipv4);
    assert.deepEqual(v.ipPoint, [-79.38318, 43.65321]);
  }
  const privateData = /192\.0\.2|2001:db8|43\.65|79\.383|ipPoint|"ip"/;
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM daily_views').all()), privateData);
  for (const path of ['summary', 'overview']) {
    const response = await stage.fetch(new Request(origin + api + path + '?days=all'), env);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), privateData);
  }
  const catalog = registry([{ id: 'homepage', name: 'Test', origins: [home], events: true }]);
  for (const path of ['visits', 'report']) {
    assert.equal(
      (await stage.fetch(new Request(origin + privateApi + path + '?owner=true'), env)).status,
      401,
    );
    assert.equal((await stage.fetch(new Request(origin + api + path), env)).status, 404);
    // The generic worker must also be safe when pointed at the same database.
    const response = await handle(new Request(origin + api + path + '?owner=true'), env, catalog);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), privateData);
  }
});

test('no spoofed IPs, no guessed markers, no addresses for visits before opt-in', async (t) => {
  const { env, send, get } = await fixture(t);
  delete env.RECORD_VISITOR_IP;
  await send(ipv4);
  env.RECORD_VISITOR_IP = 'true';
  for (const value of [
    null,
    '192.0.2.88:8000',
    '999.0.0.1',
    '192.0.2.5, 192.0.2.6',
    '2001:::',
    'example.com',
  ]) {
    await send(value);
  }
  await send(ipv4, { ...geo, latitude: null });
  await send(ipv6, { ...geo, city: '' });
  const { visits } = await get('visits?days=all');
  assert.equal(visits.length, 9);
  assert.equal(visits[0].ip, ipv6);
  assert.equal(visits[1].ip, ipv4);
  assert.ok(visits.every((v) => !('ipPoint' in v)));
  assert.ok(visits.slice(2).every((v) => !('ip' in v)));
});

test('the dialog receives only a valid map center in latitude/longitude order', () => {
  assert.deepEqual(visitCenter([-79.38318, 43.65321]), [43.65321, -79.38318]);
  assert.deepEqual(visitCenter([0, 0]), [0, 0]);
  for (const point of [null, undefined, [], [null, 0], ['0', 0], [0, NaN], [181, 0], [0, 86]]) {
    assert.equal(visitCenter(point), null);
  }
});

test('the IP migration preserves pre-existing visits and supports the previous writer', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const apply = (name) =>
    db.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
  for (const name of [
    '0001_views',
    '0002_visits',
    '0003_referrers',
    '0004_navigation',
    '0005_platform',
    '0006_agents',
    '0007_owner_sessions',
  ])
    apply(name);
  const old = "INSERT INTO visit_events(site_id,occurred_at,location) VALUES ('homepage',1,'{}')";
  db.exec(old);
  apply('0008_visit_ip');
  db.exec(old);
  assert.equal(
    db
      .prepare(
        'SELECT count(*) AS n FROM visit_events WHERE ip_address IS NULL AND ip_latitude IS NULL AND ip_longitude IS NULL',
      )
      .get().n,
    2,
  );
});
