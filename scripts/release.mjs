import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { experimental_readRawConfig } from 'wrangler';

export const template = 'wrangler.jsonc';
export const read = (config) => experimental_readRawConfig({ config }).rawConfig;
export function execute(args) {
  const res = spawnSync(process.execPath, args, { stdio: 'inherit', windowsHide: true });
  if (res.error) throw res.error;
  if (res.status !== 0) throw new Error('Command failed. Check the output above before continuing.');
}
export const cli = (...args) => execute(['node_modules/wrangler/bin/wrangler.js', ...args]);
export const build = () => execute(['scripts/build.mjs']);

export function checkRelease(config) {
  const db = config.d1_databases?.[0];
  if (
    config.main !== 'src/app.js' ||
    !config.name ||
    config.d1_databases?.length !== 1 ||
    db?.binding !== 'DB' ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(db.database_id) ||
    /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(db.database_id)
  )
    throw new Error(
      'A dedicated Worker and a provisioned D1 binding are required. Use the browser deployment instructions for a fresh installation.',
    );
  if (config.routes || config.route || config.env || config.account_id || db.remote)
    throw new Error('Use a standalone workers.dev app and a dedicated, local-by-default D1 binding.');
  if (
    ['ADMIN_PASSWORD', 'ADMIN_EMAIL', 'MAP_CONFIG', 'OWNER_VERIFIER'].some(
      (key) => key in (config.vars || {}),
    )
  )
    throw new Error('Owner credentials must be configured as Worker secrets.');
}

// The fork workflow verifies its repository marker and dedicated database first.
export function publishFork(file, secrets, run = cli) {
  if (!secrets) throw new Error('The fork requires a runtime secrets file.');
  const config = read(file);
  checkRelease(config);
  console.log('Deploying %s with database %s', config.name, config.d1_databases[0].database_name);
  run('d1', 'migrations', 'apply', 'DB', '--remote', '--config', file, '--force');
  run('deploy', '--config', file, '--secrets-file', secrets);
}

// The button replaces the placeholder with a dedicated D1 ID in the clone.
// A plain Workers Builds import may still have the unassigned template.
const placeholder = '00000000-0000-0000-0000-000000000000';
export function checkWebTemplate(config, allowRename = false) {
  const db = config.d1_databases?.[0];
  if (
    (!allowRename && config.name !== 'open-visitor-map') ||
    !config.name ||
    config.main !== 'src/app.js' ||
    config.d1_databases?.length !== 1 ||
    db?.binding !== 'DB' ||
    (db.database_name && db.database_name !== 'open-visitor-map-visits') ||
    (db.database_id && db.database_id !== placeholder) ||
    db.remote ||
    db.preview_database_id ||
    config.routes ||
    config.route ||
    config.env ||
    config.account_id ||
    Object.keys(config.vars || {}).length
  )
    throw new Error('Use a clean web template with a dedicated Worker and an unassigned DB binding.');
}

// Keep the repository unchanged. A Git import without a provisioned ID lets
// Wrangler provision DB and the Worker initializes an empty database on use.
export function publishUnbound(config, args, run = cli, allowRename = false) {
  checkWebTemplate(config, allowRename);
  const file = 'wrangler.local.auto-' + randomBytes(8).toString('hex') + '.jsonc';
  const { binding, migrations_dir } = config.d1_databases[0];
  writeFileSync(file, JSON.stringify({ ...config, d1_databases: [{ binding, migrations_dir }] }), {
    flag: 'wx',
    mode: 0o600,
  });
  try {
    run('deploy', '--config', file, ...args);
  } finally {
    if (existsSync(file)) unlinkSync(file);
  }
}

// The native button supplies runtime secrets, never build inputs or a secrets file.
export function publishButton(file = template, run = cli) {
  const config = read(file);
  const id = config.d1_databases?.[0]?.database_id;
  if (!id || id === placeholder) return publishUnbound(config, [], run, true);
  // The button already created and bound D1. The Worker's first request
  // initializes only a blank DB, with its migration ledger, in one batch.
  // Do not request remote SQL permissions or migrate an arbitrary selected DB.
  checkRelease(config);
  run('deploy', '--config', file);
}
