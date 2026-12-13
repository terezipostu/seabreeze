import { parentPort } from "node:worker_threads";
import { receiptFingerprint } from "./receipt-fingerprint";
import { decodeSnapshot, type Snapshot, type KnownReceipts } from "./receipt-snapshot-data";
import type { MappedReceipt } from "./mapping";

let snapshot: Snapshot | undefined;
let cursor = 0;
parentPort!.on("message", (input: MappedReceipt[] | { bytes: ArrayBuffer; prior?: KnownReceipts } | "next") => {
  if (Array.isArray(input)) {
    parentPort!.postMessage(input.map(receiptFingerprint));
    return;
  }
  if (input !== "next") snapshot = decodeSnapshot(input.bytes, input.prior);
  if (!snapshot) throw Error("Snapshot expected");
  const { rows, ...meta } = snapshot;
  if (cursor < rows.length) {
    const batch = rows.slice(cursor, cursor + 256);
    cursor += batch.length;
    parentPort!.postMessage({ batch });
  } else {
    parentPort!.postMessage({ meta, count: rows.length });
  }
});
