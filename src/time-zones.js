// Read on each refresh so a tab can follow the viewer across time zones.
export function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// The region is a read-only report parameter. Keep the browser's spelling of
// IANA aliases so a newer server never hands back an ID the browser can't use.
export function viewerZone(params, fixedZone) {
  if (fixedZone) return fixedZone;
  const values = params.getAll('tz');
  if (!values.length) return 'UTC';
  const [zone] = values;
  if (values.length !== 1 || !zone || zone.length > 80) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    // A newly introduced region may be unknown to the Worker's ICU version.
    return 'UTC';
  }
}
