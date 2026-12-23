import { locate, visitFilter, visitPage } from '../src/analytics.js';
import { windows } from '../src/calendar.js';
import { summarizeDashboard } from '../src/dashboard.js';
import { publicPins } from '../src/overview.js';
import { sourceKey } from '../src/sources.js';

// A fixed clock and seeded sequence keep the demo and README reproducible.
export const instant = Date.parse('2026-12-23T09:41:00Z');
const timeZone = 'America/Toronto';
const site = { id: 'homepage', name: 'research.example.edu' };
const cities = [
  ['Toronto', 'CA', 43.7, -79.4, 'Campus Network'],
  ['San Francisco', 'US', 37.8, -122.4, 'Bay Area Research'],
  ['Tokyo', 'JP', 35.7, 139.7, 'Campus Network'],
  ['Singapore', 'SG', 1.35, 103.8, 'Pacific Broadband'],
  ['London', 'GB', 51.5, -0.1, 'City Library'],
  ['Zurich', 'CH', 47.37, 8.5, 'Research Institute'],
  ['Paris', 'FR', 48.85, 2.35, 'Campus Network'],
  ['Beijing', 'CN', 39.9, 116.4, 'Research Institute'],
  ['Seoul', 'KR', 37.6, 127, 'City Library'],
  ['Boston', 'US', 42.36, -71.06, 'Campus Network'],
  ['Vancouver', 'CA', 49.28, -123.12, 'Pacific Broadband'],
  ['Berlin', 'DE', 52.5, 13.4, 'Research Institute'],
  ['Melbourne', 'AU', -37.8, 144.9, 'City Library'],
  ['São Paulo', 'BR', -23.55, -46.6, 'Campus Network'],
  ['Madrid', 'ES', 40.42, -3.7, 'City Library'],
  ['Shanghai', 'CN', 31.2, 121.5, 'Research Institute'],
  ['Seattle', 'US', 47.61, -122.3, 'Pacific Broadband'],
  ['New Delhi', 'IN', 28.6, 77.2, 'City Library'],
  ['Auckland', 'NZ', -36.8, 174.76, 'Campus Network'],
  ['Cape Town', 'ZA', -33.9, 18.4, 'City Library'],
  ['Nairobi', 'KE', -1.29, 36.8, 'Research Institute'],
  ['Los Angeles', 'US', 34.05, -118.24, 'Campus Network'],
  ['Mexico City', 'MX', 19.4, -99.1, 'City Library'],
  ['Perth', 'AU', -31.95, 115.8, 'Pacific Broadband'],
  ['Rome', 'IT', 41.9, 12.5, 'Campus Network'],
  ['Montreal', 'CA', 45.5, -73.6, 'Campus Network'],
  ['Lima', 'PE', -12, -77, 'City Library'],
  ['Austin', 'US', 30.27, -97.74, 'Campus Network'],
  ['Oslo', 'NO', 59.91, 10.75, 'Research Institute'],
  ['Santiago', 'CL', -33.5, -70.7, 'Campus Network'],
  ['Mumbai', 'IN', 19.1, 72.9, 'City Library'],
  ['Cairo', 'EG', 30.04, 31.24, 'Research Institute'],
  ['Jakarta', 'ID', -6.2, 106.8, 'Campus Network'],
  ['Bangkok', 'TH', 13.75, 100.5, 'Campus Network'],
  ['New York', 'US', 40.7, -74, 'City Library'],
];
const sources = [
  'scholar.google.com',
  'google.com',
  'github.com',
  'linkedin.com',
  'openreview.net',
  '',
  'google.com',
  'arxiv.org',
  'researchgate.net',
  '',
  '',
  'google.com',
  'scholar.google.com',
  'github.com',
  'scholar.google.com',
  'orcid.org',
];
const devices = ['macOS', 'Windows', 'iOS', 'Linux', 'Android', 'Windows', 'macOS'];

function sample() {
  const rows = [];
  let seed = 12;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let day = 0; day < 59; day++) {
    const count =
      day === 0 ? 12 : Math.round((11 + random() * 32) * (day % 7 >= 5 ? 0.52 : 1) * (1.7 - day / 52));
    for (let j = 0; j < count; j++) {
      const i = rows.length;
      const index = i < 20 ? i : Math.floor(random() ** 2 * cities.length);
      const [city, country, latitude, longitude, network] = cities[index];
      const os = devices[i % devices.length];
      const address =
        ['192.0.2.', '198.51.100.', '203.0.113.'][i % 3] + (1 + Math.floor(random() * 250));
      const at =
        instant - Math.floor(day * 86400000 + j * (day === 0 ? 870000 : 81000000 / count) + 60000);
      rows.push({
        city,
        country,
        network,
        os,
        device: ['iOS', 'Android'].includes(os) ? 'Mobile' : 'Desktop',
        location: JSON.stringify(locate({ city, country, latitude, longitude })),
        occurred_at: at,
        last_seen: at,
        views: 1,
        hour: Math.floor(at / 3600000),
        ip_address: address,
        ip_latitude: latitude,
        ip_longitude: longitude,
        referrer: sources[i % sources.length],
        navigation: 'navigate',
      });
    }
  }
  return rows;
}

const all = sample();

export function example(path) {
  const { pathname, searchParams: params } = new URL(path, 'https://demo.invalid');
  if (pathname === '/api/default') return site;
  const kind = pathname.split('/').pop();
  if (!['report', 'overview', 'visits'].includes(kind)) throw new Error('Unknown demo request');
  const range = windows(instant, params.get('days') || 'all', params, timeZone);
  const filter = visitFilter(params);
  const rows = all.filter(
    (row) =>
      (!filter.country || row.country === filter.country) &&
      (!filter.city || row.city === filter.city) &&
      (filter.source === null || sourceKey(row.referrer) === filter.source),
  );
  const visible = rows.filter((row) => row.occurred_at >= range.since && row.occurred_at < range.until);
  const offset = Number(filter.before || 0);
  const end = offset + 5;
  const feed = {
    visits: visitPage(visible.slice(offset, end), true).visits,
    next: end < visible.length ? end : null,
  };
  if (kind === 'visits') return feed;
  const stats = summarizeDashboard(instant, range, rows, [], visible[0]?.location);
  if (kind === 'overview')
    return {
      site,
      timeZone,
      total: stats.total,
      locations: publicPins(stats.locations),
      trend: stats.trend,
    };
  return { site, timeZone, ...stats, feed, lifetime: all.length, version: 'demo' };
}
