// The last answers of the screens, kept in localStorage per user so the app opens with data when the network fails.
// One storage key per query: "despensa:cache:v1:<userId>:<JSON of the query key>". A new VERSION ignores older entries.

import { setSignedInUser, signedInUser } from "./outbox";

const VERSION = 1;
const prefix = (userId: number) => `despensa:cache:v${VERSION}:${userId}:`;
const keyOf = (userId: number, key: readonly unknown[]) => prefix(userId) + JSON.stringify(key);

/** Keeps `data` (fetched at `at`, in ms) for this user and query key. A full or missing storage only means no cache. */
export function saveQuery(storage: Storage, userId: number, key: readonly unknown[], data: unknown, at: number): void {
  try {
    storage.setItem(keyOf(userId, key), JSON.stringify({ v: VERSION, data, at }));
  } catch {
    // quota exceeded, storage disabled or data that is not JSON: the screen just has no cache next time
  }
}

/** The data kept for this user and query key, with when it was fetched; null when there is none or it cannot be read. */
export function loadQuery<T>(storage: Storage, userId: number, key: readonly unknown[]): { data: T; at: number } | null {
  try {
    const v = JSON.parse(storage.getItem(keyOf(userId, key)) ?? "null");
    if (v?.v !== VERSION || typeof v.at !== "number" || !("data" in v)) return null;
    return { data: v.data as T, at: v.at };
  } catch {
    return null;
  }
}

/** Removes every cached answer of one user (on sign out); other users' caches and other keys stay. */
export function clearQueries(storage: Storage, userId: number): void {
  try {
    const mine: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(prefix(userId))) mine.push(k);
    }
    for (const k of mine) storage.removeItem(k);
  } catch {
    // no storage: nothing to clear
  }
}

/** A Storage that only lives in memory, for when the browser has none (private modes, disabled cookies). */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => { data.delete(k); },
    setItem: (k, v) => { data.set(k, String(v)); },
  };
}

let fallback: Storage | null = null;

/** The browser's localStorage, or a memory one when reading it throws. */
export function browserStorage(): Storage {
  try {
    return window.localStorage;
  } catch {
    fallback ??= memoryStorage();
    return fallback;
  }
}

/** Where the id of the last signed-in user is kept, so `me` (and with it the whole app) can open offline. */
const LAST_USER = "despensa:user";

/** Remembers who is signed in on this device. */
export function rememberUser(storage: Storage, userId: number): void {
  try {
    storage.setItem(LAST_USER, String(userId));
  } catch {
    // no storage: the app just cannot open offline
  }
}

/** The last signed-in user on this device, or 0. */
export function lastUser(storage: Storage): number {
  try {
    return Number(storage.getItem(LAST_USER)) || 0;
  } catch {
    return 0;
  }
}

/** Stops opening the app with the last user's cache (a new sign in, maybe someone else's, fetches who it is first). */
export function forgetLastUser(storage: Storage): void {
  try {
    storage.removeItem(LAST_USER);
  } catch {
    // no storage: nothing to forget
  }
}

/** On sign out: wipes the user's cached answers and forgets them as the last user. Their outbox stays for their next sign in. */
export function forgetUser(storage: Storage, userId: number): void {
  if (signedInUser() === userId) setSignedInUser(0); // a flush on its way stops before its next batch
  clearQueries(storage, userId);
  if (lastUser(storage) === userId) forgetLastUser(storage);
}
