import { keepPreviousData, type QueryClient, type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { browserStorage, lastUser, loadQuery, rememberUser, saveQuery } from "../lib/cache";
import { fold } from "../lib/fold";
import { useDebounced } from "../lib/useDebounced";
import { api } from "./client";
import type { CatalogSearch, ItemDetailDTO, ItemDTO, ItemView, ListDTO, Me, Member, MealsDTO, Settings } from "./types";

// Every data key of a casa starts with ["casa", id], so a single invalidation refreshes everything.
// Key shapes (what the cache and the outbox of Task 13 invalidate):
//   ["casa", id, "members"]
//   ["casa", id, "items", "active" | "all"]      item lists; ["casa", id, "items"] refreshes lists and details
//   ["casa", id, "items", "detail", itemId]      one item with its history
//   ["casa", id, "list"]                         the shopping list
//   ["casa", id, "meals"]                        meals, diet entries and the per-item need
//   ["casa", id, "settings"]
//   ["casa", id, "items", "catalog", foldedQuery] catalog search; nested under items so an items invalidation refreshes it too
const c = (id: number, ...rest: unknown[]) => ["casa", id, ...rest] as const;

// The queries a screen needs to open offline are kept per user in localStorage (lib/cache) and seed the query when it is
// created: `me` from the last signed-in user, the casa's members, list, items and meals from the user in `me`.

/** Whether a query's answers are kept for offline use. Catalog searches and item details are not. */
const persisted = (key: QueryKey) =>
  key[0] === "me" || (key[0] === "casa" && (["members", "list", "meals"].includes(key[2] as string) || (key[2] === "items" && (key[3] === "active" || key[3] === "all"))));

/** The cached answer of `key` for `userId`, read once, as initialData and initialDataUpdatedAt. */
function seed<T>(userId: number, key: QueryKey) {
  let read: { data: T; at: number } | null | undefined;
  const get = () => {
    if (read === undefined) read = userId > 0 ? loadQuery<T>(browserStorage(), userId, key) : null;
    return read;
  };
  return { initialData: () => get()?.data, initialDataUpdatedAt: () => get()?.at };
}

/** The signed-in user's id as `me` says, or 0 before it is known. */
function useUserId(): number {
  return useQueryClient().getQueryData<Me>(["me"])?.user.id ?? 0;
}

/** Keeps every persisted answer of the user (fetched, or changed at once by a quick action) in localStorage, and remembers the user. */
export function usePersistQueries(userId: number) {
  const qc = useQueryClient();
  useEffect(() => {
    if (userId <= 0) return;
    const storage = browserStorage();
    rememberUser(storage, userId);
    const save = (q: { queryKey: QueryKey; state: { data: unknown; dataUpdatedAt: number } }) => {
      if (persisted(q.queryKey) && q.state.data !== undefined) saveQuery(storage, userId, q.queryKey, q.state.data, q.state.dataUpdatedAt);
    };
    for (const q of qc.getQueryCache().findAll()) save(q); // what arrived before this effect ran (me itself)
    return qc.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "success") save(e.query);
    });
  }, [qc, userId]);
}

/** Who is signed in and in which casas. It opens from the cache, then always asks again: a casa added in the last minute must show. */
export const useMe = () =>
  useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/me"), staleTime: 60_000, refetchOnMount: "always", ...seed<Me>(lastUser(browserStorage()), ["me"]) });

export const useMembers = (id: number) => {
  const user = useUserId();
  return useQuery({ queryKey: c(id, "members"), queryFn: () => api.get<Member[]>(`/casas/${id}/members`), staleTime: 60_000, enabled: id > 0, ...seed<Member[]>(user, c(id, "members")) });
};

/** The active items of the casa, or all of them (archived too) with `archived`. */
export const useItems = (id: number, archived = false) => {
  const key = c(id, "items", archived ? "all" : "active");
  return useQuery({
    queryKey: key,
    queryFn: () => api.get<ItemDTO[]>(`/casas/${id}/items${archived ? "?archived=1" : ""}`),
    enabled: id > 0,
    ...seed<ItemDTO[]>(useUserId(), key),
  });
};

/** The cached copy of an item from the casa's item lists, with when that list was fetched. */
function listedItem(qc: QueryClient, id: number, itemId: number): { item: ItemDTO; at: number } | null {
  for (const which of ["all", "active"]) {
    const key = c(id, "items", which);
    const item = qc.getQueryData<ItemDTO[]>(key)?.find((i) => i.id === itemId);
    if (item) return { item, at: qc.getQueryState(key)?.dataUpdatedAt ?? 0 };
  }
  return null;
}

/** One item with its unit history. Until the detail arrives (or when there is no signal) it starts from the item lists' copy, history null. */
export const useItem = (id: number, itemId: number) => {
  const qc = useQueryClient();
  return useQuery<ItemView>({
    queryKey: c(id, "items", "detail", itemId),
    queryFn: () => api.get<ItemDetailDTO>(`/casas/${id}/items/${itemId}`),
    enabled: id > 0 && itemId > 0,
    initialData: () => {
      const listed = listedItem(qc, id, itemId);
      return listed ? { ...listed.item, history: null } : undefined;
    },
    initialDataUpdatedAt: () => listedItem(qc, id, itemId)?.at,
  });
};

/** The shopping list for the casa's period, with what was bought today. */
export const useList = (id: number) =>
  useQuery({ queryKey: c(id, "list"), queryFn: () => api.get<ListDTO>(`/casas/${id}/list`), enabled: id > 0, ...seed<ListDTO>(useUserId(), c(id, "list")) });

/** The meals with their diet entries and the daily need per item. */
export const useMeals = (id: number) =>
  useQuery({ queryKey: c(id, "meals"), queryFn: () => api.get<MealsDTO>(`/casas/${id}/meals`), enabled: id > 0, ...seed<MealsDTO>(useUserId(), c(id, "meals")) });

/** The casa's forecast settings (shopping period and default source). */
export const useSettings = (id: number) =>
  useQuery({ queryKey: c(id, "settings"), queryFn: () => api.get<Settings>(`/casas/${id}/settings`), staleTime: 60_000, enabled: id > 0 });

/** Searches the casa's items and the built-in catalog; asks 150 ms after the typing stopped, and not at all for an empty box. `current` is true only when `data` answers the text as typed now (not a previous query's results). */
export function useCatalogSearch(id: number, q: string) {
  const term = useDebounced(q.trim(), 150);
  const key = fold(term);
  const query = useQuery({
    queryKey: c(id, "items", "catalog", key),
    queryFn: () => api.get<CatalogSearch>(`/casas/${id}/catalog?q=${encodeURIComponent(term)}`),
    enabled: id > 0 && key !== "",
    placeholderData: keepPreviousData,
  });
  const qc = useQueryClient();
  // no answer coming (offline, or the search failed): search the casa's items already in the cache
  const offline = key !== "" && key === fold(q) && (query.isError || query.fetchStatus === "paused") && !(query.data && !query.isPlaceholderData);
  if (offline) {
    const items = (qc.getQueryData<ItemDTO[]>(c(id, "items", "all")) ?? qc.getQueryData<ItemDTO[]>(c(id, "items", "active")) ?? []).filter((i) => fold(i.name).includes(key));
    return { ...query, data: { items, catalog: [] } as CatalogSearch, current: true, offline: true };
  }
  return { ...query, current: key !== "" && key === fold(q) && !query.isPlaceholderData && query.data !== undefined, offline: false };
}

/** Refreshes the active casa's data (and `me`, which carries the casas' name and role). */
export function useRefresh() {
  const qc = useQueryClient();
  return useCallback(
    (casaId: number) => {
      void qc.invalidateQueries({ queryKey: ["casa", casaId] });
      void qc.invalidateQueries({ queryKey: ["me"] });
    },
    [qc],
  );
}

/**
 * Keeps every tab in sync: one stream per signed-in user tells it when anything they can see changed
 * (in this tab, another tab, or by another member). Also catches up after a reconnect and when the page
 * comes back after a while hidden. The browser reconnects the SSE by itself.
 */
export function useEvents(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer); // trailing debounce: a burst of notices becomes one round of refetches
      timer = setTimeout(async () => {
        // the casa list first, so a casa deleted elsewhere is not refetched (it would only 404) while the Shell moves away from it
        await qc.invalidateQueries({ queryKey: ["me"] });
        const ids = new Set(qc.getQueryData<Me>(["me"])?.casas.map((w) => w.id));
        const alive = (q: { queryKey: readonly unknown[] }) => ids.has(q.queryKey[1] as number);
        void qc.invalidateQueries({ queryKey: ["casa"], predicate: alive });
        void qc.invalidateQueries({ queryKey: ["casa"], predicate: (q) => !alive(q), refetchType: "none" });
      }, 150);
    };

    let es: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 5_000;
    const connect = () => {
      clearTimeout(retry);
      const reopening = es !== undefined;
      let opened = false;
      const source = new EventSource("/api/events", { withCredentials: true });
      es = source;
      source.onmessage = refresh;
      source.onopen = () => {
        // a reconnect: whatever changed while disconnected was never announced
        if (opened || reopening) refresh();
        opened = true;
        wait = 5_000;
      };
      source.onerror = () => {
        // the browser retries network drops by itself, but gives up for good when a reconnect gets a non-200
        // (a 502 during a deploy, a 401 once the session is gone); a 401 ends up at the login, which unmounts this
        if (source.readyState !== EventSource.CLOSED) return;
        source.close();
        retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 30_000);
      };
    };
    connect();

    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (es?.readyState === EventSource.CLOSED) connect();
      else if (hiddenAt && Date.now() - hiddenAt > 30_000) refresh(); // a sleeping device may have missed notices
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      es?.close();
      clearTimeout(timer);
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, qc]);
}
