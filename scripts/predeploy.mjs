import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDeployment, readDeployment } from '../src/deployment-config.js';

// Workers Builds variables are not Worker runtime bindings. Convert them to
// a single validated secret before spawning the app build or Wrangler.
export async function takeDeployment(env) {
  const { MAP_CONFIG, WEBSITE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, STORE_VISITOR_IP } = env;
  for (const name of ['MAP_CONFIG', 'WEBSITE_URL', 'ADMIN_PASSWORD', 'ADMIN_EMAIL']) delete env[name];
  if (MAP_CONFIG) {
    if (ADMIN_PASSWORD || ADMIN_EMAIL || WEBSITE_URL)
      throw new Error('Use MAP_CONFIG or individual fields, not both.');
    const { settings, verifier } = readDeployment(MAP_CONFIG);
    return JSON.stringify({ ...settings, verifier });
  }
  if (!WEBSITE_URL || !ADMIN_EMAIL || !ADMIN_PASSWORD)
    throw new Error('Provide WEBSITE_URL, ADMIN_EMAIL and ADMIN_PASSWORD, or a private MAP_CONFIG.');
  if (!['true', 'false'].includes(STORE_VISITOR_IP ?? 'true'))
    throw new Error('Use true or false for STORE_VISITOR_IP.');
  return createDeployment(
    {
      homepage: WEBSITE_URL,
      email: ADMIN_EMAIL,
      recordIP: STORE_VISITOR_IP !== 'false',
    },
    ADMIN_PASSWORD,
  );
}

export function withSecret(config, run) {
  const directory = mkdtempSync(join(tmpdir(), 'ovm-'));
  const file = join(directory, 'settings.json');
  try {
    writeFileSync(file, JSON.stringify({ MAP_CONFIG: config }), { mode: 0o600, flag: 'wx' });
    return run(file);
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(directory);
  }
}
