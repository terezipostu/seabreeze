import { fields, keys, canonical } from "./receipt-fingerprint";
import { receiptBatch } from "./receipt-batch";
export { receiptFingerprint } from "./receipt-fingerprint";
import { getTableColumns, isNull, sql, type SQL } from "drizzle-orm";
import { haulingReceiptsTable } from "@workspace/db/schema";
import type { Tx } from "../readings";
import type { MappedReceipt } from "./mapping";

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
export async function prefilterReceiptRows(tx: Tx, rows: MappedReceipt[], measure: PrefilterMeasure = direct, prepared?: (string | undefined)[]): Promise<MappedReceipt[]> {
  if (!rows.length) return rows;
  // Two malformed ids could normalise to one database id. Do not alter the
  // original batch/duplicate behaviour for such a source response.
  if (rows.some((row) => canonical(row.extId, "text") === undefined)) return rows;
  const table = haulingReceiptsTable;
  await measure("receipts.prefilter.lock", async () => {
    await tx.execute(sql`lock table ${table} in share row exclusive mode`);
  });
  const [fingerprints, stored] = await Promise.all([prepared ?? receiptBatch(rows), measure("receipts.prefilter.read", async () =>
    tx.select({ extId: table.extId, fingerprint: storedFingerprint() })
      .from(table).where(isNull(table.missingSince)))]);
  return measure("receipts.prefilter.compare", async () => {
    const signatures = new Map(stored.map((row) => [row.extId, row.fingerprint]));
    return rows.filter((row, index) => {
      const fingerprint = fingerprints[index];
      return fingerprint === undefined || signatures.get(row.extId) !== fingerprint;
    });
  });
}
