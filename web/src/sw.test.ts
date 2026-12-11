import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerServiceWorker } from "./lib/sw";

// Runs web/public/sw.js against a fake worker scope: its caches, fetch and event listeners.
const source = readFileSync(join(__dirname, "..", "public", "sw.js"), "utf8");

type Listener = (e: unknown) => void;

class FakeCache {
  store = new Map<string, Response>();
  async addAll(urls: string[]) {
    for (const u of urls) {
      const req = new Request(new URL(u, "https://app.test").href);
      this.store.set(req.url, await network(req));
    }
  }
  async put(req: Request | string, res: Response) { this.store.set(typeof req === "string" ? new URL(req, "https://app.test").href : req.url, res); }
  async match(req: Request | string) {
    const url = typeof req === "string" ? new URL(req, "https://app.test").href : req.url;
    return this.store.get(url)?.clone();
  }
}

const shell = '<!doctype html><script type="module" crossorigin src="/assets/index-1.js"></script><link rel="stylesheet" crossorigin href="/assets/index-2.css">';

let caches: Map<string, FakeCache>;
let listeners: Record<string, Listener>;
let network: ReturnType<typeof vi.fn<(req: Request) => Promise<Response>>>;

function load(version = "abc1234") {
  caches = new Map();
  listeners = {};
  network = vi.fn(async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path === "/" || path === "/index.html") return new Response(shell, { headers: { "Content-Type": "text/html" } });
    return new Response(`net ${path}`);
  });
  const cacheStorage = {
    open: async (n: string) => { if (!caches.has(n)) caches.set(n, new FakeCache()); return caches.get(n)!; },
    keys: async () => [...caches.keys()],
    delete: async (n: string) => caches.delete(n),
    match: async (req: Request | string) => { for (const c of caches.values()) { const r = await c.match(req); if (r) return r; } return undefined; },
  };
  const self = {
    location: { href: `https://app.test/sw.js?v=${version}`, origin: "https://app.test" },
    addEventListener: (type: string, fn: Listener) => { listeners[type] = fn; },
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  new Function("self", "caches", "fetch", source)(self, cacheStorage, network);
}

/** Dispatches an install or activate event and waits for what it asked to wait for. */
async function lifecycle(type: "install" | "activate") {
  let wait: Promise<unknown> = Promise.resolve();
  listeners[type]({ waitUntil: (p: Promise<unknown>) => { wait = p; } });
  await wait;
}

/** Dispatches a fetch; resolves to the response the worker gave, or null when it let the browser handle it. */
async function request(path: string, mode: RequestMode = "cors", method = "GET"): Promise<Response | null> {
  const req = new Request(`https://app.test${path}`, { method });
  Object.defineProperty(req, "mode", { value: mode });
  let res: Promise<Response> | null = null;
  listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => { res = p; } });
  return res ? await res : null;
}

beforeEach(() => load());

describe("service worker", () => {
  it("install caches the app shell and the assets it names under the build's cache name", async () => {
    await lifecycle("install");
    expect([...caches.keys()]).toEqual(["despensa-abc1234"]);
    expect([...caches.get("despensa-abc1234")!.store.keys()]).toEqual([
      "https://app.test/", "https://app.test/index.html", "https://app.test/assets/index-1.js", "https://app.test/assets/index-2.css",
    ]);
  });

  it("never answers or caches the API", async () => {
    await lifecycle("install");
    network.mockClear();
    expect(await request("/api/casas/1/list")).toBeNull();
    expect(await request("/api/casas/1/ops", "cors", "POST")).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it("navigations go to the network first and fall back to the cached index.html", async () => {
    await lifecycle("install");
    expect(await (await request("/em-casa", "navigate"))!.text()).toBe("net /em-casa");
    network.mockRejectedValue(new TypeError("offline"));
    expect(await (await request("/dieta", "navigate"))!.text()).toBe(shell);
  });

  it("offline with the assets cached, the whole app opens", async () => {
    await lifecycle("install");
    network.mockRejectedValue(new TypeError("offline"));
    expect(await (await request("/", "navigate"))!.text()).toBe(shell);
    expect(await (await request("/assets/index-1.js"))!.text()).toBe("net /assets/index-1.js");
  });

  it("assets come from the cache first, fetched and kept the first time", async () => {
    const first = await request("/assets/index-1.js");
    expect(await first!.text()).toBe("net /assets/index-1.js");
    network.mockRejectedValue(new TypeError("offline"));
    await vi.waitFor(async () => expect(await (await request("/assets/index-1.js"))!.text()).toBe("net /assets/index-1.js"));
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("activate deletes the caches of older builds", async () => {
    load("new5678");
    caches.set("despensa-old1234", new FakeCache());
    caches.set("other-app", new FakeCache());
    await lifecycle("install");
    await lifecycle("activate");
    expect([...caches.keys()].sort()).toEqual(["despensa-new5678", "other-app"]);
  });
});

describe("registerServiceWorker", () => {
  it("registers /sw.js with the build in production", async () => {
    const register = vi.fn(async () => ({}));
    registerServiceWorker({ serviceWorker: { register } } as unknown as Navigator, "abc1234", true);
    expect(register).toHaveBeenCalledWith("/sw.js?v=abc1234", { scope: "/" });
  });

  it("does nothing in development or without support", () => {
    const register = vi.fn(async () => ({}));
    registerServiceWorker({ serviceWorker: { register } } as unknown as Navigator, "dev", false);
    expect(register).not.toHaveBeenCalled();
    expect(() => registerServiceWorker({} as Navigator, "abc", true)).not.toThrow();
  });
});
