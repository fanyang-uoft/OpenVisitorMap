export function inPortal(pathname = globalThis.location?.pathname) {
  return pathname === '/api/portal';
}

export function ownerPath(resource) {
  return (inPortal() ? '/api/portal/owner/' : '/api/owner/') + resource;
}
