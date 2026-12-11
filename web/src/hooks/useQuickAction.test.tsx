import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import type { ItemDTO, ListDTO, ListEntryDTO } from "../api/types";
import { Outbox, type QuickOp, setSignedInUser } from "../lib/outbox";
import { appCtx, bodyOf, mockFetch, renderApp } from "../test/fixtures";
import { failureText, outboxFor, useFlush, useQuickAction } from "./useQuickAction";

const forecast = { dietRate: null, measuredRate: null, measures: 0, used: "" as const, daysLeft: 4, toBuy: 0, disagree: false };
const arroz: ItemDTO = {
  id: 1, catalogKey: null, name: "Arroz", category: "Mercearia", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false,
  yieldBp: null, forecastSource: null, note: "", archived: false, unitsAtHome: 2, contentAtHome: 10000, forecast,
};
const entry: ListEntryDTO = { itemId: 1, name: "Arroz", measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false, quantity: 2, daysLeft: 1, manual: false, addedBy: null };
const list: ListDTO = { periodDays: 7, groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry] }], boughtToday: [] };

const itemsKey = ["casa", 1, "items", "active"];
const listKey = ["casa", 1, "list"];

type Input = Parameters<ReturnType<typeof useQuickAction>>[0];

/** A button per op, so the test taps like a person would. */
function Buttons({ ops, onId }: { ops: Input[]; onId?: (id: string) => void }) {
  const quick = useQuickAction();
  return <>{ops.map((o, i) => <button type="button" key={JSON.stringify(o)} onClick={() => { const id = quick(o); onId?.(id); }}>{`op ${i}`}</button>)}</>;
}

/** The opId of the last purchase BuyThenUndo made. */
let last = "";

/** Buys Arroz, then undoes that purchase. */
function BuyThenUndo() {
  const quick = useQuickAction();
  return (
    <>
      <button type="button" onClick={() => { last = quick({ casaId: 1, kind: "purchase", itemId: 1, quantity: 2, label: "Arroz" }); }}>comprar</button>
      <button type="button" onClick={() => quick({ casaId: 1, kind: "undo", targetOpId: last, label: "Arroz" })}>desfazer</button>
    </>
  );
}

/** A button that sends the queue now, as the Shell's sync does. */
function Flush() {
  const flush = useFlush();
  return <button type="button" onClick={() => void flush()}>enviar</button>;
}

/** Answers POST /ops with one result per op (`status` picks it), and anything else with `{}`. */
function server(status: (op: QuickOp) => { status: string; message?: string } = () => ({ status: "applied" })) {
  return mockFetch((url, init) => {
    if (url.endsWith("/ops")) return { body: { results: JSON.parse(init.body as string).ops.map((o: QuickOp) => ({ opId: o.opId, ...status(o) })) } };
    return { body: {} };
  });
}
const offline = () => mockFetch(() => { throw new TypeError("Failed to fetch"); });

function setup(ops: Input[], ctx = appCtx(), onId?: (id: string) => void) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(itemsKey, [arroz]);
  qc.setQueryData(listKey, list);
  return { ...renderApp(<Buttons ops={ops} onId={onId} />, ctx, "/", qc), user: userEvent.setup() };
}
const queued = () => new Outbox(localStorage, 1).pending();

describe("useQuickAction", () => {
  test("finish lowers the units at once and is sent through the outbox", async () => {
    const f = server();
    const { qc, user } = setup([{ casaId: 1, kind: "finish", itemId: 1, label: "Arroz" }]);
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0].unitsAtHome).toBe(1));
    await waitFor(() => expect(f.mock.calls.some(([u]) => u === "/api/casas/1/ops")).toBe(true));
    const body = bodyOf(f, f.mock.calls.findIndex(([u]) => u === "/api/casas/1/ops"));
    expect(body.ops).toEqual([{ opId: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: "finish", itemId: 1, occurredOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    await waitFor(() => expect(queued()).toEqual([]));
    await waitFor(() => expect(qc.getQueryState(listKey)!.isInvalidated).toBe(true));
    expect(qc.getQueryState(itemsKey)!.isInvalidated).toBe(true);
  });

  test("a purchase leaves the list and opens bought today", async () => {
    offline();
    const ids: string[] = [];
    const { qc, user } = setup([{ casaId: 1, kind: "purchase", itemId: 1, quantity: 2, label: "Arroz" }], appCtx(), (id) => ids.push(id));
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(qc.getQueryData<ListDTO>(listKey)!.groups).toEqual([]));
    expect(qc.getQueryData<ListDTO>(listKey)!.boughtToday).toEqual([{ opId: ids[0], itemId: 1, name: "Arroz", quantity: 2, content: 5000, unitName: "pacote", measure: "mass" }]);
    expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0].unitsAtHome).toBe(4);
  });

  test("stock sets the units at home", async () => {
    offline();
    const { qc, user } = setup([{ casaId: 1, kind: "stock", itemId: 1, units: 5, label: "Arroz" }]);
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0]).toMatchObject({ unitsAtHome: 5, contentAtHome: 25000 }));
  });

  test("offline the op waits in the queue with a stable id", async () => {
    offline();
    const ids: string[] = [];
    const { user } = setup([{ casaId: 1, kind: "finish", itemId: 1, label: "Arroz" }], appCtx(), (id) => ids.push(id));
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(queued().map((o) => o.opId)).toEqual(ids));
  });

  test("undo of an op still on the phone removes both and puts the data back", async () => {
    offline();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(itemsKey, [arroz]);
    qc.setQueryData(listKey, list);
    renderApp(<BuyThenUndo />, appCtx(), "/", qc);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "comprar" }));
    await waitFor(() => expect(qc.getQueryData<ListDTO>(listKey)!.boughtToday).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "desfazer" }));
    await waitFor(() => expect(qc.getQueryData<ListDTO>(listKey)).toEqual(list));
    expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0].unitsAtHome).toBe(2);
    expect(queued()).toEqual([]);
    expect(qc.getQueryState(listKey)!.isInvalidated).toBe(true);
  });

  test("after a reload, undo of a purchase still on the phone puts the cached data back", async () => {
    offline();
    const pending: QuickOp = { opId: "op-reload-1", casaId: 1, kind: "purchase", itemId: 1, quantity: 2, occurredOn: "2026-12-11", label: "Arroz" };
    new Outbox(localStorage, 1).enqueue(pending);
    // the cache as the optimistic purchase left it, read back after the reload (no revert in memory)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(itemsKey, [{ ...arroz, unitsAtHome: 4, contentAtHome: 20000 }]);
    qc.setQueryData(listKey, { ...list, groups: [], boughtToday: [{ opId: "op-reload-1", itemId: 1, name: "Arroz", quantity: 2, content: 5000, unitName: "pacote", measure: "mass" }] });
    renderApp(<Buttons ops={[{ casaId: 1, kind: "undo", targetOpId: "op-reload-1", label: "Arroz" }]} />, appCtx(), "/", qc);
    await userEvent.setup().click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(qc.getQueryData<ListDTO>(listKey)!.boughtToday).toEqual([]));
    expect(qc.getQueryData<ListDTO>(listKey)!.groups).toMatchObject([{ category: "Mercearia", entries: [{ itemId: 1, quantity: 2, manual: false }] }]);
    expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0]).toMatchObject({ unitsAtHome: 2, contentAtHome: 10000 });
    expect(queued()).toEqual([]);
  });

  test("after a reload, undo of a finish or a list entry still on the phone puts the cached data back", async () => {
    offline();
    const box = new Outbox(localStorage, 1);
    box.enqueue({ opId: "op-reload-2", casaId: 1, kind: "finish", itemId: 1, occurredOn: "2026-12-11", label: "Arroz" });
    box.enqueue({ opId: "op-reload-3", casaId: 1, kind: "list", itemId: 2, quantity: 1, occurredOn: "2026-12-11", label: "Feijão" });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(itemsKey, [{ ...arroz, unitsAtHome: 1, contentAtHome: 5000 }]);
    const feijao: ListEntryDTO = { ...entry, itemId: 2, name: "Feijão", quantity: 1, manual: true, addedBy: "Ana" };
    qc.setQueryData(listKey, { ...list, groups: [{ category: "Mercearia", emoji: "🛒", entries: [entry, feijao] }] });
    renderApp(
      <Buttons ops={[{ casaId: 1, kind: "undo", targetOpId: "op-reload-2", label: "Arroz" }, { casaId: 1, kind: "undo", targetOpId: "op-reload-3", label: "Feijão" }]} />,
      appCtx(), "/", qc,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await user.click(screen.getByRole("button", { name: "op 1" }));
    await waitFor(() => expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0]).toMatchObject({ unitsAtHome: 2, contentAtHome: 10000 }));
    await waitFor(() => expect(qc.getQueryData<ListDTO>(listKey)).toEqual(list));
    expect(queued()).toEqual([]);
  });

  test("skipped and rejected ops are told in one toast", async () => {
    server((o) => (o.kind === "finish" ? { status: "skipped", message: "Arroz já tinha acabado" } : { status: "applied" }));
    const { toast, user } = setup([{ casaId: 1, kind: "finish", itemId: 1, label: "Arroz" }]);
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith("1 alteração não se aplicou: Arroz já tinha acabado"));
  });

  test("nothing is sent once the user signed out", async () => {
    const f = server();
    const { user } = setup([{ casaId: 1, kind: "finish", itemId: 1, label: "Arroz" }]);
    await user.click(screen.getByRole("button", { name: "op 0" }));
    await waitFor(() => expect(queued()).toEqual([]));
    expect(f.mock.calls.filter(([u]) => u === "/api/casas/1/ops")).toHaveLength(1);
    setSignedInUser(0);
    new Outbox(localStorage, 1).enqueue({ opId: "op-after-out", casaId: 1, kind: "finish", itemId: 1, occurredOn: "2026-12-11", label: "Arroz" });
    // the Shell's sync would try now; the guard turns it into a stop
    expect(outboxFor(1).pending()).toHaveLength(1);
    renderApp(<Flush />);
    await user.click(screen.getByRole("button", { name: "enviar" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(f.mock.calls.filter(([u]) => u === "/api/casas/1/ops")).toHaveLength(1);
    expect(queued()).toHaveLength(1);
  });

  test("a reader cannot queue anything", async () => {
    const f = server();
    const { user, qc } = setup([{ casaId: 1, kind: "finish", itemId: 1, label: "Arroz" }], appCtx({ canEdit: false }));
    await user.click(screen.getByRole("button", { name: "op 0" }));
    expect(queued()).toEqual([]);
    expect(f).not.toHaveBeenCalled();
    expect(qc.getQueryData<ItemDTO[]>(itemsKey)![0].unitsAtHome).toBe(2);
  });
});

describe("failureText", () => {
  test("joins what did not apply, singular and plural", () => {
    expect(failureText([{ opId: "a", status: "applied" }])).toBeNull();
    expect(failureText([{ opId: "a", status: "skipped", message: "Arroz já tinha acabado" }])).toBe("1 alteração não se aplicou: Arroz já tinha acabado");
    expect(failureText([
      { opId: "a", status: "skipped", message: "Arroz já tinha acabado" },
      { opId: "b", status: "applied" },
      { opId: "c", status: "rejected", message: "Item arquivado." },
      { opId: "d", status: "rejected" },
    ])).toBe("3 alterações não se aplicaram: Arroz já tinha acabado; Item arquivado; Não foi possível registrar");
  });
});
