import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from '../test-support/database.js';
import { readFileSync } from 'node:fs';
import { locate, daysEndingAt } from '../src/analytics.js';
import { handle, registry } from '../src/requests.js';
import { runInNewContext } from 'node:vm';

// Execute the production migration and statements against a fresh SQLite database per test.
function fixture(t, events = false) {
  const { DB, db } = database(t);
  const catalog = registry(
    ['a', 'b'].map((id) => ({ id, name: id, events, origins: ['https://' + id + '.example'] })),
  );
  const now = Date.parse('2026-01-04T00:01:00Z');
  const send = (path, options, cf, time = now) => {
    const req = new Request('https://map.example/api/' + path, options);
    Object.defineProperty(req, 'cf', { value: cf });
    return handle(req, { DB }, catalog, time);
  };
  const post = (cf, headers = {}, time, id = 'a') =>
    send(
      'sites/' + id + '/view',
      {
        method: 'POST',
        headers: { Origin: 'https://' + id + '.example', ...headers },
        body: '{"city":"Spoof","country":"US"}',
      },
      cf,
      time,
    );
  const summary = async (id = 'a') => (await send('sites/' + id + '/summary?days=7')).json();
  return { db, send, post, summary, now };
}

test('location levels are distinct and unknown countries never get an invented pin', () => {
  assert.deepEqual(
    locate({
      country: 'ca',
      city: ' Toronto ',
      region: 'Ontario',
      latitude: '43.653',
      longitude: '-79.383',
    }),
    { country: 'CA', city: 'Toronto', region: 'Ontario', point: [-79.4, 43.7] },
  );
  for (const country of [null, 'XX', 'T1', 'ZZ', '', undefined]) {
    assert.deepEqual(locate({ country, city: 'Toronto', latitude: 0, longitude: 0 }), locate());
  }
  assert.equal(locate({ country: 'CA', latitude: 45, longitude: 1 }).point, null);
  for (const latitude of ['', null, 91, 'not-a-number']) {
    assert.equal(locate({ country: 'CA', city: 'Example', latitude, longitude: 1 }).point, null);
  }
  assert.deepEqual(
    locate({ country: 'GH', city: 'Example', latitude: '0', longitude: 0 }).point,
    [0, 0],
  );
});

test('UTC windows include today and cross year boundaries', () => {
  assert.deepEqual(daysEndingAt(Date.parse('2026-01-01T23:59:59Z'), 2), ['2025-12-31', '2026-01-01']);
});

test('site registry rejects duplicate IDs, wildcard origins and mixed content', () => {
  const site = { id: 'a', name: 'A', origins: ['https://a.example'] };
  assert.throws(() => registry([site, site]));
  for (const origin of [
    '*',
    'https://*.example',
    'https://a.example/path',
    'http://a.example',
    'https://a.example/',
  ]) {
    assert.throws(() => registry([{ ...site, origins: [origin] }]));
  }
});

test('exact per-site Origin is required, including on a simple POST', async (t) => {
  const { post, send, summary } = fixture(t);
  for (const origin of ['https://b.example', 'https://a.example.bad', 'null']) {
    assert.equal((await post({}, { Origin: origin })).status, 403);
  }
  assert.equal((await send('sites/a/view', { method: 'POST' })).status, 403);
  assert.equal((await send('sites/a/view')).status, 405);
  assert.equal((await send('sites/x/summary')).status, 404);
  assert.equal((await send('sites/a/summary?days=123')).status, 400);
  assert.equal((await summary()).total, 0);
  assert.equal((await post({})).headers.get('Access-Control-Allow-Origin'), 'https://a.example');
});

test('records counts, ignores spoofed data, keeps sites separate and omits identifying headers', async (t) => {
  const { db, post, summary } = fixture(t);
  await post({ country: 'CA', city: 'Toronto', latitude: 43.652, longitude: -79.382 });
  await post({ country: 'CA', city: 'Toronto', latitude: 43.652, longitude: -79.382 });
  await post({ country: 'CA', region: 'Ontario' });
  await post({ country: 'IE' });
  await post(undefined, {
    'CF-Connecting-IP': '192.0.2.1',
    'CF-IPCountry': 'US',
    'User-Agent': 'Specific UA',
  });
  await post({ country: 'DE' }, {}, undefined, 'b');
  const a = await summary();
  assert.deepEqual(a.levels, { city: 2, region: 1, country: 1, unknown: 1 });
  assert.equal(a.total, 5);
  assert.equal(a.daily.length, 7);
  assert.equal(a.daily.at(-1).views, 5);
  assert.equal(a.locations[0].views, 2);
  assert.equal(a.locations.length, 3);
  assert.equal((await summary('b')).total, 1);
  const rows = db.prepare('SELECT * FROM daily_views').all();
  assert.equal(rows.length, 5);
  assert.doesNotMatch(JSON.stringify(rows), /Specific UA|192\.0\.2\.1|Spoof|43\.652/);
});

test('seven-day report excludes older events and merges city coordinate variants', async (t) => {
  const { post, summary, now } = fixture(t);
  const day = 86400000;
  const place = { country: 'CA', city: 'Toronto' };
  await post(place, {}, now - 7 * day);
  await post(place, {}, now - 6 * day);
  await post({ ...place, latitude: 43.7, longitude: -79.4 });
  const data = await summary();
  assert.equal(data.total, 2);
  assert.deepEqual(
    data.daily.map((d) => d.views),
    [1, 0, 0, 0, 0, 0, 1],
  );
  assert.equal(data.locations.length, 1);
  assert.deepEqual(data.locations[0].point, [-79.4, 43.7]);
});

test('privacy choices and common bots are skipped', async (t) => {
  const { post, summary } = fixture(t);
  for (const headers of [{ 'Sec-GPC': '1' }, { DNT: '1' }, { 'User-Agent': 'Googlebot/2.1' }]) {
    assert.equal((await post({}, headers)).status, 204);
  }
  await post({ botManagement: { verifiedBot: true } });
  assert.equal((await summary()).total, 0);
});

test('two copies of the widget render two maps after counting only one view per site', async () => {
  const js = readFileSync(new URL('../web/widget.js', import.meta.url), 'utf8');
  const calls = [],
    frames = [];
  const context = {
    URL,
    setTimeout,
    clearTimeout,
    window: {
      addEventListener(name, cb) {
        this[name] = cb;
      },
    },
    navigator: {},
    document: {
      currentScript: {
        src: 'https://map.example/widget.js',
        dataset: { site: 'a' },
        after: (f) => frames.push(f),
      },
      createElement: () => ({ style: {} }),
    },
    fetch: async (...args) => calls.push(args),
  };
  runInNewContext(js, context);
  runInNewContext(js, context);
  assert.equal(calls.length, 1);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].src, undefined);
  await new Promise(setImmediate);
  assert.equal(frames[0].src, 'https://map.example/embed?site=a&days=30');
  assert.equal(frames[1].src, frames[0].src);
  assert.equal(calls[0][1].credentials, 'omit');
  context.window.pageshow({ persisted: false });
  assert.equal(calls.length, 1);
  context.window.pageshow({ persisted: true });
  assert.equal(calls.length, 2);
  calls.pop();
  context.navigator.globalPrivacyControl = true;
  context.document.currentScript.dataset.site = 'b';
  runInNewContext(js, context);
  assert.equal(calls.length, 1);
  await new Promise(setImmediate);
  assert.equal(frames[2].src, 'https://map.example/embed?site=b&days=30');
  context.navigator.globalPrivacyControl = false;
  context.fetch = async () => {
    throw new Error('blocked');
  };
  context.document.currentScript.dataset.site = 'c';
  runInNewContext(js, context);
  await new Promise(setImmediate);
  assert.equal(frames[3].src, 'https://map.example/embed?site=c&days=30');
});

test('events store each visit and the edge network without identifiers, old totals are preserved', async (t) => {
  const { db, send, post, now } = fixture(t, true);
  const cf = {
    country: 'CA',
    region: 'Ontario',
    city: 'Toronto',
    latitude: 43.654,
    longitude: -79.384,
    asOrganization: 'Campus Network',
  };
  db.prepare('INSERT INTO daily_views(site_id,day,location,views) VALUES (?,?,?,?)').run(
    'a',
    '2025-01-01',
    JSON.stringify(locate(cf)),
    4,
  );
  for (let i = 0; i < 2; i++)
    await post(
      cf,
      { 'CF-Connecting-IP': '192.0.2.2', Cookie: 'session=EXAMPLE', 'User-Agent': 'PrivateAgent' },
      now + 32456,
    );
  await post({ country: 'FR' }, {}, now, 'b');
  const stats = await (await send('sites/a/summary?days=all')).json();
  assert.equal(stats.total, 6);
  assert.equal(stats.detailed, 2);
  assert.equal(stats.locations[0].views, 6);
  assert.equal(stats.locations[0].latest, true);
  assert.equal(stats.locations[0].last, now);
  assert.equal(stats.daily[0].day, '2025-01-01');
  assert.equal(stats.daily.at(-1).views, 2);
  assert.equal(stats.daily.at(-2).views, 0);
  const rows = db.prepare('SELECT * FROM visit_events WHERE site_id=?').all('a');
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.equal(rows[0].occurred_at, now + 32456);
  assert.doesNotMatch(JSON.stringify(rows), /192\.0\.2|EXAMPLE|PrivateAgent|Spoof|43\.654/);
  const feed = await (await send('sites/a/visits?days=all')).json();
  assert.deepEqual(
    feed.visits,
    Array(2).fill({
      country: 'CA',
      region: 'Ontario',
      city: 'Toronto',
      network: 'Campus Network',
      referrer: '',
      navigation: 'unrecorded',
      at: now,
    }),
  );
  assert.equal(feed.next, null);
  assert.equal((await (await send('sites/a/summary?days=90')).json()).total, 2);
  await post({}, {}, now + 65000);
  assert.ok(!(await (await send('sites/a/summary')).json()).locations[0].latest);
  const after = await (await send('sites/a/visits')).json();
  assert.equal(after.visits[0].country, '');
  assert.equal(after.visits[0].network, null);
});

test('city and country filters paginate tied events across reloads and keep periods separate', async (t) => {
  const { post, send, now } = fixture(t, true);
  const city = { country: 'CA', region: 'Ontario', city: 'London' };
  for (let i = 0; i < 12; i++) await post({ ...city, asOrganization: 'Net ' + i });
  await post({ country: 'GB', city: 'London' });
  await post({ country: 'CA', region: 'Quebec' });
  await post({ country: 'CA' }, {}, now - 8 * 86400000);
  const get = async (q) => (await send('sites/a/visits?' + q)).json();
  const q = 'country=CA&city=London&region=Ontario&days=7';
  const first = await get(q);
  assert.equal(first.visits.length, 10);
  assert.equal(first.visits[0].network, 'Net 11');
  await post(city);
  const second = await get(q + '&before=' + first.next);
  assert.deepEqual(
    second.visits.map((v) => v.network),
    ['Net 1', 'Net 0'],
  );
  assert.equal(second.next, null);
  assert.equal((await get('country=GB')).visits.length, 1);
  const refreshed = await get('country=CA&days=7');
  assert.deepEqual(
    refreshed.visits.slice(0, 2).map((v) => v.region),
    ['Ontario', 'Quebec'],
  );
  assert.equal((await get('country=CA&days=7&before=' + first.next)).visits.length, 2);
  assert.equal((await get('country=CA&days=all&before=' + first.next)).visits.length, 3);
  for (const bad of [
    'city=Toronto',
    'country=ANY',
    'before=-1',
    'days=100',
    'before=1+OR+1',
    'region=Quebec',
  ]) {
    assert.equal((await send('sites/a/visits?' + bad)).status, 400);
  }
  assert.equal((await send('sites/a/visits', { method: 'POST' })).status, 405);
});
test('event and counter writes share a transaction, opt-outs create no records', async (t) => {
  const { db, post } = fixture(t, true);
  for (const headers of [{ DNT: '1' }, { 'Sec-GPC': '1' }, { 'User-Agent': 'ExampleBot' }])
    await post({}, headers);
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON daily_views BEGIN SELECT RAISE(ABORT, 'counter failed'); END;",
  );
  await assert.rejects(post({ country: 'CA' }), /counter failed/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visit_events').get().n, 0);
});
test('aggregate-only sites do not expose a feed', async (t) => {
  const { send } = fixture(t);
  assert.equal((await send('sites/a/visits')).status, 404);
});

test('the red pin and visit feed agree when cities arrive within the same millisecond', async (t) => {
  const { post, send } = fixture(t, true);
  const visit = { city: 'Toronto', country: 'CA', latitude: 43.65, longitude: -79.38 };
  await post(visit);
  await post(visit);
  await post({ city: 'Tokyo', country: 'JP', latitude: 35.7, longitude: 139.7 });
  const visits = await (await send('sites/a/visits?days=all')).json();
  const stats = await (await send('sites/a/summary?days=all')).json();
  assert.equal(visits.visits[0].city, 'Tokyo');
  assert.deepEqual(
    stats.locations.filter((l) => l.latest).map((l) => l.city),
    ['Tokyo'],
  );
  assert.equal(stats.events, true);
});

test('all-time embed records reloads with no persistent visitor state', async () => {
  const js = readFileSync(new URL('../web/widget.js', import.meta.url), 'utf8');
  const calls = [],
    frames = [];
  for (let load = 0; load < 2; load++) {
    runInNewContext(js, {
      URL,
      setTimeout,
      clearTimeout,
      window: { addEventListener() {} },
      navigator: {},
      document: {
        currentScript: {
          src: 'https://map.example/widget.js?v=3',
          dataset: { site: 'homepage', days: 'all' },
          after: (f) => frames.push(f),
        },
        createElement: () => ({ style: {} }),
      },
      fetch: async (...args) => calls.push(args),
    });
  }
  await new Promise(setImmediate);
  assert.equal(calls.length, 2);
  assert.equal(frames.length, 2);
  assert.ok(frames.every((f) => f.src === 'https://map.example/embed?site=homepage&days=all'));
  assert.doesNotMatch(js, /localStorage|sessionStorage|document\.cookie/i);
});
