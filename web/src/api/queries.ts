import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { api } from "./client";
import type { Me, Member } from "./types";

// Every data key of a casa starts with ["casa", id], so a single invalidation refreshes everything.
const c = (id: number, ...rest: unknown[]) => ["casa", id, ...rest] as const;

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/me"), staleTime: 60_000 });

export const useMembers = (id: number) =>
  useQuery({ queryKey: c(id, "members"), queryFn: () => api.get<Member[]>(`/casas/${id}/members`), staleTime: 60_000, enabled: id > 0 });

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
