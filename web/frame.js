import { drawMap, el, getReport, number } from './map.js';
const params = new URLSearchParams(location.search);
const site = params.get('site');
const days = params.get('days') || '30';
const root = document.getElementById('map');
getReport(site, days)
  .then((data) => {
    const views = data.lifetime ?? data.total;
    const label = views === 1 ? 'pageview' : 'pageviews';
    root.before(el('p', 'view-total', number(views) + ' ' + label));
    const href = data.reportURL || '/?' + new URLSearchParams({ site: data.site.id, days });
    drawMap(root, data.locations, { openReport: href });
  })
  .catch(() => {
    root.textContent = 'Visitor map unavailable';
  });
