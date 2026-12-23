import { validHost } from '../src/referrers.js';

export function embedCode(origin, input = '') {
  const sources = new Map();
  for (const line of input.toLowerCase().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [key, host, ...extra] = line.trim().split('=');
    if (
      !/^[a-z][a-z0-9_-]{0,31}$/.test(key) ||
      ['cv', 'or', 'rg', 'orcid'].includes(key) ||
      !validHost(host) ||
      extra.length ||
      sources.has(key)
    )
      throw new Error('Use one unique tag=domain per line. The tags cv, or, rg and orcid are reserved.');
    sources.set(key, host);
  }
  const pairs = [...sources].map(([key, host]) => key + '=' + host).join(',');
  const attr = pairs ? ' data-sources="' + pairs + '"' : '';
  return (
    '<script async src="' +
    new URL('/widget.js', origin).href +
    '" data-site="homepage" data-days="all" data-referrers="true"' +
    attr +
    ' crossorigin="anonymous" referrerpolicy="no-referrer"></script>'
  );
}
