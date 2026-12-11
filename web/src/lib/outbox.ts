import { ApiError, api } from "../api/client";

/** One quick write waiting to reach the server. `casaId` and `label` stay on the phone; the rest is the op the API reads. */
export type QuickOp = {
  opId: string;
  casaId: number;
  kind: "purchase" | "finish" | "stock" | "list" | "undo";
  itemId?: number;
  occurredOn: string;
  quantity?: number;
  content?: number;
  units?: number;
  reason?: "used" | "discarded";
  targetOpId?: string;
  label: string;
};

/** The server's answer to one op. */
export type OpResult = { opId: string; status: "applied" | "skipped" | "rejected"; message?: string; unitIds?: number[] };

/** Why a flush stopped before the end of the queue. */
export type FlushStop = "offline" | "unauthenticated" | null;

/** Sends the ops of one casa and resolves to one result per op it got an answer for. */
export type SendOps = (casaId: number, ops: QuickOp[]) => Promise<OpResult[]>;

/** The most ops one POST /ops takes. */
export const MAX_BATCH = 100;

const kinds = ["purchase", "finish", "stock", "list", "undo"];
const isOp = (o: unknown): o is QuickOp => {
  const v = o as QuickOp | null;
  return typeof v === "object" && v !== null && typeof v.opId === "string" && typeof v.casaId === "number" && kinds.includes(v.kind) && typeof v.occurredOn === "string";
};

/**
 * The queue of quick writes of one user, kept in `localStorage` under "despensa:outbox:<userId>" so it survives a reload and
 * another user on the same phone never sends it. A broken or full storage never throws: the queue then lives in memory.
 * Flushes run one at a time and an op leaves the queue only when the server answered for its opId, so a resend is the same op.
 */
export class Outbox {
  private readonly key: string;
  private memory: QuickOp[] | null = null; // the queue when the storage cannot hold it
  private readonly inFlight = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private running: Promise<unknown> = Promise.resolve();
  private queued: Promise<{ sent: OpResult[]; stopped: FlushStop }> | null = null;

  constructor(
    private readonly storage: Storage,
    readonly userId: number,
  ) {
    this.key = `despensa:outbox:${userId}`;
  }

  /** The ops waiting, oldest first. */
  pending(): QuickOp[] {
    if (this.memory) return [...this.memory];
    try {
      const v: unknown = JSON.parse(this.storage.getItem(this.key) ?? "[]");
      return Array.isArray(v) ? v.filter(isOp) : [];
    } catch {
      return [];
    }
  }

  /**
   * Adds an op at the end. An undo whose target has not left the phone yet removes the target instead, and is not queued;
   * a running flush checks the queue again before each batch, so the target is not sent. An undo of an op in the batch on
   * its way is queued, to follow it.
   */
  enqueue(op: QuickOp): void {
    const ops = this.pending();
    const target = op.kind === "undo" ? ops.findIndex((o) => o.opId === op.targetOpId) : -1;
    if (target >= 0 && !this.inFlight.has(ops[target].opId)) ops.splice(target, 1);
    else ops.push(op);
    this.write(ops);
  }

  /** Calls `fn` after every change of the queue; returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Sends the queue casa by casa, in order and in batches of MAX_BATCH. A failed fetch stops with "offline", a 401 with
   * "unauthenticated"; the ops not answered stay. A call while another flush runs waits for it and then runs once more.
   */
  flush(send: SendOps): Promise<{ sent: OpResult[]; stopped: FlushStop }> {
    if (this.queued) return this.queued;
    const next = this.running.then(() => {
      this.queued = null;
      return this.run(send);
    });
    this.queued = next;
    this.running = next.catch(() => undefined);
    return next;
  }

  private async run(send: SendOps): Promise<{ sent: OpResult[]; stopped: FlushStop }> {
    const byCasa = new Map<number, QuickOp[]>();
    for (const op of this.pending()) byCasa.set(op.casaId, [...(byCasa.get(op.casaId) ?? []), op]);
    const sent: OpResult[] = [];
    for (const [casaId, ops] of byCasa) {
      for (let i = 0; i < ops.length; i += MAX_BATCH) {
        // an undo enqueued while an earlier batch was out may have cancelled ops of this one
        const still = new Set(this.pending().map((o) => o.opId));
        const batch = ops.slice(i, i + MAX_BATCH).filter((o) => still.has(o.opId));
        if (batch.length === 0) continue;
        for (const o of batch) this.inFlight.add(o.opId);
        let results: OpResult[];
        try {
          results = await send(casaId, batch);
        } catch (e) {
          return { sent, stopped: (e as { status?: number } | null)?.status === 401 ? "unauthenticated" : "offline" };
        } finally {
          for (const o of batch) this.inFlight.delete(o.opId);
        }
        const asked = new Set(batch.map((o) => o.opId));
        const answered = results.filter((r) => asked.has(r.opId));
        sent.push(...answered);
        const done = new Set(answered.map((r) => r.opId));
        if (done.size > 0) this.write(this.pending().filter((o) => !done.has(o.opId)));
      }
    }
    return { sent, stopped: null };
  }

  private write(ops: QuickOp[]) {
    try {
      if (ops.length === 0) this.storage.removeItem(this.key);
      else this.storage.setItem(this.key, JSON.stringify(ops));
      this.memory = null;
    } catch {
      this.memory = ops;
    }
    for (const fn of this.listeners) fn();
  }
}

/** The user signed in on this page, 0 when nobody is; set by the app, cleared on sign out. */
let currentUser = 0;

/** Records who is signed in (0 on sign out), for sendAs. */
export function setSignedInUser(userId: number): void {
  currentUser = userId;
}

/** Who is signed in, as last recorded. */
export const signedInUser = () => currentUser;

/** Wraps `send` so each batch first checks that `userId` is still the one signed in; otherwise it fails as a 401 and the flush stops. */
export function sendAs(userId: number, send: SendOps): SendOps {
  return (casaId, ops) => {
    if (currentUser !== userId) return Promise.reject(Object.assign(new Error("signed out"), { status: 401 }));
    return send(casaId, ops);
  };
}

/** Server statuses worth retrying later: the op may apply then. Any other refusal of the whole batch answers every op as rejected. */
const retryable = (status: number) => status === 401 || status === 408 || status === 429 || status >= 500;

/** Sends ops through POST /api/casas/{id}/ops, without the fields only the phone uses. */
export const postOps: SendOps = async (casaId, ops) => {
  const body = ops.map(({ casaId: _c, label: _l, ...op }) => op);
  try {
    const res = await api.post<{ results: OpResult[] }>(`/casas/${casaId}/ops`, { ops: body });
    return res?.results ?? [];
  } catch (e) {
    if (e instanceof ApiError && !retryable(e.status)) return ops.map((o) => ({ opId: o.opId, status: "rejected", message: e.message }));
    throw e;
  }
};
