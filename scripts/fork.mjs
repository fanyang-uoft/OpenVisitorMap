import { randomBytes } from 'node:crypto';
import { writeFileSync, unlinkSync, mkdtempSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initialOwner } from '../src/worker-owner.js';
import { checkWebTemplate, cli, publishFork, read, template } from './release.mjs';

export async function deployFork(env, request = fetch, run = cli) {
  const { CLOUDFLARE_API_TOKEN: token, GITHUB_REPOSITORY_ID: id, GITHUB_EVENT_NAME: event } = env;
  if (
    !token ||
    env.GITHUB_ACTIONS !== 'true' ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    !['push', 'workflow_dispatch'].includes(event) ||
    !/^[1-9][0-9]{0,19}$/.test(id)
  )
    throw new Error('Use Deploy map on the main branch of your fork.');
  const credentials = {};
  for (const key of ['WEBSITE_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD']) {
    credentials[key] = env[key];
    delete env[key];
  }
  const { settings } = initialOwner(credentials);
  const config = read(template);
  checkWebTemplate(config);
  const name = 'ovm-gh-' + id;
  async function api(path, data, allowMissing = false) {
    const response = await request('https://api.cloudflare.com/client/v4' + path, {
      method: data ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    const json = await response.json().catch(() => ({}));
    if (allowMissing && response.status === 404 && [10007, 10090].includes(json.errors?.[0]?.code))
      return null;
    if (!response.ok || !json.success || !json.result)
      throw new Error(
        'Cloudflare request failed (' +
          response.status +
          '). Check token permissions and workers.dev availability.',
      );
    return json;
  }

  const accounts = await api('/accounts?per_page=2');
  const account = accounts.result[0]?.id;
  if (
    accounts.result.length !== 1 ||
    accounts.result_info?.total_count > 1 ||
    !/^[0-9a-f]{32}$/.test(account)
  )
    throw new Error('Use a token scoped to one Cloudflare account.');
  env.CLOUDFLARE_ACCOUNT_ID = account;
  const root = '/accounts/' + account;
  const { subdomain } = (await api(root + '/workers/subdomain')).result;
  if (!subdomain || !/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(subdomain))
    throw new Error('Set up workers.dev once in your Cloudflare account.');
  const url = 'https://' + name + '.' + subdomain + '.workers.dev';
  if (settings.homepage === url) throw new Error('Enter your website, not the map URL.');

  const existing = await api(root + '/workers/scripts/' + name + '/settings', null, true);
  let db;
  if (existing) {
    const bindings = existing.result.bindings || [];
    const marker = bindings.find((b) => b.name === 'OVM_REPOSITORY_ID' && b.type === 'plain_text');
    const bound = bindings.find((b) => b.name === 'DB' && b.type === 'd1');
    if (marker?.text !== id || !/^[0-9a-f-]{36}$/.test(bound?.id))
      throw new Error('This Worker is not linked to this fork. Deployment stopped.');
    db = (await api(root + '/d1/database/' + bound.id)).result;
    if (db.uuid !== bound.id || !new RegExp('^' + name + '-[a-f0-9]{12}$').test(db.name))
      throw new Error('Unexpected database. Deployment stopped.');
  } else {
    // Never create a replacement database on an automatic push.
    if (event !== 'workflow_dispatch') {
      console.log('Start the first deployment manually with Deploy map.');
      return;
    }
    const databaseName = name + '-' + randomBytes(6).toString('hex');
    db = (await api(root + '/d1/database', { name: databaseName })).result;
    if (db.name !== databaseName) throw new Error('Unexpected new database.');
  }

  config.name = name;
  config.vars = { OVM_REPOSITORY_ID: id };
  Object.assign(config.d1_databases[0], { database_id: db.uuid, database_name: db.name });
  const file = 'wrangler.local.' + randomBytes(8).toString('hex') + '.jsonc';
  const dir = mkdtempSync(join(tmpdir(), 'ovm-secrets-'));
  const secrets = join(dir, 'bindings.json');
  try {
    writeFileSync(file, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    writeFileSync(secrets, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 });
    publishFork(file, secrets, run);
  } finally {
    for (const path of [secrets, file]) {
      try {
        unlinkSync(path);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }
    rmdirSync(dir);
  }
  return url;
}
