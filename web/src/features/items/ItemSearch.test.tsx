import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { CatalogEntry, ItemDTO } from "../../api/types";
import { QueryClient } from "@tanstack/react-query";
import { appCtx, mockFetch, renderApp } from "../../test/fixtures";
import { ItemSearch } from "./ItemSearch";

const item = (over: Partial<ItemDTO>): ItemDTO => ({
  id: 7, catalogKey: null, name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false,
  yieldBp: null, forecastSource: null, note: "", archived: false, unitsAtHome: 2, contentAtHome: 10000,
  forecast: { dietRate: null, measuredRate: null, measures: 0, used: "", daysLeft: null, toBuy: 0, disagree: false }, ...over,
});
const entry: CatalogEntry = { key: "arroz-integral", name: "Arroz integral", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 1000, weighed: false };

afterEach(() => vi.unstubAllGlobals());

test("ItemSearch shows casa items, then catalog, then create", async () => {
  const fetch = mockFetch({ body: { items: [item({})], catalog: [entry] } });
  const onPick = vi.fn();
  renderApp(<ItemSearch casaId={1} onPick={onPick} />);
  const input = screen.getByRole("combobox", { name: "Buscar item" });
  expect(document.activeElement).toBe(input);
  await userEvent.type(input, "arro");
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
  const names = screen.getAllByRole("option").map((o) => o.textContent);
  expect(names[0]).toContain("Arroz");
  expect(names[0]).toContain("2 pacotes · 10 kg");
  expect(names[1]).toContain("Arroz integral");
  expect(names[1]).toContain("Mercearia");
  expect(names[2]).toBe("Criar “arro”");
  expect(fetch).toHaveBeenCalledTimes(1); // typing is debounced into a single request
  expect(fetch.mock.calls[0][0]).toBe("/api/casas/1/catalog?q=arro");
});

test("ItemSearch picks with the mouse and with the keyboard, accents typed", async () => {
  mockFetch({ body: { items: [item({})], catalog: [entry] } });
  const onPick = vi.fn();
  renderApp(<ItemSearch casaId={1} onPick={onPick} />);
  await userEvent.type(screen.getByRole("combobox", { name: "Buscar item" }), "Arró");
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(onPick).toHaveBeenLastCalledWith({ entry });
  await userEvent.keyboard("{ArrowDown}{Enter}");
  expect(onPick).toHaveBeenLastCalledWith({ create: "Arró" });
  await userEvent.click(screen.getAllByRole("option")[0]);
  expect(onPick).toHaveBeenLastCalledWith({ item: expect.objectContaining({ id: 7 }) });
});

test("ItemSearch does not offer to create a name a casa item already has", async () => {
  mockFetch({ body: { items: [item({ name: "Açúcar" })], catalog: [] } });
  renderApp(<ItemSearch casaId={1} onPick={vi.fn()} />);
  await userEvent.type(screen.getByRole("combobox", { name: "Buscar item" }), "acucar");
  await screen.findByRole("option", { name: /Açúcar/ });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.queryByRole("option", { name: /Criar/ })).toBeNull();
});

test("ItemSearch asks nothing for an empty box", () => {
  const fetch = mockFetch();
  renderApp(<ItemSearch casaId={1} onPick={vi.fn()} />);
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

test("ItemSearch ignores Enter and offers no create row until the answer for the typed text is in", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const real = mockFetch({ body: { items: [item({})], catalog: [] } });
  const impl = real.getMockImplementation()!;
  real.mockImplementation(async (url, init) => {
    await gate;
    return impl(url, init);
  });
  const onPick = vi.fn();
  renderApp(<ItemSearch casaId={1} onPick={onPick} />);
  await userEvent.type(screen.getByRole("combobox", { name: "Buscar item" }), "arroz{Enter}");
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  expect(onPick).not.toHaveBeenCalled();
  release();
  await screen.findByRole("option", { name: /Arroz/ });
  await userEvent.keyboard("{Enter}");
  expect(onPick).toHaveBeenCalledWith({ item: expect.objectContaining({ id: 7 }) });
});

/** A query client that has the casa's items from an earlier visit. */
function withItems() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["casa", 1, "items", "all"], [item({}), item({ id: 8, name: "Feijão" })]);
  return qc;
}

test("ItemSearch offline searches the cached casa items and says so", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  mockFetch(() => { throw new TypeError("Failed to fetch"); });
  const onPick = vi.fn();
  renderApp(<ItemSearch casaId={1} onPick={onPick} />, appCtx(), "/", withItems());
  await userEvent.type(screen.getByRole("combobox", { name: "Buscar item" }), "arr");
  expect(await screen.findByRole("option", { name: /Arroz/ })).toBeTruthy();
  expect(screen.getAllByRole("option")).toHaveLength(1); // no Feijão, and no "Criar": creating needs the server
  expect(screen.getByText(/Sem conexão/)).toBeTruthy();
  expect(screen.queryByText("Buscando…")).toBeNull();
  await userEvent.click(screen.getByRole("option", { name: /Arroz/ }));
  expect(onPick).toHaveBeenCalledWith({ item: expect.objectContaining({ id: 7 }) });
  vi.restoreAllMocks();
});

test("ItemSearch falls back to the cached items when the search fails", async () => {
  mockFetch({ status: 500, body: { error: { code: "internal", message: "Erro" } } });
  renderApp(<ItemSearch casaId={1} onPick={vi.fn()} />, appCtx(), "/", withItems());
  await userEvent.type(screen.getByRole("combobox", { name: "Buscar item" }), "fei");
  expect(await screen.findByRole("option", { name: /Feijão/ })).toBeTruthy();
  expect(screen.getByText(/Sem conexão/)).toBeTruthy();
  expect(screen.queryByText("Buscando…")).toBeNull();
});
