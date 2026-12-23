import assert from 'node:assert/strict';
import { nonce, passwordVerifier } from '../src/password.js';
import { createStage } from '../src/stage.js';

export const origin = 'https://map.example.org';
const app = createStage({});
export const send = (env, action, body, headers = {}) =>
  app.fetch(
    new Request(origin + '/api/owner/' + action, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );

export async function identity(t, env) {
  const credential = nonce(32);
  env.OWNER_VERIFIER = await passwordVerifier(credential, nonce(16));
  env.OWNER_LOGIN_LIMIT = { limit: async () => ({ success: true }) };
  const login = async (headers = {}) => send(env, 'login', { credential }, headers);
  const result = await login();
  assert.equal(result.status, 204);
  const cookie = result.headers.get('Set-Cookie').split(';')[0];
  const auth = { Cookie: cookie };
  return {
    login,
    credential,
    cookie,
    headers: () => auth,
    request(url) {
      return new Request(url, { headers: auth });
    },
  };
}
