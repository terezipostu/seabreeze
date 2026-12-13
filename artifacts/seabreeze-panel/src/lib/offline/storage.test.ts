import assert from "node:assert/strict";
import { test } from "node:test";
import { indexedDbStorage, preparePanelStorage } from "./storage";

test("startup reuses a single database open, retries a blocked request and releases old connections", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const opens: IDBOpenDBRequest[] = [];
  let closed = 0;
  let transactions = 0;
  function open() {
    const request = { result: {
      close() { closed++; },
      transaction() {
        transactions++;
        const tx = { objectStore: () => ({}) } as unknown as IDBTransaction;
        setImmediate(() => tx.oncomplete?.call(tx, new Event("complete")));
        return tx;
      },
    } } as unknown as IDBOpenDBRequest;
    opens.push(request);
    return request;
  }
  Object.defineProperty(globalThis, "indexedDB", { value: { open }, configurable: true });
  try {
    preparePanelStorage();
    preparePanelStorage();
    assert.equal(opens.length, 1);
    assert.equal(transactions, 0);
    const blocked = opens[0]!;
    blocked.onblocked?.call(blocked, new Event("blocked") as IDBVersionChangeEvent);
    await new Promise(resolve => setImmediate(resolve));

    const store = indexedDbStorage();
    const read = store.tx(async () => 42);
    assert.equal(opens.length, 2);
    const current = opens[1]!;
    current.onsuccess?.call(current, new Event("success"));
    blocked.onsuccess?.call(blocked, new Event("success"));
    assert.equal(await read, 42);
    assert.equal(closed, 1);
    preparePanelStorage();
    assert.equal(opens.length, 2);
    assert.equal(transactions, 1);
    current.result.onversionchange?.call(current.result, new Event("versionchange") as IDBVersionChangeEvent);
    assert.equal(closed, 2);

    preparePanelStorage();
    assert.equal(opens.length, 3);
    const next = opens[2]!;
    next.onsuccess?.call(next, new Event("success"));
    await new Promise(resolve => setImmediate(resolve));
    next.result.onclose?.call(next.result, new Event("close"));
  } finally {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  }
});
