import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { BoughtDTO, ListDTO, ListEntryDTO } from "../api/types";
import { appCtx, bodyOf, mockFetch, renderApp } from "../test/fixtures";
import { Lista } from "./Lista";

const entry = (over: Partial<ListEntryDTO> = {}): ListEntryDTO => ({
  itemId: 1, name: "Arroz", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false, quantity: 1, daysLeft: 2, manual: false, addedBy: null, ...over,
});
const list = (over: Partial<ListDTO> = {}): ListDTO => ({
  periodDays: 7, groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry()] }], boughtToday: [], ...over,
});
const bought = (over: Partial<BoughtDTO> = {}): BoughtDTO => ({ opId: "op-1", itemId: 1, name: "Arroz", quantity: 1, content: 5000, unitName: "pacote", measure: "mass", ...over });

/** Serves the list and answers every write with `op`. */
function serve(data: ListDTO, op: unknown = { status: "applied" }, fail = false) {
  return mockFetch((url, init) => {
    if (init.method === "POST") return fail ? { status: 500, body: { error: { code: "x", message: "falhou" } } } : { body: op };
    if (url.endsWith("/list")) return { body: data };
    return { body: { items: [], catalog: [] } };
  });
}
const writes = (f: ReturnType<typeof mockFetch>) => f.mock.calls.map((c, i) => ({ url: c[0] as string, i })).filter((_, i) => f.mock.calls[i][1]?.method === "POST");

afterEach(() => vi.unstubAllGlobals());

test("shows the period, the count and the groups with their rows", async () => {
  serve(list({ groups: [
    { category: "Mercearia", emoji: "🛒", entries: [entry(), entry({ itemId: 2, name: "Feijão", unitName: "kg", manual: true, addedBy: "Bia", daysLeft: null, quantity: 2 })] },
    { category: "Hortifruti", emoji: "🥬", entries: [entry({ itemId: 3, name: "Banana", measure: "count", unitName: "un", quantity: 6, daysLeft: 0 })] },
  ] }));
  renderApp(<Lista />);
  expect(await screen.findByRole("heading", { level: 1, name: "Lista" })).toBeTruthy();
  expect(await screen.findByText("Para 7 dias · 3 itens")).toBeTruthy();
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["🛒 Mercearia", "🥬 Hortifruti"]);
  expect(screen.getByText("1 pacote · 5 kg")).toBeTruthy();
  expect(screen.getByText("acaba em 2 dias")).toBeTruthy();
  expect(screen.getByText("adicionado por Bia")).toBeTruthy();
  expect(screen.getByText("6 un")).toBeTruthy();
  expect(screen.getByText("acaba hoje")).toBeTruthy();
});

test("the subtitle follows the casa's configured period and singular count", async () => {
  serve(list({ periodDays: 14, groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry()] }] }));
  renderApp(<Lista />);
  expect(await screen.findByText("Para 14 dias · 1 item")).toBeTruthy();
});

test("tick records the suggested quantity", async () => {
  const f = serve(list({ groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry({ quantity: 3 })] }] }));
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Arroz como comprado" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  const [w] = writes(f);
  expect(w.url).toBe("/api/casas/1/items/1/purchase");
  expect(bodyOf(f, w.i)).toMatchObject({ quantity: 3 });
  expect(bodyOf(f, w.i).opId).toMatch(/^[0-9a-f-]{36}$/);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Arroz · 3 pacotes na compra de hoje", expect.objectContaining({ action: expect.objectContaining({ label: "Desfazer" }) })));
  toast.mock.calls[0][1].action.run();
  await waitFor(() => expect(writes(f)).toHaveLength(2));
  expect(writes(f)[1].url).toBe(`/api/casas/1/ops/${bodyOf(f, w.i).opId}/undo`);
});

test("ticking a weighed item posts one lot with the quantity as its content", async () => {
  const f = serve(list({ groups: [{ category: "Carnes e ovos", emoji: "🥩", entries: [entry({ itemId: 4, name: "Carne moída", weighed: true, unitName: "kg", unitContent: 1000, quantity: 1500 })] }] }));
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Carne moída como comprado" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(bodyOf(f, writes(f)[0].i)).toMatchObject({ quantity: 1, content: 1500 });
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Carne moída · 1,5 kg na compra de hoje", expect.anything()));
});

test("a refused tick shows the reason in an alert", async () => {
  serve(list(), { status: "rejected", message: "Item arquivado." });
  const user = userEvent.setup();
  renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Arroz como comprado" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Item arquivado.");
});

test("a failed tick shows the error in an alert", async () => {
  serve(list(), {}, true);
  const user = userEvent.setup();
  renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Arroz como comprado" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
});

test("bought today lists ticked items with undo", async () => {
  const f = serve(list({ groups: [], boughtToday: [bought()] }));
  const user = userEvent.setup();
  renderApp(<Lista />);
  const toggle = await screen.findByRole("button", { name: "Comprados hoje (1)" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: /Desfazer/ })).toBeNull();
  await user.click(toggle);
  expect(screen.getByText("Arroz")).toBeTruthy();
  expect(screen.getByText("1 pacote")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Desfazer Arroz" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(writes(f)[0].url).toBe("/api/casas/1/ops/op-1/undo");
});

test("a failed undo shows the error in an alert", async () => {
  serve(list({ groups: [], boughtToday: [bought()] }), {}, true);
  const user = userEvent.setup();
  renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Comprados hoje (1)" }));
  await user.click(screen.getByRole("button", { name: "Desfazer Arroz" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
});

test("empty list message names the period and offers to add", async () => {
  serve(list({ groups: [], periodDays: 7 }));
  const openAdd = vi.fn();
  const user = userEvent.setup();
  renderApp(<Lista />, appCtx({ openAdd }));
  expect(await screen.findByText("Nada para comprar nos próximos 7 dias.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Adicionar item" }));
  expect(openAdd).toHaveBeenCalled();
});

test("a packaged item reads units and total content", async () => {
  serve(list({ groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry({ quantity: 3 })] }] }));
  renderApp(<Lista />);
  expect(await screen.findByText("3 pacotes · 15 kg")).toBeTruthy();
});

test("the empty message is singular for a one-day period", async () => {
  serve(list({ groups: [], periodDays: 1 }));
  renderApp(<Lista />);
  expect(await screen.findByText("Nada para comprar no próximo dia.")).toBeTruthy();
});

test("the row body opens the buy sheet prefilled", async () => {
  const f = serve(list({ groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry({ quantity: 2 })] }] }));
  const user = userEvent.setup();
  renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: /^Arroz/ }));
  const sheet = await screen.findByRole("dialog", { name: "Comprei", hidden: true });
  expect(within(sheet).getByRole("status", { name: "Quantidade", hidden: true }).textContent).toBe("2");
  await user.click(within(sheet).getByRole("button", { name: "Comprei", hidden: true }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(bodyOf(f, writes(f)[0].i)).toMatchObject({ quantity: 2 });
});

test("a reader sees the list but cannot tick, open rows or add", async () => {
  serve(list({ groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry()] }], boughtToday: [bought()] }));
  const user = userEvent.setup();
  renderApp(<Lista />, appCtx({ canEdit: false }));
  expect(await screen.findByText("Arroz")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Marcar/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Comprados hoje (1)" }));
  expect(screen.queryByRole("button", { name: /Desfazer/ })).toBeNull();
});

test("a reader of an empty list gets no add button", async () => {
  serve(list({ groups: [] }));
  renderApp(<Lista />, appCtx({ canEdit: false }));
  expect(await screen.findByText("Nada para comprar nos próximos 7 dias.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Adicionar item" })).toBeNull();
});
