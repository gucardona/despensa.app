import { api } from "../../api/client";
import { useRefresh } from "../../api/queries";
import type { ItemDTO, OpResult } from "../../api/types";
import { useApp } from "../../app/context";
import { errorMessage, useUndo } from "../../hooks/useAction";
import { today, yesterday } from "../../lib/dates";
import { formatUnits } from "../../lib/measure";
import { useToast } from "../../ui/Toast";

type Item = Pick<ItemDTO, "id" | "name" | "unitName" | "weighed">;

/**
 * The quick ops of one item (finish, stock, list), each with its toast and "Desfazer".
 * Until the outbox of Task 13 they post straight to the quick-op routes with a fresh opId.
 * Every op resolves to true when it was applied; a refusal or a failure is told in a toast.
 */
export function useItemOps() {
  const { casa } = useApp();
  const refresh = useRefresh();
  const toast = useToast();
  const undoer = useUndo();
  const base = `/casas/${casa.id}`;

  async function send(call: (opId: string) => Promise<OpResult>, message: string): Promise<boolean> {
    const opId = crypto.randomUUID();
    try {
      const res = await call(opId);
      refresh(casa.id);
      if (res.status !== "applied") {
        toast(res.message || "Não foi possível registrar.");
        return false;
      }
      toast(message, { action: undoer(() => api.post(`${base}/ops/${opId}/undo`)) });
      return true;
    } catch (e) {
      toast(errorMessage(e));
      return false;
    }
  }

  return {
    /** One unit of the item ran out (a weighed item: it ran out); `late` says it was yesterday. */
    finish: (item: Item, late = false) =>
      send(
        (opId) => api.post<OpResult>(`${base}/items/${item.id}/finish`, { opId, occurredOn: late ? yesterday() : today() }),
        item.weighed ? `${item.name} · acabou` : `${item.name} · ${formatUnits(1, item.unitName)} a menos`,
      ),
    /** Sets the units at home; `reason` only when lowering. */
    setStock: (item: Item, units: number, reason?: "used" | "discarded") =>
      send(
        (opId) => api.put<OpResult>(`${base}/items/${item.id}/stock`, { opId, occurredOn: today(), units, ...(reason && { reason }) }),
        `${item.name} · estoque ajustado para ${units}`,
      ),
    /** Puts one unit of the item on the shopping list. */
    addToList: (item: Item) =>
      send((opId) => api.post<OpResult>(`${base}/list`, { opId, itemId: item.id, occurredOn: today(), quantity: 1 }), `${item.name} · na lista`),
  };
}
