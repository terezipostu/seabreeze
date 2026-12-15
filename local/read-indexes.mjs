import { createRequire } from "node:module";

// Existing installations can add just these indexes, without a schema push.
// Keep the definitions aligned with lib/db/src/schema. PostgreSQL builds them
// one at a time, outside a transaction, while the application can keep writing.
const indexes = [
  ["records_doc_lower_id_idx", "records", "lower(document_no), id"],
  ["records_effective_at_id_idx", "records", "COALESCE(entry_at, exit_at, operation_date, created_at), id"],
  ["hauling_operations_latest_idx", "hauling_operations", "day DESC, unloaded_at DESC NULLS LAST, id DESC"],
  ["warehouse_cargo_date_number_idx", "warehouse_cargo", "created_at, number"],
];

export async function installReadIndexes(connectionString) {
  const { Client } = createRequire(new URL("../lib/db/package.json", import.meta.url))("pg");
  const db = new Client({ connectionString, connectionTimeoutMillis: 10000, application_name: "seabreeze-read-indexes" });
  await db.connect();
  try {
    const { rows: [lock] } = await db.query("select pg_try_advisory_lock(hashtext('seabreeze-read-indexes')) as acquired");
    if (!lock.acquired) throw new Error("İndekslər artıq başqa prosesdə qurulur.");
    for (const [name, table, keys] of indexes) {
      const check = async () => {
        const { rows: [row] } = await db.query(
          `select i.indisvalid, pg_get_indexdef(i.indexrelid) as definition,
                  i.indrelid = to_regclass($2) as matched
             from pg_index i where i.indexrelid = to_regclass($1)`,
          ["public." + name, "public." + table],
        );
        if (!row) return false;
        if (!row.indisvalid || !row.matched || !row.definition.endsWith(" USING btree (" + keys + ")")) {
          throw new Error(name + " indeksi yoxlanmalıdır. Mövcud indeks silinmədi.");
        }
        return true;
      };
      if (!(await check())) {
        await db.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON public.${table} (${keys})`);
        if (!(await check())) throw new Error(name + " qurulmadı.");
      }
      console.log(name + " hazırdır.");
    }
  } finally {
    // Closing this session also releases the advisory lock.
    await db.end();
  }
}
