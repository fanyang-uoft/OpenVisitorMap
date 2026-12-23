import { localZone } from '../src/time-zones.js';

export let timeZone;
let date, clock;
export function setReportZone(zone = localZone()) {
  if (zone === timeZone) return;
  timeZone = zone;
  date = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  clock = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}
setReportZone();

export function fullDate(ms) {
  return date.format(ms) + ' · ' + clock.format(ms);
}

export function hourLabel(hour, compact = false) {
  const label = clock.format(hour * 3600000);
  if (!compact) return label;
  // Keep both occurrences of 01:00 distinct when the clocks turn back.
  const short = label.slice(0, 5);
  const repeats = (h) => clock.format(h * 3600000).startsWith(short);
  return repeats(hour - 1) || repeats(hour + 1) ? label : short;
}

export function updatedLabel(now = Date.now()) {
  return 'Updated ' + fullDate(now);
}

// A visible report polls once a minute. Resuming immediately checks for missed changes.
export function autoRefresh(refresh, doc = document, timers = window) {
  let handle;
  function schedule(resuming) {
    timers.clearInterval(handle);
    if (doc.hidden) return;
    if (resuming) refresh();
    handle = timers.setInterval(() => {
      if (!doc.hidden) refresh();
    }, 60000);
  }
  doc.addEventListener('visibilitychange', () => schedule(true));
  schedule(false);
}
