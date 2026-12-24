import { validSource } from './referrers.js';
import { restrictSource, sourceKey } from './sources.js';
const DAY = 86400000;
export const dateKey = (time) => new Date(time).toISOString().slice(0, 10);

export function daysEndingAt(now, length) {
  return Array.from({ length }, (_, index) => dateKey(now - (length - index - 1) * DAY));
}

function label(value) {
  return typeof value === 'string' ? value.trim().slice(0, 100) : '';
}

function coordinate(value, limit) {
  if (typeof value !== 'number' && !label(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

// Reject hostnames, lists, ports and malformed addresses. The only input is
// Cloudflare's connecting IP, never X-Forwarded-For or the widget payload.
function address(value) {
  if (!value || value.length > 45 || !/^[0-9a-f:.]+$/i.test(value)) return null;
  if (!value.includes(':')) {
    const parts = value.split('.');
    return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && +p <= 255)
      ? value
      : null;
  }
  try {
    return new URL('https://[' + value + ']/').hostname.slice(1, -1);
  } catch {
    return null;
  }
}

// Only use metadata provided by the edge. Never accept client-supplied locations.
export function locate(cf = {}) {
  const cc = label(cf?.country).toUpperCase();
  const country = /^[A-Z]{2}$/.test(cc) && !['XX', 'ZZ'].includes(cc) ? cc : '';
  const region = country && label(cf.region);
  const city = country && label(cf.city);
  const lat = coordinate(cf?.latitude, 90);
  const lon = coordinate(cf?.longitude, 180);
  const point =
    city && lat !== null && lon !== null ? [Math.round(lon * 10) / 10, Math.round(lat * 10) / 10] : null;
  return { country, region, city, point };
}

export function summarize(days, series, rows, latestGeo) {
  const levels = { city: 0, region: 0, country: 0, unknown: 0 };
  const counts = new Map(series.map((row) => [row.day, row.views]));
  const daily = days.map((day) => ({ day, views: counts.get(day) || 0 }));
  const locations = new Map();
  let total = 0;
  let detailed = 0;
  for (const { location, views, last_seen, recorded } of rows) {
    const { country, region, city, point } = JSON.parse(location);
    const level = city ? 'city' : region ? 'region' : country ? 'country' : 'unknown';
    levels[level] += views;
    total += views;
    detailed += recorded || 0;
    if (!country) continue;
    const key = JSON.stringify([country, region, city]);
    // Rows arrive in descending order. Use the most frequent available city point.
    const place = locations.get(key) || { country, region, city, point, views: 0 };
    place.views += views;
    place.point ||= point;
    if (last_seen) place.last = Math.max(place.last || 0, publicMinute(last_seen));
    locations.set(key, place);
  }
  if (latestGeo) {
    const { country, region, city, point } = JSON.parse(latestGeo);
    const latest = locations.get(JSON.stringify([country, region, city]));
    if (latest && point) latest.latest = true;
  }
  return {
    total,
    detailed,
    daily,
    levels,
    locations: [...locations.values()].sort((a, b) => b.views - a.views),
  };
}

const publicMinute = (ms) => Math.floor(ms / 60000) * 60000;

export async function countView(db, site, now, cf, source = '', navigation = 'navigate', client = {}) {
  const location = locate(cf);
  const geo = JSON.stringify(location);
  const day = dateKey(now);
  if (!site.events) {
    return db
      .prepare(
        'INSERT INTO daily_views (site_id, day, location) VALUES (?, ?, ?) ' +
          'ON CONFLICT(site_id, day, location) DO UPDATE SET views = views + 1',
      )
      .bind(site.id, day, geo)
      .run();
  }
  const network = label(cf?.asOrganization);
  const ip = address(client.ip);
  // A city-level fix is required for a marker. Leave country centroids unmarked.
  const hasPin = ip && location.point;
  // Each request appends an event, even when time and location match another visit.
  // The daily aggregate only receives the original rounded location.
  await db.batch([
    db
      .prepare(
        `INSERT INTO visit_events
          (site_id, occurred_at, location, network, referrer, navigation, os, browser, device,
           agent, ip_address, ip_latitude, ip_longitude)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        site.id,
        now,
        geo,
        network || null,
        source,
        navigation,
        client.os ?? null,
        client.browser ?? null,
        client.device ?? null,
        client.agent ?? null,
        ip,
        hasPin ? Number(cf.latitude) : null,
        hasPin ? Number(cf.longitude) : null,
      ),
    db
      .prepare(
        `
      INSERT INTO daily_views (site_id, day, location, last_seen, detailed_views)
      VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(site_id, day, location) DO UPDATE SET
        views = views + 1, detailed_views = detailed_views + 1,
        last_seen = MAX(COALESCE(last_seen, 0), excluded.last_seen)
    `,
      )
      .bind(site.id, day, geo, now),
  ]);
}

export async function report(db, site, now, period) {
  const all = period === 'all';
  const days = daysEndingAt(now, all ? 30 : Number(period));
  const query = (column) => {
    const details =
      column === 'location' && site.events
        ? ', MAX(last_seen) AS last_seen, SUM(detailed_views) AS recorded'
        : '';
    return db
      .prepare(
        `
    SELECT ${column}, SUM(views) AS views ${details} FROM daily_views
    WHERE site_id = ? AND day BETWEEN ? AND ?
    GROUP BY ${column} ORDER BY views DESC, ${column}
    `,
      )
      .bind(site.id, all ? '' : days[0], days.at(-1));
  };
  const statements = [query('day'), query('location')];
  if (site.events) {
    // Same tie-breaker as the feed, even for multiple arrivals in one millisecond.
    statements.push(
      db
        .prepare(
          'SELECT location FROM visit_events WHERE site_id = ? AND occurred_at >= ? ORDER BY occurred_at DESC, id DESC LIMIT 1',
        )
        .bind(site.id, all ? 0 : Date.parse(days[0])),
    );
  }
  const [series, rows, latest] = await db.batch(statements);
  // Show at least 30 days of context for a new all-time report.
  let first = days[0];
  for (const row of series.results) if (row.day < first) first = row.day;
  const span = 1 + Math.round((Date.parse(days.at(-1)) - Date.parse(first)) / DAY);
  return summarize(daysEndingAt(now, span), series.results, rows.results, latest?.results[0]?.location);
}

const pageSize = (owner) => (owner ? 20 : 10);

export function visitFilter(params) {
  const country = params.get('country');
  const region = params.get('region') || '';
  const city = params.get('city') || '';
  const before = params.get('before');
  if (country !== null && !/^[A-Z]{2}$/.test(country)) return null;
  if ((city && !country) || (region && !city) || city.length > 100 || region.length > 100) return null;
  if (before !== null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))))
    return null;
  const source = params.get('source');
  if (source && !validSource(source)) return null;
  // Keep the existing API distinction between no filter and an explicit source=.
  return { country, region, city, before, source: source ? sourceKey(source) : source };
}

export function restrict(filter, conditions, values) {
  if (filter.source !== null) restrictSource(filter.source, conditions, values);
  if (filter.country) {
    conditions.push("json_extract(location, '$.country') = ?");
    values.push(filter.country);
  }
  if (filter.city) {
    conditions.push("json_extract(location, '$.region') = ?", "json_extract(location, '$.city') = ?");
    values.push(filter.region, filter.city);
  }
}

export function visitQuery(db, siteId, range, filter, owner = false) {
  const conditions = ['site_id = ?', 'occurred_at >= ?', 'occurred_at < ?'];
  const values = [siteId, range.since, range.until];
  if (filter.before) {
    conditions.push(
      '(occurred_at, id) < (SELECT occurred_at, id FROM visit_events WHERE site_id = ? AND id = ?)',
    );
    values.push(siteId, Number(filter.before));
  }
  restrict(filter, conditions, values);
  return db
    .prepare(
      `
    SELECT id, occurred_at, location, network, referrer, navigation, os, browser, device
      ${owner ? ', agent, ip_address, ip_latitude, ip_longitude' : ''}
    FROM visit_events
    WHERE ${conditions.join(' AND ')}
    ORDER BY occurred_at DESC, id DESC LIMIT ?
  `,
    )
    .bind(...values, pageSize(owner) + 1);
}
export function visitPage(results, owner = false) {
  const limit = pageSize(owner);
  const visits = results
    .slice(0, limit)
    .map(
      ({
        occurred_at,
        location,
        network,
        referrer,
        navigation,
        os,
        browser,
        device,
        agent,
        ip_address,
        ip_latitude,
        ip_longitude,
      }) => {
        const { city, region, country } = JSON.parse(location);
        return {
          city,
          region,
          country,
          network,
          ...(ip_address && { ip: ip_address }),
          ...(ip_address &&
            Number.isFinite(ip_latitude) &&
            Number.isFinite(ip_longitude) && {
              ipPoint: [ip_longitude, ip_latitude],
            }),
          ...(os && { os }),
          ...(browser && { browser }),
          ...(device && { device }),
          ...(owner && agent && { agent }),
          navigation,
          referrer: validSource(referrer) ? referrer : '',
          at: publicMinute(occurred_at),
        };
      },
    );
  return { visits, next: results.length > limit ? results[limit - 1].id : null };
}
export async function recentVisits(db, siteId, range, filter, owner = false) {
  const { results } = await visitQuery(db, siteId, range, filter, owner).all();
  return visitPage(results, owner);
}
