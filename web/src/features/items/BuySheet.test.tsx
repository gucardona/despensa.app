import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { CatalogEntry, ItemDTO } from "../../api/types";
import { bodyOf, mockFetch, opsReply, renderApp, sentOps } from "../../test/fixtures";
import { Outbox } from "../../lib/outbox";
import { BuySheet } from "./BuySheet";

const forecast = { dietRate: null, measuredRate: null, measures: 0, used: "" as const, daysLeft: null, toBuy: 0, disagree: false };
const item = (over: Partial<ItemDTO> = {}): ItemDTO => ({
  id: 5, catalogKey: "arroz", name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false,
  yieldBp: null, forecastSource: null, note: "", archived: false, unitsAtHome: 0, contentAtHome: 0, forecast, ...over,
});
const entry: CatalogEntry = { key: "arroz", name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false };

type Serve = { op?: { status: string; message?: string }; created?: ItemDTO; failItems?: boolean };
/** Serves the catalog search, item creation and the batch of ops (each answered with `op`). */
function serve({ op = { status: "applied" }, created = item(), failItems = false }: Serve = {}) {
  return mockFetch((url, init) => {
    if (init.method === "POST" && url.endsWith("/items")) return failItems ? { status: 422, body: { error: { code: "validation", message: "Dados inválidos", fields: { name: "já existe" } } } } : { status: 201, body: created };
    if (init.method === "POST" && url.endsWith("/ops")) return opsReply(init, () => op);
    return { body: { items: [], catalog: [entry] } };
  });
}
const writes = (f: ReturnType<typeof mockFetch>) => f.mock.calls.map((c, i) => ({ url: c[0] as string, method: c[1]?.method, i })).filter((c) => c.method && c.method !== "GET");

afterEach(() => vi.unstubAllGlobals());

async function pickArroz(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole("combobox", { name: "Buscar item" }), "arr");
  await user.click(await screen.findByRole("option", { name: /Arroz/ }));
}

test("plus buys a catalog item not yet in the casa: creates it, then purchases", async () => {
  const f = serve();
  const user = userEvent.setup();
  const onClose = vi.fn();
  const { toast } = renderApp(<BuySheet onClose={onClose} />);
  await pickArroz(user);
  await user.click(screen.getByRole("button", { name: "Mais um" }));
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  await waitFor(() => expect(writes(f)).toHaveLength(2));
  const [create] = writes(f);
  expect(create.url).toBe("/api/casas/1/items");
  expect(bodyOf(f, create.i)).toEqual({ catalogKey: "arroz" });
  const [buy] = sentOps(f);
  expect(buy.url).toBe("/api/casas/1/ops");
  expect(buy.op).toMatchObject({ kind: "purchase", itemId: 5, quantity: 2 });
  expect(buy.op.opId).toMatch(/^[0-9a-f-]{36}$/);
  expect(buy.op.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(buy.op).not.toHaveProperty("content");
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Arroz · 2 pacotes na compra de hoje", expect.objectContaining({ action: expect.objectContaining({ label: "Desfazer" }) })));
  expect(onClose).toHaveBeenCalled();
});

test("add without buying only creates the item", async () => {
  const f = serve();
  const user = userEvent.setup();
  const onClose = vi.fn();
  const { toast } = renderApp(<BuySheet onClose={onClose} />);
  await pickArroz(user);
  await user.click(screen.getByRole("button", { name: "Adicionar sem comprar" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(writes(f).map((w) => w.url)).toEqual(["/api/casas/1/items"]);
  expect(toast).toHaveBeenCalledWith("Arroz · adicionado");
});

test("an item already in the casa is not created again and has no add-only button", async () => {
  const f = mockFetch((_url, init) => (init.method === "POST" ? opsReply(init) : { body: { items: [item()], catalog: [] } }));
  const user = userEvent.setup();
  renderApp(<BuySheet onClose={vi.fn()} />);
  await pickArroz(user);
  expect(screen.queryByRole("button", { name: "Adicionar sem comprar" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(sentOps(f).map((s) => s.op)).toMatchObject([{ kind: "purchase", itemId: 5 }]);
});

test("a prefilled item starts at the suggested quantity and sends a changed content", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<BuySheet prefill={{ item: item(), quantity: 3 }} onClose={vi.fn()} />);
  expect(screen.getByRole("status", { name: "Quantidade" }).textContent).toBe("3");
  const content = screen.getByRole("textbox", { name: "Conteúdo de cada pacote (g)" });
  await user.clear(content);
  await user.type(content, "2000");
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  expect(sentOps(f)[0].op).toMatchObject({ quantity: 3, content: 2000 });
});

test("a weighed item buys one lot whose content is the weight typed", async () => {
  const f = serve();
  const user = userEvent.setup();
  const carne = item({ id: 9, name: "Carne moída", weighed: true, unitName: "kg", unitContent: 1000 });
  renderApp(<BuySheet prefill={{ item: carne, quantity: 1500 }} onClose={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Mais um" })).toBeNull();
  const weight = screen.getByRole("textbox", { name: "Peso comprado (g)" });
  expect((weight as HTMLInputElement).value).toBe("1500");
  await user.clear(weight);
  await user.type(weight, "1200");
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  expect(sentOps(f)[0].op).toMatchObject({ quantity: 1, content: 1200 });
});

test("a missing or invalid number is told and nothing is sent", async () => {
  const f = serve();
  const user = userEvent.setup();
  const carne = item({ id: 9, name: "Carne moída", weighed: true, unitName: "kg", unitContent: 1000 });
  renderApp(<BuySheet prefill={{ item: carne, quantity: 0 }} onClose={vi.fn()} />);
  const weight = screen.getByRole("textbox", { name: "Peso comprado (g)" });
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/peso/i);
  await user.type(weight, "abc");
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(writes(f)).toHaveLength(0);
});

test("a purchase the server refuses later is told in the outbox's toast", async () => {
  serve({ op: { status: "rejected", message: "Item arquivado." } });
  const user = userEvent.setup();
  const onClose = vi.fn();
  const { toast } = renderApp(<BuySheet prefill={{ item: item(), quantity: 1 }} onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect(onClose).toHaveBeenCalled();
  await waitFor(() => expect(toast).toHaveBeenCalledWith("1 alteração não se aplicou: Item arquivado"));
});

test("offline, a new item is not created and the sheet says why", async () => {
  mockFetch((url) => {
    if (url.includes("/catalog")) return { body: { items: [], catalog: [entry] } };
    throw new TypeError("Failed to fetch");
  });
  const user = userEvent.setup();
  const onClose = vi.fn();
  renderApp(<BuySheet onClose={onClose} />);
  await pickArroz(user);
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Sem conexão. Tente de novo.");
  expect(onClose).not.toHaveBeenCalled();
});

test("offline, an item already in the casa is bought into the outbox", async () => {
  mockFetch(() => { throw new TypeError("Failed to fetch"); });
  const user = userEvent.setup();
  const onClose = vi.fn();
  const { toast } = renderApp(<BuySheet prefill={{ item: item(), quantity: 2 }} onClose={onClose} />);
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect(onClose).toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith("Arroz · 2 pacotes na compra de hoje", expect.anything());
  await waitFor(() => expect(new Outbox(localStorage, 1).pending()).toMatchObject([{ kind: "purchase", itemId: 5, quantity: 2 }]));
});

test("a failed creation shows the error and does not purchase", async () => {
  const f = serve({ failItems: true });
  const user = userEvent.setup();
  renderApp(<BuySheet onClose={vi.fn()} />);
  await pickArroz(user);
  await user.click(screen.getByRole("button", { name: "Comprei" }));
  expect((await screen.findByRole("alert")).textContent).toBe("já existe");
  expect(writes(f)).toHaveLength(1);
});
