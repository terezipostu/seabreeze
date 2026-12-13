import { getTableColumns, sql, type SQL } from "drizzle-orm";
import { haulingReceiptsTable } from "@workspace/db/schema";

/**
 * Optional null-safe comparison of every receipt column written by the upsert,
 * except the primary/source identifiers and the technical last-read timestamp.
 * PostgreSQL compares the stored value against the typed EXCLUDED value.
 * missing_since is intentionally included, so returning receipts are restored.
 */
export function receiptChangeFilter(flag: string | undefined): SQL | undefined {
  if (flag !== "1") return undefined;
  const comparisons = Object.entries(getTableColumns(haulingReceiptsTable))
    .filter(([key]) => key !== "id" && key !== "extId" && key !== "syncedAt")
    .map(([, col]) => sql`${col} IS DISTINCT FROM excluded.${sql.identifier(col.name)}`);
  return comparisons.length ? sql`(${sql.join(comparisons, sql` OR `)})` : undefined;
}

/** Bounded opt-in sizes. Count every table column conservatively against the PostgreSQL bind-parameter limit. */
export function receiptBatchSize(flag: string | undefined): number {
  const requested = flag === "1000" ? 1000 : flag === "500" ? 500 : 200;
  const columns = Object.keys(getTableColumns(haulingReceiptsTable)).length;
  return Math.max(1, Math.min(requested, Math.floor(60000 / columns)));
}
