import { beforeEach, expect, test } from "vitest";
import { clearQueries, forgetUser, loadQuery, saveQuery } from "./cache";
import { signedInUser, setSignedInUser } from "./outbox";

beforeEach(() => localStorage.clear());

test("saveQuery/loadQuery per user", () => {
  saveQuery(localStorage, 1, ["casa", 1, "list"], { groups: [1, 2] }, 1000);
  expect(loadQuery(localStorage, 1, ["casa", 1, "list"])).toEqual({ data: { groups: [1, 2] }, at: 1000 });
  expect(loadQuery(localStorage, 2, ["casa", 1, "list"])).toBeNull();
  expect(loadQuery(localStorage, 1, ["casa", 1, "items"])).toBeNull();
});

test("a corrupt or old entry reads as nothing", () => {
  saveQuery(localStorage, 1, ["k"], "x", 1);
  const key = Object.keys(localStorage).find((k) => k.includes(":1:"))!;
  for (const bad of ["{oops", "null", '{"data":1}', '{"v":0,"data":1,"at":1}']) {
    localStorage.setItem(key, bad);
    expect(loadQuery(localStorage, 1, ["k"])).toBeNull();
  }
});

test("a full or missing storage never throws", () => {
  const full = { setItem: () => { throw new DOMException("full", "QuotaExceededError"); }, getItem: () => { throw new Error("denied"); } } as unknown as Storage;
  expect(() => saveQuery(full, 1, ["k"], 1, 1)).not.toThrow();
  expect(loadQuery(full, 1, ["k"])).toBeNull();
  expect(() => saveQuery(localStorage, 1, ["k"], { self: undefined, n: 1n as unknown as number }, 1)).not.toThrow();
});

test("clearQueries wipes one user's cache and nothing else", () => {
  saveQuery(localStorage, 1, ["a"], 1, 1);
  saveQuery(localStorage, 1, ["b"], 2, 1);
  saveQuery(localStorage, 2, ["a"], 3, 1);
  localStorage.setItem("despensa:outbox:1", "[]");
  localStorage.setItem("casaId", "1");
  clearQueries(localStorage, 1);
  expect(loadQuery(localStorage, 1, ["a"])).toBeNull();
  expect(loadQuery(localStorage, 1, ["b"])).toBeNull();
  expect(loadQuery(localStorage, 2, ["a"])).toEqual({ data: 3, at: 1 });
  expect(localStorage.getItem("despensa:outbox:1")).toBe("[]");
  expect(localStorage.getItem("casaId")).toBe("1");
});

test("signing out also stops the user's outbox from sending", () => {
  setSignedInUser(1);
  forgetUser(localStorage, 1);
  expect(signedInUser()).toBe(0);
});
