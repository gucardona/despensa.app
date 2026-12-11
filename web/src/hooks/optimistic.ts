import type { QueryClient } from "@tanstack/react-query";
import type { BoughtDTO, ItemDTO, ListDTO, ListEntryDTO } from "../api/types";
import { categoryEmoji } from "../lib/categories";
import type { QuickOp } from "../lib/outbox";

// What a quick op does to the screens before the server answers. Each effect returns how to take it back, used when the op
// is undone while still on the phone (the server never saw it, so there is nothing to refetch while offline).

type Key = readonly unknown[];

/** Replaces a query's data keeping when it was fetched, so "atualizado às" still tells the age of the server's answer. */
function put(qc: QueryClient, key: Key, data: unknown) {
  qc.setQueryData(key, data, { updatedAt: qc.getQueryState(key)?.dataUpdatedAt });
}

/** Applies `fn` to the item wherever the casa's item queries hold it: lists, the detail and catalog searches. */
function mapItem(data: unknown, itemId: number, fn: (i: ItemDTO) => ItemDTO): unknown {
  if (Array.isArray(data)) {
    if (!data.some((i) => i?.id === itemId)) return data;
    return data.map((i) => (i?.id === itemId ? fn(i) : i));
  }
  if (data && typeof data === "object") {
    const d = data as { id?: number; items?: unknown; unitsAtHome?: number };
    if (Array.isArray(d.items)) {
      const items = mapItem(d.items, itemId, fn);
      return items === d.items ? data : { ...d, items };
    }
    if (d.id === itemId && typeof d.unitsAtHome === "number") return fn(data as ItemDTO);
  }
  return data;
}

/** Changes one item in every item query of the casa; returns the item as it was (from the first query that had it). */
function patchItem(qc: QueryClient, casaId: number, itemId: number, fn: (i: ItemDTO) => ItemDTO): ItemDTO | null {
  let before: ItemDTO | null = null;
  for (const q of qc.getQueryCache().findAll({ queryKey: ["casa", casaId, "items"] })) {
    const next = mapItem(q.state.data, itemId, (i) => {
      before ??= i;
      return fn(i);
    });
    if (next !== q.state.data) put(qc, q.queryKey, next);
  }
  return before;
}

/** Puts the item's stock back as it was. */
const restoreItem = (qc: QueryClient, casaId: number, old: ItemDTO | null) => () => {
  if (old) patchItem(qc, casaId, old.id, (i) => ({ ...i, unitsAtHome: old.unitsAtHome, contentAtHome: old.contentAtHome }));
};

/** The content of one unit at home, from what is there now; the usual content when there is none. */
const perUnit = (i: ItemDTO) => (i.unitsAtHome > 0 ? Math.round(i.contentAtHome / i.unitsAtHome) : i.unitContent);

/** The item from any item query of the casa. */
function findItem(qc: QueryClient, casaId: number, itemId: number): ItemDTO | null {
  for (const q of qc.getQueryCache().findAll({ queryKey: ["casa", casaId, "items"] })) {
    let found: ItemDTO | null = null;
    mapItem(q.state.data, itemId, (i) => (found = i));
    if (found) return found;
  }
  return null;
}

const listKey = (casaId: number) => ["casa", casaId, "list"] as const;

/** Changes the cached list, if there is one. */
function patchList(qc: QueryClient, casaId: number, fn: (l: ListDTO) => ListDTO) {
  const l = qc.getQueryData<ListDTO>(listKey(casaId));
  if (l) put(qc, listKey(casaId), fn(l));
}

/** Removes an item's entry from the list; returns it with where it was. */
function takeEntry(l: ListDTO, itemId: number): { list: ListDTO; entry: ListEntryDTO | null; category: string; group: number; index: number } {
  for (const [g, group] of l.groups.entries()) {
    const index = group.entries.findIndex((e) => e.itemId === itemId);
    if (index < 0) continue;
    const entries = group.entries.filter((_, i) => i !== index);
    const groups = entries.length ? l.groups.map((x, i) => (i === g ? { ...x, entries } : x)) : l.groups.filter((_, i) => i !== g);
    return { list: { ...l, groups }, entry: group.entries[index], category: group.category, group: g, index };
  }
  return { list: l, entry: null, category: "", group: -1, index: -1 };
}

/** Puts an entry back in its category, at `index` (the end by default), recreating the group when it went. */
function putEntry(l: ListDTO, entry: ListEntryDTO, category: string, group = l.groups.length, index = Number.POSITIVE_INFINITY): ListDTO {
  if (l.groups.some((g) => g.entries.some((e) => e.itemId === entry.itemId))) return l;
  const at = l.groups.findIndex((g) => g.category === category);
  if (at >= 0) {
    const entries = [...l.groups[at].entries];
    entries.splice(index, 0, entry);
    return { ...l, groups: l.groups.map((g, i) => (i === at ? { ...g, entries } : g)) };
  }
  const groups = [...l.groups];
  groups.splice(group, 0, { category, emoji: categoryEmoji(category), entries: [entry] });
  return { ...l, groups };
}

/** Applies op to the cached data at once; returns how to undo that, or null when it changed nothing. `who` names the person in a list entry. */
export function applyOptimistic(qc: QueryClient, op: QuickOp, who: string): (() => void) | null {
  const { casaId } = op;
  const itemId = op.itemId ?? 0;
  switch (op.kind) {
    case "finish": {
      const old = patchItem(qc, casaId, itemId, (i) =>
        i.unitsAtHome <= 0 ? i : { ...i, unitsAtHome: i.unitsAtHome - 1, contentAtHome: Math.max(0, i.contentAtHome - perUnit(i)) },
      );
      return restoreItem(qc, casaId, old);
    }
    case "stock": {
      const units = op.units ?? 0;
      const old = patchItem(qc, casaId, itemId, (i) => ({ ...i, unitsAtHome: units, contentAtHome: units * perUnit(i) }));
      return restoreItem(qc, casaId, old);
    }
    case "purchase": {
      const quantity = op.quantity ?? 1;
      const item = findItem(qc, casaId, itemId);
      let taken: ReturnType<typeof takeEntry> | null = null;
      patchList(qc, casaId, (l) => {
        taken = takeEntry(l, itemId);
        const e = taken.entry;
        const like = e ?? item;
        const bought: BoughtDTO = {
          opId: op.opId, itemId, name: like?.name ?? op.label, quantity,
          content: op.content ?? like?.unitContent ?? 0, unitName: like?.unitName ?? "", measure: like?.measure ?? "count",
        };
        return { ...taken.list, boughtToday: [bought, ...taken.list.boughtToday] };
      });
      const old = patchItem(qc, casaId, itemId, (i) => ({
        ...i, unitsAtHome: i.unitsAtHome + quantity, contentAtHome: i.contentAtHome + quantity * (op.content ?? i.unitContent),
      }));
      return () => {
        restoreItem(qc, casaId, old)();
        patchList(qc, casaId, (l) => {
          const rest = { ...l, boughtToday: l.boughtToday.filter((b) => b.opId !== op.opId) };
          const t = taken as ReturnType<typeof takeEntry> | null;
          if (!t?.entry) return rest;
          return putEntry(rest, t.entry, t.category, t.group, t.index);
        });
      };
    }
    case "list": {
      const item = findItem(qc, casaId, itemId);
      const l = qc.getQueryData<ListDTO>(listKey(casaId));
      if (!item || !l || l.groups.some((g) => g.entries.some((e) => e.itemId === itemId))) return null;
      const entry: ListEntryDTO = {
        itemId, name: item.name, measure: item.measure, unitName: item.unitName, unitContent: item.unitContent, weighed: item.weighed,
        quantity: op.quantity ?? 1, daysLeft: item.forecast.daysLeft, manual: true, addedBy: who,
      };
      patchList(qc, casaId, (x) => putEntry(x, entry, item.category));
      return () => patchList(qc, casaId, (x) => takeEntry(x, itemId).list);
    }
    case "undo":
      patchList(qc, casaId, (l) => ({ ...l, boughtToday: l.boughtToday.filter((b) => b.opId !== op.targetOpId) }));
      return null;
  }
}

/**
 * The inverse of op's optimistic effect, read from the cached data alone: for an op still on the phone after a reload, when
 * the revert applyOptimistic returned is gone with the page. Best effort; a stock adjustment cannot know the count before it,
 * so it changes nothing here and the caller's invalidation brings the server's numbers when there is signal.
 */
export function undoOptimistic(qc: QueryClient, op: QuickOp): void {
  const { casaId } = op;
  const itemId = op.itemId ?? 0;
  switch (op.kind) {
    case "purchase": {
      const quantity = op.quantity ?? 1;
      const l = qc.getQueryData<ListDTO>(listKey(casaId));
      const bought = l?.boughtToday.some((b) => b.opId === op.opId);
      if (l && !bought) return; // the cache was refetched since: it does not hold this purchase
      patchItem(qc, casaId, itemId, (i) => ({
        ...i,
        unitsAtHome: Math.max(0, i.unitsAtHome - quantity),
        contentAtHome: Math.max(0, i.contentAtHome - quantity * (op.content ?? i.unitContent)),
      }));
      const item = findItem(qc, casaId, itemId);
      patchList(qc, casaId, (x) => {
        const rest = { ...x, boughtToday: x.boughtToday.filter((b) => b.opId !== op.opId) };
        if (!item) return rest;
        const entry: ListEntryDTO = {
          itemId, name: item.name, measure: item.measure, unitName: item.unitName, unitContent: item.unitContent, weighed: item.weighed,
          quantity: item.weighed ? (op.content ?? quantity) : quantity, daysLeft: item.forecast.daysLeft, manual: false, addedBy: null,
        };
        return putEntry(rest, entry, item.category);
      });
      return;
    }
    case "finish":
      patchItem(qc, casaId, itemId, (i) => ({ ...i, unitsAtHome: i.unitsAtHome + 1, contentAtHome: i.contentAtHome + perUnit(i) }));
      return;
    case "list":
      patchList(qc, casaId, (l) => {
        const manual = l.groups.some((g) => g.entries.some((e) => e.itemId === itemId && e.manual));
        return manual ? takeEntry(l, itemId).list : l;
      });
      return;
    default:
      return;
  }
}
