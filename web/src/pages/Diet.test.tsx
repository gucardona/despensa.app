import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { ItemDTO, MealsDTO } from "../api/types";
import { appCtx, bodyOf, casa, mockFetch, renderApp } from "../test/fixtures";
import { Diet } from "./Diet";

const forecast = { dietRate: null, measuredRate: null, measures: 0, used: "" as const, daysLeft: null, toBuy: 0, disagree: false };
const item = (over: Partial<ItemDTO> = {}): ItemDTO => ({
  id: 5, catalogKey: "arroz", name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false,
  yieldBp: null, forecastSource: null, note: "", archived: false, unitsAtHome: 0, contentAtHome: 0, forecast, ...over,
});
const meals = (over: Partial<MealsDTO> = {}): MealsDTO => ({
  meals: [
    { id: 1, name: "Café da manhã", position: 1, entries: [] },
    { id: 2, name: "Almoço", position: 2, entries: [
      { id: 10, itemId: 5, name: "Arroz", measure: "mass", amount: 200, daysPerWeek: 7 },
      { id: 11, itemId: 6, name: "Feijão", measure: "mass", amount: 100, daysPerWeek: 5 },
    ] },
  ],
  perItem: [{ itemId: 5, name: "Arroz", measure: "mass", dailyRaw: 160 }, { itemId: 6, name: "Feijão", measure: "mass", dailyRaw: 100 }],
  ...over,
});

type Serve = { meals?: MealsDTO; items?: ItemDTO[]; fail?: boolean; created?: ItemDTO };
function serve({ meals: m = meals(), items = [item({ yieldBp: 12500 }), item({ id: 6, name: "Feijão" })], fail = false, created }: Serve = {}) {
  return mockFetch((url, init) => {
    if (init.method && init.method !== "GET") {
      if (fail) return { status: 500, body: { error: { code: "x", message: "falhou" } } };
      if (url.endsWith("/items")) return { status: 201, body: created ?? item() };
      return { status: init.method === "DELETE" ? 204 : 200, body: {} };
    }
    if (url.endsWith("/meals")) return { body: m };
    if (url.includes("/catalog")) return { body: { items: [item()], catalog: [] } };
    if (url.includes("/items")) return { body: items };
    return { body: {} };
  });
}
const writes = (f: ReturnType<typeof mockFetch>) => f.mock.calls.map((c, i) => ({ url: c[0] as string, method: c[1]?.method as string, i })).filter((c) => c.method && c.method !== "GET");
const reader = () => appCtx({ casa: { ...casa, role: "reader" }, canEdit: false });

afterEach(() => vi.unstubAllGlobals());

test("shows a section per meal with amounts and days", async () => {
  serve();
  renderApp(<Diet />);
  expect(await screen.findByRole("heading", { level: 1, name: "Dieta" })).toBeTruthy();
  expect((await screen.findAllByRole("heading", { level: 2 })).map((h) => h.textContent)).toEqual(["Café da manhã", "Almoço", "Por dia"]);
  expect(screen.getByText("200 g")).toBeTruthy();
  expect(screen.getByText("todos os dias")).toBeTruthy();
  expect(screen.getByText("5 dias por semana")).toBeTruthy();
});

test("offline the cached diet shows without an error over it", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["casa", 1, "meals"], meals(), { updatedAt: 1000 });
  mockFetch(() => { throw new TypeError("Failed to fetch"); });
  renderApp(<Diet />, appCtx(), "/", qc);
  expect(screen.getByRole("heading", { level: 2, name: "Almoço" })).toBeTruthy();
  await waitFor(() => expect(qc.getQueryState(["casa", 1, "meals"])?.status).toBe("error"));
  expect(screen.queryByText("Sem conexão. Tente de novo.")).toBeNull();
});

test("diet footer shows raw daily amount", async () => {
  serve();
  renderApp(<Diet />);
  expect(await screen.findByText("Arroz · 160 g por dia, sem cozinhar")).toBeTruthy();
  expect(screen.getByText("Feijão · 100 g por dia")).toBeTruthy();
});

test("empty diet says what it is for", async () => {
  serve({ meals: meals({ meals: [{ id: 1, name: "Almoço", position: 1, entries: [] }], perItem: [] }) });
  renderApp(<Diet />);
  expect(await screen.findByText("O que vocês comem em cada refeição, para calcular quanto comprar.")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Por dia" })).toBeNull();
});

async function addArroz(user: ReturnType<typeof userEvent.setup>, meal = "Almoço") {
  await user.click(await screen.findByRole("button", { name: `Adicionar à dieta: ${meal}` }));
  await user.type(screen.getByRole("combobox", { name: "Buscar item" }), "arr");
  await user.click(await screen.findByRole("option", { name: /Arroz/ }));
}

test("adding to a meal posts amount and days", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  const amount = screen.getByLabelText("Quantidade (g)");
  expect(amount.getAttribute("inputmode")).toBe("numeric");
  await user.type(amount, "200");
  await user.click(screen.getByRole("button", { name: "5 dias" }));
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  const [w] = writes(f);
  expect(w.url).toBe("/api/casas/1/diet");
  expect(w.method).toBe("POST");
  expect(bodyOf(f, w.i)).toEqual({ mealId: 2, itemId: 5, amount: 200, daysPerWeek: 5 });
});

test("the stepper sets days below five", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  await user.type(screen.getByLabelText("Quantidade (g)"), "50");
  await user.click(screen.getByRole("button", { name: "5 dias" }));
  await user.click(screen.getByRole("button", { name: "Menos um dia" }));
  await user.click(screen.getByRole("button", { name: "Menos um dia" }));
  expect(screen.getByText("3 dias por semana")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(bodyOf(f, writes(f)[0].i)).toMatchObject({ daysPerWeek: 3 });
});

test("a catalog entry is created as an item before the entry", async () => {
  const f = mockFetch((url, init) => {
    if (init.method === "POST" && url.endsWith("/items")) return { status: 201, body: item({ id: 9 }) };
    if (init.method === "POST") return { status: 201, body: {} };
    if (url.endsWith("/meals")) return { body: meals() };
    if (url.includes("/catalog")) return { body: { items: [], catalog: [{ key: "arroz", name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false }] } };
    return { body: [] };
  });
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  await user.type(screen.getByLabelText("Quantidade (g)"), "200");
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(2));
  const [create, entry] = writes(f);
  expect(bodyOf(f, create.i)).toEqual({ catalogKey: "arroz" });
  expect(bodyOf(f, entry.i)).toMatchObject({ itemId: 9, amount: 200 });
});

test("an invalid amount is blocked before any request", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  for (const bad of ["", "0", "abc", "1,5", "2000000"]) {
    const amount = screen.getByLabelText("Quantidade (g)");
    await user.clear(amount);
    if (bad) await user.type(amount, bad);
    await user.click(screen.getByRole("button", { name: "Salvar" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Informe a quantidade/);
  }
  expect(writes(f)).toHaveLength(0);
});

test("a failed save shows the error and keeps the sheet", async () => {
  serve({ fail: true });
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  await user.type(screen.getByLabelText("Quantidade (g)"), "200");
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  expect((await screen.findByRole("alert")).textContent).toBe("falhou");
  expect(screen.getByLabelText("Quantidade (g)")).toBeTruthy();
});

test("a row opens its entry to change amount and days", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await user.click(await screen.findByRole("button", { name: /Feijão/ }));
  const amount = screen.getByLabelText("Quantidade (g)") as HTMLInputElement;
  expect(amount.value).toBe("100");
  await user.clear(amount);
  await user.type(amount, "120");
  await user.click(screen.getByRole("button", { name: "7 dias" }));
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  const [w] = writes(f);
  expect(w.url).toBe("/api/casas/1/diet/11");
  expect(w.method).toBe("PATCH");
  expect(bodyOf(f, w.i)).toEqual({ amount: 120, daysPerWeek: 7 });
});

test("an entry is removed after confirming", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await user.click(await screen.findByRole("button", { name: /Feijão/ }));
  await user.click(screen.getByRole("button", { name: "Remover da dieta" }));
  expect(writes(f)).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Confirmar remoção" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(writes(f)[0]).toMatchObject({ url: "/api/casas/1/diet/11", method: "DELETE" });
});

test("a meal is renamed", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await user.click(await screen.findByRole("button", { name: "Editar Almoço" }));
  const name = screen.getByLabelText("Nome da refeição");
  await user.clear(name);
  await user.type(name, "Almoço leve");
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(writes(f)[0]).toMatchObject({ url: "/api/casas/1/meals/2", method: "PATCH" });
  expect(bodyOf(f, writes(f)[0].i)).toEqual({ name: "Almoço leve" });
});

test("a meal is deleted only after confirming", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await user.click(await screen.findByRole("button", { name: "Editar Almoço" }));
  await user.click(screen.getByRole("button", { name: "Excluir refeição" }));
  expect(writes(f)).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Confirmar exclusão" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(writes(f)[0]).toMatchObject({ url: "/api/casas/1/meals/2", method: "DELETE" });
});

test("a new meal is created, and an empty name is blocked", async () => {
  const f = serve();
  const user = userEvent.setup();
  renderApp(<Diet />);
  await user.click(await screen.findByRole("button", { name: "Nova refeição" }));
  expect(screen.queryByRole("button", { name: "Excluir refeição" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/Informe o nome/);
  expect(writes(f)).toHaveLength(0);
  await user.type(screen.getByLabelText("Nome da refeição"), "Ceia");
  await user.click(screen.getByRole("button", { name: "Salvar" }));
  await waitFor(() => expect(writes(f)).toHaveLength(1));
  expect(writes(f)[0]).toMatchObject({ url: "/api/casas/1/meals", method: "POST" });
  expect(bodyOf(f, writes(f)[0].i)).toEqual({ name: "Ceia" });
});

test("a reader sees the diet without any write control", async () => {
  serve();
  renderApp(<Diet />, reader());
  await screen.findByText("Arroz · 160 g por dia, sem cozinhar");
  const page = within(document.body);
  expect(page.queryByRole("button", { name: /Adicionar à dieta/ })).toBeNull();
  expect(page.queryByRole("button", { name: /Editar/ })).toBeNull();
  expect(page.queryByRole("button", { name: "Nova refeição" })).toBeNull();
  expect(page.queryByRole("button", { name: /Feijão/ })).toBeNull();
});

test("a double tap on Salvar sends one create and one entry", async () => {
  const f = mockFetch((url, init) => {
    if (init.method === "POST" && url.endsWith("/items")) return { status: 201, body: item({ id: 9 }) };
    if (init.method === "POST") return { status: 201, body: {} };
    if (url.endsWith("/meals")) return { body: meals() };
    if (url.includes("/catalog")) return { body: { items: [], catalog: [{ key: "arroz", name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false }] } };
    return { body: [] };
  });
  const user = userEvent.setup();
  renderApp(<Diet />);
  await addArroz(user);
  await user.type(screen.getByLabelText("Quantidade (g)"), "200");
  const save = screen.getByRole("button", { name: "Salvar" });
  await user.dblClick(save);
  await waitFor(() => expect(writes(f).length).toBeGreaterThanOrEqual(2));
  await new Promise((r) => setTimeout(r, 50));
  expect(writes(f).map((w) => w.url)).toEqual(["/api/casas/1/items", "/api/casas/1/diet"]);
});
