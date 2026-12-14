import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** Use only an exact ADS ID join. Keep missing source names and unmatched text intact. */
export function catalogName(original: AnyPgColumn, current: AnyPgColumn) {
  return sql<string | null>`case when ${original} is not null
    then coalesce(nullif(${current}, ''), ${original}) end`;
}
