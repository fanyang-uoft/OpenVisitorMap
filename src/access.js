import { hex, nonce, passwordSettings, verifyPassword } from './password.js';

export const sessionSeconds = 30 * 86400;
// Keep direct logins and logins inside the site's report in separate cookie jars.
const cookieName = (env) => (env.portal ? '__Host-ovm-portal' : '__Host-ovm');
function cookie(env, token, age) {
  const policy = env.portal ? 'SameSite=None; Partitioned' : 'SameSite=Strict';
  return cookieName(env) + '=' + token + '; Path=/; Secure; HttpOnly; ' + policy + '; Max-Age=' + age;
}

function tokenFrom(request, env) {
  const sessionName = cookieName(env);
  const entries = (request.headers.get('Cookie') || '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(sessionName + '='));
  if (entries.length !== 1) return null;
  const value = entries[0].slice(sessionName.length + 1);
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

// Rotating the password changes the session namespace, including for old cookies.
async function tokenHash(token, env) {
  if (env.portal) token = 'portal:' + token;
  if (env.secretOwner) return env.secretOwner.sessionHash(token);
  const data = new TextEncoder().encode(env.OWNER_VERIFIER + ':' + token);
  return hex(await crypto.subtle.digest('SHA-256', data));
}

export function loginPrompt(env) {
  if (env.secretOwner) return { method: 'password' };
  const settings = passwordSettings(env.OWNER_VERIFIER);
  return settings ? { salt: settings.salt } : null;
}

export async function ownerExpiry(request, env) {
  const token = tokenFrom(request, env);
  if (!token || !loginPrompt(env)) return 0;
  const { results } = await env.DB.prepare('SELECT expires_at FROM owner_sessions WHERE token_hash = ?')
    .bind(await tokenHash(token, env))
    .all();
  const expires = results[0]?.expires_at;
  return expires > Date.now() ? expires : 0;
}

const revoke = (env, hash) =>
  env.DB.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').bind(hash);

// The session lifecycle is independent of the authenticator. Future WebAuthn
// assertions must be verified before calling this same issuance function.
async function issueSessionHeaders(request, env) {
  const now = Date.now();
  const token = nonce(32);
  const previous = tokenFrom(request, env);
  const queries = [env.DB.prepare('DELETE FROM owner_sessions WHERE expires_at <= ?').bind(now)];
  if (previous) queries.push(revoke(env, await tokenHash(previous, env)));
  queries.push(
    env.DB.prepare('INSERT INTO owner_sessions(token_hash,expires_at) VALUES (?,?)').bind(
      await tokenHash(token, env),
      now + sessionSeconds * 1000,
    ),
  );
  // A new button install has nothing to show on the dashboard until the
  // first page view. Offer the snippet immediately after a successful login.
  if (env.secretOwner)
    queries.push(env.DB.prepare('SELECT 1 FROM daily_views WHERE site_id = ? LIMIT 1').bind('homepage'));
  const results = await env.DB.batch(queries);
  const headers = { 'Set-Cookie': cookie(env, token, sessionSeconds) };
  if (env.secretOwner && !results.at(-1).results.length) headers['X-OVM-Setup'] = 'embed';
  return headers;
}

export async function jsonBody(request, limit = 256) {
  // Limit the entire body even for requests without a Content-Length.
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let data = '',
    size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    data += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(data + decoder.decode());
  } catch {
    return null;
  }
}

export function sameOriginJSON(request, url) {
  return (
    request.headers.get('Origin') === url.origin &&
    request.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json' &&
    (!request.headers.has('Sec-Fetch-Site') || request.headers.get('Sec-Fetch-Site') === 'same-origin')
  );
}

export async function authAction(request, url, env, headers) {
  const respond = (status, extra = {}) =>
    new Response(null, { status, headers: { ...headers, ...extra } });
  if (request.method !== 'POST') return respond(405, { Allow: 'POST' });
  if (!sameOriginJSON(request, url)) return respond(403);
  if (url.pathname === '/api/owner/logout') {
    const token = tokenFrom(request, env);
    if (token) await revoke(env, await tokenHash(token, env)).run();
    return respond(204, { 'Set-Cookie': cookie(env, '', 0) });
  }
  const settings = passwordSettings(env.OWNER_VERIFIER);
  if ((!env.secretOwner && !settings) || !env.OWNER_LOGIN_LIMIT) return respond(503);
  if (
    env.secretOwner &&
    url.protocol !== 'https:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    return respond(403);
  // One owner per deployment. Rate limit login attempts at the edge without
  // persisting IPs, and never rate limit logouts or ongoing sessions.
  const { success } = await env.OWNER_LOGIN_LIMIT.limit({ key: 'owner-password' });
  if (!success) return respond(429, { 'Retry-After': '60' });
  const login = await jsonBody(request, env.secretOwner ? 32768 : 256);
  const valid = env.secretOwner
    ? env.secretOwner.matches(login?.password)
    : await verifyPassword(login?.credential, settings);
  if (!valid) return respond(401);
  return respond(204, await issueSessionHeaders(request, env));
}
