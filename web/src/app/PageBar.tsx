import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { usePendingCount } from "../hooks/useQuickAction";
import { useApp } from "./context";
import { CasaSwitcher } from "./CasaSwitcher";

/** Top of the screens: active casa and avatar, and under them what is waiting to be sent or that the data is offline. */
export function PageBar() {
  const { user } = useApp();
  const status = useSyncStatus();
  return (
    <>
      <div className="bar">
        <CasaSwitcher />
        <Link className="avatar" to="/ajustes" aria-label="Ajustes">{user.name[0]?.toUpperCase()}</Link>
      </div>
      {status && <p className="sub sync-line">{status}</p>}
    </>
  );
}

const subscribeOnline = (fn: () => void) => {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
};

/** The screens' own data (list, item lists, meals); item details and catalog searches failing say nothing about the connection. */
const isScreen = (key: readonly unknown[]) => key[2] === "list" || key[2] === "meals" || (key[2] === "items" && (key[3] === "active" || key[3] === "all"));
const hhmm = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** "3 alterações para enviar" while the outbox has something; "Sem conexão · atualizado às 14:32" offline or after a failed fetch; else null. */
function useSyncStatus(): string | null {
  const { user, casa } = useApp();
  const pending = usePendingCount(user.id);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const cache = useQueryClient().getQueryCache();
  // a string snapshot, so the cache's many events re-render only when the line would change
  const offline = useSyncExternalStore(
    useCallback((fn: () => void) => cache.subscribe(fn), [cache]),
    () => {
      const mine = cache.findAll({ queryKey: ["casa", casa.id] }).filter((q) => isScreen(q.queryKey));
      const failed = mine.some((q) => q.state.status === "error" && q.getObserversCount() > 0); // a screen on view whose last fetch failed
      const at = Math.min(...mine.filter((q) => q.state.data !== undefined && q.state.dataUpdatedAt > 0).map((q) => q.state.dataUpdatedAt));
      return `${failed ? 1 : 0}:${Number.isFinite(at) ? at : 0}`;
    },
  );
  if (pending > 0) return `${pending} ${pending === 1 ? "alteração" : "alterações"} para enviar`;
  const [failed, at] = offline.split(":").map(Number);
  if (online && !failed) return null;
  return at ? `Sem conexão · atualizado às ${hhmm.format(at)}` : "Sem conexão";
}
