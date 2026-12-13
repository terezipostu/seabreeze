import { createHash } from "node:crypto";
import { getTableColumns, isNull, sql, type SQL } from "drizzle-orm";
import { haulingReceiptsTable, type HaulingReceiptRow } from "@workspace/db/schema";
import type { Tx } from "../readings";
import type { MappedReceipt } from "./mapping";

type Kind = "text" | "timestamp" | "quantity" | "integer" | "boolean";
type BusinessKey = Exclude<keyof HaulingReceiptRow, "id" | "syncedAt" | "missingSince">;

/**
 * Explicit, exhaustive set of fields shared by the mapper and the table.
 * A new business column must be handled on both sides before compiling.
 * Missing rows are never candidates for skipping. syncedAt is intentionally
 * ignored, exactly as in receiptChangeFilter.
 */
const fields = {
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

const keys = Object.keys(fields) as BusinessKey[];

/** Undefined means we cannot establish equivalence: send this row normally. */
function canonical(value: unknown, kind: Kind): string | null | undefined {
  if (value === null) return null;
  switch (kind) {
    case "text":
      if (typeof value !== "string" || value.includes("\0")) return undefined;
      // Do not skip malformed UTF-16; keep the existing transport behaviour.
      return Buffer.from(value, "utf8").toString("utf8") === value ? value : undefined;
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

function storedFingerprint(): SQL<string> {
  const columns = getTableColumns(haulingReceiptsTable);
  const tokens = keys.map((key) => {
    const col = columns[key];
    const value = fields[key] === "timestamp"
      ? sql`(case when isfinite(${col}) then trunc(extract(epoch from ${col}) * 1000000)::text else ${col}::text end)`
      : sql`(${col}::text)`;
    return sql`(case when ${value} is null then '-;' else octet_length(convert_to(${value}, 'UTF8'))::text || ':' || ${value} || ';' end)`;
  });
  // Built-in PostgreSQL SHA-256, not an extension or a persistent column.
  return sql<string>`encode(sha256(convert_to((${sql.join(tokens, sql` || `)}), 'UTF8')), 'base64')`;
}

type PrefilterStage = "receipts.prefilter.lock" | "receipts.prefilter.read" | "receipts.prefilter.compare";
type PrefilterMeasure = <T>(stage: PrefilterStage, work: () => Promise<T>) => Promise<T>;
const direct: PrefilterMeasure = (_stage, work) => work();

/**
 * Read fresh signatures from the database on every sync, not a local cache.
 * Serialize writers (including DELETE/TRUNCATE) from the comparison through
 * the original upsert + markMissing transaction; ordinary SELECTs still work.
 * No table/extension/column is created. Hashes and payloads are never logged.
 */
export async function prefilterReceiptRows(tx: Tx, rows: MappedReceipt[], measure: PrefilterMeasure = direct): Promise<MappedReceipt[]> {
  if (!rows.length) return rows;
  // Two malformed ids could normalise to one database id. Do not alter the
  // original batch/duplicate behaviour for such a source response.
  if (rows.some((row) => canonical(row.extId, "text") === undefined)) return rows;
  const table = haulingReceiptsTable;
  await measure("receipts.prefilter.lock", async () => {
    await tx.execute(sql`lock table ${table} in share row exclusive mode`);
  });
  const stored = await measure("receipts.prefilter.read", async () =>
    tx.select({ extId: table.extId, fingerprint: storedFingerprint() })
      .from(table).where(isNull(table.missingSince)));
  return measure("receipts.prefilter.compare", async () => {
    const signatures = new Map(stored.map((row) => [row.extId, row.fingerprint]));
    return rows.filter((row) => {
      const fingerprint = receiptFingerprint(row);
      return fingerprint === undefined || signatures.get(row.extId) !== fingerprint;
    });
  });
}
