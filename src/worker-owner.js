import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readDeployment, siteSettings } from './deployment-config.js';

// This marker is safe to store in D1. Only the runtime secret can authorize
// this owner. A later deployment cannot switch an existing owner's login mode.
export const workerOwner = 'worker-secret:v1';

function requirePassword(password) {
  if (typeof password !== 'string' || !password.trim() || /[\r\n]/.test(password))
    throw new Error('Check the admin password secret.');
}

export function initialOwner(bindings) {
  const { WEBSITE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, MAP_CONFIG } = bindings;
  if (MAP_CONFIG !== undefined) {
    if ([WEBSITE_URL, ADMIN_EMAIL, ADMIN_PASSWORD].some((value) => value !== undefined))
      throw new Error('Choose one owner configuration.');
    return readDeployment(MAP_CONFIG);
  }
  requirePassword(ADMIN_PASSWORD);
  const settings = siteSettings({ homepage: WEBSITE_URL, email: ADMIN_EMAIL });
  return { settings, verifier: workerOwner };
}

// Compare fixed-size values in memory. Neither the password nor its digest
// is persisted. Password changes invalidate sessions without changing D1.
const digest = (value) => createHash('sha256').update(value, 'utf8').digest();
export function runtimeOwner(secret) {
  requirePassword(secret);
  return {
    matches(password) {
      return typeof password === 'string' && timingSafeEqual(digest(password), digest(secret));
    },
    sessionHash(token) {
      return createHmac('sha256', secret)
        .update('ovm-session-v1:' + token)
        .digest('hex');
    },
  };
}
