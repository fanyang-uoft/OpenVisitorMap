import { homepageOrigin } from './config.js';
import { viewerZone } from './time-zones.js';
import { handle, registry } from './requests.js';
import { ownerExpiry, authAction, loginPrompt } from './access.js';
import { report } from './analytics.js';
import { overview, publicPins } from './overview.js';

// Event recording and permission to read events are deliberately independent.
function reportingSites(origin, homepageOrigin) {
  const entries = [
    { id: 'stage', name: new URL(origin).hostname, origins: [origin], events: !homepageOrigin },
  ];
  if (homepageOrigin) {
    const url = new URL(homepageOrigin);
    if (url.protocol !== 'https:' || url.origin === origin) throw new Error('Invalid homepage origin');
    entries.unshift({
      id: 'homepage',
      name: url.hostname,
      origins: [homepageOrigin],
      events: true,
      countBots: true,
      recordPlatform: true,
    });
  }
  return registry(entries);
}

export const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};
const json = (payload, status = 200) =>
  Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
const missing = () => json({ error: 'Not found' }, 404);

async function privatePage(request, url, env, admin) {
  const path = url.pathname;
  if (path === '/api/owner/login' || path === '/api/owner/logout') {
    return authAction(request, url, env, privateHeaders);
  }
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: privateHeaders });
  if (path === '/admin' || path === '/admin/') {
    // Keep old bookmarks working, but never authorize a request using Access.
    const home = new URL('/', url.origin);
    const site = url.searchParams.get('site');
    const days = url.searchParams.get('days');
    if (site && reportingSites(url.origin, env.HOMEPAGE_ORIGIN).has(site))
      home.searchParams.set('site', site);
    if (['1', '7', '30', '90', 'all'].includes(days)) home.searchParams.set('days', days);
    if (!(await ownerExpiry(request, env))) home.hash = 'login';
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: home.href } });
  }
  const prompt = loginPrompt(env);
  if (!prompt) return new Response(null, { status: 503, headers: privateHeaders });
  if (path === '/api/owner/password') return Response.json(prompt, { headers: privateHeaders });
  const expires = await ownerExpiry(request, env);
  if (path === '/api/owner/session') {
    return Response.json(
      { remainingMs: Math.max(0, expires - Date.now()) },
      { headers: privateHeaders },
    );
  }
  if (!expires) return new Response(null, { status: 401, headers: privateHeaders });
  if (path === '/api/owner/visit.js') {
    return new Response(admin.script, {
      headers: {
        ...privateHeaders,
        'Content-Type': 'text/javascript; charset=utf-8',
      },
    });
  }
  if (!/^\/api\/owner\/sites\/[a-z0-9-]+\/(report|visits)$/.test(path)) return missing();
  const sites = reportingSites(url.origin, env.HOMEPAGE_ORIGIN);
  url.pathname = '/api' + path.slice('/api/owner'.length);
  const result = await handle(new Request(url), env, sites, Date.now(), { owner: true });
  return new Response(result.body, {
    status: result.status,
    headers: { ...Object.fromEntries(result.headers), ...privateHeaders },
  });
}

// Only this document can be framed by the configured homepage. Credentials,
// API calls and the private report stay on the Worker's own origin.
function reportURL(env) {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)+$/.test(env.REPORT_PATH || '')) return null;
  return new URL(env.REPORT_PATH, homepageOrigin(env.HOMEPAGE_ORIGIN));
}

async function portalPage(request, url, env, admin) {
  const target = reportURL(env);
  if (!target || target.origin === url.origin) return missing();
  if (url.pathname === '/api/portal') {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: privateHeaders });
    const page = await env.ASSETS.fetch(new Request(new URL('/', url)));
    if (page.status !== 200) return missing();
    const headers = new Headers(privateHeaders);
    headers.delete('X-Frame-Options');
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors " +
        target.origin,
    );
    return new Response(page.body, { headers });
  }
  // The embedded report, not its parent, requests owner data and scripts.
  if (!url.pathname.startsWith('/api/portal/owner/')) return missing();
  if (request.headers.get('Sec-Fetch-Site') !== 'same-origin')
    return new Response(null, { status: 403, headers: privateHeaders });
  url.pathname = url.pathname.replace('/api/portal/owner/', '/api/owner/');
  if (
    url.pathname.startsWith('/api/owner/sites/') &&
    !url.pathname.startsWith('/api/owner/sites/homepage/')
  )
    return missing();
  return privatePage(request, url, { ...env, portal: true }, admin);
}

async function publicAPI(request, url, env) {
  const path = url.pathname;
  const sites = reportingSites(url.origin, env.HOMEPAGE_ORIGIN);
  if (path === '/api/default' || /^\/api\/sites\/[a-z0-9-]+\/view$/.test(path)) {
    return handle(request, env, sites, Date.now(), {
      recordIp: path === '/api/sites/homepage/view' && env.RECORD_VISITOR_IP === 'true',
    });
  }
  // The former public /report and /visits endpoints are not aliases for /admin.
  const match = /^\/api\/sites\/([a-z0-9-]+)\/(summary|overview)$/.exec(path);
  const site = match && sites.get(match[1]);
  if (!site) return missing();
  if (request.method !== 'GET') return json({ error: 'GET required' }, 405);
  const params = url.searchParams;
  const days = params.get('days') ?? 'all';
  if (
    ![...params.keys()].every((key) => key === 'days' || key === 'tz') ||
    params.getAll('days').length > 1 ||
    !['1', '7', '30', '90', 'all'].includes(days)
  )
    return json({ error: 'Invalid period' }, 400);
  const timeZone = viewerZone(params, env.REPORT_TIME_ZONE);
  if (!timeZone) return json({ error: 'Invalid time zone' }, 400);
  if (match[2] === 'overview' || days !== 'all') {
    return json(await overview(env.DB, site, days, Date.now(), timeZone, match[2] === 'overview'));
  }
  // The all-time embed needs no time boundaries. Keep its cheap aggregate query.
  const summary = await report(env.DB, { ...site, events: false }, Date.now(), days);
  const destination = site.id === 'homepage' && reportURL(env);
  return json({
    site: { id: site.id, name: site.name },
    ...(destination && { reportURL: destination.href }),
    total: summary.total,
    locations: publicPins(summary.locations),
  });
}

export function createStage(admin) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      try {
        if (url.pathname === '/api/portal' || url.pathname.startsWith('/api/portal/'))
          return await portalPage(request, url, env, admin);
        if (
          url.pathname === '/admin' ||
          url.pathname === '/admin/' ||
          url.pathname.startsWith('/api/owner/')
        ) {
          return await privatePage(request, url, env, admin);
        }
        if (url.pathname.startsWith('/admin/')) return missing();
        if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
        return await publicAPI(request, url, env);
      } catch {
        return json({ error: 'Unable to load visitor data' }, 503);
      }
    },
  };
}

export default createStage({});
