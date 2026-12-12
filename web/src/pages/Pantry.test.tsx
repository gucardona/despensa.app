import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemDetailDTO, ItemDTO } from "../api/types";
import { appCtx, bodyOf, mockFetch, opsReply, renderApp, sentOps } from "../test/fixtures";
import { Outbox } from "../lib/outbox";
import { ItemSheet } from "../features/items/ItemSheet";
import { Pantry } from "./Pantry";

const forecast = { dietRate: null, measuredRate: null, measures: 0, used: "" as const, daysLeft: null, toBuy: 0, disagree: false };
const item = (over: Partial<ItemDTO> = {}): ItemDTO => ({
  id: 1, catalogKey: null, name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false,
  yieldBp: null, forecastSource: null, note: "", archived: false, unitsAtHome: 2, contentAtHome: 10000, forecast: { ...forecast, daysLeft: 4 }, ...over,
});
const arroz = item();
const feijao = item({ id: 2, name: "Feijão", unitsAtHome: 0, contentAtHome: 0, forecast: { ...forecast, used: "diet", dietRate: 100, daysLeft: 0 } });
const detail = (it: ItemDTO, history: ItemDetailDTO["history"] = []): ItemDetailDTO => ({ ...it, history });

/** Routes the API: items for the list, one detail per id, and a recorder for the writes. */
function api(items: ItemDTO[], details: Record<number, ItemDetailDTO> = {}, op: { status: string; message?: string } = { status: "applied" }) {
  return mockFetch((url, init) => {
    if (init.method === "POST" && url.endsWith("/ops")) return opsReply(init, () => op);
    if (init.method && init.method !== "GET") return url.includes("/items/") && init.method === "DELETE" ? { status: 204 } : { body: {} };
    const one = /\/items\/(\d+)$/.exec(url);
    if (one) return { body: details[Number(one[1])] ?? detail(items.find((i) => i.id === Number(one[1]))!) };
    return { body: items };
  });
}
const writes = (f: ReturnType<typeof mockFetch>) => f.mock.calls.filter((c) => c[1]?.method && c[1].method !== "GET");

afterEach(() => vi.unstubAllGlobals());

describe("Em casa", () => {
  it("shows out-of-stock items first and days left", async () => {
    api([arroz, feijao]);
    renderApp(<Pantry />);
    expect(await screen.findByText("acaba em 4 dias")).toBeTruthy();
    expect(screen.getByText("2 pacotes · 10 kg")).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Acabou", "Mercearia"]);
  });

  it("says when the diet and the measured use disagree", async () => {
    api([item({ forecast: { ...forecast, daysLeft: 4, disagree: true } })]);
    renderApp(<Pantry />);
    expect(await screen.findByText("dieta e consumo discordam")).toBeTruthy();
  });

  it("Acabou um posts a finish op and offers undo", async () => {
    const f = api([arroz]);
    const user = userEvent.setup();
    const { toast } = renderApp(<Pantry />);
    await user.click(await screen.findByRole("button", { name: "Acabou um: Arroz" }));
    await waitFor(() => expect(sentOps(f)).toHaveLength(1));
    const [{ url, op: body }] = sentOps(f);
    expect(url).toBe("/api/casas/1/ops");
    expect(body).toMatchObject({ kind: "finish", itemId: 1 });
    expect(body.opId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.occurredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(toast).toHaveBeenCalledWith("Arroz · 1 pacote a menos", expect.objectContaining({ action: expect.objectContaining({ label: "Desfazer" }) }));
    await waitFor(() => expect(writes(f)).toHaveLength(1)); // sent and answered

    toast.mock.calls[0][1].action.run();
    await waitFor(() => expect(sentOps(f)).toHaveLength(2));
    expect(sentOps(f)[1].op).toMatchObject({ kind: "undo", targetOpId: body.opId });
  });

  it("reads a count item with unit un as 'un', never 'unes'", async () => {
    api([item({ name: "Banana", measure: "count", unitName: "un", unitContent: 1, unitsAtHome: 6, contentAtHome: 6 })]);
    renderApp(<Pantry />);
    expect(await screen.findByText("6 un")).toBeTruthy();
  });

  it("calls the button Acabou for a weighed item", async () => {
    api([item({ name: "Carne moída", weighed: true, unitName: "kg", unitsAtHome: 1, contentAtHome: 1200 })]);
    renderApp(<Pantry />);
    expect(await screen.findByRole("button", { name: "Acabou: Carne moída" })).toBeTruthy();
  });

  it("tells an op the server skipped in one toast", async () => {
    api([arroz], {}, { status: "skipped", message: "Arroz já tinha acabado" });
    const user = userEvent.setup();
    const { toast } = renderApp(<Pantry />);
    await user.click(await screen.findByRole("button", { name: "Acabou um: Arroz" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("1 alteração não se aplicou: Arroz já tinha acabado"));
  });

  it("Acabou um without signal lowers the stock at once", async () => {
    let offline = false;
    mockFetch((url) => {
      if (offline) throw new TypeError("Failed to fetch");
      return { body: url.endsWith("/items?archived=1") ? [arroz] : {} };
    });
    const user = userEvent.setup();
    renderApp(<Pantry />);
    const btn = await screen.findByRole("button", { name: "Acabou um: Arroz" });
    offline = true;
    await user.click(btn);
    expect(await screen.findByText("1 pacote · 5 kg")).toBeTruthy();
    expect(new Outbox(localStorage, 1).pending()).toMatchObject([{ kind: "finish", itemId: 1 }]);
  });

  it("has no Acabou um button without stock", async () => {
    api([feijao]);
    renderApp(<Pantry />);
    await screen.findByText("Feijão");
    expect(screen.queryByRole("button", { name: /^Acabou/ })).toBeNull();
  });

  it("has no Acabou um button for a reader", async () => {
    api([arroz]);
    renderApp(<Pantry />, appCtx({ canEdit: false }));
    await screen.findByText("Arroz");
    expect(screen.queryByRole("button", { name: /^Acabou/ })).toBeNull();
  });

  it("invites to add the first item", async () => {
    api([]);
    const ctx = appCtx();
    const user = userEvent.setup();
    renderApp(<Pantry />, ctx);
    expect(await screen.findByText("O que vocês têm em casa e quanto dura.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Adicionar item" }));
    expect(ctx.openAdd).toHaveBeenCalled();
  });

  it("lists an item with no stock only when it has a forecast", async () => {
    api([arroz, item({ id: 5, name: "Quinoa", unitsAtHome: 0, contentAtHome: 0 }), item({ id: 6, name: "Aveia", archived: true })]);
    const user = userEvent.setup();
    renderApp(<Pantry />);
    await screen.findByText("Arroz");
    expect(screen.queryByText("Quinoa")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mostrar arquivados (1)" }));
    expect(screen.getByText("Aveia")).toBeTruthy();
  });

  it("hides archived items behind a chip", async () => {
    api([arroz, item({ id: 3, name: "Aveia", archived: true })]);
    const user = userEvent.setup();
    renderApp(<Pantry />);
    await screen.findByText("Arroz");
    expect(screen.queryByText("Aveia")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mostrar arquivados (1)" }));
    expect(screen.getByText("Aveia")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ocultar arquivados" })).toBeTruthy();
  });
});

describe("item detail", () => {
  async function open(it = arroz, d: ItemDetailDTO = detail(it)) {
    const f = api([it], { [it.id]: d });
    const user = userEvent.setup();
    const r = renderApp(<Pantry />);
    await user.click(await screen.findByRole("button", { name: new RegExp(`^${it.name}`) }));
    return { f, user, ...r };
  }

  it("shows both forecasts", async () => {
    await open(item({ forecast: { ...forecast, dietRate: 160, measuredRate: 550, measures: 3, used: "consumption", daysLeft: 4 } }));
    expect(await screen.findByText("Pela dieta 160 g por dia", {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.getByText("Pelo consumo 550 g por dia")).toBeTruthy();
  });

  it("says the consumption is still being measured", async () => {
    await open();
    expect(await screen.findByText("Ainda medindo")).toBeTruthy();
  });

  it("changes the forecast of the item", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Consumo" }));
    await waitFor(() => expect(writes(f)).toHaveLength(1));
    expect(writes(f)[0][0]).toBe("/api/casas/1/items/1");
    expect(writes(f)[0][1]!.method).toBe("PATCH");
    expect(bodyOf(f, f.mock.calls.indexOf(writes(f)[0]))).toEqual({ forecastSource: "consumption" });
  });

  it("goes back to the casa default with null", async () => {
    const { f, user } = await open(item({ forecastSource: "diet" }));
    expect(await screen.findByRole("button", { name: "Dieta", pressed: true })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Padrão da casa" }));
    await waitFor(() => expect(writes(f)).toHaveLength(1));
    expect(bodyOf(f, f.mock.calls.indexOf(writes(f)[0]))).toEqual({ forecastSource: null });
  });

  it("finishes a unit as of yesterday", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Acabou ontem" }));
    await waitFor(() => expect(sentOps(f)).toHaveLength(1));
    const body = sentOps(f)[0].op;
    expect(body.kind).toBe("finish");
    const y = new Date();
    y.setDate(y.getDate() - 1);
    expect(body.occurredOn).toBe(`${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`);
  });

  it("adds the item to the list", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Adicionar à lista" }));
    await waitFor(() => expect(sentOps(f)).toHaveLength(1));
    expect(sentOps(f)[0].op).toMatchObject({ kind: "list", itemId: 1, quantity: 1 });
  });

  it("lowers the stock, asking whether it was used or thrown away", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Ajustar estoque" }));
    expect(screen.queryByRole("group", { name: "Motivo" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Uma unidade a menos" }));
    await user.click(screen.getByRole("button", { name: "Jogamos fora" }));
    await user.click(screen.getByRole("button", { name: "Salvar estoque" }));
    await waitFor(() => expect(sentOps(f)).toHaveLength(1));
    expect(sentOps(f)[0].op).toMatchObject({ kind: "stock", itemId: 1, units: 1, reason: "discarded" });
  });

  it("raises the stock without a reason", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Ajustar estoque" }));
    await user.click(screen.getByRole("button", { name: "Uma unidade a mais" }));
    expect(screen.queryByRole("group", { name: "Motivo" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Salvar estoque" }));
    await waitFor(() => expect(sentOps(f)).toHaveLength(1));
    const body = sentOps(f)[0].op;
    expect(body.units).toBe(3);
    expect(body).not.toHaveProperty("reason");
  });

  it("archives the item", async () => {
    const { f, user } = await open();
    await user.click(await screen.findByRole("button", { name: "Arquivar" }));
    await waitFor(() => expect(writes(f)).toHaveLength(1));
    expect(bodyOf(f, f.mock.calls.indexOf(writes(f)[0]))).toEqual({ archived: true });
  });

  it("saves the note and the unit", async () => {
    const { f, user } = await open();
    await user.type(await screen.findByLabelText("Observação"), "marca X");
    await user.clear(screen.getByLabelText("Unidade de compra"));
    await user.type(screen.getByLabelText("Unidade de compra"), "saco");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(writes(f)).toHaveLength(1));
    expect(bodyOf(f, f.mock.calls.indexOf(writes(f)[0]))).toEqual({ note: "marca X", unitName: "saco" });
  });

  it("shows the error of a failed save and keeps the form", async () => {
    mockFetch((url, init) => (init.method === "PATCH" ? { status: 400, body: { error: { code: "validation", message: "Dados inválidos", fields: { note: "muito longa" } } } } : url.endsWith("/items/1") ? { body: detail(arroz) } : { body: [arroz] }));
    const user = userEvent.setup();
    renderApp(<Pantry />);
    await user.click(await screen.findByRole("button", { name: /^Arroz/ }));
    await user.type(await screen.findByLabelText("Observação"), "x");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect((await screen.findByRole("alert")).textContent).toBe("muito longa");
    expect((screen.getByLabelText("Observação") as HTMLInputElement).value).toBe("x");
  });

  it("does not send a yield that is not a number, nor one below 100%", async () => {
    const { f, user } = await open(item({ yieldBp: 25000 }));
    const y = await screen.findByLabelText("Rendimento (%)");
    await user.clear(y);
    await user.type(y, "abc");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/rendimento/i);
    expect(writes(f)).toHaveLength(0);
    await user.clear(y);
    await user.type(y, "50");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/100/);
    expect(writes(f)).toHaveLength(0);
  });

  it("does not send an empty unit name or a zero content", async () => {
    const { f, user } = await open();
    await user.clear(await screen.findByLabelText("Unidade de compra"));
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.type(screen.getByLabelText("Unidade de compra"), "pacote");
    await user.clear(screen.getByLabelText("Conteúdo da unidade (g)"));
    await user.type(screen.getByLabelText("Conteúdo da unidade (g)"), "0");
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/conteúdo/i);
    expect(writes(f)).toHaveLength(0);
  });

  it("moves focus to the heading of each view", async () => {
    const { user } = await open();
    expect(document.activeElement).toBe(await screen.findByRole("heading", { name: "Arroz" }));
    await user.click(screen.getByRole("button", { name: "Ajustar estoque" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ajustar estoque" }));
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Arroz" }));
  });

  it("speaks of lots for a weighed item's stepper", async () => {
    const { user } = await open(item({ weighed: true, unitName: "kg", unitsAtHome: 1, contentAtHome: 1000 }));
    await user.click(await screen.findByRole("button", { name: "Ajustar estoque" }));
    expect(screen.getByRole("button", { name: "Um lote a menos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Um lote a mais" })).toBeTruthy();
  });

  it("says when the item is not found", async () => {
    mockFetch((url) => (/\/items\/1$/.test(url) ? { status: 404, body: { error: { code: "not_found", message: "x" } } } : { body: [arroz] }));
    const user = userEvent.setup();
    renderApp(<Pantry />);
    await user.click(await screen.findByRole("button", { name: /^Arroz/ }));
    expect(await screen.findByText("Item não encontrado")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByText("Item não encontrado")).toBeNull();
  });

  it("without signal the sheet opens from the cached list, history aside, and adjusts the stock", async () => {
    let offline = false;
    mockFetch((url, init) => {
      if (offline) throw new TypeError("Failed to fetch");
      if (init.method === "POST") return opsReply(init);
      return { body: /\/items\/1$/.test(url) ? detail(arroz) : [arroz] };
    });
    const user = userEvent.setup();
    renderApp(<Pantry />);
    const row = await screen.findByRole("button", { name: /^Arroz/ });
    offline = true;
    await user.click(row);
    expect(await screen.findByRole("heading", { name: "Arroz" })).toBeTruthy();
    expect(await screen.findByText("Histórico indisponível sem conexão.")).toBeTruthy();
    expect(screen.queryByText("Item não encontrado")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Ajustar estoque" }));
    await user.click(screen.getByRole("button", { name: "Uma unidade a mais" }));
    await user.click(screen.getByRole("button", { name: "Salvar estoque" }));
    await waitFor(() => expect(new Outbox(localStorage, 1).pending()).toMatchObject([{ kind: "stock", itemId: 1, units: 3 }]));
  });

  it("an item neither cached nor reachable is not found", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockFetch(() => { throw new TypeError("Failed to fetch"); });
    renderApp(<ItemSheet itemId={1} onClose={vi.fn()} />, appCtx(), "/", qc);
    expect(await screen.findByText("Item não encontrado")).toBeTruthy();
  });

  it("lists the history of the units", async () => {
    await open(arroz, detail(arroz, [{ id: 9, content: 5000, origin: "purchase", acquiredOn: "2026-12-01", finishedOn: "2026-12-08", endReason: "used" }]));
    expect(await screen.findByText(/01\/12\/2026/)).toBeTruthy();
    expect(screen.getByText(/08\/12\/2026/)).toBeTruthy();
  });

  it("deletes only an item without units, after confirming", async () => {
    const { f, user } = await open(feijao, detail(feijao));
    await user.click(await screen.findByRole("button", { name: "Excluir item" }));
    expect(writes(f)).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
    await waitFor(() => expect(writes(f)).toHaveLength(1));
    expect(writes(f)[0][1]!.method).toBe("DELETE");
    expect(writes(f)[0][0]).toBe("/api/casas/1/items/2");
  });

  it("offers no delete once the item has units", async () => {
    await open(arroz, detail(arroz, [{ id: 9, content: 5000, origin: "initial", acquiredOn: "2026-12-01", finishedOn: null, endReason: null }]));
    await screen.findByRole("button", { name: "Arquivar" });
    expect(screen.queryByRole("button", { name: "Excluir item" })).toBeNull();
  });
});

