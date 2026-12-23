import { homepageOrigin } from './config.js';
import { nonce, passwordCredential, passwordVerifier, passwordSettings } from './password.js';

export function adminEmail(value) {
  if (
    typeof value !== 'string' ||
    value.trim().length > 254 ||
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value.trim())
  )
    throw new Error('Enter a valid admin email address.');
  return value.trim();
}

export function siteSettings({ homepage, email, recordIP = true }) {
  if (typeof recordIP !== 'boolean') throw new Error('Choose whether to store visitor IP addresses.');
  return {
    homepage: homepageOrigin(homepage),
    email: adminEmail(email),
    recordIP,
  };
}

// Same format for the browser and Cloudflare Builds. Neither the password
// nor the password-equivalent login credential goes in the deployment config.
export async function createDeployment(values, password) {
  const settings = siteSettings(values);
  if (typeof password !== 'string' || !password.trim() || /[\r\n]/.test(password))
    throw new Error('Enter a nonempty password.');
  const salt = nonce(16);
  const verifier = await passwordVerifier(await passwordCredential(password, salt), salt);
  return JSON.stringify({ ...settings, verifier });
}

export function readDeployment(text) {
  if (typeof text !== 'string' || text.length > 4096) throw new Error('Missing or invalid MAP_CONFIG.');
  let values;
  try {
    values = JSON.parse(text);
  } catch {
    throw new Error('Invalid MAP_CONFIG.');
  }
  if (typeof values?.verifier !== 'string' || !passwordSettings(values.verifier))
    throw new Error('Invalid admin password configuration.');
  return { settings: siteSettings(values), verifier: values.verifier };
}
