import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { firstName, useApp } from "../app/context";
import { browserStorage } from "../lib/cache";
import { today } from "../lib/dates";
import { type OpResult, Outbox, postOps, type QuickOp, sendAs, setSignedInUser } from "../lib/outbox";
import { useToast } from "../ui/Toast";
import { applyOptimistic, undoOptimistic } from "./optimistic";

// The quick actions (purchase, finish, stock, list and their undo) go through the outbox: shown at once, sent when there
// is signal. One Outbox per user for the whole page, so every screen shares its queue and its one-at-a-time flush.

const boxes = new Map<number, Outbox>();

/** The outbox of a user, the same instance for every caller. */
export function outboxFor(userId: number): Outbox {
  let box = boxes.get(userId);
  if (!box) {
    box = new Outbox(browserStorage(), userId);
    boxes.set(userId, box);
  }
  return box;
}

/** How to take back the screen change of an op still on the phone, by op id; lost on reload, where undoOptimistic stands in. */
const reverts = new Map<string, () => void>();

/** The one toast for the ops that did not apply ("1 alteração não se aplicou: Arroz já tinha acabado"), or null. */
export function failureText(results: OpResult[]): string | null {
  const failed = results.filter((r) => r.status !== "applied");
  if (failed.length === 0) return null;
  const why = failed.map((r) => (r.message || "Não foi possível registrar").replace(/\.$/, "")).join("; ");
  return failed.length === 1 ? `1 alteração não se aplicou: ${why}` : `${failed.length} alterações não se aplicaram: ${why}`;
}

const listOrItems = (q: { queryKey: readonly unknown[] }) => q.queryKey[0] === "casa" && (q.queryKey[2] === "list" || q.queryKey[2] === "items");

/** Sends the queue and reports: refreshes the list and items after anything was answered, one toast for what did not apply, and a 401 sends to the login. */
async function flushAndReport(box: Outbox, qc: QueryClient, toast: (m: string) => void) {
  const { sent, stopped } = await box.flush(sendAs(box.userId, postOps)); // stops if the user signs out mid-flush
  for (const r of sent) reverts.delete(r.opId);
  if (sent.length > 0) void qc.invalidateQueries({ predicate: listOrItems });
  const failed = failureText(sent);
  if (failed) toast(failed);
  if (stopped === "unauthenticated") void qc.invalidateQueries({ queryKey: ["me"] }); // its 401 takes the Shell to the login
}

/** Sends the signed-in user's queue now; never throws. */
export function useFlush() {
  const { user } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  return useCallback(() => flushAndReport(outboxFor(user.id), qc, toast).catch(() => undefined), [user.id, qc, toast]);
}

/** What the caller gives: the op without its id; `occurredOn` defaults to today (finish "Acabou ontem" passes yesterday). */
export type QuickInput = Omit<QuickOp, "opId" | "occurredOn"> & { occurredOn?: string };

/**
 * Records a quick action: queues it with a fresh opId, applies it to the screen at once and tries to send it. Returns the
 * opId (for its "Desfazer"), or "" when the person may only read this casa. An undo of an op not sent yet just drops both.
 */
export function useQuickAction(): (op: QuickInput) => string {
  const { user, canEdit } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  return useCallback(
    (input: QuickInput) => {
      if (!canEdit) {
        toast("Você só pode ver esta casa.");
        return "";
      }
      setSignedInUser(user.id); // whoever taps is the one signed in on this page
      const box = outboxFor(user.id);
      const target = input.kind === "undo" ? box.pending().find((o) => o.opId === input.targetOpId) : undefined;
      const op: QuickOp = { ...input, opId: crypto.randomUUID(), occurredOn: input.occurredOn ?? today() };
      box.enqueue(op);
      const cancelled = op.kind === "undo" && !box.pending().some((o) => o.opId === op.opId);
      void (async () => {
        // a refetch already on its way would bring the data from before the op over the change
        await qc.cancelQueries({ predicate: (q) => listOrItems(q) && q.queryKey[1] === op.casaId });
        if (cancelled) {
          const revert = reverts.get(op.targetOpId ?? "");
          if (revert) revert();
          else if (target) undoOptimistic(qc, target); // after a reload the revert is gone; work it out from the cache
          reverts.delete(op.targetOpId ?? "");
          void qc.invalidateQueries({ queryKey: ["casa", op.casaId] });
          return;
        }
        const revert = applyOptimistic(qc, op, firstName(user.name));
        if (revert) reverts.set(op.opId, revert);
        await flushAndReport(box, qc, toast);
      })().catch(() => undefined);
      return op.opId;
    },
    [canEdit, user.id, user.name, qc, toast],
  );
}

/** How many quick actions of the user wait to be sent; follows the queue. */
export function usePendingCount(userId: number): number {
  const box = outboxFor(userId);
  return useSyncExternalStore(
    useCallback((fn: () => void) => box.subscribe(fn), [box]),
    () => box.pending().length,
  );
}

/** Sends the queue when the app starts, when the browser is back online and every 30 s while something waits. */
export function useOutboxSync() {
  const { user } = useApp();
  const flush = useFlush();
  const pending = usePendingCount(user.id);
  useEffect(() => {
    setSignedInUser(user.id);
    void flush();
    const online = () => void flush();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [flush, user.id]);
  useEffect(() => {
    if (pending === 0) return;
    const t = setInterval(() => void flush(), 30_000);
    return () => clearInterval(t);
  }, [pending, flush]);
}
