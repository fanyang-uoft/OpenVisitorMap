import { localZone } from '../src/time-zones.js';
import { createTrend } from './trend.js';
import { sourceKey, sourceLabel } from '../src/sources.js';
import { setReportZone, autoRefresh, fullDate, updatedLabel } from './refresh.js';
import { drawMap, number, el, placeName, countryName, relativeTime } from '../web/map.js';
import details from './admin.html';
import { endSession } from './session.js';
import { visitCenter, createVisitMap } from './visit-map.js';

const $ = (id) => document.getElementById(id);
// This template is bundled only in the owner-only module. It contains
// static markup, never visit data. Both modes use the same masthead and chart.
const sections = document.createElement('template');
sections.innerHTML = details;
document.querySelector('.atlas').replaceWith(sections.content.querySelector('.atlas'));
document.querySelector('.trend').after(sections.content.querySelector('.columns'));
document.body.classList.remove('public-page');
const locationDialog = $('visit-location');
const openVisitMap = createVisitMap(locationDialog);
const topCountries = $('countries').closest('section');
const periods = ['1', '7', '30', '90', 'all'];
const params = new URLSearchParams(location.search);
const requested = params.get('site');
const drill = [];
let period = periods.includes(params.get('days')) ? params.get('days') : 'all';
let site,
  data,
  map,
  filter = null,
  source = null,
  cursor = null;
let revision = 0,
  busy = false,
  pageBusy = false,
  currentQuery = '',
  viewer = localZone();

async function defaultId() {
  if (requested && /^[a-z0-9-]{1,48}$/.test(requested)) return requested;
  const response = await fetch('/api/default');
  if (!response.ok) throw new Error('Site unavailable');
  return (await response.json()).id;
}

function flag(code) {
  if (!code) return el('span', 'emblem');
  const img = el('img', 'emblem');
  img.alt = '';
  img.onerror = () => img.replaceWith(el('span', 'emblem'));
  img.src = './flags/' + code.toLowerCase() + '.svg';
  return img;
}

function back() {
  if (!drill.length) return;
  drill.pop();
  change();
}

const drawTrend = createTrend((step) => {
  if (busy && currentQuery !== queryString()) return;
  if (step.hour !== undefined && drill.at(-1)?.hour !== undefined) {
    const previous = drill.pop();
    if (previous.hour === step.hour) return change();
  }
  drill.push(step);
  change();
}, back);

function countryRanking() {
  const counts = new Map();
  for (const { country, views } of data.locations)
    counts.set(country, (counts.get(country) || 0) + views);
  return [...counts].sort(([a, x], [b, y]) => y - x || countryName(a).localeCompare(countryName(b)));
}

function drawCountries(keepScroll) {
  const countries = countryRanking();
  const root = $('countries');
  const top = keepScroll ? root.scrollTop : 0;
  root.replaceChildren();
  topCountries.hidden = !countries.length;
  for (const [country, views] of countries) {
    const li = el('li'),
      btn = el('button', 'country');
    const left = el('span', 'where');
    left.append(flag(country), el('span', '', countryName(country)));
    btn.style.setProperty('--share', (100 * views) / countries[0][1] + '%');
    btn.setAttribute('aria-pressed', String(country === filter?.country && !filter?.city));
    btn.title = 'Filter by ' + countryName(country);
    btn.append(left, el('strong', '', number(views)));
    btn.onclick = () => selectPlace({ country });
    li.append(btn);
    root.append(li);
  }
  root.scrollTop = top;
}

function toggleSource(host) {
  source = source === host ? null : host;
  change();
}

function drawSources(keepScroll) {
  const rows = data.referrers.filter(({ host }) => host);
  const root = $('referrers');
  const top = keepScroll ? root.scrollTop : 0;
  root.replaceChildren();
  $('sources').hidden = !rows.length;
  for (const { host, views } of rows) {
    const li = el('li'),
      btn = el('button', 'country');
    const name = sourceLabel(host);
    btn.setAttribute('aria-pressed', String(host === source));
    btn.title = 'Filter by ' + name;
    btn.style.setProperty('--share', (100 * views) / rows[0].views + '%');
    btn.append(el('span', 'where', name), el('strong', '', number(views)));
    btn.onclick = () => toggleSource(host);
    li.append(btn);
    root.append(li);
  }
  root.scrollTop = top;
}

function selectPlace(place) {
  filter =
    place && filter && ['country', 'region', 'city'].every((k) => place[k] === filter[k]) ? null : place;
  change();
}

function clearFilter(key) {
  if (key === 'time' || key === 'all') drill.length = 0;
  if (key === 'place' || key === 'all') filter = null;
  if (key === 'source' || key === 'all') source = null;
  change();
}

function drawFilters() {
  for (const btn of $('period').children)
    btn.setAttribute('aria-pressed', String(btn.dataset.days === period));
  const active = [
    ['time', drill.at(-1)?.label],
    ['place', filter && placeName(filter)],
    ['source', sourceLabel(source)],
  ].filter(([, label]) => label);
  for (const group of document.querySelectorAll('.filters')) {
    group.hidden = !active.length;
    group.replaceChildren();
    for (const [key, label] of active) {
      const button = el('button', 'chip');
      button.append(el('span', '', label));
      button.title = label;
      button.setAttribute('aria-label', 'Clear filter for ' + label);
      button.onclick = () => clearFilter(key);
      group.append(button);
    }
    if (active.length > 1) {
      const reset = el('button', 'reset-filters', 'Clear all');
      reset.onclick = () => clearFilter('all');
      group.append(reset);
    }
  }
}

function deviceIcon(device) {
  const paths = {
    Desktop:
      'M4 3.5h16a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z M12 17v4 M8 21h8',
    Mobile: 'M8.5 2h7a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z M11 19h2',
    Tablet: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M10 17h4',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('display', 'none');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[device]);
  svg.append(path);
  return svg;
}

function platformLabel({ os, device }) {
  if (!os && !device) return null;
  const label = el('span', 'platform');
  label.title = [device, os].filter(Boolean).join(' · ');
  if (device) {
    label.append(deviceIcon(device));
    label.append(el('span', 'device', device + (os ? ' · ' : '')));
  }
  if (os) label.append(el('span', '', os));
  return label;
}

function referralLabel({ referrer = '', navigation }) {
  const key = sourceKey(referrer, navigation);
  if (key === null) return null;
  const name = sourceLabel(key);
  const referral = el('span', 'referral', name);
  referral.title = referrer === name.toLowerCase() ? name : name + ' · ' + referrer;
  return referral;
}

function visitPlace(visit) {
  const full = placeName(visit);
  const place = el('span', 'where');
  place.title = full;
  const emblem = flag(visit.country);
  emblem.alt = visit.country ? countryName(visit.country) : '';
  place.append(emblem, el('span', '', visit.city || visit.region || countryName(visit.country)));
  return place;
}

function visitAddress(visit) {
  if (!visit.ip) return null;
  const center = visitCenter(visit.ipPoint);
  if (!center) return visit.ip;
  const locality = placeName(visit);
  const button = el('button', 'ip-map');
  button.type = 'button';
  // Allow long IPv6 addresses to wrap between groups without changing what is copied.
  for (const part of visit.ip.split(/(?<=:)(?!:)/)) {
    if (button.hasChildNodes()) button.append(document.createElement('wbr'));
    button.append(part);
  }
  button.title = 'Approximate IP location · ' + locality;
  button.setAttribute('aria-label', visit.ip + ' · ' + button.title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', locationDialog.id);
  button.onclick = () => openVisitMap(center, locality);
  return button;
}

function visitRow(visit) {
  const row = el('tr', 'visit');
  const cell = (name, value) => {
    const td = el('td', name);
    if (value) td.append(value);
    row.append(td);
    return td;
  };
  cell('location', visitPlace(visit));
  const network = cell('network', visit.network);
  if (visit.network) network.title = visit.network;
  cell('ip', visitAddress(visit));
  cell('source', referralLabel(visit));
  cell('client', platformLabel(visit));
  const time = el('time', '', relativeTime(visit.at));
  time.dateTime = new Date(visit.at).toISOString();
  const timestamp = fullDate(visit.at);
  const detail = {
    reload: 'Page reload',
    back_forward: 'History navigation',
  }[visit.navigation];
  time.title = detail ? timestamp + ' · ' + detail : timestamp;
  time.setAttribute('aria-label', time.title);
  row.onpointerenter = () => map?.highlight(visit);
  row.onpointerleave = () => map?.highlight(null);
  cell('time', time);
  return row;
}

function queryString() {
  const query = new URLSearchParams({ days: period, tz: viewer });
  const step = drill.at(-1);
  if (step) {
    query.set('from', step.from);
    query.set('to', step.to);
    if (step.hour !== undefined) query.set('hour', step.hour);
  }
  if (filter) {
    query.set('country', filter.country);
    if (filter.city) {
      query.set('city', filter.city);
      query.set('region', filter.region || '');
    }
  }
  if (source !== null) query.set('source', source);
  return query.toString();
}

async function read(path) {
  const r = await fetch('/api/owner/sites/' + encodeURIComponent(site) + '/' + path, {
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'manual',
  });
  if (
    r.type === 'opaqueredirect' ||
    r.status === 401 ||
    r.status === 403 ||
    (r.ok && !r.headers.get('content-type')?.includes('application/json'))
  ) {
    endSession();
    throw new Error('Sign-in required');
  }
  if (r.status === 409) throw new RangeError('Period rolled over');
  if (!r.ok) throw new Error('Report unavailable');
  return r.json();
}

function renderFeed({ visits, next }, append = false) {
  const list = $('visits');
  if (!append) list.replaceChildren();
  list.append(...visits.map(visitRow));
  list.closest('table').hidden = !list.childElementCount;
  cursor = next;
  $('more').hidden = cursor === null;
  $('more-label').textContent = 'Load more';
  $('less').hidden = list.childElementCount <= data.feed.visits.length;
  $('message').textContent = list.childElementCount
    ? ''
    : data.total
      ? 'No individual records available.'
      : 'No visits found.';
}

function updateVisitActions() {
  $('more').disabled = $('less').disabled = busy || pageBusy;
}

function showLess() {
  if (busy || pageBusy || !data) return;
  renderFeed(data.feed);
  const title = $('recent-title');
  title.focus({ preventScroll: true });
  title.scrollIntoView({ block: 'start' });
}

async function loadMore() {
  if (busy || pageBusy || !cursor) return;
  if (viewer !== localZone()) return show();
  const n = revision;
  pageBusy = true;
  updateVisitActions();
  try {
    const page = await read('visits?' + currentQuery + '&before=' + cursor);
    if (n === revision) renderFeed(page, true);
  } catch {
    if (n === revision) $('more-label').textContent = 'Retry';
  } finally {
    pageBusy = false;
    updateVisitActions();
  }
}

function render(report, feed, keepScroll) {
  const rankings = document.querySelector('.rankings');
  // A filter can shorten either ranking above the feed.
  const anchor = rankings.getBoundingClientRect().bottom <= 0 ? $('recent-title') : rankings;
  const before = anchor.getBoundingClientRect().top;
  const viewport = map?.viewport();
  data = report;
  setReportZone(data.timeZone);
  $('site').textContent = data.site.name;
  document.title = 'Visitor Map · ' + data.site.name;
  $('total').textContent = number(data.lifetime);
  for (const [id, n] of Object.entries(data.totals)) $(id).textContent = number(n);
  $('report').hidden = false;
  map?.destroy();
  map = drawMap($('map'), data.locations, {
    onSelect: selectPlace,
    interactive: true,
    viewport,
    emptyMessage: data.total ? 'No city-level locations available.' : '',
  });
  drawTrend(data.trend, drill);
  drawCountries(keepScroll);
  drawSources(keepScroll);
  renderFeed(feed);
  rankings.hidden = topCountries.hidden && $('sources').hidden;
  if (before < 0 && !anchor.hidden) window.scrollBy(0, anchor.getBoundingClientRect().top - before);
}

async function show(auto = false) {
  if (auto && (busy || pageBusy || document.hidden || locationDialog.open)) return;
  const zone = localZone();
  if (viewer !== zone) {
    viewer = zone;
    // A date or hour selected in the previous zone may no longer be valid.
    drill.length = 0;
    drawFilters();
  }
  const n = ++revision;
  const query = queryString();
  const same = data && currentQuery === query;
  busy = true;
  $('refresh').disabled = true;
  updateVisitActions();
  try {
    site ||= await defaultId();
    const report = await read(
      'report?' + query + (auto && same ? '&since=' + encodeURIComponent(data.version) : ''),
    );
    if (n !== revision) return;
    if (!report.unchanged) {
      // Keep the first page and its cursor intact for Show less, even after a refresh.
      const opened = same ? $('visits').childElementCount : 0;
      const feed = { visits: [...report.feed.visits], next: report.feed.next };
      while (feed.next && feed.visits.length < opened) {
        const page = await read('visits?' + query + '&before=' + feed.next);
        if (n !== revision) return;
        feed.visits.push(...page.visits);
        feed.next = page.next;
      }
      // Don't replace the dialog's trigger if a background update finished mid-preview.
      if (auto && locationDialog.open) return;
      currentQuery = query;
      render(report, feed, same);
    }
    $('progress').hidden = true;
    $('updated').textContent = updatedLabel();
  } catch (error) {
    if (n !== revision) return;
    if (error instanceof RangeError && drill.length) {
      drill.length = 0;
      return change();
    }
    $('report').hidden = !same;
    $('progress').hidden = false;
    $('progress').textContent = same
      ? 'Update failed. Showing the previous report.'
      : 'Unable to load visitor data. Please refresh the report.';
  } finally {
    if (n === revision) {
      busy = false;
      $('refresh').disabled = false;
      updateVisitActions();
    }
  }
}

function change() {
  // Only offset changes to rows that are already above the viewport.
  const anchor = $('visits').getBoundingClientRect().top < 0 ? $('visits') : $('map');
  const before = anchor.getBoundingClientRect().top;
  drawFilters();
  if (before < 0) window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  show();
}

$('period').onclick = (event) => {
  const next = event.target.closest('button')?.dataset.days;
  if (!next || (period === next && !drill.length)) return;
  period = next;
  drill.length = 0;
  const url = new URL(location.href);
  url.searchParams.set('days', period);
  history.replaceState(null, '', url);
  change();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !locationDialog.open && drill.length && !e.target.closest?.('#map')) back();
});
$('more').onclick = loadMore;
$('less').onclick = showLess;
$('refresh').onclick = () => show();
setInterval(() => {
  if (document.hidden) return;
  for (const t of document.querySelectorAll('#visits time'))
    t.textContent = relativeTime(Date.parse(t.dateTime));
}, 30000);
autoRefresh(() => show(true));
drawFilters();
show();
