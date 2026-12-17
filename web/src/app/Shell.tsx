import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Navigate, Outlet, useNavigate } from "react-router";
import { ApiError, api, isUnauthenticated } from "../api/client";
import { useEvents, useMe, useMembers, usePersistQueries } from "../api/queries";
import type { Casa, Me } from "../api/types";
import { BuySheet } from "../features/items/BuySheet";
import { useOutboxSync } from "../hooks/useQuickAction";
import { browserStorage, forgetUser } from "../lib/cache";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Sheet } from "../ui/Sheet";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { ToastProvider } from "../ui/Toast";
import { Ctx, type AppCtx } from "./context";

function readCasaId() {
  try {
    return Number(localStorage.getItem("casaId")) || 0;
  } catch {
    return 0;
  }
}

function saveCasaId(id: number) {
  try {
    localStorage.setItem("casaId", String(id));
  } catch {
    // no storage available: only lasts for this session
  }
}

export function Shell() {
  const me = useMe();
  const [storedId, setStoredId] = useState(readCasaId);

  const casas = me.data?.casas ?? [];
  const casa = casas.find((c) => c.id === storedId) ?? casas[0];
  const casaId = casa?.id ?? 0;

  const members = useMembers(casaId);
  useEvents(!!me.data);
  usePersistQueries(me.data?.user.id ?? 0);

  const canEdit = casa?.role !== "reader";
  const [adding, setAdding] = useState(false);

  // "N" opens "Comprei" from anywhere, unless the person is typing or a sheet is already open
  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      setAdding(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canEdit]);

  const ctx = useMemo<AppCtx | null>(() => {
    if (!me.data || !casa || !members.data) return null;
    return {
      user: me.data.user,
      casa,
      casas,
      setCasaId: (id) => {
        setStoredId(id);
        saveCasaId(id);
      },
      members: members.data,
      canEdit,
      openAdd: () => setAdding(true),
    };
  }, [me.data, casa, casas, members.data, canEdit]);

  if (isUnauthenticated(me.error)) return <Navigate to="/login" replace />;
  if (me.error && !me.data) return <Failed onRetry={() => me.refetch()} />;
  if (me.data && casas.length === 0) {
    const create = async () => {
      const c = await api.post<Casa>("/casas", { name: "Pessoal" });
      setStoredId(c.id);
      saveCasaId(c.id);
      await me.refetch();
    };
    return <Failed message="Você não participa de nenhuma casa." onCreate={create} />;
  }
  if (members.error && !members.data) {
    return <Failed onRetry={() => { void members.refetch(); }} />;
  }
  if (!ctx) return <div className="main"><div className="skeleton" /><div className="skeleton" style={{ width: "40%" }} /></div>;

  return (
    <ToastProvider>
      <Ctx.Provider value={ctx}>
        <OutboxSync />
        <div className="app">
          <Sidebar onAdd={ctx.openAdd} />
          <main className="main"><ErrorBoundary><Outlet /></ErrorBoundary></main>
        </div>
        <TabBar onAdd={ctx.openAdd} />
        <Sheet open={adding && canEdit} onClose={() => setAdding(false)} label="Comprei">
          <BuySheet onClose={() => setAdding(false)} />
        </Sheet>
      </Ctx.Provider>
    </ToastProvider>
  );
}

/** Sends the outbox on start, when back online and every 30 s while it waits (inside the toasts, to report what did not apply). */
function OutboxSync() {
  useOutboxSync();
  return null;
}

/** A screen the app cannot show: says why and always offers a way out (sign out), plus retry or creating a casa when they apply. */
function Failed({ message, onRetry, onCreate }: { message?: string; onRetry?: () => void; onCreate?: () => Promise<void> }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signOut() {
    await api.post("/auth/logout").catch(() => undefined);
    const me = qc.getQueryData<Me>(["me"]);
    if (me) forgetUser(browserStorage(), me.user.id);
    qc.clear();
    navigate("/login", { replace: true });
  }
  async function create() {
    setBusy(true);
    setError("");
    try {
      await onCreate?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Sem conexão. Tente de novo.");
      setBusy(false);
    }
  }
  return (
    <div className="main empty">
      <p>{message ?? "Não foi possível carregar seus dados. Confira a conexão e tente de novo."}</p>
      {onRetry && <button type="button" className="btn" onClick={onRetry}>Tentar de novo</button>}
      {onCreate && <button type="button" className="btn" disabled={busy} onClick={() => void create()}>Criar casa</button>}
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn ghost" onClick={() => void signOut()}>Sair</button>
    </div>
  );
}
