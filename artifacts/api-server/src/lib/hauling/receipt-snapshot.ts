import { Worker } from "node:worker_threads";
import { decodeSnapshot, type Snapshot, type KnownReceipts } from "./receipt-snapshot-data";

// Keep the original bytes for fallback. Pull one chunk at a time so delivery
// of a large worker result cannot monopolise the HTTP event loop.
async function background(bytes: ArrayBuffer, file: URL, prior?: KnownReceipts) {
  const worker = new Worker(file, { env: {}, execArgv: [] });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<Snapshot>((resolve, reject) => {
      const rows: Snapshot["rows"] = [];
      timer = setTimeout(() => reject(Error("Snapshot timeout")), 30_000);
      worker.on("error", reject);
      worker.on("exit", () => reject(Error("Snapshot worker exited")));
      worker.on("message", (msg: { batch: Snapshot["rows"] } | { meta: Omit<Snapshot, "rows">; count: number }) => {
        if ("batch" in msg) {
          rows.push(...msg.batch);
          worker.postMessage("next");
        } else if (msg.count === rows.length && (!msg.meta.signatures || msg.meta.signatures.length === msg.meta.count)) {
          resolve({ rows, ...msg.meta });
        } else reject(Error("Incomplete snapshot"));
      });
      worker.postMessage({ bytes, prior });
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

export async function prepareSnapshot(bytes: ArrayBuffer, prior?: KnownReceipts,
  worker = import.meta.url.endsWith(".mjs") ? new URL("./receipt-worker.mjs", import.meta.url) : undefined) {
  if (worker && bytes.byteLength >= 512 * 1024) {
    try { return await background(bytes, worker, prior); }
    catch { /* Decode the original input here with the same validation. */ }
  }
  return decodeSnapshot(bytes, prior);
}
