import { el, number } from '../web/map.js';
import { hourLabel } from './refresh.js';

const $ = (id) => document.getElementById(id);
const format = (day, options = { month: 'short', day: 'numeric' }) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
const dated = (day) => format(day, { month: 'short', day: 'numeric', year: 'numeric' });
const range = (a, b) =>
  a === b ? dated(a) : (a.slice(0, 4) === b.slice(0, 4) ? format(a) : dated(a)) + ' – ' + dated(b);
const views = (n) => number(n) + (n === 1 ? ' view' : ' views');
const niceStep = (max) =>
  [1, 2, 3, 4, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100].find((v) => v * 4 >= max) ||
  Math.ceil(max / 400) * 100;

function nameOf(point, unit, short = false) {
  if (unit === 'Hourly') return hourLabel(point.hour, short);
  if (unit === 'Monthly')
    return format(point.start, { month: 'short', year: short ? '2-digit' : 'numeric' });
  if (short) return format(point.start);
  if (unit === 'Weekly') return range(point.start, point.end);
  return format(point.start, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export function createTrend(onSelect, onBack) {
  const chart = $('days'),
    scroll = $('scroll-days'),
    box = $('readout'),
    plot = scroll.parentElement;
  $('trend-back').onclick = onBack;
  const hide = () => {
    box.hidden = true;
  };
  function show(button, title, n) {
    box.replaceChildren(el('strong', '', title), el('span', '', views(n)));
    box.hidden = false;
    const pos = button.getBoundingClientRect(),
      rect = plot.getBoundingClientRect();
    const x = pos.left + pos.width / 2 - rect.left;
    box.style.left =
      Math.min(Math.max(0, x - box.offsetWidth / 2), Math.max(0, plot.clientWidth - box.offsetWidth)) +
      'px';
    const bar = button.firstElementChild.getBoundingClientRect();
    box.style.top = Math.max(-15, bar.top - rect.top - box.offsetHeight - 7) + 'px';
  }
  // Follow the newest bar until the reader scrolls back. Store the first
  // visible bar rather than a pixel offset so rotation preserves the date.
  let firstBar = null,
    viewWidth,
    chartWidth;
  function layout() {
    hide();
    const bars = chart.children;
    if (!bars.length || !chart.clientWidth) return;
    viewWidth = scroll.clientWidth;
    chartWidth = chart.clientWidth;
    const step = chartWidth / bars.length;
    const allHoursFit = chart.dataset.range.endsWith('/Hourly') && step >= 54;
    const wanted = allHoursFit
      ? bars.length
      : Math.min(bars.length, Math.max(2, Math.floor(chartWidth / 74) + 1));
    const ticks = new Set(
      Array.from({ length: wanted }, (_, i) =>
        Math.round((i * (bars.length - 1)) / Math.max(wanted - 1, 1)),
      ),
    );
    for (let i = 0; i < bars.length; i++) {
      const label = bars[i].lastElementChild;
      label.hidden = !ticks.has(i);
      if (!label.hidden) {
        const x = (i + 0.5) * step,
          half = label.offsetWidth / 2;
        label.style.marginLeft = Math.min(chartWidth - half, Math.max(x, half)) - x + 'px';
      }
    }
    scroll.scrollLeft = firstBar === null ? scroll.scrollWidth : firstBar * step;
  }
  const observer = new ResizeObserver(layout);
  observer.observe(chart);
  observer.observe(scroll);
  scroll.onscroll = () => {
    hide();
    // Resizing can clamp scrollLeft before ResizeObserver runs.
    if (scroll.clientWidth !== viewWidth || chart.clientWidth !== chartWidth) return;
    firstBar =
      scroll.scrollWidth - viewWidth - scroll.scrollLeft <= 1
        ? null
        : (scroll.scrollLeft * chart.childElementCount) / chartWidth;
  };
  return function drawTrend(trend, drill) {
    const { start, end, today, unit } = trend;
    const hourly = unit === 'Hourly';
    const points = trend.points.filter((p) => !p.legacy);
    const chosen = drill.at(-1)?.hour;
    const active = chosen == null ? -1 : points.findIndex((p) => p.hour === chosen);
    const selected = active < 0 ? null : points[active];
    const max = Math.max(1, ...points.map((p) => p.views));
    const interval = niceStep(max),
      divisions = Math.max(2, Math.ceil(max / interval));
    const scale = divisions * interval;
    const current = today === end;
    const same = chart.dataset.range === [start, end, unit].join('/');
    if (!same) firstBar = null;
    // Restore keyboard navigation without jumping the tooltip to another
    // hour after a mouse click or a tap.
    const focus =
      chart.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
    const formerIndex = Array.from(chart.children).indexOf(document.activeElement);
    chart.dataset.range = [start, end, unit].join('/');
    $('trend-label').textContent = unit + ' Visits';
    $('trend-range').textContent =
      range(start, end) +
      (selected ? ' · ' + nameOf(selected, unit) + ' · ' + views(selected.views) : '');
    $('trend-back').hidden = !drill.length;
    const ticks = $('ticks');
    ticks.replaceChildren();
    for (let i = 0; i <= divisions; i++) {
      const tick = el('span', '', number(interval * i));
      tick.style.bottom = (100 * i) / divisions + '%';
      ticks.append(tick);
    }
    hide();
    chart.replaceChildren();
    chart.style.setProperty('--point-count', points.length);
    chart.classList.toggle('filtered', !!selected);
    let focusIndex =
      same && focus && formerIndex >= 0 && formerIndex < points.length
        ? formerIndex
        : active < 0
          ? points.length - 1
          : active;
    points.forEach((p, i) => {
      const title = nameOf(p, unit);
      const partial = current && i === points.length - 1;
      const btn = el('button');
      btn.tabIndex = i === focusIndex ? 0 : -1;
      btn.setAttribute('aria-label', title + ' · ' + views(p.views) + (partial ? ' so far' : ''));
      if (hourly && onSelect) btn.setAttribute('aria-pressed', String(i === active));
      const bar = el('i', !p.views ? 'empty-bar' : '');
      bar.style.height = (100 * p.views) / scale + '%';
      const lab = el(
        'span',
        'axis-label',
        partial && unit === 'Daily' ? 'Today' : nameOf(p, unit, true),
      );
      lab.setAttribute('aria-hidden', 'true');
      btn.append(bar, lab);
      const reveal = () => show(btn, title, p.views);
      // A redraw can put a different bar under a stationary cursor.
      // Wait for a real move before opening its tooltip.
      btn.onpointermove = () => {
        if (box.hidden) reveal();
      };
      btn.onpointerleave = btn.onblur = hide;
      btn.onfocus = () => {
        chart.children[focusIndex].tabIndex = -1;
        btn.tabIndex = 0;
        focusIndex = i;
        if (btn.matches(':focus-visible')) reveal();
      };
      btn.onclick = () => {
        if (!onSelect) return reveal();
        hide();
        if (hourly) {
          const day = end.slice(0, 4) === today.slice(0, 4) ? format(end) : dated(end);
          onSelect({ from: end, to: end, hour: p.hour, label: day + ' · ' + hourLabel(p.hour, true) });
        } else onSelect({ from: p.start, to: p.end, label: range(p.start, p.end) });
      };
      btn.onkeydown = (e) => {
        const dest = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: points.length - 1 }[e.key];
        if (dest === undefined) return;
        e.preventDefault();
        chart.children[dest]?.focus();
      };
      chart.append(btn);
    });
    layout();
    if (focus) {
      chart.children[focusIndex]?.focus({ preventScroll: true });
      if (!same) hide();
    }
  };
}
