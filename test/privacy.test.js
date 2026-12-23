import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from '../test-support/database.js';
import { identity } from '../test-support/access.js';
import { createStage } from '../src/stage.js';
import { countView, visitFilter } from '../src/analytics.js';
import { windows, midnight, shift } from '../src/calendar.js';
import { overview, publicPins } from '../src/overview.js';
import { dashboard } from '../src/dashboard.js';

const origin = 'https://map.example.org';
const site = { id: 'homepage', name: 'home.example.org', events: true };
const base = '/api/sites/homepage/';
const admin = {
  script: '// private',
};
const stage = createStage(admin);

function fixture(t) {
  const { db, DB } = database(t);
  const env = { DB, HOMEPAGE_ORIGIN: 'https://home.example.org' };
  const read = (path, headers) => stage.fetch(new Request(origin + path, { headers }), env);
  return { db, DB, env, read };
}
const geo = {
  country: 'CA',
  region: 'Ontario',
  city: 'Toronto',
  latitude: 43.65,
  longitude: -79.36,
  asOrganization: 'Private Network',
};

test('public routes offer only chart totals and map pins, even for visits with complete metadata', async (t) => {
  const { DB, read } = fixture(t);
  await countView(DB, site, Date.now() - 5000, geo, 'scholar.google.com', 'navigate', {
    browser: 'Test Browser',
    os: 'Windows',
    device: 'Desktop',
  });
  for (const path of ['summary', 'overview']) {
    const r = await read(base + path);
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.equal(data.total, 1);
    assert.deepEqual(
      Object.keys(data).sort(),
      path === 'summary'
        ? ['locations', 'site', 'total']
        : ['lifetime', 'locations', 'site', 'timeZone', 'total', 'totals', 'trend'],
    );
    assert.deepEqual(Object.keys(data.locations[0]).sort(), [
      'city',
      'country',
      'point',
      'region',
      'views',
    ]);
    assert.doesNotMatch(
      JSON.stringify(data),
      /Private Network|scholar|Windows|Test Browser|Desktop|last_seen|latest|referrer|network|navigation/,
    );
    for (const query of [
      'source=scholar.google.com',
      'city=Toronto',
      'from=2026-01-01',
      'hour=1',
      'days=1&days=30',
      'tz=Europe/Paris&tz=UTC',
      'tz=',
    ]) {
      assert.equal((await read(base + path + '?' + query)).status, 400);
    }
  }
  for (const route of ['report', 'visits']) {
    assert.equal((await read(base + route + '?days=all')).status, 404);
  }
  const html = readFileSync(new URL('../stage/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Latest visit|Top Countries|Recent Visits|Referrers|\/admin|visit\.js/);
  assert.match(html, /data-days="all" aria-pressed="true"/);
  assert.match(html, /id="access"[^>]*>\s*Login\s*<\/button>/);
  assert.doesNotMatch(html, /data-icon="lock"/);
});

test('private reports and owner code require an active local session', async (t) => {
  const { DB, env, read } = fixture(t);
  const routes = [
    '/api/owner/visit.js',
    '/api/owner/sites/homepage/report',
    '/api/owner/sites/homepage/visits',
  ];
  for (const path of routes) assert.equal((await read(path)).status, 503);
  const owner = await identity(t, env);
  await countView(DB, site, Date.now() - 5000, geo, 'openreview.net');
  for (const path of routes) {
    for (const headers of [
      {},
      {
        'Cf-Access-Jwt-Assertion': 'old',
        'CF-Access-Authenticated-User-Email': 'owner@example.org',
        Cookie: 'CF_Authorization=old',
      },
      { Cookie: '__Host-ovm=none' },
    ]) {
      const denied = await read(path, headers);
      assert.equal(denied.status, 401);
      assert.match(denied.headers.get('cache-control'), /no-store/);
      assert.equal(await denied.text(), '');
    }
    const ok = await read(path, owner.headers());
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('cache-control'), /private, no-store/);
    if (path.endsWith('.js')) assert.equal(await ok.text(), admin.script);
    else assert.match(await ok.text(), /Private Network/);
  }
  for (const path of [
    '/admin/visit.js',
    '/admin/session',
    '/admin' + base + 'report',
    '/admin' + base + 'visits',
    base + 'report',
    base + 'visits',
    '/api/owner/sites/homepage/view',
  ])
    assert.equal((await read(path, owner.headers())).status, 404);
});

test('The old bookmark redirects the owner back to the same site and selected period only', async (t) => {
  const { env, read } = fixture(t);
  assert.equal((await read('/admin/')).headers.get('location'), origin + '/#login');
  const { headers } = await identity(t, env);
  const auth = await headers();
  for (const [query, expected] of [
    ['?site=homepage&days=30&returnTo=https://example.org&source=cv', '?site=homepage&days=30'],
    ['?days=7', '?days=7'],
    ['?days=all&site=homepage', '?site=homepage&days=all'],
    ['?site=unlisted&days=bad&returnTo=//example.org', ''],
  ]) {
    const response = await read('/admin' + query, auth);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), origin + '/' + expected);
  }
});

test('public periods match Toronto report boundaries, including old totals and daylight saving time', async (t) => {
  const { DB, db } = fixture(t);
  const now = Date.parse('2026-11-01T19:00:00Z');
  for (const time of [
    '2026-11-01T03:59Z',
    '2026-11-01T04:00Z',
    '2026-11-01T05:42Z',
    '2026-11-01T06:42Z',
    '2026-10-08T11:22Z',
    '2026-04-08T10:45Z',
  ]) {
    await countView(DB, site, Date.parse(time), geo, 'openreview.net');
  }
  db.prepare('INSERT INTO daily_views(site_id,day,location,views) VALUES (?,?,?,?)').run(
    site.id,
    '2025-08-10',
    JSON.stringify({ country: 'FR', city: 'Paris', region: '', point: [2, 48] }),
    3,
  );
  for (const days of ['1', '7', '30', '90', 'all']) {
    const actual = await overview(DB, site, days, now);
    const admin = await dashboard(DB, site.id, now, windows(now, days), { source: null });
    assert.equal(actual.total, admin.total);
    const embed = await overview(DB, site, days, now, undefined, false);
    assert.equal(embed.lifetime, 9);
    assert.deepEqual([embed.total, embed.locations], [actual.total, actual.locations]);
    assert.deepEqual(actual.locations, publicPins(admin.locations));
    assert.equal(actual.lifetime, 9);
    assert.deepEqual(actual.totals, admin.totals);
    assert.deepEqual(actual.trend, admin.trend);
    assert.equal(
      actual.total,
      actual.locations.reduce((a, l) => a + l.views, 0),
    );
    if (days === 'all') assert.equal(actual.total, 9);
    if (days === '1') assert.equal(actual.total, 3);
  }
});

test('owner lifetime includes legacy totals once and stays fixed across every selection', async (t) => {
  const { DB, db } = fixture(t);
  const today = '2026-12-22';
  const now = midnight(today) + 3600000;
  const boundary = midnight(shift(today, -89));
  const read = async (period, query = '') => {
    const params = new URLSearchParams(query);
    return dashboard(DB, site.id, now, windows(now, period, params), visitFilter(params), null, true);
  };
  assert.equal((await read('1')).lifetime, 0);
  const legacy = db.prepare('INSERT INTO daily_views(site_id, day, location, views) VALUES(?,?,?,?)');
  legacy.run(
    site.id,
    '2025-01-01',
    JSON.stringify({ country: 'US', city: 'Boston', region: '', point: null }),
    4,
  );
  legacy.run('another-site', today, '{}', 999);
  await countView(DB, site, boundary - 1, geo, 'example.org');
  await countView(DB, site, boundary, geo, 'example.org');
  await countView(DB, site, now - 1000, geo, 'scholar.google.com');
  for (const period of ['all', '1', '7', '30', '90']) {
    const report = await read(period);
    assert.equal(report.lifetime, 7);
    assert.equal(report.total, period === 'all' ? 7 : period === '90' ? 2 : 1);
    assert.equal(report.totals.last90, 2);
    assert.equal(report.totals.last30, 1);
  }
  for (const [filter, selected, recent] of [
    ['country=CA', 3, 2],
    ['country=US', 4, 0],
    ['country=DE', 0, 0],
    ['source=example.org', 2, 1],
    ['source=scholar.google.com&country=CA', 1, 1],
    ['from=2025-01-01&to=2025-01-01', 4, 2],
    [`from=${today}&to=${today}&hour=${midnight(today) / 3600000}`, 1, 2],
  ]) {
    const report = await read('all', filter);
    assert.equal(report.lifetime, 7, filter);
    assert.equal(report.total, selected, filter);
    assert.equal(report.totals.last90, recent, filter);
  }
  await countView(DB, site, now, geo);
  assert.equal((await read('1', 'country=DE')).lifetime, 8);
});
