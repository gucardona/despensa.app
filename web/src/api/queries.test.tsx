import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { forgetUser, loadQuery, saveQuery } from "../lib/cache";
import { mockFetch } from "../test/fixtures";
import { useItems, useList, useMeals, useMe, usePersistQueries } from "./queries";
import type { ListDTO, Me } from "./types";

const me = (id: number): Me => ({ user: { id, name: "Ana", email: "a@x" }, casas: [{ id: 1, name: "Casa", role: "owner", ownerName: "Ana" }] });
const list: ListDTO = { periodDays: 7, groups: [], boughtToday: [] };

function client(user?: number) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (user) qc.setQueryData(["me"], me(user));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { qc, wrapper };
}
const offline = () => mockFetch(() => { throw new TypeError("Failed to fetch"); });

test("list, items and meals open with the user's cached answer and its age", async () => {
  offline();
  saveQuery(localStorage, 1, ["casa", 1, "list"], list, 1000);
  saveQuery(localStorage, 1, ["casa", 1, "items", "all"], [], 2000);
  saveQuery(localStorage, 1, ["casa", 1, "meals"], { meals: [], perItem: [] }, 3000);
  const { wrapper } = client(1);
  const { result } = renderHook(() => ({ list: useList(1), items: useItems(1, true), meals: useMeals(1) }), { wrapper });
  expect(result.current.list.data).toEqual(list);
  expect(result.current.list.dataUpdatedAt).toBe(1000);
  expect(result.current.items.dataUpdatedAt).toBe(2000);
  expect(result.current.meals.data).toEqual({ meals: [], perItem: [] });
  await waitFor(() => expect(result.current.list.isError).toBe(true));
  expect(result.current.list.data).toEqual(list); // a failed refetch keeps what was there
});

test("another user's cache is not shown", () => {
  offline();
  saveQuery(localStorage, 1, ["casa", 1, "list"], list, 1000);
  const { wrapper } = client(2);
  const { result } = renderHook(() => useList(1), { wrapper });
  expect(result.current.data).toBeUndefined();
});

test("answers are saved for the signed-in user as they arrive, and the user is remembered", async () => {
  mockFetch((url) => ({ body: url.endsWith("/list") ? list : me(1) }));
  const { wrapper } = client();
  const { result } = renderHook(() => { const m = useMe(); usePersistQueries(m.data?.user.id ?? 0); return { m, l: useList(m.data ? 1 : 0) }; }, { wrapper });
  await waitFor(() => expect(result.current.l.data).toEqual(list));
  await waitFor(() => expect(loadQuery(localStorage, 1, ["casa", 1, "list"])?.data).toEqual(list));
  expect(loadQuery(localStorage, 1, ["me"])?.data).toEqual(me(1));
  expect(loadQuery(localStorage, 1, ["casa", 1, "items", "catalog", "arr"])).toBeNull();
});

test("me opens from the last signed-in user's cache, and not after sign out", () => {
  offline();
  saveQuery(localStorage, 1, ["me"], me(1), 500);
  localStorage.setItem("despensa:user", "1");
  const a = renderHook(() => useMe(), { wrapper: client().wrapper });
  expect(a.result.current.data).toEqual(me(1));
  forgetUser(localStorage, 1);
  const b = renderHook(() => useMe(), { wrapper: client().wrapper });
  expect(b.result.current.data).toBeUndefined();
  expect(loadQuery(localStorage, 1, ["me"])).toBeNull();
});

test("me asks the server again even when the cached answer is fresh", async () => {
  const fetched = me(1);
  const spy = mockFetch({ body: { ...fetched, casas: [...fetched.casas, { id: 2, name: "Outra", role: "editor", ownerName: "Bia" }] } });
  saveQuery(localStorage, 1, ["me"], me(1), Date.now());
  localStorage.setItem("despensa:user", "1");
  const { result } = renderHook(() => useMe(), { wrapper: client().wrapper });
  expect(result.current.data?.casas).toHaveLength(1);
  await waitFor(() => expect(result.current.data?.casas).toHaveLength(2));
  expect(spy).toHaveBeenCalled();
});
