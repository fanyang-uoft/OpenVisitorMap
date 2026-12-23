import { createStage, privateHeaders } from './stage.js';
import { ownerExpiry } from './access.js';
import { passwordSettings } from './password.js';
import { initialOwner, runtimeOwner, workerOwner } from './worker-owner.js';
import { validateConfig } from './config.js';

const reply = (status, body) => Response.json(body, { status, headers: privateHeaders });
const problem = (status, error) => reply(status, { error });

const loadOwner = async (db) =>
  (await db.prepare('SELECT * FROM owner_setup WHERE id = ?').bind(1).all()).results[0];

// A first request can materialize only the owner's pre-deployment secret.
// No public request body, visitor location or URL controls the owner.
async function installation(bindings, origin, schema) {
  const db = bindings.DB;
  let blank = false;
  try {
    const existing = await loadOwner(db);
    if (existing) return existing;
  } catch (error) {
    const { results } = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' LIMIT 1",
      )
      .all();
    if (results.length) {
      // Another request might have just initialized the blank database.
      const existing = await loadOwner(db);
      if (existing) return existing;
      throw error;
    }
    blank = true;
  }
  const { settings, verifier } = initialOwner(bindings);
  if (settings.homepage === origin) throw new Error('Invalid origin.');
  // Only a fresh, empty installation adopts the rolling IP limit.
  // Previously saved owners keep their original collection and retention policy.
  const json = JSON.stringify({ ...settings, limitIP: true });
  const claim = db
    .prepare(
      `INSERT OR IGNORE INTO owner_setup (id,verifier,settings)
     SELECT 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM daily_views)
       AND NOT EXISTS (SELECT 1 FROM visit_events)
       AND NOT EXISTS (SELECT 1 FROM owner_sessions)
       AND (SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger'
            AND name IN ('start_ip_window','advance_ip_window')) = 2
     RETURNING id`,
    )
    .bind(verifier, json);
  try {
    const result = blank
      ? (await db.batch([...schema.map((sql) => db.prepare(sql)), claim])).at(-1)
      : await claim.all();
    if (result.results.length) return { verifier, settings: json };
  } catch (error) {
    if (!blank) throw error;
  }
  const existing = await loadOwner(db);
  if (!existing) throw new Error('Cannot initialize an existing database.');
  return existing;
}

async function configuration(bindings, url, schema) {
  if (bindings.OWNER_VERIFIER !== undefined && !passwordSettings(bindings.OWNER_VERIFIER))
    throw new Error('Invalid owner override.');
  // Existing sites with a bound verifier and origin predate owner_setup.
  // Keep their original database and retention policy intact.
  const existing =
    bindings.OWNER_VERIFIER &&
    bindings.HOMEPAGE_ORIGIN &&
    bindings.WEBSITE_URL === undefined &&
    bindings.MAP_CONFIG === undefined &&
    bindings.ADMIN_PASSWORD === undefined;
  const row = existing ? {} : await installation(bindings, url.origin, schema);
  const verifier = bindings.OWNER_VERIFIER ?? row.verifier;
  const saved = row.settings == null ? null : JSON.parse(row.settings);
  const { ADMIN_PASSWORD, MAP_CONFIG, ...env } = bindings;
  if (verifier === workerOwner) {
    env.secretOwner = runtimeOwner(ADMIN_PASSWORD);
  } else {
    if (!passwordSettings(verifier)) throw new Error('Invalid owner.');
    env.OWNER_VERIFIER = verifier;
  }
  if (saved) {
    if (typeof saved.recordIP !== 'boolean') throw new Error('Invalid site settings');
    env.HOMEPAGE_ORIGIN = saved.homepage;
    env.ADMIN_EMAIL = saved.email;
    env.RECORD_VISITOR_IP = String(saved.recordIP);
  }
  const { origin } = validateConfig(env);
  if (origin === url.origin) throw new Error('Invalid homepage origin.');
  env.HOMEPAGE_ORIGIN = origin;
  return env;
}

async function settingsPage(request, env) {
  if (!(await ownerExpiry(request, env))) return problem(401, 'Sign in to view your settings.');
  return reply(200, { homepage: env.HOMEPAGE_ORIGIN, email: env.ADMIN_EMAIL || '' });
}

// The template has one site and no diagnostic, demo or historical stage routes.
export function createApp(admin) {
  const dashboard = createStage(admin);
  return {
    async fetch(request, bindings) {
      const url = new URL(request.url);
      const path = url.pathname;
      if (!path.startsWith('/api/') && path !== '/admin' && path !== '/admin/')
        return bindings.ASSETS.fetch(request);
      if (path === '/api/locate' || /^\/api\/(owner\/)?sites\/(?!homepage\/)/.test(path))
        return problem(404, 'Not found.');
      try {
        if (path === '/api/setup' && request.method !== 'GET') return problem(405, 'Use GET.');
        const env = await configuration(bindings, url, admin.schema);
        if (path === '/api/setup') return await settingsPage(request, env);
        return await dashboard.fetch(request, env);
      } catch {
        return problem(
          path === '/api/owner/session' ? 428 : 503,
          'Check the website URL, admin email, password and D1 binding in Cloudflare.',
        );
      }
    },
  };
}
