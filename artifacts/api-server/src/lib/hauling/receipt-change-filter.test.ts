import { test } from "node:test";
import assert from "node:assert/strict";
import { getTableColumns } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { haulingReceiptsTable } from "@workspace/db/schema";
import { receiptChangeFilter } from "./receipt-change-filter";

test("unchanged receipt optimization is disabled unless explicitly enabled", () => {
  for (const flag of [undefined, "", "0", "true"]) assert.equal(receiptChangeFilter(flag), undefined);
  assert.ok(receiptChangeFilter("1"));
});
test("typed null-safe SQL compares all payload columns, including missing marker, but not last-read time", () => {
  const q = new PgDialect().sqlToQuery(receiptChangeFilter("1")!);
  const entries = Object.entries(getTableColumns(haulingReceiptsTable));
  for (const [key, col] of entries) {
    const expected = '"hauling_receipts"."' + col.name + '" IS DISTINCT FROM excluded."' + col.name + '"';
    if (["id", "extId", "syncedAt"].includes(key)) assert.ok(!q.sql.includes(expected), key);
    else assert.ok(q.sql.includes(expected), key);
  }
  assert.ok(q.sql.includes('"missing_since" IS DISTINCT FROM excluded."missing_since"'));
  assert.equal(q.params.length, 0);
});
