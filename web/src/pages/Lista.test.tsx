import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { BoughtDTO, ListDTO, ListEntryDTO } from "../api/types";
import { Outbox } from "../lib/outbox";
import { appCtx, mockFetch, opsReply, renderApp, sentOps } from "../test/fixtures";
import { Lista } from "./Lista";

const entry = (over: Partial<ListEntryDTO> = {}): ListEntryDTO => ({
  itemId: 1, name: "Arroz", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false, quantity: 1, daysLeft: 2, manual: false, addedBy: null, ...over,
});
const list = (over: Partial<ListDTO> = {}): ListDTO => ({
  periodDays: 7, groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry()] }], boughtToday: [], ...over,
});
const bought = (over: Partial<BoughtDTO> = {}): BoughtDTO => ({ opId: "op-1", itemId: 1, name: "Arroz", quantity: 1, content: 5000, unitName: "pacote", measure: "mass", ...over });

/** Serves the list and answers every op with `op` (or, with `fail`, the whole batch with a 500). */
function serve(data: ListDTO, op: { status: string; message?: string } = { status: "applied" }, fail = false) {
  return mockFetch((url, init) => {
    if (init.method === "POST") return fail ? { status: 500, body: { error: { code: "x", message: "falhou" } } } : opsReply(init, () => op);
    if (url.endsWith("/list")) return { body: data };
    return { body: { items: [], catalog: [] } };
  });
}
const queued = () => new Outbox(localStorage, 1).pending();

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
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  const [w] = sentOps(f);
  expect(w.url).toBe("/api/casas/1/ops");
  expect(w.op).toMatchObject({ kind: "purchase", itemId: 1, quantity: 3 });
  expect(w.op.opId).toMatch(/^[0-9a-f-]{36}$/);
  expect(toast).toHaveBeenCalledWith("Arroz · 3 pacotes na compra de hoje", expect.objectContaining({ action: expect.objectContaining({ label: "Desfazer" }) }));
  await waitFor(() => expect(queued()).toEqual([]));
  toast.mock.calls[0][1].action.run();
  await waitFor(() => expect(sentOps(f)).toHaveLength(2));
  expect(sentOps(f)[1].op).toMatchObject({ kind: "undo", targetOpId: w.op.opId });
});

test("ticking a weighed item posts one lot with the quantity as its content", async () => {
  const f = serve(list({ groups: [{ category: "Carnes e ovos", emoji: "🥩", entries: [entry({ itemId: 4, name: "Carne moída", weighed: true, unitName: "kg", unitContent: 1000, quantity: 1500 })] }] }));
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Carne moída como comprado" }));
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  expect(sentOps(f)[0].op).toMatchObject({ quantity: 1, content: 1500 });
  expect(toast).toHaveBeenCalledWith("Carne moída · 1,5 kg na compra de hoje", expect.anything());
});

test("a tick the server refuses is told in one toast", async () => {
  serve(list(), { status: "rejected", message: "Item arquivado." });
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Arroz como comprado" }));
  await waitFor(() => expect(toast).toHaveBeenCalledWith("1 alteração não se aplicou: Item arquivado"));
});

test("a tick that cannot be sent waits in the outbox and leaves the list at once", async () => {
  serve(list(), undefined, true);
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Marcar Arroz como comprado" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Marcar Arroz como comprado" })).toBeNull());
  expect(screen.getByRole("button", { name: "Comprados hoje (1)" })).toBeTruthy();
  expect(queued()).toMatchObject([{ kind: "purchase", itemId: 1 }]);
  expect(toast).toHaveBeenCalledWith("Arroz · 1 pacote na compra de hoje", expect.anything());
  expect(screen.queryByRole("alert")).toBeNull();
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
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  expect(sentOps(f)[0]).toMatchObject({ url: "/api/casas/1/ops", op: { kind: "undo", targetOpId: "op-1" } });
});

test("an undo the server refuses is told in one toast", async () => {
  serve(list({ groups: [], boughtToday: [bought()] }), { status: "rejected", message: "Uma dessas unidades já acabou." });
  const user = userEvent.setup();
  const { toast } = renderApp(<Lista />);
  await user.click(await screen.findByRole("button", { name: "Comprados hoje (1)" }));
  await user.click(screen.getByRole("button", { name: "Desfazer Arroz" }));
  await waitFor(() => expect(toast).toHaveBeenCalledWith("1 alteração não se aplicou: Uma dessas unidades já acabou"));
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
  await waitFor(() => expect(sentOps(f)).toHaveLength(1));
  expect(sentOps(f)[0].op).toMatchObject({ kind: "purchase", quantity: 2 });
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
