// Shared by the local setup tool and browser. Run the KDF outside the edge CPU
// budget. Its result is a password-equivalent: send only via HTTPS, never log it.
const encoder = new TextEncoder();
export const hex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (value) => Uint8Array.from(value.match(/../g), (n) => parseInt(n, 16));
export const nonce = (size) => hex(crypto.getRandomValues(new Uint8Array(size)));

export async function passwordCredential(password, salt) {
  if (!/^[0-9a-f]{32}$/.test(salt)) throw new Error('Invalid salt');
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  return hex(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 600000 },
      key,
      256,
    ),
  );
}

const context = encoder.encode('OpenVisitorMap owner password v1');
const macKey = (credential, usage) =>
  crypto.subtle.importKey('raw', bytes(credential), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);

// The server stores only a verifier. It cannot be submitted as a login credential.
export async function passwordVerifier(credential, salt) {
  const key = await macKey(credential, 'sign');
  return 'v1.' + salt + '.' + hex(await crypto.subtle.sign('HMAC', key, context));
}

export function passwordSettings(value) {
  const match = /^v1\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(value);
  return match ? { salt: match[1], verifier: match[2] } : null;
}

export async function verifyPassword(credential, settings) {
  if (typeof credential !== 'string' || !/^[a-f0-9]{64}$/.test(credential)) return false;
  const key = await macKey(credential, 'verify');
  return crypto.subtle.verify('HMAC', key, bytes(settings.verifier), context);
}
