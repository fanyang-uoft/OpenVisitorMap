import { inPortal, ownerPath } from './owner-path.js';
import { passwordCredential } from '../src/password.js';

// Keep navigation on the map origin and carry over only the map's public options.
export function mapURL(href) {
  const current = new URL(href);
  const target = new URL(inPortal(current.pathname) ? current.pathname : '/', current.origin);
  const site = current.searchParams.get('site');
  const period = current.searchParams.get('days');
  if (site && /^[a-z0-9][a-z0-9-]{0,47}$/.test(site)) target.searchParams.set('site', site);
  if (['1', '7', '30', '90', 'all'].includes(period)) target.searchParams.set('days', period);
  return target;
}

export async function sessionLifetime(request = fetch, onSetup) {
  try {
    const response = await request(ownerPath('session'), {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 428) onSetup?.();
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return 0;
    const { remainingMs } = await response.json();
    return Number.isSafeInteger(remainingMs) && remainingMs > 0 ? remainingMs : 0;
  } catch {
    return 0;
  }
}

// A 30-day session exceeds the browser's signed 32-bit timeout limit.
export function scheduleExpiry(deadline, done, timers = window, now = Date.now) {
  const check = () => {
    const remaining = deadline - now();
    if (remaining <= 0) return done();
    timers.setTimeout(check, Math.min(remaining, 86400000));
  };
  check();
}

export function endSession() {
  document.querySelector('main').hidden = true;
  location.replace(mapURL(location.href).href);
}

const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
function submit(action, body) {
  return fetch(ownerPath(action), {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
}

function prepareLogin(button) {
  const dialog = document.getElementById('login');
  const form = document.getElementById('login-form');
  const password = document.getElementById('password');
  const login = document.getElementById('submit-login');
  const close = document.getElementById('cancel-login');
  const error = document.getElementById('login-error');
  function message(text) {
    error.textContent = text;
    error.hidden = !text;
  }
  button.onclick = () => {
    message('');
    form.reset();
    dialog.showModal();
    password.focus();
  };
  button.disabled = false;
  close.onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (login.disabled) event.preventDefault();
  };
  dialog.onclose = () => form.reset();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (login.disabled) return;
    message('');
    login.disabled = close.disabled = password.readOnly = true;
    login.textContent = 'Signing in…';
    try {
      const config = await fetch(ownerPath('password'), {
        ...options,
        signal: AbortSignal.timeout(8000),
      });
      if (!config.ok) throw new Error('Unavailable');
      const { salt, method } = await config.json();
      let body;
      if (method === 'password') {
        if (!window.isSecureContext) return message('Open the map over HTTPS to sign in.');
        body = { password: password.value };
      } else {
        body = { credential: await passwordCredential(password.value, salt) };
      }
      const response = await submit('login', body);
      if (response.status === 401) return message('Incorrect password.');
      if (response.status === 429) return message('Too many attempts. Try again in a minute.');
      if (response.status !== 204) throw new Error('Login failed');
      if (!(await sessionLifetime())) {
        if (!inPortal()) return message('Session unavailable. Check cookies and try again.');
        message('This browser blocked the embedded session. ');
        const link = document.createElement('a');
        link.href = '/#login';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open login in a new tab';
        error.append(link);
        return;
      }
      dialog.close();
      const showEmbed =
        !inPortal() && method === 'password' && response.headers.get('X-OVM-Setup') === 'embed';
      location.replace(showEmbed ? '/setup#embed' : mapURL(location.href).href);
    } catch {
      message('Unable to sign in. Please try again.');
    } finally {
      password.value = '';
      login.disabled = close.disabled = password.readOnly = false;
      login.textContent = 'Login';
      if (dialog.open) password.focus();
    }
  };
  if (location.hash === '#login') {
    history.replaceState(null, '', mapURL(location.href));
    button.click();
  }
}

export async function openDashboard() {
  const button = document.getElementById('access');
  if (!button || (window.self !== window.top && !inPortal())) return false;
  if (inPortal() && window.self === window.top) {
    location.replace('/');
    return true;
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
  const start = Date.now();
  let setup = false;
  const remaining = await sessionLifetime(fetch, () => {
    setup = true;
  });
  if (setup) {
    location.replace('/setup');
    return true;
  }
  if (!remaining) {
    prepareLogin(button);
    return false;
  }
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('ovm-owner') : null;
  if (channel)
    channel.onmessage = (event) => {
      if (event.data === 'logout') endSession();
    };
  const deadline = start + remaining;
  scheduleExpiry(deadline, () => endSession());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() >= deadline) endSession();
  });
  window.addEventListener('pagehide', () => {
    document.querySelector('main').hidden = true;
    channel?.close();
  });
  if (__SHOW_SETTINGS__ && !inPortal()) {
    const embed = document.createElement('a');
    embed.href = '/setup';
    embed.textContent = 'Settings';
    embed.className = 'embed-link';
    button.before(embed);
  }
  button.title = 'Sign out on this browser';
  button.textContent = 'Logout';
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const response = await submit('logout', {});
      if (response.status !== 204) throw new Error('Logout failed');
      channel?.postMessage('logout');
      endSession();
    } catch {
      window.alert('Logout could not be confirmed. Please reconnect and try again.');
      button.disabled = false;
    }
  };
  const modulePath = ownerPath('visit.js?v=30');
  try {
    await import(modulePath);
  } catch {
    if (!(await sessionLifetime())) {
      endSession();
      return true;
    }
    document.getElementById('progress').textContent = 'Unable to load full statistics. Please reload.';
    document.getElementById('refresh').onclick = () => location.reload();
  }
  return true;
}
