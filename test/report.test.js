import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { database } from '../test-support/database.js';
import { handle, registry } from '../src/requests.js';
import { midnight, localTime, shift, trend } from '../src/calendar.js';
import { daysEndingAt, locate } from '../src/analytics.js';
import { sourceKey, sourceLabel } from '../src/sources.js';
import { autoRefresh, fullDate, hourLabel, updatedLabel, setReportZone } from '../stage/refresh.js';

const origin = 'https://person.example';
const today = Date.parse('2026-12-22T15:30:00Z');
const day = 86400000;
const ca = {
  country: 'CA',
  region: 'Ontario',
  city: 'Toronto',
  latitude: 43.65,
  longitude: -79.38,
  asOrganization: 'Campus',
};
const us = {
  country: 'US',
  region: 'Oregon',
  city: 'Boardman',
  latitude: 45.8,
  longitude: -119.7,
  asOrganization: 'Cloud',
};
function fixture(t) {
  const { db, DB } = database(t);
  const sites = registry([{ id: 'home', name: 'Test', origins: [origin], events: true }]);
  const send = (route, opts = {}, cf = {}, time = today) => {
    const url = new URL('https://report.example/api/sites/home/' + route);
    if (route.startsWith('report?') || route.startsWith('visits?'))
      url.searchParams.set('tz', 'America/Toronto');
    const req = new Request(url, opts);
    Object.defineProperty(req, 'cf', { value: cf });
    return handle(req, { DB }, sites, time);
  };
  const view = (ref = '', cf = ca, time = today) =>
    send('view', { method: 'POST', body: 'ref=' + ref, headers: { Origin: origin } }, cf, time);
  const read = async (query = 'days=all', now = today) => {
    const r = await send('report?' + query, {}, null, now);
    assert.equal(r.status, 200);
    return r.json();
  };
  return { db, read, view, send };
}

test('widget sends only an opted-in external web hostname and never a URL or IP', async () => {
  const source = readFileSync(new URL('../web/widget.js', import.meta.url), 'utf8');
  for (const [referrer, expected] of [
    ['https://www.google.com/search?q=private#part', 'google.com'],
    ['https://scholar.google.com:8080/path?value=secret', 'scholar.google.com'],
    ['https://person.example/path', ''],
    ['https://www.person.example/', ''],
    ['https://report.example/dashboard', ''],
    ['https://192.0.2.3:8080/person', ''],
    ['https://[2001:db8::1]/', ''],
    ['http://host.local/', ''],
    ['file:///dir/', ''],
    ['', ''],
  ]) {
    const sent = [];
    const ctx = {
      URL,
      setTimeout,
      clearTimeout,
      window: { location: new URL(origin), addEventListener() {} },
      navigator: {},
      document: {
        referrer,
        currentScript: {
          src: 'https://report.example/widget.js',
          dataset: { referrers: 'true', site: 'home' },
          after() {},
        },
        createElement: () => ({ style: {} }),
      },
      fetch: async (url, options) => sent.push(options),
    };
    runInNewContext(source, ctx);
    assert.equal(sent[0].body, 'ref=' + expected);
    assert.equal(sent[0].referrerPolicy, 'no-referrer');
    assert.equal(sent[0].credentials, 'omit');
  }
});
test('server rejects raw links, local names and address literals but still counts each view', async (t) => {
  const { view, read, db } = fixture(t);
  for (const s of [
    'http://a.net/secret',
    '192.0.2.1',
    '[::1]',
    'secret@campus.edu',
    'a.edu:80',
    'person.example',
    'a.internal',
    'a.edu?q=secret',
    'x'.repeat(500),
  ])
    await view(s);
  await view('WWW.Google.com');
  const report = await read();
  assert.equal(report.total, 10);
  assert.deepEqual(report.referrers, [{ host: 'google.com', views: 1 }]);
  const stored = db
    .prepare('select distinct referrer from visit_events')
    .all()
    .map((r) => r.referrer);
  assert.deepEqual(stored, ['', 'google.com']);
});
test('each event carries its own domain, including tied times and page boundaries', async (t) => {
  const { view, read, send } = fixture(t);
  const refs = [
    'scholar.google.com',
    'linkedin.com',
    '',
    'linkedin.com',
    ...Array(8).fill('school.edu'),
  ];
  for (const host of refs) await view(host);
  const { feed } = await read();
  const page = await (await send('visits?days=all&before=' + feed.next)).json();
  assert.deepEqual(
    [...feed.visits, ...page.visits].map((v) => v.referrer),
    refs.toReversed(),
  );
  await view('https://scholar.google.com/scholar?q=private');
  assert.equal((await read()).feed.visits[0].referrer, '');
});
test('referral labels preserve unfamiliar domains and distinguish missing data', () => {
  assert.equal(sourceLabel('scholar.google.com'), 'Google Scholar');
  assert.equal(sourceLabel('scholar.google.ca'), 'Google Scholar');
  assert.equal(sourceLabel('linkedin.com'), 'LinkedIn');
  assert.equal(sourceLabel('ca.linkedin.com'), 'LinkedIn');
  assert.equal(sourceLabel('scholar.google.com.example'), 'scholar.google.com.example');
  assert.equal(sourceLabel('notlinkedin.com'), 'notlinkedin.com');
  assert.equal(sourceLabel('university.edu'), 'university.edu');
  assert.equal(sourceKey(''), null);
  assert.equal(sourceLabel(''), '');
});
test('unattributed visits count individually across pages, trends and map without referral rows', async (t) => {
  const { view, read, send } = fixture(t);
  for (let i = 0; i < 12; i++) await view('');
  const report = await read();
  assert.equal(report.total, 12);
  assert.equal(report.detailed, 12);
  assert.equal(report.totals.today, 12);
  assert.equal(report.locations[0].views, 12);
  assert.equal(report.trend.points.at(-1).views, 12);
  assert.deepEqual(report.referrers, []);
  const next = await (await send('visits?days=all&before=' + report.feed.next)).json();
  const rows = [...report.feed.visits, ...next.visits];
  assert.equal(rows.length, 12);
  assert.ok(rows.every((row) => sourceKey(row.referrer, row.navigation) === null));
  await view('scholar.google.ca', us);
  const mixed = await read();
  assert.equal(mixed.total, 13);
  assert.deepEqual(mixed.referrers, [{ host: 'scholar.google.com', views: 1 }]);
  assert.deepEqual((await read('days=all&country=CA')).referrers, []);
  assert.equal((await read('days=all&source=scholar.google.com')).total, 1);
});
test('homepage link tags cover profiles and the CV without overriding external referrals', async (t) => {
  const { read, send } = fixture(t);
  const widget = readFileSync(new URL('../web/widget.js', import.meta.url), 'utf8');
  const cases = [
    ['?src=lab', 'ref=lab.example.edu', { sources: 'lab=lab.example.edu' }],
    ['?src=lab', 'ref='],
    ['?src=rg', 'ref=researchgate.net'],
    ['?src=or', 'ref=openreview.net'],
    ['?src=orcid', 'ref=orcid.org'],
    ['?src=orcid', 'ref=orcid.org', { referrer: 'https://orcid.org/0000-0000' }],
    ['?src=cv', 'ref=cv'],
    ['?src=cv', 'ref=cv', { referrer: origin + '/files/CV_Fan_Yang.pdf' }],
    ['?src=cv', 'ref=cv', { referrer: 'file:///private/downloads/example.pdf' }],
    ['?src=cv', 'ref=linkedin.com', { referrer: 'https://www.linkedin.com/' }],
    ['?src=cv&src=orcid', 'ref='],
    ['?src=cv', 'nav=reload', { type: 'reload' }],
    ['?src=orcid', 'nav=back_forward', { type: 'back_forward' }],
    ['?q=private&src=or&utm_source=other#section', 'ref=openreview.net'],
    ['?src=rg', 'ref=scholar.google.ca', { referrer: 'https://scholar.google.ca/' }],
    ['?src=or', 'ref=', { referrer: origin + '/internal' }],
    ['?src=rg&src=or', 'ref='],
    ['?src=other.example', 'ref='],
    ['?utm_source=rg', 'ref='],
    ['?src=or', 'ref=', { site: 'another' }],
    ['?src=rg', undefined, { referrers: 'false' }],
    ['?src=or', 'nav=reload', { type: 'reload' }],
    ['?src=rg', 'nav=back_forward', { type: 'back_forward' }],
  ];
  for (const [query, expected, options = {}] of cases) {
    const { site = 'homepage', referrers = 'true', referrer = '', type = 'navigate' } = options;
    const requests = [];
    runInNewContext(widget, {
      URL,
      setTimeout,
      clearTimeout,
      navigator: {},
      window: {
        location: new URL(origin + '/' + query),
        performance: { getEntriesByType: () => [{ type }] },
        addEventListener() {},
      },
      document: {
        referrer,
        currentScript: {
          src: 'https://report.example/widget.js',
          dataset: { site, referrers, sources: options.sources },
          after() {},
        },
        createElement: () => ({ style: {} }),
      },
      fetch: async (_, opts) => requests.push(opts.body),
    });
    assert.deepEqual(requests, [expected], query);
    await send('view', { method: 'POST', body: requests[0], headers: { Origin: origin } }, ca);
  }
  const report = await read();
  assert.equal(report.total, cases.length);
  assert.deepEqual(
    Object.fromEntries(report.referrers.map(({ host, views }) => [sourceLabel(host), views])),
    {
      ResearchGate: 1,
      OpenReview: 2,
      ORCID: 2,
      CV: 3,
      LinkedIn: 1,
      'Google Scholar': 1,
      'lab.example.edu': 1,
    },
  );
  for (const [key, count] of [
    ['openreview.net', 2],
    ['orcid.org', 2],
    ['cv', 3],
  ]) {
    const filtered = await read('days=all&source=' + key);
    assert.equal(filtered.total, count);
    assert.deepEqual(
      filtered.feed.visits.map((v) => v.referrer),
      Array(count).fill(key),
    );
  }
  assert.equal((await send('report?days=all&source=cv.pdf/path')).status, 400);
  assert.equal((await send('report?days=all&source=resume')).status, 400);
});
test('navigation timing and page cache restores override stale referrers and ignore campaign parameters', async () => {
  const widget = readFileSync(new URL('../web/widget.js', import.meta.url), 'utf8');
  for (const [type, legacy, expected] of [
    ['reload', 0, 'nav=reload'],
    ['back_forward', 0, 'nav=back_forward'],
    ['navigate', 1, 'ref=scholar.google.de'],
    [undefined, 1, 'nav=reload'],
    [undefined, 2, 'nav=back_forward'],
    [undefined, 0, 'ref=scholar.google.de'],
  ]) {
    const bodies = [];
    const win = {
      location: new URL(origin + '/?utm_source=fake'),
      performance: {
        getEntriesByType: (kind) => (kind === 'navigation' && type ? [{ type }] : []),
        navigation: { type: legacy },
      },
      addEventListener(name, cb) {
        this[name] = cb;
      },
    };
    const ctx = {
      URL,
      setTimeout,
      clearTimeout,
      window: win,
      navigator: {},
      document: {
        referrer: 'https://scholar.google.de/path?utm_source=fake',
        currentScript: {
          src: 'https://report.example/widget.js',
          dataset: { site: 'home', referrers: 'true' },
          after() {},
        },
        createElement: () => ({ style: {} }),
      },
      fetch: async (_, opts) => bodies.push(opts.body),
    };
    runInNewContext(widget, ctx);
    win.pageshow({ persisted: false });
    win.pageshow({ persisted: true });
    win.pageshow({ persisted: true });
    assert.deepEqual(bodies, [expected, 'nav=back_forward', 'nav=back_forward']);
  }
});
test('reloads, history, unmeasured events and archives count separately, outside all source filters', async (t) => {
  const { db, send, read, view } = fixture(t);
  const post = (body) => send('view', { method: 'POST', body, headers: { Origin: origin } }, ca);
  db.prepare('INSERT INTO daily_views(site_id,day,location,views) VALUES (?,?,?,?)').run(
    'home',
    '2026-12-22',
    JSON.stringify(locate(ca)),
    4,
  );
  await post();
  await view('linkedin.com');
  await view('');
  for (const body of [
    'nav=reload',
    'nav=reload',
    'nav=back_forward',
    'nav=back_forward',
    'nav=reload&ref=linkedin.com',
    'nav=bogus',
  ])
    await post(body);
  const all = await read();
  assert.equal(all.total, 13);
  assert.equal(all.detailed, 9);
  assert.equal(all.locations[0].views, 13);
  assert.equal(all.trend.points.at(-1).views, 9);
  assert.deepEqual(
    all.feed.visits.map((v) => v.navigation),
    [
      'unrecorded',
      'unrecorded',
      'back_forward',
      'back_forward',
      'reload',
      'reload',
      'navigate',
      'navigate',
      'unrecorded',
    ],
  );
  assert.deepEqual(all.referrers, [{ host: 'linkedin.com', views: 1 }]);
  const q = 'days=all&country=CA&source=';
  const direct = await read(q);
  assert.equal(direct.total, 1);
  assert.deepEqual(direct.referrers, []);
  assert.equal(direct.totals.today, 1);
  assert.equal(direct.feed.visits[0].navigation, 'navigate');
  assert.equal((await (await send('visits?' + q)).json()).visits.length, 1);
  assert.equal((await send('report?days=all&source=reload')).status, 400);
  assert.equal((await send('report?days=all&source=back_forward')).status, 400);
});
test('provider domains group and filter consistently across locations, hours and pages without guessing', async (t) => {
  const { view, read, send } = fixture(t);
  for (const [host, label] of [
    ['scholar.google.co.jp', 'Google Scholar'],
    ['google.co.jp', 'Google'],
    ['openreview.net', 'OpenReview'],
    ['arxiv.org', 'arXiv'],
    ['ieeexplore.ieee.org', 'IEEE Xplore'],
    ['semanticscholar.org', 'Semantic Scholar'],
    ['pubmed.ncbi.nlm.nih.gov', 'PubMed'],
    ['cn.bing.com', 'Bing'],
    ['t.co', 'X'],
    ['lnkd.in', 'LinkedIn'],
    ['l.facebook.com', 'Facebook'],
    ['foo.github.io', 'foo.github.io'],
    ['scholar.google.foo', 'scholar.google.foo'],
    ['foo.linkedin.com.example', 'foo.linkedin.com.example'],
    ['notarxiv.org', 'notarxiv.org'],
  ])
    assert.equal(sourceLabel(host), label);
  for (const host of ['linkedin.com', 'ca.linkedin.com', 'lnkd.in', 'news.uk.linkedin.com']) {
    for (let i = 0; i < 3; i++) await view(host);
  }
  await view('scholar.google.com');
  await view('scholar.google.de');
  await view('google.de');
  await view('mail.google.com');
  await view('notlinkedin.com');
  await view('linkedin.com.example');
  await view('linkedin.com', us);
  const all = await read();
  assert.equal(all.referrers[0].views, 13);
  assert.equal(all.referrers[1].views, 2);
  for (const { host, views } of all.referrers)
    assert.equal((await read('days=all&source=' + host)).total, views);
  assert.equal((await read('days=all&source=google.com')).total, 1);
  assert.equal((await read('days=all&source=scholar.google.de')).total, 2);
  const q =
    'days=all&source=linkedin.com&country=CA&from=2026-12-22&to=2026-12-22&hour=' +
    Math.floor(today / 3600000);
  const r = await read(q);
  assert.equal(r.total, 12);
  assert.deepEqual(r.referrers, [{ host: 'linkedin.com', views: 12 }]);
  const more = await (await send('visits?' + q + '&before=' + r.feed.next)).json();
  const rows = [...r.feed.visits, ...more.visits];
  assert.equal(rows.length, 12);
  assert.equal(new Set(rows.map((v) => v.referrer)).size, 4);
  assert.ok(rows.every((v) => sourceKey(v.referrer, v.navigation) === 'linkedin.com'));
});
test('combined filters govern all sections, fixed ranges and every page of visits', async (t) => {
  const { view, read, send } = fixture(t);
  for (let i = 0; i < 12; i++) await view('scholar.google.com', ca, today - i * 60000);
  await view('other.org', ca);
  await view('scholar.google.com', us);
  await view('scholar.google.com', { ...ca, city: 'Ottawa' });
  await view('scholar.google.com', ca, today - 8 * day);
  const q = 'days=7&country=CA&region=Ontario&city=Toronto&source=scholar.google.com';
  const report = await read(q);
  assert.deepEqual(report.totals, { today: 12, yesterday: 0, last7: 12, last30: 13, last90: 13 });
  assert.equal(report.total, 12);
  assert.equal(report.locations.length, 1);
  assert.equal(report.locations[0].views, 12);
  assert.equal(report.locations[0].latest, true);
  assert.equal(report.trend.points.at(-1).views, 12);
  assert.deepEqual(report.referrers, [{ host: 'scholar.google.com', views: 12 }]);
  assert.equal(report.feed.visits.length, 10);
  assert.ok(report.feed.visits.every((v) => v.network === 'Campus' && v.city === 'Toronto'));
  const more = await (await send('visits?' + q + '&before=' + report.feed.next)).json();
  assert.equal(more.visits.length, 2);
  assert.ok([...report.feed.visits, ...more.visits].every((v) => v.referrer === 'scholar.google.com'));
  assert.equal(more.next, null);
  assert.equal((await read('country=CA&days=all')).total, 15);
  assert.equal((await read('source=other.org')).total, 1);
  assert.equal((await send('report?source=https://site.org/path')).status, 400);
});
test('Toronto calendar windows cross midnight and preserve the dated legacy counts once', async (t) => {
  const { db, view, read } = fixture(t);
  const start = Date.parse('2026-12-22T05:00:00Z');
  db.prepare('INSERT INTO daily_views(site_id,day,location,views) VALUES (?,?,?,?)').run(
    'home',
    '2026-12-22',
    JSON.stringify(locate(ca)),
    4,
  );
  for (const delta of [0, -1, -6 * day, -6 * day - 1, -29 * day, -29 * day - 1])
    await view('school.edu', ca, start + delta);
  const r = await read('days=1');
  assert.deepEqual(r.totals, { today: 5, yesterday: 1, last7: 7, last30: 9, last90: 10 });
  assert.equal(r.total, 5);
  assert.equal(r.feed.visits.length, 1);
  assert.equal(r.trend.unit, 'Hourly');
  assert.equal(r.trend.points[0].legacy, true);
  assert.equal(r.trend.points[0].views, 4);
  assert.equal(r.trend.points[1].views, 1);
  assert.equal((await read('days=all')).total, 10);
  assert.equal((await read('days=all&source=')).total, 0);
  assert.deepEqual((await read('days=all')).referrers, [{ host: 'school.edu', views: 6 }]);
  assert.equal((await read('days=all&source=school.edu')).total, 6);
  assert.equal((await read('days=30')).total, 9);
});
test('Toronto clock follows daylight saving changes with skipped and repeated hours', () => {
  for (const [date, next, count] of [
    ['2026-03-08', '2026-03-09', 23],
    ['2026-11-01', '2026-11-02', 25],
  ]) {
    assert.equal(localTime(midnight(date)).hour, 0);
    assert.equal(localTime(midnight(date)).day, date);
    assert.equal(midnight(next) - midnight(date), count * 3600000);
    const points = trend([{ day: date, views: 0 }], new Map(), midnight(next) - 1, '1').points;
    assert.equal(points.length, count);
    assert.equal(new Set(points.map((p) => p.label)).size, count);
  }
});
test('adaptive week and month grouping conserves totals including partial intervals', () => {
  for (const [n, unit] of [
    [35, 'Daily'],
    [110, 'Weekly'],
    [395, 'Monthly'],
  ]) {
    const r = trend(
      daysEndingAt(today, n).map((day) => ({ day, views: 1 })),
      new Map(),
      today,
      'all',
    );
    assert.equal(r.unit, unit);
    assert.equal(
      r.points.reduce((sum, row) => sum + row.views, 0),
      n,
    );
  }
});
test('All time advances at Toronto midnight and regroups even without new visits', async (t) => {
  const { view, read } = fixture(t);
  await view();
  const start = localTime(today).day;
  let report = await read('days=all', midnight(shift(start, 1)) - 1);
  assert.equal(report.trend.unit, 'Hourly');
  for (const [span, unit] of [
    [2, 'Daily'],
    [90, 'Daily'],
    [91, 'Weekly'],
    [365, 'Weekly'],
    [366, 'Monthly'],
  ]) {
    const end = shift(start, span - 1);
    report = await read('days=all&since=' + report.version, midnight(end));
    assert.equal(report.trend.start, start);
    assert.equal(report.trend.end, end);
    assert.equal(report.trend.unit, unit);
    assert.equal(report.trend.points.at(-1).end, end);
    assert.equal(report.trend.points.at(-1).views, 0);
    assert.equal(report.total, 1);
  }
});
test('unchanged polling skips a full report until another visit or hour', async (t) => {
  const { view, read } = fixture(t);
  await view('');
  const r = await read();
  const q = 'days=all&since=' + r.version;
  assert.equal((await read(q)).unchanged, true);
  assert.equal((await read(q, today + 3600000)).total, 1);
  await view('');
  assert.equal((await read(q)).total, 2);
});
test('footer uses Toronto dates and 24-hour time across New Year and both daylight saving changes', () => {
  setReportZone('America/Toronto');
  for (const [utc, expected] of [
    ['2026-01-01T04:59Z', 'Dec 31, 2025 · 23:59 EST'],
    ['2026-01-01T05:00Z', 'Jan 1, 2026 · 00:00 EST'],
    ['2026-03-08T06:59Z', 'Mar 8, 2026 · 01:59 EST'],
    ['2026-03-08T07:00Z', 'Mar 8, 2026 · 03:00 EDT'],
    ['2026-07-15T03:59Z', 'Jul 14, 2026 · 23:59 EDT'],
    ['2026-07-15T04:00Z', 'Jul 15, 2026 · 00:00 EDT'],
    ['2026-11-01T05:30Z', 'Nov 1, 2026 · 01:30 EDT'],
    ['2026-11-01T06:30Z', 'Nov 1, 2026 · 01:30 EST'],
  ]) {
    assert.equal(fullDate(Date.parse(utc)), expected);
    assert.equal(updatedLabel(Date.parse(utc)), 'Updated ' + expected);
  }
});

test('trend hours and filter chips use 24-hour Toronto time and disambiguate repeated hours', () => {
  setReportZone('America/Toronto');
  for (const [utc, compact, zoned] of [
    ['2026-01-01T05:00Z', '00:00', '00:00 EST'],
    ['2026-07-15T13:00Z', '09:00', '09:00 EDT'],
    ['2026-07-15T21:00Z', '17:00', '17:00 EDT'],
    ['2026-11-01T05:00Z', '01:00 EDT', '01:00 EDT'],
    ['2026-11-01T06:00Z', '01:00 EST', '01:00 EST'],
  ]) {
    const hour = Date.parse(utc) / 3600000;
    assert.equal(hourLabel(hour, true), compact);
    assert.equal(hourLabel(hour), zoned);
  }
});

test('polling runs at 60s while visible, pauses in background and refreshes on return', () => {
  let ticks = 0,
    listener,
    fire;
  const doc = {
    hidden: false,
    addEventListener: (key, fn) => {
      assert.equal(key, 'visibilitychange');
      listener = fn;
    },
  };
  const timers = {
    clearInterval: () => {
      fire = null;
    },
    setInterval(fn, delay) {
      assert.equal(delay, 60000);
      fire = fn;
    },
  };
  autoRefresh(() => ticks++, doc, timers);
  fire();
  assert.equal(ticks, 1);
  doc.hidden = true;
  listener();
  assert.equal(fire, null);
  doc.hidden = false;
  listener();
  assert.equal(ticks, 2);
  fire();
  assert.equal(ticks, 3);
});

test('select a day then hour across map, feed, sources and pagination without shifting fixed totals', async (t) => {
  const { view, read, send } = fixture(t);
  const date = '2026-12-21';
  const start = midnight(date) + 9 * 3600000;
  await view('other.org', us, start - 1);
  for (let i = 0; i < 12; i++) await view('scholar.google.com', ca, start + i * 60000);
  await view('linkedin.com', us, start + 3599999);
  await view('other.org', ca, start + 3600000);
  await view('other.org', ca, today);
  const base = await read('days=7');
  const q = 'days=7&from=' + date + '&to=' + date;
  const dayReport = await read(q);
  assert.equal(dayReport.total, 15);
  assert.equal(dayReport.trend.unit, 'Hourly');
  assert.equal(dayReport.trend.points.length, 24);
  assert.equal(dayReport.trend.points[9].views, 13);
  assert.deepEqual(dayReport.totals, base.totals);
  const hourQuery = q + '&hour=' + start / 3600000;
  const hourReport = await read(hourQuery);
  assert.deepEqual(hourReport.trend, dayReport.trend);
  assert.deepEqual(hourReport.totals, base.totals);
  assert.equal(hourReport.total, 13);
  assert.equal(hourReport.locations.length, 2);
  assert.ok(hourReport.locations.find((p) => p.latest).country === 'US');
  assert.deepEqual(hourReport.referrers, [
    { host: 'scholar.google.com', views: 12 },
    { host: 'linkedin.com', views: 1 },
  ]);
  const fused = hourQuery + '&country=CA&city=Toronto&region=Ontario&source=scholar.google.com';
  const canada = await read(fused);
  assert.equal(canada.total, 12);
  assert.equal(canada.locations[0].views, 12);
  const more = await (await send('visits?' + fused + '&before=' + canada.feed.next)).json();
  assert.equal(more.visits.length, 2);
  assert.equal(more.next, null);
  assert.ok(
    [...canada.feed.visits, ...more.visits].every(
      (v) => v.at >= start && v.at < start + 3600000 && v.referrer === 'scholar.google.com',
    ),
  );
  const empty = await read(q + '&hour=' + (start / 3600000 - 2));
  assert.equal(empty.total, 0);
  assert.equal(empty.feed.visits.length, 0);
  assert.deepEqual(empty.locations, []);
  assert.deepEqual(empty.trend, dayReport.trend);
});
test('date drill-down follows Toronto DST and can separate the two autumn 1 am bars', async (t) => {
  const { view, read } = fixture(t);
  const first = Date.parse('2026-11-01T05:00:00Z');
  await view('one.example', ca, first);
  await view('two.example', us, first + 3600000);
  const q = 'days=all&from=2026-11-01&to=2026-11-01';
  const a = await read(q);
  assert.equal(a.trend.points.length, 25);
  for (const i of [1, 2]) {
    const r = await read(q + '&hour=' + a.trend.points[i].hour);
    assert.equal(r.total, 1);
    assert.equal(r.feed.visits[0].country, i === 1 ? 'CA' : 'US');
  }
  const spring = await read('days=all&from=2026-03-08&to=2026-03-08');
  assert.equal(spring.trend.points.length, 23);
});
test('all-time month opens daily bars, old counts never enter a precise hour', async (t) => {
  const { view, read, db } = fixture(t);
  const d = '2025-01-20';
  db.prepare('INSERT INTO daily_views(site_id,day,location,views) VALUES (?,?,?,?)').run(
    'home',
    d,
    JSON.stringify(locate(ca)),
    4,
  );
  await view('one.example', us, midnight(d));
  await view('two.example', us, midnight('2025-02-01'));
  await view('recent.example', ca, today);
  const months = await read();
  assert.equal(months.trend.unit, 'Monthly');
  const { start, end } = months.trend.points[0];
  const sub = await read('days=all&from=' + start + '&to=' + end);
  assert.equal(sub.total, 5);
  assert.equal(sub.totals.last30, 1);
  assert.equal(sub.trend.unit, 'Daily');
  assert.equal(sub.trend.points.at(-1).end, '2025-01-31');
  const q = 'days=all&from=' + d + '&to=' + d;
  assert.equal((await read(q)).trend.points[0].legacy, true);
  const selected = await read(q + '&hour=' + midnight(d) / 3600000);
  assert.equal(selected.total, 1);
  assert.equal(selected.detailed, 1);
  assert.equal(selected.referrers.length, 1);
});
test('invalid dates and mismatched hours are rejected on both endpoints, stale intervals can reset', async (t) => {
  const { send } = fixture(t);
  for (const path of ['report?', 'visits?']) {
    for (const bad of [
      'from=2026-12-22',
      'hour=1',
      'from=2026-12-21&to=2026-12-20',
      'from=2026-02-30&to=2026-03-03',
      'from=2026-12-22&to=2026-12-22&hour=123',
      'from=2026-10-01&to=2026-12-22',
      'from=2026-12-23&to=2026-12-23',
    ])
      assert.equal((await send(path + 'days=all&' + bad)).status, 400);
    assert.equal((await send(path + 'days=1&from=2026-12-21&to=2026-12-21')).status, 409);
  }
});
