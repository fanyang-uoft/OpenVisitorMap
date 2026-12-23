import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { deployFork } from '../scripts/fork.mjs';
import { publishButton, read, template } from '../scripts/release.mjs';

const account = 'a'.repeat(32);
const id = '49901';
const name = 'ovm-gh-' + id;
const home = 'https://faculty.example.edu';
const email = 'demo@example.edu';
const password = randomUUID() + ' $value # ';
const token = randomUUID();

function fixture() {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REPOSITORY_ID: id,
    CLOUDFLARE_API_TOKEN: token,
    WEBSITE_URL: home,
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
  };
  const calls = [],
    steps = [],
    files = [];
  const state = {
    accounts: [{ id: account }],
    marker: id,
    db: { name: name + '-0123456789ab', uuid: randomUUID() },
  };
  const api = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'error');
    assert.ok(url.startsWith('https://api.cloudflare.com/client/v4/accounts'));
    assert.equal(env.ADMIN_PASSWORD, undefined);
    assert.equal(env.ADMIN_EMAIL, undefined);
    const path = url.split('/v4/accounts')[1];
    const ok = (result) => Response.json({ success: true, result });
    calls.push(options.method + ' ' + path);
    if (path === '?per_page=2') return ok(state.accounts);
    assert.ok(path.startsWith('/' + account + '/'));
    if (path.endsWith('/workers/subdomain')) return ok({ subdomain: 'campus' });
    if (path.endsWith('/workers/scripts/' + name + '/settings')) {
      if (state.denied) return Response.json({ errors: [{ code: 10000 }] }, { status: 403 });
      if (!state.exists) return Response.json({ errors: [{ code: 10007 }] }, { status: 404 });
      return ok({
        bindings: [
          { name: 'OVM_REPOSITORY_ID', type: 'plain_text', text: state.marker },
          { name: 'DB', type: 'd1', id: state.db.uuid },
        ],
      });
    }
    if (path.endsWith('/d1/database') && options.method === 'POST') {
      state.db.name = JSON.parse(options.body).name;
      assert.match(state.db.name, /^ovm-gh-49901-[a-f0-9]{12}$/);
      return ok(state.db);
    }
    if (path.endsWith('/d1/database/' + state.db.uuid)) return ok(state.db);
    throw new Error('Unexpected API call.');
  };
  const run = (...args) => {
    steps.push(args[0]);
    assert.equal(env.CLOUDFLARE_ACCOUNT_ID, account);
    const configPath = args[args.indexOf('--config') + 1];
    files.push(configPath);
    const cfg = read(configPath);
    assert.equal(cfg.name, name);
    assert.equal(cfg.vars.OVM_REPOSITORY_ID, id);
    assert.equal(cfg.d1_databases[0].database_id, state.db.uuid);
    for (const value of [token, email, password, home])
      assert.equal(JSON.stringify([args, cfg]).includes(value), false);
    if (args[0] === 'd1') {
      assert.ok(args.includes('--remote') && args.includes('--force'));
      if (state.fail) throw new Error('migration failed');
    } else {
      const path = args[args.indexOf('--secrets-file') + 1];
      files.push(path);
      assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
        WEBSITE_URL: home,
        ADMIN_EMAIL: email,
        ADMIN_PASSWORD: password,
      });
    }
  };
  return { env, calls, steps, files, state, start: () => deployFork(env, api, run) };
}
test('first explicit fork deployment provisions a new database, migrates it and passes three private bindings', async () => {
  const x = fixture();
  assert.equal(await x.start(), 'https://ovm-gh-49901.campus.workers.dev');
  assert.deepEqual(x.steps, ['d1', 'deploy']);
  assert.equal(x.calls.filter((c) => c.startsWith('POST')).length, 1);
  assert.ok(x.files.every((path) => !existsSync(path)));
});
test('an automatic update reuses the exact binding and never creates a replacement', async () => {
  for (const exists of [false, true]) {
    const x = fixture();
    x.env.GITHUB_EVENT_NAME = 'push';
    x.state.exists = exists;
    await x.start();
    assert.ok(x.calls.every((c) => c.startsWith('GET')));
    assert.deepEqual(x.steps, exists ? ['d1', 'deploy'] : []);
  }
});
test('invalid inputs, missing access, ambiguous accounts and unrelated databases stop before writes', async () => {
  for (const change of [
    (x) => (x.env.GITHUB_REF = 'refs/heads/preview'),
    (x) => (x.env.ADMIN_PASSWORD = ''),
    (x) => (x.env.ADMIN_EMAIL = 'invalid'),
    (x) => (x.env.GITHUB_REPOSITORY_ID = 'wrong'),
    (x) => (x.state.denied = true),
    (x) => (x.state.marker = 'other'),
    (x) => x.state.accounts.push({ id: 'b'.repeat(32) }),
    (x) => (x.state.db.name = 'other'),
  ]) {
    const x = fixture();
    x.state.exists = true;
    change(x);
    await assert.rejects(x.start());
    assert.deepEqual(x.steps, []);
    assert.ok(x.calls.every((c) => c.startsWith('GET')));
  }
});
test('a migration error blocks the update and temporary files are removed', async () => {
  const x = fixture();
  x.state.exists = true;
  x.state.fail = true;
  await assert.rejects(x.start(), /migration failed/);
  assert.deepEqual(x.steps, ['d1']);
  assert.ok(x.files.every((path) => !existsSync(path)));
});
test('the button accepts the template with an unassigned binding without modifying it', () => {
  const before = readFileSync(template, 'utf8');
  let config;
  publishButton(template, (...args) => {
    assert.deepEqual(args.slice(0, 2), ['deploy', '--config']);
    config = args[2];
    assert.deepEqual(read(config).d1_databases, [{ binding: 'DB', migrations_dir: 'migrations' }]);
  });
  assert.equal(existsSync(config), false);
  assert.equal(readFileSync(template, 'utf8'), before);
});
