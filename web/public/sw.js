// despensa's service worker: lets the app open without signal. Hand-written, no dependencies.
// The page registers it as /sw.js?v=<build sha>, so every release gets its own cache and a new worker.
// The API is never touched here: offline writes wait in the app's outbox, and its data in localStorage.

const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = `despensa-${VERSION}`;
const SHELL = ["/", "/index.html"];

/** The built assets index.html loads (Vite names them /assets/<name>-<hash>.<ext>). */
const assetsOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];

// Install: keep the app shell and the assets it names, so the next start works offline.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL);
      const index = await cache.match("/index.html");
      if (index) await cache.addAll(assetsOf(await index.text()));
      await self.skipWaiting();
    })(),
  );
});

// Activate: drop the caches of older releases and take over the open pages.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith("despensa-") && n !== CACHE).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

/** Pages: the network first (the latest release), the cached index.html when there is no signal. */
async function networkFirst(request) {
  try {
    const res = await fetch(request);
    if (res.ok && (res.headers.get("Content-Type") || "").includes("text/html")) {
      const cache = await caches.open(CACHE);
      await cache.put("/index.html", res.clone());
    }
    return res;
  } catch (err) {
    const cache = await caches.open(CACHE);
    const shell = await cache.match("/index.html");
    if (shell) return shell;
    throw err;
  }
}

/** Hashed assets never change: the cache first, else the network, kept for next time. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(networkFirst(request));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(cacheFirst(request));
});
