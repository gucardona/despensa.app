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

const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html" } });

/** A response that fetch got by following a redirect; Chrome refuses one of these as the answer to a navigation. */
function redirected(res: Response): Response {
  Object.defineProperty(res, "redirected", { value: true });
  return res;
}

let caches: Map<string, FakeCache>;
let listeners: Record<string, Listener>;
let network: ReturnType<typeof vi.fn<(req: Request) => Promise<Response>>>;

function load(version = "abc1234") {
  caches = new Map();
  listeners = {};
  network = vi.fn(async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path === "/") return html(shell);
    if (path === "/index.html") return redirected(html(shell)); // Go's file server answers it with 301 ./, which fetch follows
    if (path === "/icon.svg") return new Response("<svg/>");
    if (path === "/manifest.webmanifest") return new Response("{}");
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
  // a worker's fetch resolves a relative URL against its own origin
  const fetchInWorker = (input: Request | string) => network(typeof input === "string" ? new Request(new URL(input, "https://app.test").href) : input);
  new Function("self", "caches", "fetch", source)(self, cacheStorage, fetchInWorker);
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
  it("install caches the app shell at /, the assets it names, the icon and the manifest under the build's cache name", async () => {
    await lifecycle("install");
    expect([...caches.keys()]).toEqual(["despensa-abc1234"]);
    expect([...caches.get("despensa-abc1234")!.store.keys()].sort()).toEqual([
      "https://app.test/", "https://app.test/assets/index-1.js", "https://app.test/assets/index-2.css", "https://app.test/icon.svg", "https://app.test/manifest.webmanifest",
    ]);
  });

  it("never keeps a redirected response as the shell", async () => {
    await lifecycle("install");
    const store = caches.get("despensa-abc1234")!.store;
    expect([...store.values()].some((r) => r.redirected)).toBe(false);
    network.mockImplementation(async () => redirected(html("login page")));
    await request("/", "navigate"); // online navigation that the server redirected
    network.mockRejectedValue(new TypeError("offline"));
    const offline = await request("/dieta", "navigate");
    expect(offline!.redirected).toBe(false);
    expect(await offline!.text()).toBe(shell);
  });

  it("an optional file that fails does not stop the install", async () => {
    network.mockImplementation(async (req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === "/manifest.webmanifest") return new Response("nope", { status: 404 });
      if (path === "/icon.svg") throw new TypeError("offline");
      return path === "/" ? html(shell) : new Response(`net ${path}`);
    });
    await lifecycle("install");
    expect([...caches.get("despensa-abc1234")!.store.keys()]).toContain("https://app.test/");
    expect([...caches.get("despensa-abc1234")!.store.keys()]).not.toContain("https://app.test/manifest.webmanifest");
  });

  it("a navigation that hangs on a weak signal falls back to the shell after 4 s", async () => {
    await lifecycle("install");
    vi.useFakeTimers();
    try {
      network.mockImplementation(() => new Promise<Response>(() => {}));
      const pending = request("/em-casa", "navigate");
      await vi.advanceTimersByTimeAsync(4000);
      expect(await (await pending)!.text()).toBe(shell);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never answers or caches the API", async () => {
    await lifecycle("install");
    network.mockClear();
    expect(await request("/api/casas/1/list")).toBeNull();
    expect(await request("/api/casas/1/ops", "cors", "POST")).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  it("navigations go to the network first and fall back to the cached shell", async () => {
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
