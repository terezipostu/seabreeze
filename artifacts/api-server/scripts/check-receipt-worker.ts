import { once } from "node:events";
import { Worker } from "node:worker_threads";
import assert from "node:assert/strict";
import { createSourceFixture } from "../src/test/hauling-fixture";
import { mapReceipt } from "../src/lib/hauling/mapping";
import { receiptFingerprint } from "../src/lib/hauling/receipt-fingerprint";

const fixture = createSourceFixture().receipts.map(mapReceipt);
const rows = Array.from({ length: 21_057 }, (_, i) => ({
  ...fixture[i % fixture.length]!, extId: String(i + 1),
}));
const worker = new Worker(new URL("../dist/receipt-worker.mjs", import.meta.url), { env: {}, execArgv: [] });
try {
  const expected = rows.map(receiptFingerprint);
  assert.ok(expected.some(Boolean));
  const start = performance.now();
  for (let i = 0; i < rows.length; i += 384) {
    const next = once(worker, "message", { signal: AbortSignal.timeout(5000) });
    worker.postMessage(rows.slice(i, i + 384));
    assert.deepEqual((await next)[0], expected.slice(i, i + 384));
  }
  console.log({ verified: rows.length, elapsedMs: Math.round(performance.now() - start) });
} finally { await worker.terminate(); }
