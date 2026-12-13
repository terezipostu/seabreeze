import { Worker } from "node:worker_threads";
import { setImmediate } from "node:timers/promises";
import { receiptFingerprint } from "./receipt-fingerprint";
import type { MappedReceipt } from "./mapping";

type Batch = (string | undefined)[];
const SIZE = 384;

// One short-lived worker per large snapshot, one pending chunk at a time.
// Bounded transfer gives HTTP requests time to run during a large import.
async function offThread(rows: MappedReceipt[], file: URL): Promise<Batch> {
  const worker = new Worker(file, { env: {}, execArgv: [] });
  try {
    return await new Promise<Batch>((resolve, reject) => {
      const result: Batch = [];
      const send = () => worker.postMessage(rows.slice(result.length, result.length + SIZE));
      const deadline = setTimeout(() => reject(Error("Fingerprint timeout")), 10_000);
      worker.on("error", reject);
      worker.on("exit", () => {
        clearTimeout(deadline);
        reject(Error("Fingerprint worker exited"));
      });
      worker.on("message", (batch: Batch) => {
        if (!Array.isArray(batch) || batch.length !== Math.min(SIZE, rows.length - result.length)) {
          reject(Error("Incomplete fingerprint result"));
          return;
        }
        result.push(...batch);
        if (result.length === rows.length) resolve(result);
        else send();
      });
      send();
    });
  } finally { await worker.terminate(); }
}

export async function receiptBatch(rows: MappedReceipt[], file = new URL("./receipt-worker.mjs", import.meta.url)) {
  if (rows.length >= 2000 && import.meta.url.endsWith(".mjs")) {
    try { return await offThread(rows, file); }
    catch { /* The same comparison works without workers or a compiled bundle. */ }
  }
  const result: Batch = [];
  for (let i = 0; i < rows.length; i += SIZE) {
    if (i) await setImmediate();
    result.push(...rows.slice(i, i + SIZE).map(receiptFingerprint));
  }
  return result;
}
