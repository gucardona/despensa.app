import { beforeEach, describe, expect, test, vi } from "vitest";
import { bodyOf, mockFetch } from "../test/fixtures";
import { Outbox, type OpResult, postOps, type QuickOp, sendAs, setSignedInUser } from "./outbox";

/** A Storage in memory, so each test starts empty and can make setItem fail. */
class MemStorage implements Storage {
  data = new Map<string, string>();
  failWrites = false;
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new DOMException("full", "QuotaExceededError");
    this.data.set(k, v);
  }
}

let seq = 0;
const op = (over: Partial<QuickOp> = {}): QuickOp => ({
  opId: `op-${String(++seq).padStart(4, "0")}`, casaId: 1, kind: "finish", itemId: 1, occurredOn: "2026-12-11", label: "Arroz", ...over,
});
const applied = (ops: QuickOp[]): OpResult[] => ops.map((o) => ({ opId: o.opId, status: "applied" }));
const ids = (ops: QuickOp[]) => ops.map((o) => o.opId);

let storage: MemStorage;
beforeEach(() => { storage = new MemStorage(); });

describe("Outbox", () => {
  test("queue survives a reload", () => {
    const a = op();
    new Outbox(storage, 1).enqueue(a);
    expect(new Outbox(storage, 1).pending()).toEqual([a]);
    expect(storage.getItem("despensa:outbox:1")).not.toBeNull();
  });

  test("flush sends in order per casa and drops results", async () => {
    const box = new Outbox(storage, 1);
    const [a, b, c] = [op(), op({ casaId: 2 }), op()];
    for (const o of [a, b, c]) box.enqueue(o);
    const send = vi.fn(async (_casa: number, ops: QuickOp[]) => applied(ops));
    const res = await box.flush(send);
    expect(send.mock.calls.map(([casa, ops]) => [casa, ids(ops)])).toEqual([[1, [a.opId, c.opId]], [2, [b.opId]]]);
    expect(res).toEqual({ sent: applied([a, c, b]), stopped: null });
    expect(box.pending()).toEqual([]);
  });

  test("only ops with a result leave the queue", async () => {
    const box = new Outbox(storage, 1);
    const [a, b] = [op(), op()];
    box.enqueue(a);
    box.enqueue(b);
    await box.flush(async () => [{ opId: b.opId, status: "skipped", message: "Arroz já tinha acabado" }]);
    expect(box.pending()).toEqual([a]);
  });

  test("offline flush keeps the queue", async () => {
    const box = new Outbox(storage, 1);
    const a = op();
    box.enqueue(a);
    const res = await box.flush(async () => { throw new TypeError("Failed to fetch"); });
    expect(res).toEqual({ sent: [], stopped: "offline" });
    expect(box.pending()).toEqual([a]);
  });

  test("401 stops and keeps the queue", async () => {
    const box = new Outbox(storage, 1);
    const [a, b] = [op(), op({ casaId: 2 })];
    box.enqueue(a);
    box.enqueue(b);
    const send = vi.fn(async () => { throw Object.assign(new Error("Faça login."), { status: 401 }); });
    const res = await box.flush(send);
    expect(res.stopped).toBe("unauthenticated");
    expect(send).toHaveBeenCalledTimes(1); // the second casa is not tried
    expect(box.pending()).toEqual([a, b]);
  });

  test("another user's queue is not sent", async () => {
    new Outbox(storage, 1).enqueue(op());
    const other = new Outbox(storage, 2);
    expect(other.pending()).toEqual([]);
    const send = vi.fn(async (_c: number, ops: QuickOp[]) => applied(ops));
    await other.flush(send);
    expect(send).not.toHaveBeenCalled();
    expect(new Outbox(storage, 1).pending()).toHaveLength(1);
  });

  test("undo of a pending op removes both", () => {
    const box = new Outbox(storage, 1);
    const [a, b] = [op(), op()];
    box.enqueue(a);
    box.enqueue(b);
    box.enqueue(op({ kind: "undo", itemId: undefined, targetOpId: a.opId }));
    expect(box.pending()).toEqual([b]);
  });

  test("undo of an op already sent is queued", () => {
    const box = new Outbox(storage, 1);
    const u = op({ kind: "undo", itemId: undefined, targetOpId: "on-the-server" });
    box.enqueue(u);
    expect(box.pending()).toEqual([u]);
  });

  test("undo of an op on its way to the server is queued, not cancelled", async () => {
    const box = new Outbox(storage, 1);
    const a = op();
    box.enqueue(a);
    let answer!: (r: OpResult[]) => void;
    const flushing = box.flush(() => new Promise((r) => { answer = r; }));
    await Promise.resolve();
    const u = op({ kind: "undo", itemId: undefined, targetOpId: a.opId });
    box.enqueue(u);
    answer(applied([a]));
    await flushing;
    expect(box.pending()).toEqual([u]);
  });

  test("an undo of an op waiting in a later batch of the same flush cancels it before it is sent", async () => {
    const box = new Outbox(storage, 1);
    const [a, b] = [op({ casaId: 1 }), op({ casaId: 2 })];
    box.enqueue(a);
    box.enqueue(b);
    let answer!: (r: OpResult[]) => void;
    const sent: string[] = [];
    const send = vi.fn((casa: number, ops: QuickOp[]) => {
      sent.push(...ids(ops));
      return casa === 1 ? new Promise<OpResult[]>((r) => { answer = r; }) : Promise.resolve(applied(ops));
    });
    const flushing = box.flush(send);
    await vi.waitFor(() => expect(answer).toBeDefined());
    box.enqueue(op({ kind: "undo", itemId: undefined, casaId: 2, targetOpId: b.opId }));
    answer(applied([a]));
    await flushing;
    expect(sent).toEqual([a.opId]);
    expect(box.pending()).toEqual([]);
  });

  test("the same holds past the first 100 ops of a casa", async () => {
    const box = new Outbox(storage, 1);
    const all = Array.from({ length: 101 }, () => op());
    for (const o of all) box.enqueue(o);
    let answer!: (r: OpResult[]) => void;
    const sent: string[] = [];
    const flushing = box.flush((_c, ops) => {
      sent.push(...ids(ops));
      return sent.length === 100 ? new Promise<OpResult[]>((r) => { answer = r; }) : Promise.resolve(applied(ops));
    });
    await vi.waitFor(() => expect(answer).toBeDefined());
    box.enqueue(op({ kind: "undo", itemId: undefined, targetOpId: all[100].opId }));
    answer(applied(all.slice(0, 100)));
    await flushing;
    expect(sent).toEqual(ids(all.slice(0, 100)));
    expect(box.pending()).toEqual([]);
  });

  test("sendAs stops the flush once the user is no longer signed in", async () => {
    setSignedInUser(1);
    const box = new Outbox(storage, 1);
    const [a, b] = [op({ casaId: 1 }), op({ casaId: 2 })];
    box.enqueue(a);
    box.enqueue(b);
    let answer!: (r: OpResult[]) => void;
    const send = vi.fn((casa: number, ops: QuickOp[]) => (casa === 1 ? new Promise<OpResult[]>((r) => { answer = r; }) : Promise.resolve(applied(ops))));
    const flushing = box.flush(sendAs(1, send));
    await vi.waitFor(() => expect(answer).toBeDefined());
    setSignedInUser(0); // signed out while casa 1 was on its way
    answer(applied([a]));
    expect((await flushing).stopped).toBe("unauthenticated");
    expect(send).toHaveBeenCalledTimes(1);
    expect(box.pending()).toEqual([b]);
  });

  test("sendAs sends nothing for another user", async () => {
    setSignedInUser(2);
    const box = new Outbox(storage, 1);
    box.enqueue(op());
    const send = vi.fn(async (_c: number, ops: QuickOp[]) => applied(ops));
    expect((await box.flush(sendAs(1, send))).stopped).toBe("unauthenticated");
    expect(send).not.toHaveBeenCalled();
  });

  test("corrupt or foreign storage reads as an empty queue", () => {
    for (const bad of ["{not json", "null", "42", '{"a":1}', '[1, null, {"opId": 3}]']) {
      storage.setItem("despensa:outbox:1", bad);
      expect(new Outbox(storage, 1).pending()).toEqual([]);
    }
    storage.setItem("despensa:outbox:1", JSON.stringify([op(), "x"]));
    expect(new Outbox(storage, 1).pending()).toHaveLength(1);
  });

  test("a full storage keeps the op in memory and never throws", async () => {
    storage.failWrites = true;
    const box = new Outbox(storage, 1);
    const a = op();
    expect(() => box.enqueue(a)).not.toThrow();
    expect(box.pending()).toEqual([a]);
    await box.flush(async (_c, ops) => applied(ops));
    expect(box.pending()).toEqual([]);
  });

  test("a storage that throws on read is an empty queue", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } } as unknown as Storage;
    const box = new Outbox(broken, 1);
    expect(box.pending()).toEqual([]);
    box.enqueue(op());
    expect(box.pending()).toHaveLength(1);
  });

  test("flushes never overlap, so nothing is sent twice", async () => {
    const box = new Outbox(storage, 1);
    const a = op();
    box.enqueue(a);
    const sent: string[] = [];
    const send = async (_c: number, ops: QuickOp[]) => {
      sent.push(...ids(ops));
      await new Promise((r) => setTimeout(r, 5));
      return applied(ops);
    };
    await Promise.all([box.flush(send), box.flush(send), box.flush(send)]);
    expect(sent).toEqual([a.opId]);
    expect(box.pending()).toEqual([]);
  });

  test("more than 100 ops go in batches of 100, in order", async () => {
    const box = new Outbox(storage, 1);
    const all = Array.from({ length: 205 }, () => op());
    for (const o of all) box.enqueue(o);
    const send = vi.fn(async (_c: number, ops: QuickOp[]) => applied(ops));
    await box.flush(send);
    expect(send.mock.calls.map(([, ops]) => ops.length)).toEqual([100, 100, 5]);
    expect(send.mock.calls.flatMap(([, ops]) => ids(ops))).toEqual(ids(all));
    expect(box.pending()).toEqual([]);
  });

  test("the op id stays the same across retries", async () => {
    const box = new Outbox(storage, 1);
    const a = op();
    box.enqueue(a);
    const seen: string[] = [];
    await box.flush(async (_c, ops) => { seen.push(...ids(ops)); throw new TypeError("offline"); });
    await box.flush(async (_c, ops) => { seen.push(...ids(ops)); return applied(ops); });
    expect(seen).toEqual([a.opId, a.opId]);
  });

  test("subscribers hear every change of the queue", async () => {
    const box = new Outbox(storage, 1);
    const heard = vi.fn();
    const off = box.subscribe(heard);
    box.enqueue(op());
    await box.flush(async (_c, ops) => applied(ops));
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    box.enqueue(op());
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("postOps", () => {
  test("posts the batch without the phone-only fields and returns the results", async () => {
    const f = mockFetch((_url, init) => ({ body: { results: JSON.parse(init.body as string).ops.map((o: QuickOp) => ({ opId: o.opId, status: "applied" })) } }));
    const a = op({ casaId: 3, kind: "stock", units: 2, reason: "used" });
    expect(await postOps(3, [a])).toEqual([{ opId: a.opId, status: "applied" }]);
    expect(f.mock.calls[0][0]).toBe("/api/casas/3/ops");
    expect(bodyOf(f)).toEqual({ ops: [{ opId: a.opId, kind: "stock", itemId: 1, occurredOn: "2026-12-11", units: 2, reason: "used" }] });
  });

  test("a refusal of the whole batch answers every op as rejected", async () => {
    mockFetch({ status: 403, body: { error: { code: "forbidden", message: "Sem permissão." } } });
    const a = op();
    expect(await postOps(1, [a])).toEqual([{ opId: a.opId, status: "rejected", message: "Sem permissão." }]);
  });

  test("401 and server errors throw, so the ops stay for later", async () => {
    for (const status of [401, 500, 503]) {
      mockFetch({ status, body: { error: { code: "x", message: "x" } } });
      await expect(postOps(1, [op()])).rejects.toMatchObject({ status });
    }
  });
});
