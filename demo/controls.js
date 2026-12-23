export async function openDashboard() {
  const params = new URLSearchParams(location.search);
  const admin = params.get('view') === 'admin';
  const tabs = document.querySelectorAll('.demo-view a');
  function updateLinks() {
    const days = new URLSearchParams(location.search).get('days') || 'all';
    for (const link of tabs) {
      const url = new URL(link.href);
      url.searchParams.set('days', days);
      link.href = url.href;
    }
  }
  tabs[Number(admin)].setAttribute('aria-current', 'page');
  updateLinks();
  document.addEventListener('click', (event) => {
    if (event.target.closest('#period')) updateLinks();
  });
  if (admin) await import('../stage/visit.js');
  return admin;
}

export function endSession() {
  location.replace('./');
}
