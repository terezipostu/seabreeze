import type { OfflineOp, OfflineStorage, StoreTx } from "./types";

const DB_NAME = "sb-panel-offline";
const DB_VERSION = 1;
const STORES = ["kv", "ops"] as const;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("ops")) db.createObjectStore("ops", { keyPath: "clientKey" });
    };
    req.onsuccess = () => {
      if (blocked) req.result.close();
      else resolve(req.result);
    };
    req.onerror = () => reject(req.error ?? new Error("IndexedDB could not be opened"));
    req.onblocked = () => {
      blocked = true;
      reject(new Error("IndexedDB is blocked by another tab"));
    };
  });
}

function wait<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

// Open at most one connection per tab. A failed speculative open must not
// disable the normal retry. Only the offline runtime starts transactions.
let opening: Promise<IDBDatabase> | undefined;

function database() {
  if (opening) return opening;
  const reset = () => { if (opening === current) opening = undefined; };
  const current: Promise<IDBDatabase> = openDb().then(db => {
    db.onversionchange = () => { db.close(); reset(); };
    db.onclose = reset;
    return db;
  }, error => {
    reset();
    throw error;
  });
  opening = current;
  return current;
}

export function preparePanelStorage() {
  if (indexedDbAvailable()) void database().catch(() => undefined);
}

/**
 * The browser's own database. A transaction is asked to be flushed to disk
 * before it reports success («strict»): a record that was shown as kept must
 * survive the computer being switched off the next second.
 */
export function indexedDbStorage(): OfflineStorage {
  return {
    async tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> {
      const db = await database();
      const t = db.transaction(STORES, "readwrite", { durability: "strict" });
      const kv = t.objectStore("kv");
      const ops = t.objectStore("ops");
      const done = new Promise<void>((resolve, reject) => {
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error ?? new Error("IndexedDB transaction was aborted"));
      });
      // A failed write aborts the transaction; `done` reports it, the request itself needs no handler.
      done.catch(() => undefined);
      const handle: StoreTx = {
        kvGet: <V>(key: string) => wait(kv.get(key)) as Promise<V | undefined>,
        kvSet: (key, value) => void kv.put(value, key),
        kvDelete: (key) => void kv.delete(key),
        opGet: (key) => wait(ops.get(key)) as Promise<OfflineOp | undefined>,
        opAll: () => wait(ops.getAll()) as Promise<OfflineOp[]>,
        opPut: (op) => void ops.put(op),
        opDelete: (key) => void ops.delete(key),
      };
      let result: T;
      try {
        result = await fn(handle);
      } catch (err) {
        try {
          t.abort();
        } catch {
          /* already finished */
        }
        throw err;
      }
      await done;
      return result;
    },
  };
}

export function indexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

/**
 * The same contract in memory, for the tests: transactions run one after
 * another, values are copied in and out, and a transaction that throws leaves
 * nothing behind.
 */
export function memoryStorage(): OfflineStorage {
  let kv = new Map<string, unknown>();
  let ops = new Map<string, OfflineOp>();
  let chain: Promise<unknown> = Promise.resolve();
  const copy = <V>(v: V): V => (v === undefined ? v : structuredClone(v));
  return {
    tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T> {
      const run = async () => {
        const k = new Map(kv);
        const o = new Map(ops);
        const out = await fn({
          kvGet: async <V>(key: string) => copy(k.get(key)) as V | undefined,
          kvSet: (key, value) => void k.set(key, copy(value)),
          kvDelete: (key) => void k.delete(key),
          opGet: async (key) => copy(o.get(key)),
          opAll: async () => [...o.values()].map(copy),
          opPut: (op) => void o.set(op.clientKey, copy(op)),
          opDelete: (key) => void o.delete(key),
        });
        kv = k;
        ops = o;
        return out;
      };
      const p = chain.then(run, run);
      chain = p.catch(() => undefined);
      return p;
    },
  };
}
