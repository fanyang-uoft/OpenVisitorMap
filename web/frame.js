import { drawMap, el, getReport, number } from './map.js';
const params = new URLSearchParams(location.search);
const site = params.get('site');
const days = params.get('days') || '30';
const root = document.getElementById('map');
getReport(site, days)
  .then((data) => {
    const views = data.lifetime ?? data.total;
    const count = el('p', 'view-total');
    count.append(el('strong', '', number(views)), views === 1 ? ' total view' : ' total views');
    root.before(count);
    const href = '/?' + new URLSearchParams({ site: data.site.id, days });
    drawMap(root, data.locations, { openReport: href });
  })
  .catch(() => {
    root.textContent = 'Visitor map unavailable';
  });
