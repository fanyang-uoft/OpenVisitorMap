import { embedCode } from './snippet.js';
const $ = (id) => document.getElementById(id);
const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
function error(text) {
  $('error').textContent = text;
  $('error').hidden = !text;
}
function showLogin() {
  $('ready').hidden = true;
  $('title').textContent = 'Your map is set up';
  $('status').textContent = 'Sign in and open Settings to manage your map.';
  $('dashboard').href = '/#login';
  $('dashboard').textContent = 'Log in →';
  $('dashboard').hidden = false;
}
function refreshCode() {
  $('copy').textContent = 'Copy embed code';
  error('');
  try {
    $('snippet').value = embedCode(location.origin, $('tags').value);
    $('copy').disabled = false;
  } catch (e) {
    $('snippet').value = '';
    $('copy').disabled = true;
    error(e.message);
  }
}
function showSettings(data) {
  const welcome = location.hash === '#embed';
  if (welcome) {
    document.title = 'Add your map · OpenVisitorMap';
    $('title').textContent = 'Add your map';
    $('account').hidden = $('custom').hidden = true;
  } else {
    $('email').value = data.email;
  }
  $('status').textContent = data.homepage;
  $('instructions').textContent =
    location.protocol === 'https:'
      ? 'Paste this code on your website where the map should appear.'
      : 'Local preview. Deploy before adding this code to a live site.';
  $('ready').hidden = $('dashboard').hidden = false;
  refreshCode();
}
$('tags').oninput = refreshCode;
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('snippet').value);
    $('copy').textContent = 'Copied';
  } catch {
    $('snippet').select();
    error('Copy the selected text using your keyboard.');
  }
};
async function start() {
  const r = await fetch('/api/setup', options);
  if (r.status === 401) return showLogin();
  const data = await r.json();
  if (!r.ok) {
    $('status').textContent = data.error;
    return;
  }
  showSettings(data);
}
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
start().catch(() => {
  $('status').textContent = 'Unable to check the installation. Refresh to try again.';
});
