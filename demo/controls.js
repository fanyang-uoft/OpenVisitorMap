import { centeredViewport, drawMap } from '../web/map.js';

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

// Use only bundled geography. No tile provider ever receives demo requests.
export const visitCenter = (point) => point;
export function createVisitMap(dialog) {
  const host = dialog.querySelector('#visit-tiles');
  const title = dialog.querySelector('#visit-locality');
  let map;
  dialog.querySelector('#close-location').onclick = () => dialog.close();
  dialog.querySelector('.location-status').hidden = true;
  dialog.onclose = () => map?.destroy();
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };
  return (point, city) => {
    title.textContent = city;
    dialog.showModal();
    map = drawMap(host, [{ city, point, views: 1 }], {
      interactive: true,
      viewport: centeredViewport(point, 7),
    });
  };
}
