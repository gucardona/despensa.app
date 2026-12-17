import { api } from "../../api/client";
import { useRefresh } from "../../api/queries";
import type { CatalogEntry, ItemDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { useQuickAction } from "../../hooks/useQuickAction";
import { formatAmount, formatUnits } from "../../lib/measure";
import { useToast } from "../../ui/Toast";

/** What a purchase needs to know of an item. */
export type Buyable = Pick<ItemDTO, "id" | "name" | "measure" | "unitName" | "unitContent" | "weighed">;

/** What the person bought: whole units (weighed: one lot), and the content of each when it is not the item's usual. */
export interface Purchase {
  quantity: number;
  content?: number;
}

/** A quantity as the toast and the list say it: units for packaged goods, the amount for a weighed lot. */
export function quantityText(item: Pick<Buyable, "measure" | "unitName" | "weighed">, quantity: number): string {
  if (item.weighed) return formatAmount(item.measure, quantity);
  return formatUnits(quantity, item.unitName);
}

/**
 * The shopping ops: create an item from a pick, buy it, undo a purchase. Buying and undoing go through the outbox and work
 * without signal; creating an item needs the server and throws when it cannot reach it (the caller shows the error).
 */
export function usePurchase() {
  const { casa } = useApp();
  const refresh = useRefresh();
  const quick = useQuickAction();
  const toast = useToast();
  const base = `/casas/${casa.id}`;

  /** Takes a purchase back. */
  const undo = (opId: string, label = "") => void quick({ casaId: casa.id, kind: "undo", targetOpId: opId, label });

  return {
    undo,
    /** Creates the item of a catalog entry (or a plain one from typed text); an item already at home comes back as is. */
    async create(pick: { entry: CatalogEntry } | { create: string }): Promise<ItemDTO> {
      const body = "entry" in pick
        ? { catalogKey: pick.entry.key }
        : { name: pick.create, category: "Mercearia", measure: "count", unitName: "un", unitContent: 1 };
      const created = await api.post<ItemDTO>(`${base}/items`, body);
      refresh(casa.id);
      return created;
    },

    /** Records a purchase of today; the toast offers "Desfazer". */
    buy(item: Buyable, { quantity, content }: Purchase): void {
      const opId = quick({ casaId: casa.id, kind: "purchase", itemId: item.id, quantity: item.weighed ? 1 : quantity, label: item.name, ...(content !== undefined && { content }) });
      if (!opId) return;
      const lot = item.weighed ? (content ?? quantity) : quantity; // a weighed lot is its weight
      toast(`${item.name} · ${quantityText(item, lot)} na compra de hoje`, { action: { label: "Desfazer", run: () => undo(opId, item.name) } });
    },
  };
}
