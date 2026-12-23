export function inPortal(pathname = globalThis.location?.pathname) {
  return pathname === '/api/portal';
}

export function ownerPath(resource) {
  return (inPortal() ? '/api/portal/owner/' : '/api/owner/') + resource;
}

// The embedded document lives under /api/, while the static demo owns its directory.
export function reportAsset(file, page = location.href) {
  const url = new URL(page);
  return new URL(file, inPortal(url.pathname) ? url.origin : url).href;
}
