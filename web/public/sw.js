// despensa's service worker: lets the app open without signal. Hand-written, no dependencies.
// The page registers it as /sw.js?v=<build sha>, so every release gets its own cache and a new worker.
// The API is never touched here: offline writes wait in the app's outbox, and its data in localStorage.

const VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const CACHE = `despensa-${VERSION}`;
// The shell is kept at "/" only: Go's file server answers /index.html with a redirect to ./, and Chrome refuses a
// redirected response as the answer to a navigation.
const SHELL = "/";
// Kept too when they exist; one missing does not fail the install.
const OPTIONAL = ["/icon.svg", "/manifest.webmanifest"];
// How long a navigation waits for the network before the cached shell answers (a weak signal at the market).
const NAV_TIMEOUT = 4000;

/** Whether res can stand in for the app shell: a direct, successful HTML answer. */
const isShell = (res) => res.ok && !res.redirected && (res.headers.get("Content-Type") || "").includes("text/html");

/** The built assets index.html loads (Vite names them /assets/<name>-<hash>.<ext>). */
const assetsOf = (html) => [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]))];

// Install: keep the app shell and the assets it names, so the next start works offline.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const shell = await fetch(SHELL);
      if (!isShell(shell)) throw new Error("no app shell to cache");
      await cache.put(SHELL, shell.clone());
      await cache.addAll(assetsOf(await shell.text()));
      await Promise.all(
        OPTIONAL.map(async (path) => {
          try {
            const res = await fetch(path);
            if (res.ok && !res.redirected) await cache.put(path, res);
          } catch {
            // optional: the app works without it
          }
        }),
      );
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

/** Pages: the network first (the latest release), the cached shell when there is no signal or it takes over NAV_TIMEOUT. */
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const network = fetch(request).then(async (res) => {
    if (isShell(res)) await cache.put(SHELL, res.clone());
    return res;
  });
  const cached = () => cache.match(SHELL);
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(() => resolve("slow"), NAV_TIMEOUT);
  });
  try {
    const first = await Promise.race([network, slow]);
    if (first !== "slow") return first;
    return (await cached()) || (await network); // no shell yet: keep waiting for the network
  } catch (err) {
    const shell = await cached();
    if (shell) return shell;
    throw err;
  } finally {
    clearTimeout(timer);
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
