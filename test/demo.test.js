import test from 'node:test';
import assert from 'node:assert/strict';
import { publicPins } from '../src/overview.js';
import { example, instant } from '../demo/visits.js';
import { visitCenter } from '../stage/visit-map.js';

test('demo periods and rankings match the fixed public and admin previews', () => {
  for (const [days, count] of [
    ['all', 1639],
    ['1', 48],
    ['7', 269],
    ['30', 970],
    ['90', 1639],
  ]) {
    const map = example('overview?days=' + days + '&tz=Asia/Tokyo');
    const admin = example('report?days=' + days + '&tz=Europe/Paris');
    assert.equal(map.total, count);
    assert.equal(admin.total, count);
    assert.equal(admin.lifetime, 1639);
    assert.equal(map.lifetime, admin.lifetime);
    assert.deepEqual(map.locations, publicPins(admin.locations));
    assert.deepEqual(map.totals, admin.totals);
    assert.equal(map.trend.end, '2026-12-23');
    assert.deepEqual(map.trend, admin.trend);
    assert.equal(map.feed, undefined);
    assert.ok(map.locations.every((pin) => !pin.last && !pin.latest));
  }
  const report = example('report?days=all');
  assert.equal(report.referrers[0].views, 308);
  assert.equal(report.feed.visits[0].at, instant - 60000);
  assert.deepEqual(
    report.feed.visits.slice(0, 5).map((v) => v.city),
    ['Toronto', 'San Francisco', 'Tokyo', 'Singapore', 'London'],
  );
});

test('the simulated admin feed includes named bots and a generic bot on page one', () => {
  for (const days of ['all', '1']) {
    const { feed } = example('report?days=' + days);
    const bots = feed.visits.filter((v) => v.agent);
    assert.deepEqual(
      bots.map((v) => v.agent),
      ['ChatGPT', 'Bot', 'Googlebot'],
    );
    assert.ok(bots.every((v) => !v.referrer));
    assert.equal(feed.visits[0].os, 'macOS');
    assert.equal(feed.visits[2].device, 'Mobile');
    assert.doesNotMatch(JSON.stringify(example('overview?days=' + days)), /agent|ChatGPT|Bot/);
  }
});

test('Today covers midnight through 16:41 Toronto time with consistent hourly filters', () => {
  const today = example('report?days=1');
  assert.equal(instant, Date.parse('2026-12-23T16:41:00-05:00'));
  assert.equal(today.trend.unit, 'Hourly');
  assert.equal(today.trend.points.length, 17);
  assert.equal(today.trend.points.at(-1).label, '4 pm EST');
  assert.equal(
    today.trend.points.reduce((sum, point) => sum + point.views, 0),
    today.total,
  );
  for (const [index, point] of today.trend.points.entries()) {
    assert.equal(point.hour, Math.floor(instant / 3600000) - 16 + index);
    assert.ok(point.views > 0);
    const drill = example('report?days=1&from=2026-12-23&to=2026-12-23&hour=' + point.hour);
    assert.equal(drill.total, point.views);
    assert.equal(drill.feed.visits.length, point.views);
    assert.ok(
      drill.feed.visits.every((v) => v.at <= instant && Math.floor(v.at / 3600000) === point.hour),
    );
  }
});

test('the demo opens simulated IP coordinates in the same order as the live Leaflet map', () => {
  const { visits } = example('report?days=all').feed;
  assert.deepEqual(visitCenter(visits[0].ipPoint), [43.7, -79.4]);
  assert.deepEqual(visitCenter(visits[2].ipPoint), [35.7, 139.7]);
  assert.ok(visits.every((visit) => visitCenter(visit.ipPoint)));
});

test('the demo loads 20 visits at a time, including in filtered results', () => {
  for (const query of ['days=all', 'days=all&country=CA', 'days=1']) {
    const { total, feed } = example('report?' + query);
    let page = feed;
    let remaining = total;
    let previous = Infinity;
    while (remaining > 0) {
      assert.equal(page.visits.length, Math.min(20, remaining));
      for (const visit of page.visits) {
        assert.ok(visit.at < previous);
        previous = visit.at;
      }
      remaining -= page.visits.length;
      if (!remaining) break;
      assert.ok(page.next);
      page = example('visits?' + query + '&before=' + page.next);
    }
    assert.equal(page.next, null);
  }
});

test('sample records use documentation addresses and support paging and filtering', () => {
  const report = example('report?days=all&country=CA');
  assert.equal(report.total, 334);
  const next = example('visits?days=all&country=CA&before=' + report.feed.next);
  assert.ok(next.visits[0].at < report.feed.visits.at(-1).at);
  for (const row of [...report.feed.visits, ...next.visits]) {
    assert.equal(row.country, 'CA');
    assert.match(row.ip, /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
  }
  const source = example('report?days=all&country=CA&source=scholar.google.com');
  assert.ok(source.total > 0 && source.total < report.total);
  assert.ok(
    source.feed.visits.every((row) => row.country === 'CA' && row.referrer === 'scholar.google.com'),
  );
});
