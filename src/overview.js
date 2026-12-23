import { daysEndingAt, summarize } from './analytics.js';
import { windows } from './calendar.js';

// Keep the public projection independent of the private feed. Only the selected
// period changes the map. The chart never exposes an hour/location breakdown.
export async function overview(db, site, period, now = Date.now(), timeZone) {
  const {
    start,
    end,
    since,
    until,
    calendar: { trend, bucket, step },
  } = windows(now, period, undefined, timeZone);
  const queries = [
    db
      .prepare(
        `SELECT occurred_at / ${step} AS hour, location, COUNT(*) AS views
      FROM visit_events WHERE site_id = ? AND occurred_at >= ? AND occurred_at < ?
      GROUP BY hour, location`,
      )
      .bind(site.id, since, until),
    db
      .prepare(
        `SELECT day, location, views - detailed_views AS views
      FROM daily_views WHERE site_id = ? AND day BETWEEN ? AND ? AND views > detailed_views`,
      )
      .bind(site.id, start, end),
  ];
  const [events, legacy] = await db.batch(queries);
  const hours = new Map(),
    days = new Map(),
    places = new Map(),
    dates = new Map();
  let first = start || end;
  const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n);
  function include(day, location, n) {
    if (day < first) first = day;
    add(days, day, n);
    add(places, location, n);
  }
  for (const { hour, location, views } of events.results) {
    if (!dates.has(hour)) dates.set(hour, bucket(hour));
    const slot = dates.get(hour);
    if (slot.day === end) add(hours, slot.hour * 3600000, views);
    include(slot.day, location, views);
  }
  for (const { day, location, views } of legacy.results) include(day, location, views);
  const length = 1 + Math.round((Date.parse(end) - Date.parse(first)) / 86400000);
  const { total, daily, locations } = summarize(
    daysEndingAt(Date.parse(end), length),
    [...days].map(([day, views]) => ({ day, views })),
    [...places].map(([location, views]) => ({ location, views })).sort((a, b) => b.views - a.views),
  );
  return {
    ...(timeZone && { timeZone }),
    site: { id: site.id, name: site.name },
    total,
    locations: publicPins(locations),
    trend: { ...trend(daily, hours, now, period), start: first, end, today: end },
  };
}

export function publicPins(locations) {
  return locations
    .filter((p) => p.point)
    .map(({ country, region, city, point, views }) => ({ country, region, city, point, views }));
}
