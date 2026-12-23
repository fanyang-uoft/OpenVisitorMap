// Keep time zone state scoped to the request. The legacy reports default to Toronto.
const hourMs = 3600000;
export const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

export function calendarFor(zone = 'America/Toronto') {
  const clock = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  });

  function localTime(ms) {
    const parts = Object.fromEntries(clock.formatToParts(ms).map((p) => [p.type, p.value]));
    return {
      day: parts.year + '-' + parts.month + '-' + parts.day,
      hour: Number(parts.hour),
      minute: Number(parts.minute),
      zone: parts.timeZoneName,
    };
  }
  const starts = new Map();
  function midnight(day) {
    if (starts.has(day)) return starts.get(day);
    const target = Date.parse(day);
    let ms = target;
    // A change of offset at midnight can skip local 00:00 or make it repeat.
    for (let i = 0; i < 3; i++) {
      const t = localTime(ms);
      ms += target - Date.parse(t.day) - (t.hour * 60 + t.minute) * 60000;
      if (localTime(ms).day === day && localTime(ms - 60000).day < day) break;
    }
    if (localTime(ms).day !== day || localTime(ms - 60000).day === day) {
      let lo = target - 36 * hourMs,
        hi = target + 36 * hourMs;
      while (hi - lo > 60000) {
        const mid = Math.floor((hi + lo) / 120000) * 60000;
        if (localTime(mid).day < day) lo = mid;
        else hi = mid;
      }
      ms = hi;
    }
    starts.set(day, ms);
    return ms;
  }
  // Group by quarter-hours in D1 where local midnight may be off the UTC hour.
  // Fold those buckets into elapsed hours from local midnight for drill-down.
  const step = zone === 'America/Toronto' || zone === 'UTC' ? hourMs : 900000;
  function bucket(index) {
    const stamp = index * step;
    const day = localTime(stamp).day;
    if (step === hourMs) return { day, hour: index };
    const start = midnight(day);
    return { day, hour: start / hourMs + Math.floor((stamp - start) / hourMs) };
  }
  function windows(now, period, params = new URLSearchParams()) {
    const today = localTime(now).day;
    const last90 = shift(today, -89);
    const base = period === 'all' ? '' : shift(today, 1 - Number(period));
    const from = params.get('from');
    const to = params.get('to');
    const hourParam = params.get('hour');
    const validDate = (value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      value >= '1970-01-01' &&
      value <= today &&
      Number.isFinite(Date.parse(value)) &&
      shift(value, 0) === value;
    const narrowed = from !== null || to !== null;
    if (narrowed && (!validDate(from) || !validDate(to) || to < from || to > shift(from, 30)))
      return null;
    const start = from ?? base;
    const end = to ?? today;
    const scan = start && start > last90 ? last90 : start;
    const hour = hourParam === null ? null : Number(hourParam);
    if (
      hour !== null &&
      (!narrowed ||
        start !== end ||
        !/^\d{1,8}(?:\.(?:25|5|75))?$/.test(hourParam) ||
        !Number.isInteger(hour - midnight(start) / hourMs) ||
        hour * hourMs > now ||
        localTime(hour * hourMs).day !== start)
    )
      return null;
    if (start < base) return { expired: true };
    return {
      calendar: { midnight, trend, bucket, step, zone },
      today,
      start,
      end,
      scan,
      hour,
      chartPeriod: narrowed ? (start === end ? '1' : 'range') : period,
      last90,
      last30: shift(today, -29),
      last7: shift(today, -6),
      yesterday: shift(today, -1),
      since: hour === null ? (start ? midnight(start) : 0) : hour * hourMs,
      until:
        hour === null ? midnight(shift(end, 1)) : Math.min(midnight(shift(end, 1)), (hour + 1) * hourMs),
      scanSince: scan ? midnight(scan) : 0,
    };
  }

  function trend(daily, hours, now, period) {
    const first = daily[0].day,
      last = daily.at(-1).day;
    if (period === '1' || (period === 'all' && first === last)) {
      const points = [];
      const counts = new Map(hours);
      let known = 0;
      const until = Math.min(now + 1, midnight(shift(last, 1)));
      for (let ms = midnight(last); ms < until; ms += hourMs) {
        const { hour, zone } = localTime(ms);
        const views = counts.get(ms) || 0;
        known += views;
        points.push({
          hour: ms / hourMs,
          label: (hour % 12 || 12) + (hour < 12 ? ' am ' : ' pm ') + zone,
          views,
        });
      }
      // Older counters have a calendar day but no exact time.
      const unknown = daily[0].views - known;
      if (unknown > 0) points.unshift({ label: 'Time unknown', views: unknown, legacy: true });
      return { unit: 'Hourly', points };
    }
    const unit =
      period !== 'all' || daily.length <= 90 ? 'Daily' : daily.length <= 365 ? 'Weekly' : 'Monthly';
    const points = [];
    for (const { day, views } of daily) {
      const date = new Date(day);
      const key =
        unit === 'Daily'
          ? day
          : unit === 'Weekly'
            ? shift(day, -((date.getUTCDay() + 6) % 7))
            : day.slice(0, 7);
      const prev = points.at(-1);
      if (prev?.key === key) {
        prev.views += views;
        prev.end = day;
      } else points.push({ key, start: day, end: day, views });
    }
    return { unit, points };
  }
  return { localTime, midnight, trend, windows };
}

export const localTime = (ms) => calendarFor().localTime(ms);
export const midnight = (day) => calendarFor().midnight(day);
export const trend = (...args) => calendarFor().trend(...args);
export const windows = (now, period, params, zone) => calendarFor(zone).windows(now, period, params);
