import { windows } from './calendar.js';
import { summarizeDashboard } from './dashboard.js';

// Query only anonymous counts. No referrers, owner records or last-seen timestamps.
export async function overview(db, site, period, now = Date.now(), timeZone, counters = true) {
  const range = windows(now, period, undefined, timeZone);
  const {
    start,
    end,
    since,
    until,
    scan,
    scanSince,
    calendar: { step },
  } = range;
  const queries = [
    db
      .prepare(
        `SELECT occurred_at / ${step} AS hour, location, COUNT(*) AS views
      FROM visit_events WHERE site_id = ? AND occurred_at >= ? AND occurred_at < ?
      GROUP BY hour, location`,
      )
      .bind(site.id, counters ? scanSince : since, until),
    db
      .prepare(
        `SELECT day, location, views - detailed_views AS views
      FROM daily_views WHERE site_id = ? AND day BETWEEN ? AND ? AND views > detailed_views`,
      )
      .bind(site.id, counters ? scan : start, end),
  ];
  if (counters && start) {
    queries.push(
      db
        .prepare('SELECT COALESCE(SUM(views), 0) AS views FROM daily_views WHERE site_id = ?')
        .bind(site.id),
    );
  }
  const [events, legacy, all] = await db.batch(queries);
  const stats = summarizeDashboard(now, range, events.results, legacy.results);
  if (!counters)
    return {
      site: { id: site.id, name: site.name },
      total: stats.total,
      locations: publicPins(stats.locations),
    };
  return publicOverview(site, timeZone, stats, all?.results[0].views ?? stats.total);
}

export function publicOverview(site, timeZone, { total, totals, locations, trend }, lifetime) {
  return {
    ...(timeZone && { timeZone }),
    site: { id: site.id, name: site.name },
    total,
    lifetime,
    totals,
    locations: publicPins(locations),
    trend,
  };
}

export function publicPins(locations) {
  return locations
    .filter((p) => p.point)
    .map(({ country, region, city, point, views }) => ({ country, region, city, point, views }));
}
