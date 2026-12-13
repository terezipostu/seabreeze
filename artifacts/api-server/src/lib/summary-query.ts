import { Column, is, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { db } from "@workspace/db";

// Each part can run normally, or as a scalar in the authorized session
// statement. Both use the same parameterized SQL, ordering and serializers.
export type SummaryQuery<T> = {
  expression: SQL;
  decode: (value: unknown) => T;
  run: () => Promise<T>;
};

// Execute a bounded summary as a single statement, using the same decoding
// as a session snapshot. Avoid taking a pool slot for every component.
export async function runSnapshot<T>(query: SummaryQuery<T>): Promise<T> {
  const { rows } = await db.execute<{ value: unknown }>(sql`select ${query.expression} as value`);
  return query.decode(rows[0]!.value);
}

export function runDashboard<T>(query: SummaryQuery<T>): Promise<T> {
  const enabled = process.env.SEABREEZE_QUERY_SNAPSHOT ?? process.env.SEABREEZE_LOCAL_POOL;
  return enabled === "1" ? runSnapshot(query) : query.run();
}

export function rawRows<Row extends Record<string, unknown>>(statement: SQL): SummaryQuery<Row[]> {
  return {
    expression: sql`(select coalesce(json_agg(part), '[]'::json) from (${statement}) as part)`,
    decode: value => value as Row[],
    run: async () => (await db.execute<Row>(statement)).rows as Row[],
  };
}

// Give the columns of a flat Drizzle selection their JS names in the
// aggregate. In particular two joins can both expose a column named id.
// Timestamps inside JSON need the same decoding as individual SELECTs.
export function selectedRows<Row extends object>(
  fields: Record<string, unknown>, query: SQLWrapper & PromiseLike<Row[]>,
): SummaryQuery<Row[]> {
  return {
    get expression() {
      const names = sql.join(Object.keys(fields).map(key => sql.identifier(key)), sql`, `);
      return sql`(select coalesce(json_agg(part), '[]'::json) from (${query.getSQL()}) as part(${names}))`;
    },
    decode(value) {
      const dates = Object.entries(fields).flatMap(([key, field]) =>
        is(field, Column) && field.dataType === "date" ? [{ key, field }] : []);
      for (const row of value as Record<string, unknown>[]) {
        for (const { key, field } of dates) {
          if (row[key] != null) row[key] = field.mapFromDriverValue(row[key]);
        }
      }
      return value as Row[];
    },
    run: async () => await query,
  };
}

export function combine<T extends unknown[], R>(
  parts: { [K in keyof T]: SummaryQuery<T[K]> }, format: (...values: T) => R,
): SummaryQuery<R> {
  return {
    get expression() {
      return sql`json_build_array(${sql.join(parts.map(p => p.expression), sql`, `)})`;
    },
    decode: value => format(...parts.map((p, i) => p.decode((value as unknown[])[i])) as T),
    run: async () => format(...(await Promise.all(parts.map(p => p.run())) as T)),
  };
}
