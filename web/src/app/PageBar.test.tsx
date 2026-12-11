import { QueryClient, useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useList } from "../api/queries";
import { outboxFor } from "../hooks/useQuickAction";
import { appCtx, renderApp, casa, mockFetch } from "../test/fixtures";
import { PageBar } from "./PageBar";

const at1432 = new Date(2026, 11, 11, 14, 32).getTime();
const list = { periodDays: 7, groups: [], boughtToday: [] };

/** A query client holding the list as fetched at 14:32. */
function cached() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(["casa", 1, "list"], list, { updatedAt: at1432 });
  return qc;
}

/** The PageBar of the Lista screen, which asks for the list. */
function ListBar() {
  useList(1);
  return <PageBar />;
}

/** The PageBar next to an item detail and a catalog search, which say when both failed. */
function Others() {
  const detail = useQuery({ queryKey: ["casa", 1, "items", "detail", 1], queryFn: () => api.get("/casas/1/items/1") });
  const search = useQuery({ queryKey: ["casa", 1, "items", "catalog", "arr"], queryFn: () => api.get("/casas/1/catalog?q=arr") });
  return <><PageBar /><p>{detail.isError && search.isError ? "falharam" : "carregando"}</p></>;
}

const setOnline = (on: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(on);

afterEach(() => vi.restoreAllMocks());

describe("PageBar", () => {
  it("shows the active casa, who it is shared with, and the user's initial", () => {
    renderApp(<PageBar />);
    expect(screen.getByText("Casa")).toBeTruthy();
    expect(screen.getByText("com Bia")).toBeTruthy();
    const avatar = screen.getByRole("link", { name: "Ajustes" });
    expect(avatar.textContent).toBe("A");
    expect(avatar.getAttribute("href")).toBe("/ajustes");
  });

  it("a casa that is only yours shows no 'com ...' label", () => {
    renderApp(<PageBar />, appCtx({ members: [appCtx().members[0]] }));
    expect(screen.queryByText(/^com /)).toBeNull();
  });

  it("switches casa through the list that the casa name opens", async () => {
    const ctx = appCtx({ casas: [casa, { ...casa, id: 7, name: "Viagem" }] });
    renderApp(<PageBar />, ctx);
    await userEvent.click(screen.getByRole("button", { name: /Casa/ }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Viagem/ }));
    expect(ctx.setCasaId).toHaveBeenCalledWith(7);
  });

  it("counts the changes waiting to be sent", async () => {
    const box = outboxFor(1);
    const op = (n: number) => ({ opId: `op-000${n}`, casaId: 1, kind: "finish" as const, itemId: 1, occurredOn: "2026-12-11", label: "Arroz" });
    box.enqueue(op(1));
    renderApp(<PageBar />);
    expect(screen.getByText("1 alteração para enviar")).toBeTruthy();
    act(() => {
      box.enqueue(op(2));
      box.enqueue(op(3));
    });
    expect(screen.getByText("3 alterações para enviar")).toBeTruthy();
  });

  it("says nothing when online, up to date and with nothing to send", () => {
    setOnline(true);
    renderApp(<PageBar />, appCtx(), "/", cached());
    expect(screen.queryByText(/alteraç|Sem conexão/)).toBeNull();
  });

  it("tells it is offline and how old the data is", async () => {
    setOnline(false);
    renderApp(<PageBar />, appCtx(), "/", cached());
    expect(screen.getByText("Sem conexão · atualizado às 14:32")).toBeTruthy();
  });

  it("follows the browser going offline and back", async () => {
    const online = setOnline(true);
    renderApp(<PageBar />, appCtx(), "/", cached());
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
    online.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("offline")); });
    expect(screen.getByText("Sem conexão · atualizado às 14:32")).toBeTruthy();
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
  });

  it("tells it is offline when the last fetch failed", async () => {
    setOnline(true);
    mockFetch(() => { throw new TypeError("Failed to fetch"); });
    renderApp(<ListBar />, appCtx(), "/", cached());
    expect(await screen.findByText("Sem conexão · atualizado às 14:32")).toBeTruthy();
  });

  it("a failed catalog search or item detail is no sign of being offline", async () => {
    setOnline(true);
    mockFetch(() => { throw new TypeError("Failed to fetch"); });
    const qc = cached();
    qc.setQueryData(["casa", 1, "items", "detail", 1], {}, { updatedAt: at1432 });
    renderApp(<Others />, appCtx(), "/", qc);
    expect(await screen.findByText("falharam")).toBeTruthy();
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
  });

  it("an errored list nobody shows any more is no sign of being offline", async () => {
    setOnline(true);
    const qc = cached();
    await qc.fetchQuery({ queryKey: ["casa", 1, "meals"], queryFn: () => Promise.reject(new TypeError("Failed to fetch")) }).catch(() => undefined);
    renderApp(<PageBar />, appCtx(), "/", qc);
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
  });
});
