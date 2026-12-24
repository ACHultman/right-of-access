import type { TrackedRequest } from "../src/core/tracker.js";

/**
 * The tracker's storage: one IndexedDB object store in this browser. No
 * server exists to send it to. If IndexedDB is not available (some private
 * windows), requests are kept in memory for the life of the tab, and the
 * page says so.
 */
const NAME = "right-of-access";
const STORE = "requests";

export interface Db {
  persistent: boolean;
  all(): Promise<TrackedRequest[]>;
  get(id: string): Promise<TrackedRequest | undefined>;
  put(request: TrackedRequest): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  /** Lets go of the database, so it can be deleted. */
  close(): void;
}

const wrap = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result); };
    request.onerror = () => { reject(request.error ?? new Error("IndexedDB request failed")); };
  });

function memory(): Db {
  const map = new Map<string, TrackedRequest>();
  return {
    persistent: false,
    all: () => Promise.resolve([...map.values()]),
    get: (id) => Promise.resolve(map.get(id)),
    put: (request) => { map.set(request.id, request); return Promise.resolve(); },
    remove: (id) => { map.delete(id); return Promise.resolve(); },
    clear: () => { map.clear(); return Promise.resolve(); },
    close: () => undefined,
  };
}

export async function openDb(): Promise<Db> {
  let db: IDBDatabase;
  try {
    const opening = indexedDB.open(NAME, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE, { keyPath: "id" }); };
    db = await wrap(opening);
  } catch {
    return memory();
  }
  const store = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);
  const done = (request: IDBRequest): Promise<void> => wrap(request).then(() => undefined);
  return {
    persistent: true,
    all: () => wrap(store("readonly").getAll() as IDBRequest<TrackedRequest[]>),
    get: (id) => wrap(store("readonly").get(id) as IDBRequest<TrackedRequest | undefined>),
    put: (request) => done(store("readwrite").put(request)),
    remove: (id) => done(store("readwrite").delete(id)),
    clear: () => done(store("readwrite").clear()),
    close: () => { db.close(); },
  };
}

/** Removes the database itself, not only its rows. */
export function deleteEverything(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.deleteDatabase(NAME);
      request.onsuccess = request.onerror = request.onblocked = () => { resolve(); };
    } catch {
      resolve();
    }
  });
}
