import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createDeployment, readDeployment } from '../src/deployment-config.js';
import { passwordSettings, passwordCredential, verifyPassword } from '../src/password.js';
import { takeDeployment, withSecret } from '../scripts/predeploy.mjs';

const email = 'test-owner@example.edu',
  homepage = 'https://research.example.edu';
const password = 'preview-only password with spaces';
test('browser and Git imports both create a private deployment, never carrying raw passwords', async () => {
  const config = await createDeployment({ homepage, email }, password);
  assert.equal(config.includes(password), false);
  assert.equal(config, await takeDeployment({ MAP_CONFIG: config }));
  const env = { WEBSITE_URL: homepage, ADMIN_EMAIL: email, ADMIN_PASSWORD: password };
  const direct = await takeDeployment(env);
  assert.equal(env.ADMIN_EMAIL, undefined);
  assert.equal(env.ADMIN_PASSWORD, undefined);
  for (const text of [config, direct]) {
    const { settings, verifier } = readDeployment(text);
    assert.equal(settings.email, email);
    assert.equal(settings.homepage, homepage);
    assert.equal(settings.recordIP, true);
    assert.ok(!('timeZone' in JSON.parse(text)));
    const parsed = passwordSettings(verifier);
    const credential = await passwordCredential(password, parsed.salt);
    assert.equal(text.includes(credential), false);
    assert.equal(await verifyPassword(credential, parsed), true);
  }
});
test('the deploy command validates secrets before publishing and cleans up even on failure', async () => {
  for (const values of [
    {},
    { MAP_CONFIG: 'broken' },
    { WEBSITE_URL: homepage, ADMIN_EMAIL: 'invalid', ADMIN_PASSWORD: password },
    { WEBSITE_URL: homepage, ADMIN_EMAIL: email, ADMIN_PASSWORD: ' ' },
    { WEBSITE_URL: homepage, ADMIN_EMAIL: email, ADMIN_PASSWORD: password, STORE_VISITOR_IP: '1' },
    { MAP_CONFIG: 'invalid', ADMIN_PASSWORD: password },
  ])
    await assert.rejects(takeDeployment(values));
  const config = await takeDeployment({
    WEBSITE_URL: homepage,
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    STORE_VISITOR_IP: 'false',
  });
  assert.equal(readDeployment(config).settings.recordIP, false);
  let tmp;
  assert.throws(
    () =>
      withSecret(config, (file) => {
        tmp = file;
        assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { MAP_CONFIG: config });
        throw new Error('mock deployment failed');
      }),
    /mock deployment failed/,
  );
  assert.equal(existsSync(tmp), false);
});
