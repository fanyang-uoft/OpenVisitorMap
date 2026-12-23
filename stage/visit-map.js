import { reportAsset } from './owner-path.js';

export function visitCenter(point) {
  if (!Array.isArray(point)) return null;
  const [lon, lat] = point;
  if (!Number.isFinite(lat) || Math.abs(lat) > 85.05 || !Number.isFinite(lon) || Math.abs(lon) > 180)
    return null;
  return [lat, lon];
}

let styles;
function loadStyles() {
  return (styles ??= new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = reportAsset('leaflet.css?v=1');
    link.onload = resolve;
    link.onerror = () => {
      link.remove();
      styles = null;
      reject(new Error('Map styles unavailable'));
    };
    document.head.append(link);
  }));
}

// The dialog belongs to the owner module. Only tile indices leave the page.
export function createVisitMap(dialog) {
  const heading = dialog.querySelector('#visit-locality');
  const host = dialog.querySelector('#visit-tiles');
  const status = dialog.querySelector('.location-status');
  const retry = dialog.querySelector('#retry-location');
  let current, map;

  function clear() {
    map?.remove();
    map = null;
    host.replaceChildren();
  }

  function message(text, failed = false) {
    status.hidden = !text;
    status.querySelector('span').textContent = text;
    retry.hidden = !failed;
  }

  async function draw(center) {
    clear();
    message('Loading map…');
    // A second click on the same IP can race the first module download.
    const request = { center };
    current = request;
    const active = () => dialog.open && current === request;
    try {
      const modulePath = reportAsset('leaflet.js?v=1');
      const [L] = await Promise.all([import(modulePath), loadStyles()]);
      if (!active()) return;
      // Closing the dialog can remove the map during a zoom transition.
      map = L.map(host, {
        minZoom: 2,
        maxZoom: 18,
        zoomAnimation: false,
        fadeAnimation: false,
      }).setView(center, 11);
      map.attributionControl.setPrefix(false);
      const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">OpenStreetMap contributors</a>',
        crossOrigin: 'anonymous',
        referrerPolicy: 'strict-origin-when-cross-origin',
        updateWhenIdle: true,
      });
      layer.once('tileload', () => {
        if (active()) message('');
      });
      layer.on('load', () => {
        if (!active()) return;
        const loaded = host.querySelector('.leaflet-tile-loaded');
        message(loaded ? '' : 'Map unavailable', !loaded);
      });
      layer.addTo(map);
      const marker = { interactive: false, fillColor: '#ee652a' };
      L.circleMarker(center, { ...marker, radius: 16, stroke: false, fillOpacity: 0.23 }).addTo(map);
      L.circleMarker(center, { ...marker, radius: 7, color: '#fff', weight: 2.5, fillOpacity: 1 }).addTo(
        map,
      );
    } catch {
      if (active()) message('Map unavailable', true);
    }
  }

  dialog.querySelector('#close-location').onclick = () => dialog.close();
  retry.onclick = () => draw(current.center);
  let backdrop = false;
  dialog.onpointerdown = (e) => {
    backdrop = e.target === dialog;
  };
  dialog.onclick = (e) => {
    if (backdrop && e.target === dialog) dialog.close();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    current = null;
    heading.textContent = '';
    clear();
  };
  return (center, locality) => {
    heading.textContent = locality;
    dialog.showModal();
    draw(center);
  };
}
