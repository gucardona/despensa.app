import { api } from "../../api/client";
import { useRefresh } from "../../api/queries";
import type { CatalogEntry, ItemDTO, OpResult } from "../../api/types";
import { useApp } from "../../app/context";
import { errorMessage } from "../../hooks/useAction";
import { today } from "../../lib/dates";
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
  if (item.weighed || (item.measure === "count" && item.unitName.toLowerCase() === "un")) return formatAmount(item.measure, quantity); // "6 un", not "6 unes"
  return formatUnits(quantity, item.unitName);
}

/**
 * The shopping ops: create an item from a pick, buy it, undo a purchase. Each resolves to an error text (shown by the caller
 * where the person is looking) or null when it worked. Until the outbox of Task 13 they post straight with a fresh opId.
 */
export function usePurchase() {
  const { casa } = useApp();
  const refresh = useRefresh();
  const toast = useToast();
  const base = `/casas/${casa.id}`;

  /** Takes a purchase back. */
  async function undo(opId: string): Promise<string | null> {
    try {
      await api.post(`${base}/ops/${opId}/undo`);
      refresh(casa.id);
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  }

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
    async buy(item: Buyable, { quantity, content }: Purchase): Promise<string | null> {
      const opId = crypto.randomUUID();
      try {
        const res = await api.post<OpResult>(`${base}/items/${item.id}/purchase`, { opId, occurredOn: today(), quantity: item.weighed ? 1 : quantity, ...(content !== undefined && { content }) });
        refresh(casa.id);
        if (res.status !== "applied") return res.message || "Não foi possível registrar.";
        const lot = item.weighed ? (content ?? quantity) : quantity; // a weighed lot is its weight
        toast(`${item.name} · ${quantityText(item, lot)} na compra de hoje`, {
          action: { label: "Desfazer", run: () => void undo(opId).then((e) => e && toast(e)) },
        });
        return null;
      } catch (e) {
        return errorMessage(e);
      }
    },
  };
}
