import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDeployment, siteSettings } from '../src/deployment-config.js';
import { nonce, passwordVerifier } from '../src/password.js';
import { initialOwner } from '../src/worker-owner.js';

const email = 'test-owner@example.edu';
const homepage = 'https://research.example.edu';

test('older installations retain the original verifier and IP preference', async () => {
  const verifier = await passwordVerifier(nonce(32), nonce(16));
  for (const recordIP of [true, false]) {
    const settings = { homepage, email, recordIP };
    const MAP_CONFIG = JSON.stringify({ ...settings, verifier });
    assert.deepEqual(readDeployment(MAP_CONFIG), { settings, verifier });
    assert.throws(() => initialOwner({ MAP_CONFIG, ADMIN_PASSWORD: nonce(16) }));
  }
});

test('reject invalid site settings and malformed legacy secrets', () => {
  for (const input of [{ email: 'invalid' }, { homepage: 'http://example.edu' }, { recordIP: '1' }])
    assert.throws(() => siteSettings({ homepage, email, ...input }));
  for (const config of [undefined, 'broken', '{}', 'x'.repeat(4097)])
    assert.throws(() => readDeployment(config));
});
