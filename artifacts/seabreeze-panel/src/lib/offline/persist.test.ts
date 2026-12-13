import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { restorePanel } from "./persist";
import { addRecordOp, getOp, rangeRequestKey, storeRange } from "./queue";
import { memoryStorage } from "./storage";
import type { OfflineStorage } from "./types";

test("one startup transaction restores the session, pending operation and unspent receipt numbers", async () => {
  const store = memoryStorage();
  const qc = new QueryClient();
  await store.tx(async tx => tx.kvSet("rq:/api/auth/me", { data: { user: { id: 4 } }, at: 17 }));
  const key = await rangeRequestKey(store, () => "range-test");
  await storeRange(store, { from: 501, to: 502 }, key);
  const record = await addRecordOp(store, {
    user: { id: 4, fullName: "Test" }, record: { operationType: "scale", plateNumber: "10-AB-123", lines: [] },
    at: new Date("2026-12-13T07:00:00Z"), makeKey: () => "op-test",
  });
  assert.ok(record);
  let transactions = 0;
  const counted: OfflineStorage = { tx(fn) { transactions++; return store.tx(fn); } };
  const state = await restorePanel(counted, qc, () => "device-test");
  assert.equal(transactions, 1);
  assert.equal(state.deviceKey, "device-test");
  assert.deepEqual(state.queue, { numbers: 1, ops: [record] });
  assert.deepEqual(await getOp(store, record.clientKey), record);
  assert.deepEqual(qc.getQueryData(["/api/auth/me"]), { user: { id: 4 } });
  assert.equal(qc.getQueryState(["/api/auth/me"])?.isInvalidated, true);
  qc.setQueryData(["/api/auth/me"], { user: { id: 7 } });
  assert.deepEqual(await restorePanel(counted, qc, () => "another-device"), state);
  assert.deepEqual(qc.getQueryData(["/api/auth/me"]), { user: { id: 7 } });
  qc.clear();
});

test("failed local transactions never publish a partially restored session", async () => {
  const store = memoryStorage();
  const qc = new QueryClient();
  await store.tx(async tx => tx.kvSet("rq:/api/auth/me", { data: { user: { id: 4 } }, at: 17 }));
  const failed: OfflineStorage = { tx: fn => store.tx(async tx => { await fn(tx); throw new Error("aborted"); }) };
  await assert.rejects(restorePanel(failed, qc, () => "device-test"), /aborted/);
  assert.equal(qc.getQueryData(["/api/auth/me"]), undefined);
  qc.clear();
});

test("offline restore preserves on-site freshness while rechecking the saved list", async () => {
  const store = memoryStorage();
  const qc = new QueryClient();
  const queryKey = ["/api/records/on-site"];
  let live = true;
  const staleTime = () => live ? 15_000 : 0;
  qc.setQueryDefaults(queryKey, { staleTime });
  await store.tx(tx => tx.kvSet("rq:/api/records/on-site", { data: [5], at: Date.now() }));
  try {
    await restorePanel(store, qc, () => "device-test");
    assert.equal(qc.getQueryDefaults(queryKey).gcTime, Infinity);
    let reads = 0;
    const read = () => qc.fetchQuery({ queryKey, queryFn: async () => [++reads] });
    assert.deepEqual(await read(), [1]);
    assert.deepEqual(await read(), [1]);
    await qc.invalidateQueries({ queryKey });
    assert.deepEqual(await read(), [2]);
    live = false;
    assert.deepEqual(await read(), [3]);
  } finally { qc.clear(); }
});
