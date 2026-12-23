import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from '../test-support/database.js';
import { identity, origin } from '../test-support/access.js';
import { countView } from '../src/analytics.js';
import { createStage } from '../src/stage.js';
import { localZone, viewerZone } from '../src/time-zones.js';
import { calendarFor } from '../src/calendar.js';
import { hourLabel, setReportZone, updatedLabel } from '../stage/refresh.js';

const winter = Date.parse('2026-01-15T14:00Z'),
  summer = Date.parse('2026-07-15T14:00Z');

test('the form only requests the URL, email and password', () => {
  const read = (name) => readFileSync(new URL('../stage/' + name, import.meta.url), 'utf8');
  const form = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8');
  assert.deepEqual(form.trim().split(/\r?\n/), ['WEBSITE_URL=', 'ADMIN_EMAIL=', 'ADMIN_PASSWORD=']);
  assert.doesNotMatch(
    read('setup.html'),
    /<select|Time zone|IP addresses|Your password stays|id="storage"/i,
  );
});

test('viewer regions are resolved per request and fall back to UTC', () => {
  assert.equal(localZone(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const zone = (tz) => viewerZone(new URLSearchParams({ tz }));
  assert.equal(viewerZone(new URLSearchParams()), 'UTC');
  assert.equal(zone('Unknown/Zone'), 'UTC');
  assert.equal(zone('Pacific/Chatham'), 'Pacific/Chatham');
  assert.equal(zone('America/Toronto'), 'America/Toronto');
  assert.equal(zone('Etc/GMT+5'), 'Etc/GMT+5');
  assert.equal(zone('x'.repeat(81)), null);
  assert.equal(viewerZone(new URLSearchParams('tz=UTC&tz=Europe/Paris')), null);
});

test('simultaneous browsers share timestamps and totals but have independent days, hours and pages', async (t) => {
  const { DB, db } = database(t);
  const now = Date.parse('2026-12-23T16:00Z');
  t.mock.method(Date, 'now', () => now);
  const env = { DB, HOMEPAGE_ORIGIN: 'https://research.example.edu' };
  const stage = createStage({});
  const owner = await identity(t, env);
  const read = async (path, tz, days = '1', detail = '') => {
    const privatePage = path === 'visits' || path === 'report';
    const url =
      origin +
      '/api/' +
      (privatePage ? 'owner/' : '') +
      'sites/homepage/' +
      path +
      '?' +
      new URLSearchParams({ days, tz }) +
      detail;
    const response = await stage.fetch(privatePage ? owner.request(url) : new Request(url), env);
    assert.equal(response.status, 200, url);
    return response.json();
  };
  const site = { id: 'homepage', events: true };
  const geo = { country: 'CA', city: 'Toronto', latitude: 43.65, longitude: -79.38 };
  // 00:30 in Toronto is still yesterday in Los Angeles.
  for (let i = 0; i < 21; i++) await countView(DB, site, Date.parse('2026-12-23T05:30Z'), geo);
  await countView(DB, site, Date.parse('2026-12-23T09:00Z'), geo);
  const snapshot = () => db.prepare('SELECT * FROM visit_events ORDER BY id').all();
  const initial = snapshot();
  const east = 'America/Toronto',
    west = 'America/Los_Angeles';
  const [toronto, la] = await Promise.all([read('report', east), read('report', west)]);
  assert.equal(toronto.totals.today, 22);
  assert.equal(la.totals.today, 1);
  assert.equal(la.totals.yesterday, 21);
  assert.notEqual(toronto.version, la.version);
  assert.equal(
    (await read('report', west, '1', '&since=' + encodeURIComponent(toronto.version))).total,
    1,
  );
  assert.equal(
    (await read('report', west, '1', '&since=' + encodeURIComponent(la.version))).unchanged,
    true,
  );
  for (const report of [toronto, la]) {
    const tz = report.timeZone;
    assert.equal(report.lifetime, 22);
    const overview = await read('overview', tz);
    assert.deepEqual(overview.trend, report.trend);
    assert.equal(overview.total, report.total);
    assert.equal((await read('summary', tz)).total, report.total);
    assert.equal((await read('overview', tz, 'all')).total, 22);
    assert.equal((await read('summary', tz, 'all')).total, 22);
    assert.equal((await read('visits', tz)).visits.length, Math.min(20, report.total));
  }
  const hour = '&from=2026-12-23&to=2026-12-23&hour=' + toronto.trend.points[0].hour;
  const selected = await read('report', east, '1', hour);
  assert.equal(selected.total, 21);
  const page = await read('visits', east, '1', hour + '&before=' + selected.feed.next);
  assert.equal(page.visits.length, 1);
  assert.deepEqual(snapshot(), initial);
});

test('Toronto spring and fall have 23 and 25 hours, fixed UTC offsets always have 24', () => {
  const region = calendarFor('America/Toronto');
  const fixed = calendarFor('-05:00');
  const dayHours = (cal, day, next) => (cal.midnight(next) - cal.midnight(day)) / 3600000;
  assert.equal(dayHours(region, '2026-03-08', '2026-03-09'), 23);
  assert.equal(dayHours(region, '2026-11-01', '2026-11-02'), 25);
  assert.equal(dayHours(fixed, '2026-03-08', '2026-03-09'), 24);
  assert.equal(dayHours(fixed, '2026-11-01', '2026-11-02'), 24);
  assert.equal(region.localTime(winter).hour, 9);
  assert.equal(region.localTime(summer).hour, 10);
  assert.equal(fixed.localTime(summer).hour, 9);
  setReportZone('America/Toronto');
  assert.match(updatedLabel(winter), /EST/);
  assert.match(updatedLabel(summer), /EDT/);
  const hour = Date.parse('2026-11-01T05:00Z') / 3600000;
  assert.notEqual(hourLabel(hour, true), hourLabel(hour + 1, true));
});
