import { viewerZone } from './time-zones.js';
import { readSource } from './referrers.js';
import { platform } from './platform.js';
import { windows } from './calendar.js';
import { dashboard } from './dashboard.js';
import { countView, report, recentVisits, visitFilter } from './analytics.js';

export function registry(entries) {
  const sites = new Map();
  for (const { id, name, origins, events, countBots, recordPlatform } of entries) {
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,47}$/.test(id) ||
      sites.has(id) ||
      id === 'demo' ||
      typeof name !== 'string' ||
      !name.trim() ||
      !Array.isArray(origins) ||
      !origins.length
    ) {
      throw new Error('Invalid or duplicate site');
    }
    for (const origin of origins) {
      const url = new URL(origin);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (
        url.origin !== origin ||
        url.hostname.includes('*') ||
        !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
      ) {
        throw new Error('Expected an exact HTTPS origin or local test origin');
      }
    }
    sites.set(id, {
      id,
      name,
      origins,
      events: events === true,
      countBots: countBots === true,
      recordPlatform: events === true && recordPlatform === true,
    });
  }
  if (!sites.size) throw new Error('Configure at least one site');
  return sites;
}

const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
const error = (message, status) => json({ error: message }, status);
const publicSite = ({ id, name }) => ({ id, name });

// These capabilities are granted by the stage router, never by a URL or site entry.
export async function handle(
  request,
  env,
  catalog,
  now = Date.now(),
  { recordIp = false, owner = false } = {},
) {
  const { pathname, searchParams } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  if (pathname === '/api/default' && request.method === 'GET') {
    return json(publicSite(catalog.values().next().value));
  }
  const matched = /^\/api\/sites\/([a-z0-9-]+)\/(view|summary|visits|report)$/.exec(pathname);
  const site = matched && catalog.get(matched[1]);
  if (!site) return error('Site or route not found', 404);

  if (matched[2] === 'view') {
    if (request.method !== 'POST') return error('POST required', 405);
    const origin = request.headers.get('Origin');
    if (!site.origins.includes(origin)) return error('Origin not registered', 403);
    const headers = {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Cache-Control': 'no-store',
    };
    const verifiedBot = request.cf?.botManagement?.verifiedBot === true;
    const skipBot =
      !site.countBots &&
      (verifiedBot ||
        /bot\b|spider|crawler|headlesschrome|preview|slurp|facebookexternalhit/i.test(
          request.headers.get('User-Agent') || '',
        ));
    if (!skipBot && request.headers.get('Sec-GPC') !== '1' && request.headers.get('DNT') !== '1') {
      const source = site.events ? await readSource(request) : null;
      const client = site.recordPlatform ? platform(request.headers, verifiedBot) : {};
      if (recordIp) client.ip = request.headers.get('CF-Connecting-IP');
      await countView(env.DB, site, now, request.cf, source?.host, source?.navigation, client);
    }
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== 'GET') return error('GET required', 405);
  const period = searchParams.get('days') ?? '30';
  if (!['1', '7', '30', '90', 'all'].includes(period))
    return error('Choose all, 1, 7, 30 or 90 days', 400);
  if (matched[2] === 'visits' || matched[2] === 'report') {
    if (!site.events) return error('Visit details unavailable', 404);
    const filter = visitFilter(searchParams);
    if (!filter) return error('Invalid filter or cursor', 400);
    const timeZone = viewerZone(searchParams, env.REPORT_TIME_ZONE);
    if (!timeZone) return error('Invalid time zone', 400);
    const range = windows(now, period, searchParams, timeZone);
    if (!range) return error('Invalid date range or hour', 400);
    if (range.expired) return error('Selected date is outside the reporting period', 409);
    if (matched[2] === 'report') {
      if (filter.before) return error('Use the visits endpoint for pagination', 400);
      const result = await dashboard(
        env.DB,
        site.id,
        now,
        range,
        filter,
        searchParams.get('since'),
        owner,
      );
      return json({ site: publicSite(site), ...result, timeZone });
    }
    return json(await recentVisits(env.DB, site.id, range, filter, owner));
  }
  const stats = await report(env.DB, site, now, period);
  return json({ site: publicSite(site), events: site.events, ...stats });
}
