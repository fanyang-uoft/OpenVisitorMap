// The wizard, the CLI and the Worker all validate the same HTTPS origin.
export function homepageOrigin(value) {
  if (typeof value !== 'string') throw new Error('Enter an HTTPS website address.');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Set HOMEPAGE_ORIGIN to your HTTPS homepage origin.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.href !== url.origin + '/' ||
    url.hostname.includes('*') ||
    /^(example\.(com|org|net))$/.test(url.hostname)
  )
    throw new Error('Use your HTTPS homepage origin with no path, e.g. https://name.github.io');
  return url.origin;
}

export function validateConfig(vars) {
  const origin = homepageOrigin(vars.HOMEPAGE_ORIGIN);
  if (!['true', 'false'].includes(vars.RECORD_VISITOR_IP ?? 'false'))
    throw new Error('RECORD_VISITOR_IP must be the string true or false.');
  return { origin };
}
