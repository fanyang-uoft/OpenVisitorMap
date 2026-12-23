import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { platform } from '../src/platform.js';
import stage from '../src/stage.js';
import { identity } from '../test-support/access.js';
import { database } from '../test-support/database.js';

const desktop =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36';
const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15';

test('platform names stay coarse across browser compatibility tokens and partial reports', () => {
  for (const [ua, browser, os, device] of [
    [desktop, 'Chrome', 'Windows', 'Desktop'],
    [desktop + ' Edg/131.0', 'Edge', 'Windows', 'Desktop'],
    [desktop + ' OPR/100', 'Opera', 'Windows', 'Desktop'],
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:125) Gecko/20100101 Firefox/125',
      'Firefox',
      'Linux',
      'Desktop',
    ],
    ['Mozilla/5.0 (X11; CrOS x86_64) Chrome/123 Safari/537.36', 'Chrome', 'ChromeOS', 'Desktop'],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/17 Safari/605.1',
      'Safari',
      'macOS',
      'Desktop',
    ],
    [iphone + ' Version/18 Mobile/15E148 Safari/604.1', 'Safari', 'iOS', 'Mobile'],
    [iphone + ' CriOS/125 Mobile/15E148 Safari/604.1', 'Chrome', 'iOS', 'Mobile'],
    [iphone + ' FxiOS/100 Mobile/15E148 Safari/604.1', 'Firefox', 'iOS', 'Mobile'],
    [iphone + ' EdgiOS/120 Mobile/15E148 Safari/604.1', 'Edge', 'iOS', 'Mobile'],
    [
      'Mozilla/5.0 (iPad; CPU OS 17_3 like Mac OS X) Version/17 Mobile/15E148 Safari/604',
      'Safari',
      'iPadOS',
      'Tablet',
    ],
    [android + ' Chrome/130.0 Mobile Safari/537.36', 'Chrome', 'Android', 'Mobile'],
    [android + ' Chrome/130.0 Safari/537.36', 'Chrome', 'Android', 'Tablet'],
    [
      android + ' SamsungBrowser/22.0 Chrome/110.0 Mobile Safari/537.36',
      'Samsung Internet',
      'Android',
      'Mobile',
    ],
    [
      android + ' Chrome/130.0 Mobile Safari/537.36 MicroMessenger/8.0',
      'In-app browser',
      'Android',
      'Mobile',
    ],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605.1', null, 'macOS', 'Desktop'],
    ['ExampleBot/3.0', null, null, null],
    ['', null, null, null],
  ]) {
    assert.deepEqual(platform(new Headers({ 'User-Agent': ua })), { browser, os, device }, ua);
  }
});

test('visits and report expose the same family labels without retaining headers, versions or identifiers', async (t) => {
  const { DB, db } = database(t);
  const env = { DB, HOMEPAGE_ORIGIN: 'https://person.example' };
  const root = 'https://map.example/api/sites/homepage/';
  const send = async (agent, headers = {}) => {
    const request = new Request(root + 'view', {
      method: 'POST',
      body: 'ref=scholar.google.com',
      headers: {
        Origin: env.HOMEPAGE_ORIGIN,
        'User-Agent': agent,
        'CF-Connecting-IP': '192.0.2.1',
        ...headers,
      },
    });
    request.cf = { country: 'CA', city: 'Toronto', asOrganization: 'Campus' };
    assert.equal((await stage.fetch(request, env)).status, 204);
  };
  const ua = desktop + ' Edg/130.777 PrivateIdentifier';
  await send(ua, { DNT: '1' });
  await send(ua, { 'Sec-GPC': '1' });
  for (let i = 0; i < 20; i++) await send(ua);
  await send(iphone + ' Version/17 Mobile/123 Safari/604.1');
  await send('CustomCrawler/1.0');
  const owner = await identity(t, env);
  const read = async (path) =>
    (await stage.fetch(owner.request(root.replace('/api/', '/api/owner/') + path), env)).json();
  const report = await read('report?days=all&source=scholar.google.com');
  assert.equal(report.total, 22);
  assert.equal(report.feed.visits.length, 20);
  assert.equal(report.locations.length, 1);
  assert.equal(report.referrers[0].views, 22);
  const [crawler, mobile, pc] = report.feed.visits;
  assert.equal('os' in crawler || 'device' in crawler || 'browser' in crawler, false);
  assert.deepEqual([mobile.os, mobile.device, mobile.browser], ['iOS', 'Mobile', 'Safari']);
  assert.deepEqual([pc.os, pc.device, pc.browser], ['Windows', 'Desktop', 'Edge']);
  const page = await read('visits?days=all&before=' + report.feed.next);
  assert.equal(page.visits.length, 2);
  assert.ok(
    page.visits.every((v) => v.os === 'Windows' && v.browser === 'Edge' && v.device === 'Desktop'),
  );
  const rows = db.prepare('SELECT * FROM visit_events').all();
  assert.equal(rows.length, 22);
  assert.doesNotMatch(
    JSON.stringify([rows, report, page]),
    /PrivateIdentifier|192\.0\.2|130\.777|AppleWebKit|CustomCrawler|iPhone/,
  );
});

test('additive migration leaves historical events unclassified and old writers compatible', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const apply = (name) =>
    db.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
  for (const name of ['0001_views', '0002_visits', '0003_referrers', '0004_navigation']) apply(name);
  const previous = "INSERT INTO visit_events(site_id,occurred_at,location) VALUES ('homepage',1,'{}')";
  db.exec(previous);
  apply('0005_platform');
  db.exec(previous);
  assert.equal(
    db
      .prepare(
        'SELECT count(*) AS n FROM visit_events WHERE os IS NULL AND browser IS NULL AND device IS NULL',
      )
      .get().n,
    2,
  );
});
