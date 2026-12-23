// Paste this script where the responsive map should appear. No external dependencies.
(() => {
  const script = document.currentScript;
  const site = script?.dataset.site || '';
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(site)) return;
  const origin = new URL(script.src).origin;
  const days = ['all', '7', '30', '90'].includes(script.dataset.days) ? script.dataset.days : '30';
  const frame = document.createElement('iframe');
  frame.title = 'OpenVisitorMap visitor map';
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText =
    'display:block;width:100%;max-width:780px;aspect-ratio:1.95;min-height:216px;border:0;margin:auto';
  script.after(frame);

  // Multiple widgets on one page share one counter per navigation.
  const key = Symbol.for('ovm:' + origin + ':' + site);
  function linkSource() {
    // Only the homepage uses these links. Never forward arbitrary query values.
    if (site !== 'homepage') return '';
    const tags = new URL(window.location.href).searchParams.getAll('src');
    if (tags.length !== 1) return '';
    if (tags[0] === 'rg') return 'researchgate.net';
    if (tags[0] === 'or') return 'openreview.net';
    if (tags[0] === 'orcid') return 'orcid.org';
    if (tags[0] === 'cv') return 'cv';
    for (const pair of (script.dataset.sources || '').split(',')) {
      const [key, host] = pair.split('=');
      if (key === tags[0] && /^[a-z][a-z0-9_-]{0,31}$/.test(key) && host && /^[a-z0-9.-]+$/.test(host))
        return host;
    }
    return '';
  }
  function referralSource() {
    try {
      if (!document.referrer) return linkSource();
      const url = new URL(document.referrer);
      // A PDF viewer may report the site's own origin or a local file.
      if (url.origin === window.location.origin || url.protocol === 'file:') {
        return linkSource() === 'cv' ? 'cv' : '';
      }
      if (!['https:', 'http:'].includes(url.protocol)) return '';
      const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
      if (
        host === window.location.hostname.replace(/^www\./, '') ||
        host === new URL(origin).hostname ||
        !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(host) ||
        /\.(internal|localhost|local|lan|home|arpa)$/.test(host)
      )
        return '';
      return host;
    } catch {
      return '';
    }
  }
  function sourceBody(restored) {
    if (script.dataset.referrers !== 'true') return;
    // document.referrer may still point to the original page on a reload or history visit.
    if (restored) return 'nav=back_forward';
    const performance = window.performance;
    const type = performance?.getEntriesByType?.('navigation')?.[0]?.type;
    if (type === 'reload' || type === 'back_forward') return 'nav=' + type;
    if (!type) {
      const legacy = performance?.navigation?.type;
      if (legacy === 1) return 'nav=reload';
      if (legacy === 2) return 'nav=back_forward';
    }
    return 'ref=' + referralSource();
  }
  const count = async (restored = false) => {
    if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
    await fetch(origin + '/api/sites/' + site + '/view', {
      method: 'POST',
      body: sourceBody(restored),
      credentials: 'omit',
      keepalive: true,
      referrerPolicy: 'no-referrer',
    });
  };
  function start() {
    // Reserve layout immediately, then include this view in the very first report.
    // Even a blocked or stalled counter must leave the read-only map usable.
    if (!window[key]) {
      window[key] = count().catch(() => {});
      // A return via the browser's page cache is another visit. A tab switch is not.
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) window[key] = count(true).catch(() => {});
      });
    }
    const show = () => {
      if (!frame.src) frame.src = origin + '/embed?site=' + site + '&days=' + days;
    };
    const fallback = setTimeout(show, 1800);
    window[key].then(() => {
      clearTimeout(fallback);
      show();
    });
  }
  if (document.prerendering) document.addEventListener('prerenderingchange', start, { once: true });
  else start();
})();
