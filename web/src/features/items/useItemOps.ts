import type { ItemDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { type QuickInput, useQuickAction } from "../../hooks/useQuickAction";
import { yesterday } from "../../lib/dates";
import { formatUnits } from "../../lib/measure";
import { useToast } from "../../ui/Toast";

type Item = Pick<ItemDTO, "id" | "name" | "unitName" | "weighed">;

/**
 * The quick ops of one item (finish, stock, list), each with its toast and "Desfazer". They go through the outbox, so they
 * work without signal; what the server later refuses is told in one toast by the outbox. Each returns false only when the
 * person may not edit the casa.
 */
export function useItemOps() {
  const { casa } = useApp();
  const quick = useQuickAction();
  const toast = useToast();

  function send(op: Omit<QuickInput, "casaId">, message: string): boolean {
    const opId = quick({ ...op, casaId: casa.id });
    if (!opId) return false;
    toast(message, { action: { label: "Desfazer", run: () => void quick({ casaId: casa.id, kind: "undo", targetOpId: opId, label: op.label }) } });
    return true;
  }

  return {
    /** One unit of the item ran out (a weighed item: it ran out); `late` says it was yesterday. */
    finish: (item: Item, late = false) =>
      send(
        { kind: "finish", itemId: item.id, label: item.name, ...(late && { occurredOn: yesterday() }) },
        item.weighed ? `${item.name} · acabou` : `${item.name} · ${formatUnits(1, item.unitName)} a menos`,
      ),
    /** Sets the units at home; `reason` only when lowering. */
    setStock: (item: Item, units: number, reason?: "used" | "discarded") =>
      send({ kind: "stock", itemId: item.id, units, label: item.name, ...(reason && { reason }) }, `${item.name} · estoque ajustado para ${units}`),
    /** Puts one unit of the item on the shopping list. */
    addToList: (item: Item) => send({ kind: "list", itemId: item.id, quantity: 1, label: item.name }, `${item.name} · na lista`),
  };
}
