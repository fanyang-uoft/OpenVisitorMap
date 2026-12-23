// Local Workers runtime, isolated D1 storage, no Cloudflare account or live traffic.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { unstable_dev } from 'wrangler';
import { build, cli, template } from './release.mjs';
import { nonce, passwordCredential, passwordVerifier } from '../src/password.js';

build();
const persistTo = mkdtempSync(join(tmpdir(), 'ovm-smoke-'));
const homepage = 'https://profile.example.edu';
const email = 'admin@example.edu';
const legacy = process.argv.includes('--legacy');
const password = nonce(16),
  salt = nonce(16),
  credential = await passwordCredential(password, salt);
const settings = JSON.stringify({
  homepage,
  email,
  verifier: await passwordVerifier(credential, salt),
});
const apply = () =>
  cli(
    'd1',
    'migrations',
    'apply',
    'DB',
    '--config',
    template,
    '--local',
    '--force',
    '--persist-to',
    persistTo,
  );
let worker;
async function start() {
  worker = await unstable_dev('src/app.js', {
    config: resolve(template),
    logLevel: 'error',
    local: true,
    ip: '127.0.0.1',
    port: 0,
    inspectorPort: 0,
    persist: true,
    persistTo,
    vars: legacy
      ? { MAP_CONFIG: settings }
      : {
          WEBSITE_URL: homepage,
          ADMIN_EMAIL: email,
          ADMIN_PASSWORD: password,
        },
    experimental: {
      disableExperimentalWarning: true,
      liveReload: false,
      watch: false,
      showInteractiveDevSession: false,
      disableDevRegistry: true,
    },
  });
  return 'http://127.0.0.1:' + worker.port;
}
try {
  let base = await start();
  const call = async (path, status, options = {}) => {
    const r = await fetch(base + path, { redirect: 'manual', ...options });
    if (r.status !== status)
      throw new Error(
        path + ' returned ' + r.status + ' (expected ' + status + '): ' + (await r.text()).slice(0, 180),
      );
    return r;
  };
  const post = (path, status, data, cookie = '') =>
    call(path, status, {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(data),
    });
  const session = '/api/owner/session',
    report = '/api/owner/sites/homepage/report?days=all';

  const wizard = await (await call('/setup', 200)).text();
  assert.match(wizard, /Admin email/);
  assert.doesNotMatch(wizard, /One-time setup|Time zone|SETUP_TOKEN|id="storage"|Store visitor IP/i);
  await call('/setup.js', 200);
  await call('/widget.js', 200);
  await call('/setup.css', 200);
  await call('/api/locate', 404);
  await call('/api/sites/stage/summary', 404);
  await call('/admin.html', 404);
  await call('/visit.js', 404);
  await post('/api/setup', 405, {});
  // Start with an empty D1. The dashboard and widget can arrive together.
  await Promise.all([
    call(session, 200),
    call('/api/setup', 401),
    call('/api/owner/visit.js', 401),
    call('/api/sites/homepage/overview', 200),
  ]);
  await call(report, 401);
  const prompt = await (await call('/api/owner/password', 200)).json();
  assert.deepEqual(prompt, legacy ? { salt } : { method: 'password' });
  await post('/api/owner/login', 401, legacy ? { password } : { credential });
  const auth = await post('/api/owner/login', 204, legacy ? { credential } : { password });
  assert.equal(auth.headers.get('X-OVM-Setup'), legacy ? null : 'embed');
  const Cookie = auth.headers.get('Set-Cookie').split(';')[0];
  const owner = { headers: { Cookie } };
  assert.equal((await (await call('/api/setup', 200, owner)).json()).email, email);
  assert.ok((await (await call(session, 200, owner)).json()).remainingMs > 0);
  await call('/api/owner/visit.js', 200, owner);
  for (const origin of ['https://elsewhere.example', homepage, homepage]) {
    await call('/api/sites/homepage/view', origin === homepage ? 204 : 403, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'text/plain' },
      body: 'ref=lab.example.edu',
    });
  }
  const overview = await (await call('/api/sites/homepage/overview?tz=Asia%2FKathmandu', 200)).json();
  const embedded = await (await call('/api/sites/homepage/summary?days=all', 200)).json();
  assert.equal(embedded.total, 2);
  assert.doesNotMatch(JSON.stringify(embedded), /lab.example.edu|ip_address|feed|referrers/);
  assert.equal(overview.total, 2);
  assert.match(overview.timeZone, /^Asia\/Kath?mandu$/);
  assert.doesNotMatch(JSON.stringify(overview), /lab.example.edu|ip_address|feed|referrers/);
  assert.equal((await (await call(report, 200, owner)).json()).feed.visits.length, 2);
  const timed = await (await call(report + '&tz=Asia%2FKathmandu', 200, owner)).json();
  assert.deepEqual(timed.trend, overview.trend);
  assert.equal(timed.timeZone, overview.timeZone);
  await call('/api/setup', 405, {
    method: 'PATCH',
    headers: { Origin: base, Cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeZone: 'Australia/Sydney', recordIP: true }),
  });
  await worker.stop();
  worker = null;
  // A normal button redeploy reuses D1 without a migration command.
  base = await start();
  assert.equal((await (await call(report, 200, owner)).json()).total, 2);
  await worker.stop();
  worker = null;
  // Replaying migrations on upgrade must keep both stored visits and owner sessions.
  apply();
  base = await start();
  await post('/api/setup', 405, {});
  assert.equal((await (await call(report, 200, owner)).json()).total, 2);
  assert.deepEqual(await (await call('/api/setup', 200, owner)).json(), {
    email,
    homepage,
  });
  assert.equal((await (await call('/api/sites/homepage/overview', 200)).json()).timeZone, 'UTC');
  const changed = await (await call(report + '&tz=America%2FToronto', 200, owner)).json();
  assert.equal(changed.timeZone, 'America/Toronto');
  assert.equal(changed.lifetime, 2);
  await post('/api/owner/logout', 204, {}, Cookie);
  await call(report, 401, owner);
  console.log(
    legacy ? 'Legacy install passed.' : 'Three-secret native install passed.',
    'Private dashboard, counting, migration replay and logout passed.',
  );
} finally {
  await worker?.stop();
  assert.equal(dirname(resolve(persistTo)), resolve(tmpdir()));
  assert.match(basename(persistTo), /^ovm-smoke-\w+$/);
  rmSync(persistTo, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
}
