import { localZone } from '../src/time-zones.js';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';

export const number = (n) => new Intl.NumberFormat('en-US').format(n);
const names = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryName = (code) => (code ? names.of(code) || code : 'Unknown');
export const placeName = (loc) =>
  [...new Set([loc.city, loc.region, countryName(loc.country)].filter(Boolean))].join(', ');
export function relativeTime(ms) {
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) return 'Just now';
  const [value, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day'];
  return value + unit[0] + ' ago';
}
export const el = (tag, cls = '', label = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = label;
  return node;
};
const svgNode = (name, props) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  return node;
};

const land = feature(world, world.objects.countries);
land.features = land.features.filter((f) => f.id !== '010');
const W = 1000,
  H = 458;
const projection = geoNaturalEarth1().fitExtent(
  [
    [12, 12],
    [W - 12, H - 12],
  ],
  land,
);
const outlines = geoPath(projection).digits(1)(land);

export function centeredViewport(point, scale) {
  const [x, y] = projection(point);
  return { scale, x: W / 2 - x * scale, y: H / 2 - y * scale };
}

const locationKey = (loc) => JSON.stringify([loc.country, loc.region, loc.city]);
export function drawMap(
  root,
  locations,
  { onSelect, openReport, interactive = false, viewport, emptyMessage = 'No city coordinates yet' } = {},
) {
  let clickTimer;
  const svg = svgNode('svg', {
    viewBox: '0 0 1000 458',
    role: 'group',
    'aria-label': 'Approximate visitor locations',
  });
  const scene = svgNode('g', {});
  scene.append(svgNode('path', { d: outlines, class: 'land' }));
  svg.append(scene);
  const tooltip = el('div', 'tooltip');
  tooltip.hidden = true;
  const controls = el('div', 'zoom');
  root.replaceChildren(svg, controls, tooltip);
  const pins = [];
  let { scale = 1, x = 0, y = 0 } = viewport || {};
  const points = locations.filter((loc) => loc.point);
  const latest = points.find((p) => p.latest);
  const max = Math.max(1, points[0]?.views || 0);
  // Smaller and most recent markers sit above the larger historical ones.
  const ordered = points.filter((p) => !p.latest).reverse();
  if (latest) ordered.push(latest);
  // Keep the extra hit area behind every visible marker so it can never
  // intercept a click directly on a neighbouring city.
  const targets =
    interactive && points.length ? svgNode('g', { 'aria-hidden': 'true', class: 'pin-targets' }) : null;
  if (targets) scene.append(targets);
  for (const loc of ordered) {
    const [px, py] = projection(loc.point);
    const label = placeName(loc);
    const radius = 3.6 + 6.5 * Math.sqrt(loc.views / max);
    const dot = svgNode('g', {
      class: loc.latest ? 'pin latest' : 'pin',
      tabindex: openReport ? '-1' : '0',
      role: onSelect ? 'button' : 'img',
      'aria-label': label + ' · ' + number(loc.views) + (loc.views === 1 ? ' view' : ' views'),
    });
    dot.append(
      svgNode('circle', { r: radius * 1.55, class: 'halo' }),
      svgNode('circle', { r: radius, class: 'core' }),
    );
    const target = targets && svgNode('circle', { fill: 'transparent' });
    if (target) targets.append(target);
    const show = () => {
      tooltip.replaceChildren(
        el('strong', '', label),
        el('span', '', number(loc.views) + (loc.views === 1 ? ' view' : ' views')),
      );
      if (loc.last) tooltip.append(el('span', '', 'Last visit · ' + relativeTime(loc.last)));
      tooltip.hidden = false;
      const box = dot.getBoundingClientRect(),
        rect = root.getBoundingClientRect();
      const midX = box.left + box.width / 2 - rect.left;
      const midY = box.top - rect.top;
      tooltip.style.left =
        Math.max(5, Math.min(rect.width - tooltip.offsetWidth - 5, midX - tooltip.offsetWidth / 2)) +
        'px';
      tooltip.style.top =
        (midY < tooltip.offsetHeight + 6 ? midY + box.height + 4 : midY - tooltip.offsetHeight - 4) +
        'px';
    };
    const hide = () => {
      tooltip.hidden = true;
    };
    dot.addEventListener('pointerenter', show);
    dot.addEventListener('focus', show);
    dot.addEventListener('pointerleave', hide);
    dot.addEventListener('blur', hide);
    if (target) {
      target.onpointerenter = () => {
        dot.classList.add('nearby');
        show();
      };
      target.onpointerleave = () => {
        dot.classList.remove('nearby');
        hide();
      };
    }
    const pick = (e) => {
      e.stopPropagation();
      show();
      if (onSelect) onSelect(loc);
    };
    if (!openReport) {
      const click = (e) => {
        clearTimeout(clickTimer);
        if (!interactive || e.detail === 0) pick(e);
        else if (e.detail === 1)
          clickTimer = setTimeout(() => {
            if (dot.isConnected) pick(e);
          }, 300);
      };
      dot.addEventListener('click', click);
      target?.addEventListener('click', click);
    }
    dot.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick(e);
      }
      if (e.key === 'Escape') hide();
    });
    scene.append(dot);
    pins.push({ dot, target, px, py, key: locationKey(loc) });
  }
  // The viewBox scales with the layout. Keep a 28 CSS pixel target at any
  // viewport width. Map zoom is cancelled by the same transform as the dot.
  const resize =
    targets &&
    new ResizeObserver(() => {
      const ratio = svg.getScreenCTM()?.a;
      if (ratio) for (const { target } of pins) target.setAttribute('r', 14 / ratio);
    });
  resize?.observe(svg);
  if (openReport) {
    const link = el('a', 'open-report');
    link.href = openReport;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.draggable = false;
    link.setAttribute('aria-label', 'Open visitor report in a new tab');
    svg.replaceWith(link);
    link.append(svg);
    // Preserve native link behavior, except for intentional drag-to-pan gestures.
    let start,
      moved = false;
    link.onpointerdown = (e) => {
      start = [e.clientX, e.clientY];
      moved = false;
    };
    link.onpointermove = (e) => {
      if (start && e.buttons && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 5) moved = true;
    };
    link.onclick = (e) => {
      if (e.detail && moved) e.preventDefault();
    };
  }
  if (!pins.length && emptyMessage) root.append(el('span', 'empty-map', emptyMessage));
  const addControl = (label, glyph, handler) => {
    const btn = el('button', '', glyph);
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.onclick = handler;
    controls.append(btn);
    return btn;
  };
  const plus = addControl('Zoom in', '+', () => zoom(1.65));
  const minus = addControl('Zoom out', '−', () => zoom(1 / 1.65));
  const reset =
    !openReport &&
    addControl('Reset map', '↺', () => {
      scale = 1;
      x = y = 0;
      paint();
    });
  function paint() {
    tooltip.hidden = true;
    x = Math.min(0, Math.max(W * (1 - scale), x));
    y = Math.min(0, Math.max(H * (1 - scale), y));
    scene.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + scale + ')');
    for (const { dot, target, px, py } of pins) {
      const transform = 'translate(' + px + ' ' + py + ') scale(' + 1 / scale + ')';
      dot.setAttribute('transform', transform);
      target?.setAttribute('transform', transform);
    }
    svg.classList.toggle('zoomed', scale > 1);
    plus.disabled = scale >= 10;
    minus.disabled = scale <= 1;
    if (reset) {
      reset.disabled = minus.disabled;
      reset.hidden = interactive && minus.disabled;
    }
  }
  function zoom(by, anchorX = W / 2, anchorY = H / 2) {
    const old = scale;
    scale = Math.max(1, Math.min(10, scale * by));
    x = anchorX + ((x - anchorX) * scale) / old;
    y = anchorY + ((y - anchorY) * scale) / old;
    paint();
  }
  if (interactive) {
    svg.ondblclick = (e) => {
      e.preventDefault();
      clearTimeout(clickTimer);
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      zoom(1.65, p.x, p.y);
    };
  }
  let drag;
  svg.onpointerdown = (e) => {
    if (scale <= 1 || (!openReport && e.target.closest('.pin, .pin-targets'))) return;
    svg.setPointerCapture(e.pointerId);
    svg.classList.add('panning');
    drag = { x, y, startX: e.clientX, startY: e.clientY };
  };
  svg.onpointermove = (e) => {
    if (!drag) return;
    const ratio = 1 / svg.getScreenCTM().a;
    x = drag.x + (e.clientX - drag.startX) * ratio;
    y = drag.y + (e.clientY - drag.startY) * ratio;
    paint();
  };
  const release = () => {
    drag = null;
    svg.classList.remove('panning');
  };
  svg.onlostpointercapture = svg.onpointercancel = svg.onpointerup = release;
  paint();
  let highlighted;
  return {
    destroy() {
      resize?.disconnect();
      clearTimeout(clickTimer);
    },
    viewport: () => ({ x, y, scale }),
    highlight(loc) {
      highlighted?.classList.remove('highlight');
      highlighted = loc && pins.find((pin) => pin.key === locationKey(loc))?.dot;
      highlighted?.classList.add('highlight');
    },
  };
}

export async function getReport(site, days) {
  const query = new URLSearchParams({ days });
  if (days !== 'all') query.set('tz', localZone());
  const response = await fetch('/api/sites/' + encodeURIComponent(site) + '/summary?' + query);
  if (!response.ok) throw new Error('Visitor data unavailable. Check the site ID and database.');
  return response.json();
}
