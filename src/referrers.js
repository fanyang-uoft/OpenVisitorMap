// Referrers must never contain a page URL, raw IP, credentials, port or path.
export function validHost(host) {
  return (
    typeof host === 'string' &&
    host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host) &&
    !/\.(?:internal|localhost|local|lan|home|arpa)$/.test(host)
  );
}

// The CV is a document. Keep its explicit source key separate from web hostnames.
export function validSource(value) {
  return value === 'cv' || validHost(value);
}

async function payload(request) {
  const length = Number(request.headers.get('content-length'));
  if (length > 260 || !request.body || !request.headers.get('content-type')?.startsWith('text/plain'))
    return '';
  const reader = request.body.getReader();
  let text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (text.length + value.byteLength > 260) {
        reader.cancel().catch(() => {});
        return '';
      }
      text += new TextDecoder().decode(value);
    }
  } catch {
    return '';
  }
  return text;
}

export async function readSource(request) {
  const text = await payload(request);
  if (text === 'nav=reload') return { host: '', navigation: 'reload' };
  if (text === 'nav=back_forward') return { host: '', navigation: 'back_forward' };
  if (text === 'ref=cv') return { host: 'cv', navigation: 'navigate' };
  // With source reporting off, no body is sent. An explicit ref= means it was
  // on, but no external domain was available.
  if (!text.startsWith('ref=')) return { host: '', navigation: 'unrecorded' };
  const host = text
    .slice(4)
    .toLowerCase()
    .replace(/^www\./, '');
  const self = new URL(request.headers.get('Origin')).hostname.replace(/^www\./, '');
  const external = validHost(host) && host !== self && host !== new URL(request.url).hostname;
  return { host: external ? host : '', navigation: 'navigate' };
}
