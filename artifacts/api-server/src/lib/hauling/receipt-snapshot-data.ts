import { createHash } from "node:crypto";
import { asList, mapReceipt } from "./mapping";
import { mapRows } from "./map-rows";
import { canonical, receiptFingerprint } from "./receipt-fingerprint";

export type KnownReceipts = { ids?: string; signatures?: Set<string>; rows?: number };

function idDigest(ids: string[]) {
  return createHash("sha256").update(JSON.stringify(ids)).digest("hex");
}

export function decodeSnapshot(bytes: ArrayBuffer, prior?: KnownReceipts) {
  const input = asList(JSON.parse(new TextDecoder().decode(bytes)));
  const mapped = mapRows(input, mapReceipt);
  // An invalid UTF-16 ID can encode to the same database key as another ID.
  // Leave such snapshots entirely to the existing typed write path.
  const safe = !mapped.rejected && mapped.rows.length <= 65_536 &&
    mapped.rows.every(row => canonical(row.extId, "text") !== undefined);
  const keys = safe ? mapped.rows.map(row => row.extId) : undefined;
  const ids = keys && idDigest(keys);
  const signatures = safe ? mapped.rows.map(receiptFingerprint) : undefined;
  const count = mapped.rows.length;
  const known = prior?.signatures;
  // If the only new IDs are at either end, the old ordered list is
  // still present in full. A deletion, replacement or reorder must go
  // through the complete missing-row check.
  const size = prior?.rows;
  let sparse = false;
  if (signatures && known && keys && prior?.ids) {
    sparse = ids === prior.ids || (size !== undefined && count > size &&
      (idDigest(keys.slice(0, size)) === prior.ids || idDigest(keys.slice(count - size)) === prior.ids));
    if (sparse) {
      mapped.rows = mapped.rows.filter((_, i) => {
        const sig = signatures[i];
        return !sig || !known.has(sig);
      });
    }
  }
  return { ...mapped, empty: input.length === 0, ids, signatures, count, sparse };
}

export type Snapshot = ReturnType<typeof decodeSnapshot>;
