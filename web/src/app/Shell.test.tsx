import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useToast } from "../ui/Toast";
import { useApp } from "./context";
import { Shell } from "./Shell";
import { loadQuery, saveQuery } from "../lib/cache";
import { Outbox } from "../lib/outbox";
import { ana, members, mockFetch, casa, opsReply } from "../test/fixtures";

class FakeEventSource {
  static all: FakeEventSource[] = [];
  onmessage: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string, readonly init?: EventSourceInit) {
    FakeEventSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
}

const viagem = { ...casa, id: 2, name: "Viagem" };

function Probe() {
  const a = useApp();
  const toast = useToast();
  return (
    <>
      <p>casa {a.casa.name}</p>
      <button type="button" onClick={() => a.setCasaId(2)}>trocar de casa</button>
      <button type="button" onClick={() => toast("Lançamento salvo")}>avisar</button>
      <input aria-label="campo de texto" />
    </>
  );
}

type Me = { user: typeof ana; casas: (typeof casa)[] };

/** Serves the whole API the Shell consumes; `me` can be swapped for an error status. */
function serve(me: Me | { status: number } = { user: ana, casas: [casa, viagem] }, extra: Record<string, unknown> = {}) {
  return mockFetch((url) => {
    if (url === "/api/me") return "status" in me ? { status: me.status, body: { error: { code: "x", message: "falhou" } } } : { body: me };
    for (const [suffix, body] of Object.entries({ "/members": members, ...extra })) {
      if (url.endsWith(suffix)) return { body };
    }
    return { body: {} };
  });
}

function renderShell(route = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/login" element={<p>tela de login</p>} />
          <Route element={<Shell />}>
            <Route index element={<Probe />} />
            <Route path="em-casa" element={<p>página em casa</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, user: userEvent.setup() };
}

const urls = (fetch: ReturnType<typeof mockFetch>) => fetch.mock.calls.map((c) => c[0] as string);

beforeEach(() => {
  FakeEventSource.all = [];
  localStorage.clear();
  vi.stubGlobal("EventSource", FakeEventSource);
});

describe("Shell: session and loading", () => {
  it("without a session, goes to the login", async () => {
    serve({ status: 401 });
    renderShell();
    expect(await screen.findByText("tela de login")).toBeTruthy();
  });

  it("shows loading and then the page inside the shell", async () => {
    serve();
    const { container } = renderShell();
    expect(container.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(await screen.findByText("casa Casa")).toBeTruthy();
    expect(container.querySelector(".skeleton")).toBeNull();
    for (const name of ["Lista", "Em casa", "Dieta", "Ajustes"]) {
      expect(screen.getAllByRole("link", { name: new RegExp(name) }).length).toBeGreaterThan(0);
    }
  });

  it("the current page's link is marked as current", async () => {
    serve();
    renderShell("/em-casa");
    await screen.findByText("página em casa");
    const current = screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.length).toBeGreaterThan(0);
    expect(current.every((l) => /Em casa/.test(l.textContent ?? ""))).toBe(true);
  });

  it("a network error on /me shows the failure and allows a retry", async () => {
    const fetch = serve({ status: 500 });
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter><Routes><Route element={<Shell />}><Route index element={<Probe />} /></Route></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(/Não foi possível carregar seus dados/)).toBeTruthy();
    const before = urls(fetch).filter((u) => u === "/api/me").length;
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(urls(fetch).filter((u) => u === "/api/me").length).toBeGreaterThan(before));
  });

  it("a failure loading the casa data shows the failure too", async () => {
    mockFetch((url) => (url === "/api/me" ? { body: { user: ana, casas: [casa] } } : { status: 500, body: { error: { code: "x", message: "falhou" } } }));
    renderShell();
    expect(await screen.findByText(/Não foi possível carregar seus dados/)).toBeTruthy();
  });

  it("a user with no casa gets a clear notice", async () => {
    serve({ user: ana, casas: [] });
    renderShell();
    expect(await screen.findByText("Você não participa de nenhuma casa.")).toBeTruthy();
  });

  it("with no casa, 'Criar casa' creates 'Pessoal' and enters it", async () => {
    const pessoal = { ...casa, id: 7, name: "Pessoal" };
    let created = false;
    const fetch = mockFetch((url, init) => {
      if (url === "/api/casas" && init.method === "POST") { created = true; return { status: 201, body: pessoal }; }
      if (url === "/api/me") return { body: { user: ana, casas: created ? [pessoal] : [] } };
      for (const [suffix, body] of Object.entries({ "/members": members })) if (url.endsWith(suffix)) return { body };
      return { body: {} };
    });
    const { user } = renderShell();
    await user.click(await screen.findByRole("button", { name: "Criar casa" }));
    expect(await screen.findByText("casa Pessoal")).toBeTruthy();
    const post = fetch.mock.calls.find((c) => c[0] === "/api/casas");
    expect(JSON.parse(post![1]!.body as string)).toMatchObject({ name: "Pessoal" });
    expect(localStorage.getItem("casaId")).toBe("7");
  });

  it("with no casa, 'Sair' signs out and goes to the login", async () => {
    const fetch = serve({ user: ana, casas: [] });
    const { user } = renderShell();
    await user.click(await screen.findByRole("button", { name: "Sair" }));
    expect(await screen.findByText("tela de login")).toBeTruthy();
    expect(urls(fetch)).toContain("/api/auth/logout");
  });

  it("the failure screen offers 'Sair' too", async () => {
    const fetch = serve({ status: 500 });
    const { user } = renderShell();
    await screen.findByText(/Não foi possível carregar seus dados/);
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sair" }));
    expect(await screen.findByText("tela de login")).toBeTruthy();
    expect(urls(fetch)).toContain("/api/auth/logout");
  });
});

describe("Shell: active casa", () => {
  it("uses the first casa by default", async () => {
    serve();
    renderShell();
    expect(await screen.findByText("casa Casa")).toBeTruthy();
  });

  it("uses the casa stored in the browser", async () => {
    localStorage.setItem("casaId", "2");
    const fetch = serve();
    renderShell();
    expect(await screen.findByText("casa Viagem")).toBeTruthy();
    expect(urls(fetch)).toContain("/api/casas/2/members");
    expect(urls(fetch)).not.toContain("/api/casas/1/members");
  });

  it("ignores a stored casa that no longer exists", async () => {
    localStorage.setItem("casaId", "99");
    serve();
    renderShell();
    expect(await screen.findByText("casa Casa")).toBeTruthy();
  });

  it("switching casa stores the choice and reloads its data", async () => {
    const fetch = serve();
    const { user } = renderShell();
    await screen.findByText("casa Casa");
    await user.click(screen.getByRole("button", { name: "trocar de casa" }));
    expect(await screen.findByText("casa Viagem")).toBeTruthy();
    expect(localStorage.getItem("casaId")).toBe("2");
    await waitFor(() => expect(urls(fetch)).toContain("/api/casas/2/members"));
  });
});

describe("Shell: real time (SSE)", () => {
  it("opens the user's stream with credentials and closes on unmount", async () => {
    serve();
    const { unmount } = renderShell();
    await screen.findByText("casa Casa");
    await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));
    expect(FakeEventSource.all[0].url).toBe("/api/events");
    expect(FakeEventSource.all[0].init).toEqual({ withCredentials: true });
    unmount();
    expect(FakeEventSource.all[0].closed).toBe(true);
  });

  it("opens no stream without a session", async () => {
    serve({ status: 401 });
    renderShell();
    await screen.findByText("tela de login");
    expect(FakeEventSource.all).toHaveLength(0);
  });

  it("a server notice refreshes the casa's data", async () => {
    const fetch = serve();
    renderShell();
    await screen.findByText("casa Casa");
    await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));
    const before = urls(fetch).filter((u) => u === "/api/casas/1/members").length;
    await act(async () => FakeEventSource.all[0].onmessage?.());
    await waitFor(() => expect(urls(fetch).filter((u) => u === "/api/casas/1/members").length).toBeGreaterThan(before));
  });

  it("switching casa keeps the same stream", async () => {
    serve();
    const { user } = renderShell();
    await screen.findByText("casa Casa");
    await user.click(screen.getByRole("button", { name: "trocar de casa" }));
    await screen.findByText("casa Viagem");
    expect(FakeEventSource.all).toHaveLength(1);
    expect(FakeEventSource.all[0].closed).toBe(false);
  });

  it("when the active casa vanishes elsewhere, falls back to another without a failure", async () => {
    localStorage.setItem("casaId", "2");
    let casas = [casa, viagem];
    const fetch = mockFetch((url) => {
      if (url === "/api/me") return { body: { user: ana, casas } };
      if (url.startsWith("/api/casas/2/") && !casas.includes(viagem)) return { status: 404, body: { error: { code: "not_found", message: "Não encontrado" } } };
      for (const [suffix, body] of Object.entries({ "/members": members })) {
        if (url.endsWith(suffix)) return { body };
      }
      return { body: {} };
    });
    renderShell();
    expect(await screen.findByText("casa Viagem")).toBeTruthy();
    await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));

    casas = [casa]; // deleted in another tab, or this person was removed from it
    const before = fetch.mock.calls.length;
    await act(async () => FakeEventSource.all[0].onmessage?.());
    expect(await screen.findByText("casa Casa")).toBeTruthy();
    expect(screen.queryByText(/Não foi possível carregar/)).toBeNull();
    // the vanished casa's data is not asked for again (it would only 404)
    expect(urls(fetch).slice(before).filter((u) => u.startsWith("/api/casas/2/"))).toEqual([]);
  });
});

describe("Shell: Comprei", () => {
  it("the Comprei button is there for editors and absent for readers", async () => {
    serve();
    const { unmount } = renderShell();
    await screen.findByText("casa Casa");
    expect(screen.getAllByRole("button", { name: "Comprei" }).length).toBeGreaterThan(0);
    unmount();
    localStorage.clear(); // no cached editor role from the first render
    serve({ user: ana, casas: [{ ...casa, role: "reader" }] });
    renderShell();
    await screen.findByText("casa Casa");
    expect(screen.queryByRole("button", { name: "Comprei" })).toBeNull();
  });
});

describe("Shell: the Comprei sheet", () => {
  const sheet = () => screen.queryByRole("dialog", { name: "Comprei", hidden: true });

  it("opens from the button and closes with its own button", async () => {
    serve();
    const { user } = renderShell();
    await screen.findByText("casa Casa");
    expect(sheet()).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Comprei" })[0]);
    expect(await screen.findByRole("combobox", { name: "Buscar item" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it("opens with N, but not while typing in a field, and not for a reader", async () => {
    serve();
    const { user, unmount } = renderShell();
    await screen.findByText("casa Casa");
    await user.click(screen.getByRole("textbox", { name: "campo de texto" }));
    await user.keyboard("n");
    expect(sheet()).toBeNull();
    await user.click(document.body);
    await user.keyboard("n");
    expect(await screen.findByRole("combobox", { name: "Buscar item" })).toBeTruthy();
    unmount();
    localStorage.clear(); // no cached editor role from the first render
    serve({ user: ana, casas: [{ ...casa, role: "reader" }] });
    const second = renderShell();
    await screen.findByText("casa Casa");
    await second.user.keyboard("n");
    expect(sheet()).toBeNull();
  });
});

describe("Shell: toasts", () => {
  it("pages can show a toast, in a polite live region of the shell", async () => {
    serve();
    const { user } = renderShell();
    await user.click(await screen.findByRole("button", { name: "avisar" }));
    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toContain("Lançamento salvo");
  });
});

describe("Shell: offline", () => {
  it("opens from the cache of the last user when the network fails", async () => {
    saveQuery(localStorage, ana.id, ["me"], { user: ana, casas: [casa] }, 1000);
    saveQuery(localStorage, ana.id, ["casa", casa.id, "members"], members, 1000);
    localStorage.setItem("despensa:user", String(ana.id));
    mockFetch(() => { throw new TypeError("Failed to fetch"); });
    renderShell();
    expect(await screen.findByText("casa Casa")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText("casa Casa")).toBeTruthy(); // still there after the refetches failed
  });

  it("sends the outbox when the app starts and when the browser is back online", async () => {
    new Outbox(localStorage, ana.id).enqueue({ opId: "op-00000001", casaId: casa.id, kind: "finish", itemId: 1, occurredOn: "2026-12-11", label: "Arroz" });
    let online = false;
    const fetch = mockFetch((url, init) => {
      if (url.endsWith("/ops")) {
        if (!online) throw new TypeError("Failed to fetch");
        return opsReply(init);
      }
      if (url === "/api/me") return { body: { user: ana, casas: [casa] } };
      return { body: url.endsWith("/members") ? members : {} };
    });
    renderShell();
    await waitFor(() => expect(urls(fetch)).toContain("/api/casas/1/ops"));
    expect(new Outbox(localStorage, ana.id).pending()).toHaveLength(1);
    online = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(new Outbox(localStorage, ana.id).pending()).toEqual([]));
  });

  it("keeps the answers of the signed-in user for next time", async () => {
    serve();
    renderShell();
    await screen.findByText("casa Casa");
    await waitFor(() => expect(loadQuery(localStorage, ana.id, ["casa", casa.id, "members"])?.data).toEqual(members));
    expect(localStorage.getItem("despensa:user")).toBe(String(ana.id));
  });
});

