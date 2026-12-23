import { localZone } from '../src/time-zones.js';
import { createTrend } from './trend.js';
import { setReportZone, autoRefresh, updatedLabel } from './refresh.js';
import { drawMap, number } from '../web/map.js';
import { openDashboard } from './session.js';

const $ = (id) => document.getElementById(id);
const periods = ['1', '7', '30', '90', 'all'];
const params = new URLSearchParams(location.search);
let drawTrend;
let period = periods.includes(params.get('days')) ? params.get('days') : 'all';
let site = params.get('site');
if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(site || '')) site = null;
let map, pending, displayed;
async function update(auto = false) {
  if (auto && pending) return;
  pending?.abort();
  const current = new AbortController();
  pending = current;
  const read = async (path) => {
    const response = await fetch(path, { signal: current.signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Visitor data unavailable');
    return response.json();
  };
  $('refresh').disabled = true;
  for (const btn of $('period').children)
    btn.setAttribute('aria-pressed', String(btn.dataset.days === period));
  try {
    if (!site) site = (await read('/api/default')).id;
    const query = new URLSearchParams({ days: period, tz: localZone() });
    const data = await read('/api/sites/' + encodeURIComponent(site) + '/overview?' + query);
    if (current !== pending) return;
    setReportZone(data.timeZone);
    $('site').textContent = data.site.name;
    document.title = 'Visitor Map · ' + data.site.name;
    $('total').textContent = number(data.total);
    $('unit').textContent = data.total === 1 ? 'view' : 'views';
    $('progress').hidden = true;
    $('report').hidden = false;
    const viewport = map?.viewport();
    map?.destroy();
    map = drawMap($('map'), data.locations, {
      interactive: true,
      viewport,
      emptyMessage: data.total ? 'No city-level locations available.' : 'No visits yet.',
    });
    drawTrend(data.trend, []);
    $('updated').textContent = updatedLabel();
    displayed = period;
  } catch {
    if (current !== pending) return;
    $('report').hidden = displayed !== period;
    $('progress').textContent =
      displayed === period
        ? 'Update failed. Showing the previous report.'
        : 'Unable to load visitor data. Please refresh the report.';
    $('progress').hidden = false;
  } finally {
    if (current === pending) {
      pending = null;
      $('refresh').disabled = false;
    }
  }
}
async function start() {
  if (await openDashboard()) return;
  drawTrend = createTrend();
  $('period').onclick = (event) => {
    const next = event.target.closest('button')?.dataset.days;
    if (!periods.includes(next) || next === period) return;
    period = next;
    const url = new URL(location.href);
    url.searchParams.set('days', period);
    history.replaceState(null, '', url);
    update();
  };
  $('refresh').onclick = () => update();
  autoRefresh(() => update(true));
  update();
}
start();
