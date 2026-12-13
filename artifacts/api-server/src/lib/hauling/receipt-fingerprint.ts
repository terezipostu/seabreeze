import { createHash } from "node:crypto";
import type { HaulingReceiptRow } from "@workspace/db/schema";
import type { MappedReceipt } from "./mapping";

type Kind = "text" | "timestamp" | "quantity" | "integer" | "boolean";
type BusinessKey = Exclude<keyof HaulingReceiptRow, "id" | "syncedAt" | "missingSince">;

/**
 * Explicit, exhaustive set of fields shared by the mapper and the table.
 * A new business column must be handled on both sides before compiling.
 * Missing rows are never candidates for skipping. syncedAt is intentionally
 * ignored, exactly as in receiptChangeFilter.
 */
export const fields = {
  extId: "text",
  receiptNo: "text",
  unloadedAt: "timestamp",
  createdAtExt: "timestamp",
  plateNumber: "text",
  driverName: "text",
  driverPhone: "text",
  isCardless: "boolean",
  cardNo: "text",
  cardExtId: "text",
  cardlessCardExtId: "text",
  projectExtId: "text",
  projectName: "text",
  transportTypeExtId: "text",
  transportTypeName: "text",
  quantity: "quantity",
  unitName: "text",
  tripNo: "integer",
  pointExtId: "text",
  pointName: "text",
  shiftExtId: "text",
  shiftNo: "integer",
  operatorName: "text",
  peredokExtId: "text",
  peredokName: "text",
  printCount: "integer",
  lastPrintedAt: "timestamp",
  note: "text",
} as const satisfies Record<BusinessKey, Kind> & Record<keyof MappedReceipt, Kind>;

export const keys = Object.keys(fields) as BusinessKey[];

/** Undefined means we cannot establish equivalence: send this row normally. */
export function canonical(value: unknown, kind: Kind): string | null | undefined {
  if (value === null) return null;
  switch (kind) {
    case "text":
      if (typeof value !== "string" || value.includes("\0")) return undefined;
      // Do not skip malformed UTF-16; keep the existing transport behaviour.
      // In Unicode mode valid pairs are matched as a single non-surrogate code point.
      return /[\uD800-\uDFFF]/u.test(value) ? undefined : value;
    case "timestamp":
      if (!(value instanceof Date) || !Number.isFinite(value.getTime()) ||
          value.getUTCFullYear() < 1 || value.getUTCFullYear() > 9999) return undefined;
      // PostgreSQL's timestamp has microsecond precision, JS Date milliseconds.
      // Never round the stored timestamp down to JS precision.
      return (BigInt(value.getTime()) * 1000n).toString();
    case "quantity": {
      if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= 1e11) return undefined;
      // Only values exactly representable at the existing numeric(14,3)
      // scale are skipped. Extra precision/exponents go to typed upsert.
      const m = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(String(value));
      if (!m) return undefined;
      return m[1] + m[2] + "." + (m[3] ?? "").padEnd(3, "0");
    }
    case "integer":
      return typeof value === "number" && Number.isInteger(value) &&
        value >= -2147483648 && value <= 2147483647 ? String(value) : undefined;
    case "boolean":
      return typeof value === "boolean" ? String(value) : undefined;
  }
}

/** Byte-length prefixes distinguish null, empty text, delimiters and Unicode. */
export function receiptFingerprint(row: MappedReceipt): string | undefined {
  const parts: string[] = [];
  for (const key of keys) {
    const value = canonical(row[key], fields[key]);
    if (value === undefined) return undefined;
    parts.push(value === null ? "-;" : Buffer.byteLength(value, "utf8") + ":" + value + ";");
  }
  return createHash("sha256").update(parts.join(""), "utf8").digest("base64");
}
