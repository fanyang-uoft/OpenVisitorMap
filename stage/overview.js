import { drawMap, number } from '../web/map.js';
import { setReportZone } from './refresh.js';

const $ = (id) => document.getElementById(id);

export function renderOverview(data, previous, drawTrend, drill = [], onSelect) {
  setReportZone(data.timeZone);
  $('site').textContent = data.site.name;
  document.title = 'Visitor Map · ' + data.site.name;
  $('total').textContent = number(data.lifetime);
  for (const key of ['today', 'yesterday', 'last7', 'last30', 'last90']) {
    $(key).textContent = number(data.totals[key]);
  }
  $('report').hidden = false;
  const viewport = previous?.viewport();
  previous?.destroy();
  const map = drawMap($('map'), data.locations, {
    onSelect,
    interactive: true,
    viewport,
    emptyMessage: data.total
      ? 'No city-level locations available.'
      : data.lifetime
        ? 'No visits in this selection.'
        : 'No visits yet.',
  });
  drawTrend(data.trend, drill);
  return map;
}
