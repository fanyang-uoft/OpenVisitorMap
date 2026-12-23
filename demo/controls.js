// Only the current view and reporting period travel between demo pages.
function switchView(admin) {
  const url = new URL('./', location.href);
  if (admin) url.searchParams.set('view', 'admin');
  url.searchParams.set('days', document.querySelector('#period [aria-pressed="true"]').dataset.days);
  location.replace(url.href);
}

export function endSession() {
  switchView(false);
}

export async function openDashboard() {
  const button = document.getElementById('access');
  button.disabled = false;
  if (new URLSearchParams(location.search).get('view') === 'admin') {
    button.textContent = 'Logout';
    button.title = 'Return to the public map';
    button.onclick = endSession;
    await import('../stage/visit.js');
    return true;
  }

  const dialog = document.getElementById('login');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', dialog.id);
  button.onclick = () => dialog.showModal();
  document.getElementById('cancel-login').onclick = () => dialog.close();
  document.getElementById('submit-login').onclick = () => switchView(true);
  return false;
}
