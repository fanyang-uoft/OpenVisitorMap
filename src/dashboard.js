import { summarize, restrict, visitPage, visitQuery, daysEndingAt } from './analytics.js';
import { shift } from './calendar.js';
import { sourceKey } from './sources.js';

const HOUR = 3600000;

export async function dashboard(db, siteId, now, range, filter, since, owner = false) {
  const { midnight, bucket, step, zone } = range.calendar;
  const clockSlot = bucket(Math.floor(now / step)).hour * HOUR;
  const version = (rows) => [zone, clockSlot, rows[0]?.id || 0].join('-');
  // An unchanged report costs one indexed lookup, even on an all-time dashboard.
  const newest = db
    .prepare('SELECT id FROM visit_events WHERE site_id=? ORDER BY occurred_at DESC,id DESC LIMIT 1')
    .bind(siteId);
  if (since && since === version((await newest.all()).results)) return { unchanged: true };
  const where = ['site_id = ?', 'occurred_at >= ?'];
  const values = [siteId, range.scanSince];
  // A historical selection still needs the five current calendar totals.
  // Skip the intervening months in the hourly grouping.
  if (range.end < range.last90) {
    where.push('(occurred_at < ? OR occurred_at >= ?)');
    values.push(midnight(shift(range.end, 1)), midnight(range.last90));
  }
  restrict(filter, where, values);
  const counts = db
    .prepare(
      `
    SELECT occurred_at / ${step} AS hour, location, referrer, navigation, COUNT(*) AS views, MAX(occurred_at) AS last_seen
    FROM visit_events WHERE ${where.join(' AND ')} GROUP BY hour,location,referrer,navigation
  `,
    )
    .bind(...values);
  const queries = [counts, visitQuery(db, siteId, range, filter, owner), newest];
  // Only pre-event views need the old table. No source or time can be recovered for them.
  if (filter.source === null) {
    const legacyWhere = ['site_id = ?', 'day >= ?', 'views > detailed_views'];
    const legacyArgs = [siteId, range.scan];
    if (range.end < range.last90) {
      legacyWhere.push('(day <= ? OR day >= ?)');
      legacyArgs.push(range.end, range.last90);
    }
    restrict({ ...filter, source: null }, legacyWhere, legacyArgs);
    queries.push(
      db
        .prepare(
          'SELECT day,location,views-detailed_views AS views FROM daily_views WHERE ' +
            legacyWhere.join(' AND '),
        )
        .bind(...legacyArgs),
    );
  }
  // Daily counters already include every event plus legacy totals. Reuse the
  // report total on the unfiltered All time view instead of scanning twice.
  const separateTotal = owner && (range.start !== '' || filter.country || filter.source !== null);
  if (separateTotal) {
    queries.push(
      db
        .prepare('SELECT COALESCE(SUM(views), 0) AS views FROM daily_views WHERE site_id = ?')
        .bind(siteId),
    );
  }
  const results = await db.batch(queries);
  const lifetime = separateTotal ? results.pop().results[0].views : null;
  const [events, feed, current, archive] = results;
  const stats = summarizeDashboard(
    now,
    range,
    events.results,
    archive?.results,
    feed.results[0]?.location,
  );
  return {
    ...stats,
    ...(owner && { lifetime: lifetime ?? stats.total }),
    feed: visitPage(feed.results, owner),
    version: version(current.results),
  };
}

// Both the D1 dashboard and the static example use these calendar and ranking rules.
export function summarizeDashboard(now, range, events, archive = [], latestGeo) {
  const { trend, bucket } = range.calendar;
  const days = new Map(),
    locations = new Map(),
    sources = new Map(),
    hours = new Map(),
    dates = new Map();
  const totals = { today: 0, yesterday: 0, last7: 0, last30: 0, last90: 0 };
  let first = range.start || range.end;
  const add = (map, key, count) => map.set(key, (map.get(key) || 0) + count);
  function include({ location, views, last_seen, referrer, navigation, day, hour }) {
    if (!day) {
      if (!dates.has(hour)) dates.set(hour, bucket(hour));
      ({ day, hour } = dates.get(hour));
    }
    if (day === range.today) totals.today += views;
    if (day === range.yesterday) totals.yesterday += views;
    if (day >= range.last7) totals.last7 += views;
    if (day >= range.last30) totals.last30 += views;
    if (day >= range.last90) totals.last90 += views;
    if (day < range.start || day > range.end) return;
    if (day < first) first = day;
    add(days, day, views);
    // Preserve the full day for context when one hour filters the map, rankings and feed.
    if (day === range.end && hour != null) add(hours, hour * HOUR, views);
    if (range.hour !== null && hour !== range.hour) return;
    const key = hour == null ? null : sourceKey(referrer, navigation);
    if (key !== null) add(sources, key, views);
    const row = locations.get(location) || { location, views: 0, last_seen: 0, recorded: 0 };
    row.views += views;
    if (last_seen) {
      row.recorded += views;
      row.last_seen = Math.max(row.last_seen, last_seen);
    }
    locations.set(location, row);
  }
  for (const row of events) include(row);
  for (const row of archive) include(row);
  const length = 1 + Math.round((Date.parse(range.end) - Date.parse(first)) / 86400000);
  const summary = summarize(
    daysEndingAt(Date.parse(range.end), length),
    [...days].map(([day, views]) => ({ day, views })),
    [...locations.values()].sort((a, b) => b.views - a.views),
    latestGeo,
  );
  const { daily, ...stats } = summary;
  return {
    ...stats,
    totals,
    trend: {
      ...trend(daily, hours, now, range.chartPeriod),
      start: first,
      end: range.end,
      today: range.today,
    },
    referrers: [...sources]
      .map(([host, views]) => ({ host, views }))
      .sort((a, b) => b.views - a.views || a.host.localeCompare(b.host)),
  };
}
