import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import type { Casa, Member } from "../api/types";
import { ToastContext } from "../ui/Toast";
import { Ctx, type AppCtx } from "../app/context";

export const ana = { id: 1, name: "Ana Souza", email: "ana@example.com" };

export const casa: Casa = { id: 1, name: "Casa", role: "owner", ownerName: "Ana Souza" };

export const members: Member[] = [
  { userId: 1, name: "Ana Souza", email: "ana@example.com", role: "owner" },
  { userId: 2, name: "Bia Lima", email: "bia@example.com", role: "editor" },
];

export function appCtx(over: Partial<AppCtx> = {}): AppCtx {
  return {
    user: ana, casa, casas: [casa], setCasaId: vi.fn(), members, canEdit: true, openAdd: vi.fn(), ...over,
  };
}

/** Renders inside the app context, React Query and an in-memory router; `toast` is a spy that receives every toast, `qc` the query client (pass one to seed data before the first render). */
export function renderApp(ui: ReactElement, ctx: AppCtx = appCtx(), route = "/", qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const toast = vi.fn();
  const r = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <ToastContext.Provider value={{ toast, current: null, dismiss: vi.fn(), pause: vi.fn() }}>
          <Ctx.Provider value={ctx}>{ui}</Ctx.Provider>
        </ToastContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...r, toast, qc };
}

type Reply = { status?: number; body?: unknown };

/** Replaces the global fetch; returns the mock so calls can be inspected. */
export function mockFetch(reply: Reply | ((url: string, init: RequestInit) => Reply) = {}) {
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const r = typeof reply === "function" ? reply(url, init) : reply;
    const status = r.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** JSON body of the n-th call to fetch. */
export const bodyOf = (fn: ReturnType<typeof mockFetch>, call = 0) => JSON.parse(fn.mock.calls[call][1]!.body as string);

type SentOp = { opId: string; kind: string; [k: string]: unknown };

/** The reply to a POST /ops: one result per op in the request, each from `status` (applied by default). */
export function opsReply(init: RequestInit, status: (op: SentOp) => { status: string; message?: string } = () => ({ status: "applied" })): Reply {
  const ops: SentOp[] = JSON.parse(init.body as string).ops;
  return { body: { results: ops.map((o) => ({ opId: o.opId, ...status(o) })) } };
}

/** Every op sent through POST /ops, in order, with the URL it went to. */
export function sentOps(fn: ReturnType<typeof mockFetch>): { url: string; op: SentOp }[] {
  return fn.mock.calls
    .filter(([url, init]) => init?.method === "POST" && (url as string).endsWith("/ops"))
    .flatMap(([url, init]) => (JSON.parse(init!.body as string).ops as SentOp[]).map((op) => ({ url: url as string, op })));
}
