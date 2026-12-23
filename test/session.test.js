import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapURL, sessionLifetime, scheduleExpiry } from '../stage/session.js';

test('login keeps the same map and period, with no user-supplied redirect or filters', () => {
  const url = 'https://map.example/dashboard?site=homepage&days=7&source=cv&returnTo=elsewhere#notes';
  assert.equal(mapURL(url).origin, 'https://map.example');
  assert.equal(mapURL(url).href, 'https://map.example/?site=homepage&days=7');
  assert.equal(mapURL('https://map.example/?days=none&site=../x').href, 'https://map.example/');
});

test('anonymous access checks never follow login redirects or treat HTML as an authenticated session', async () => {
  let options;
  const month = 720 * 3600000;
  const result = await sessionLifetime(async (path, opts) => {
    options = { path, ...opts };
    return Response.json({ remainingMs: month });
  });
  assert.equal(result, month);
  assert.equal(options.path, '/api/owner/session');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.cache, 'no-store');
  for (const response of [
    Response.redirect('https://login.example'),
    Response.error(),
    new Response('Access', { status: 403 }),
    new Response('<html>Login</html>'),
    Response.json({ remainingMs: 0 }),
    Response.json({ remainingMs: 'untrusted' }),
  ])
    assert.equal(await sessionLifetime(async () => response), 0);
  assert.equal(
    await sessionLifetime(async () => {
      throw new Error('network unavailable');
    }),
    0,
  );
});

test('720-hour sessions expire on time without overflowing the browser timer', () => {
  let now = 1500000;
  const expiresAt = now + 720 * 3600000;
  let hits = 0;
  const timers = {
    setTimeout(run, delay) {
      assert.ok(delay > 0 && delay <= 2147483647);
      now += delay;
      run();
    },
  };
  scheduleExpiry(
    expiresAt,
    () => {
      hits++;
    },
    timers,
    () => now,
  );
  assert.equal(now, expiresAt);
  assert.equal(hits, 1);
  scheduleExpiry(
    now - 10,
    () => {
      hits++;
    },
    timers,
    () => now,
  );
  assert.equal(hits, 2);
});
