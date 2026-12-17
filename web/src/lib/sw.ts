/**
 * Registers the service worker (web/public/sw.js) in production builds. The build's sha goes in its URL: the worker names
 * its cache after it, and a new URL makes the browser install the new release's worker.
 */
export function registerServiceWorker(nav: Navigator, build: string, production: boolean): void {
  if (!production || !("serviceWorker" in nav)) return;
  nav.serviceWorker.register(`/sw.js?v=${encodeURIComponent(build)}`, { scope: "/" }).catch(() => {
    // no worker (private mode, unsupported): the app still works online
  });
}
