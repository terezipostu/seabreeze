import { parentPort } from "node:worker_threads";
import { receiptFingerprint } from "./receipt-fingerprint";
import type { MappedReceipt } from "./mapping";

parentPort!.on("message", (rows: MappedReceipt[]) => {
  parentPort!.postMessage(rows.map(receiptFingerprint));
});
