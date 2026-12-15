/**
 * How weighbridge records are counted. The dashboard, the reports, the daily
 * digest and the wall screen take their figures from here, so one period
 * gives the same numbers on every screen.
 *
 *  - A record is placed in time by its effective time (entry, else exit, else
 *    the day its source gives) and is counted once.
 *  - A cancelled record is outside every figure; it shows only in the figure
 *    of its own.
 *  - Three kinds of weight are never added to one another: weighed through
 *    the panel, written from a document in the panel, and taken from the
 *    historical Excel bookkeeping.
 *  - An exit belongs to the moment of the exit, wherever the record itself is
 *    placed: a truck that came in before midnight and left after it is an
 *    entry of the first day and an exit of the second.
 */
import { and, eq, gte, lt, ne, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { db, recordsTable } from "@workspace/db";
import { documentKg, isDocument, isScaleWeight, materialShares, measuredKg, sources } from "./record-weights";
import { effectiveAt } from "./records";
import { addDays, bakuDateString, bakuDayEnd, bakuDayStart, isValidDateString } from "./time";

const T = recordsTable;

export const notCancelled: SQL = ne(T.status, "cancelled");
export const isCancelled: SQL = eq(T.status, "cancelled");
/** Made in the panel — as opposed to a row of the Excel bookkeeping kept before the system. */
export const madeInPanel: SQL = sql`${T.origin} = 'panel'`;
export const historical: SQL = sql`${T.origin} = 'historical_excel'`;
/** A panel record whose weight is its Netto (`onec` on a panel record is a weight stored before v2.6). */
export const weighedInPanel: SQL = sql`${madeInPanel} and ${isScaleWeight}`;
/** A panel record whose weight is the one its document states. */
export const weightByDocument: SQL = isDocument;
/** The weight a historical row carries: its Netto, or the document weight when it has no Netto. */
export const historicalWeight: SQL = sql`coalesce(${T.netKg}, ${T.documentWeightKg})`;

/**
 * Kilograms added up as decimals: such a sum does not depend on the order of
 * the rows, so a total and the sum of its parts are the same number.
 */
function decimalKgSum(value: SQL | AnyPgColumn, when: SQL) {
  return sql`coalesce(sum((${value})::numeric) filter (where ${when}), 0)`;
}

export function kgSum(value: SQL | AnyPgColumn, when: SQL): SQL<number> {
  return sql<number>`${decimalKgSum(value, when)}::float`;
}

// Keep exact decimal subtotals inside SQL until the final projection.
export const RECORD_KG_SUBTOTALS = {
  scaleKg: decimalKgSum(measuredKg, sql`${notCancelled} and ${weighedInPanel}`),
  documentKg: decimalKgSum(documentKg, sql`${notCancelled} and ${weightByDocument}`),
  historicalKg: decimalKgSum(historicalWeight, sql`${notCancelled} and ${historical}`),
};

// A product filter qualifies the ticket for counts, but only the reconciled
// mass of the selected lines belongs to that product. Keep the fast path for
// unfiltered summaries. The aggregate FILTER runs before its scalar subquery.
export function kgSubtotals(productId?: number) {
  if (!productId) return RECORD_KG_SUBTOTALS;
  const shares = materialShares(sql`select ${sources}`);
  const subtotal = (part: SQL, source: SQL) => decimalKgSum(
    sql`(select sum(${part}) from (${shares}) allocated where product_id = ${productId})`,
    sql`${notCancelled} and ${source}`,
  );
  return {
    scaleKg: subtotal(sql`part_scale`, weighedInPanel),
    documentKg: subtotal(sql`part_document`, weightByDocument),
    historicalKg: subtotal(sql`part_historical`, historical),
  };
}

export function kgMeasures(productId?: number) {
  const kg = kgSubtotals(productId);
  return {
    scaleKg: sql<number>`${kg.scaleKg}::float`,
    documentKg: sql<number>`${kg.documentKg}::float`,
    historicalKg: sql<number>`${kg.historicalKg}::float`,
  };
}

/** Aggregates over any set of records. Each leaves cancelled records out by itself; `cancelled` counts only them. */
export const RECORD_MEASURES = {
  records: sql<number>`(count(*) filter (where ${notCancelled}))::int`,
  /** Records with an entry time; such a record is placed by that time. */
  entries: sql<number>`(count(*) filter (where ${notCancelled} and ${T.entryAt} is not null))::int`,
  ...kgMeasures(),
  historicalRecords: sql<number>`(count(*) filter (where ${notCancelled} and ${historical}))::int`,
  cancelled: sql<number>`(count(*) filter (where ${isCancelled}))::int`,
};

export type RecordFigures = {
  records: number;
  entries: number;
  exits: number;
  scaleKg: number;
  documentKg: number;
  historicalKg: number;
  historicalRecords: number;
  cancelled: number;
};

export const NO_FIGURES: RecordFigures = { records: 0, entries: 0, exits: 0, scaleKg: 0, documentKg: 0, historicalKg: 0, historicalRecords: 0, cancelled: 0 };

/** Three decimals of a kilogram — what a sum made in the program is rounded to. */
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The Baku calendar day of a moment, YYYY-MM-DD. */
export function bakuDayOf(moment: SQL | AnyPgColumn): SQL<string> {
  return sql<string>`to_char((${moment}) at time zone 'Asia/Baku', 'YYYY-MM-DD')`;
}

/** Records placed in [start, end). */
export function placedBetween(start: Date, end: Date): SQL {
  return and(gte(effectiveAt, start), lt(effectiveAt, end))!;
}

/** Not-cancelled records whose exit falls in [start, end). */
export function exitedBetween(start: Date, end: Date): SQL {
  return and(notCancelled, gte(T.exitAt, start), lt(T.exitAt, end))!;
}

/**
 * The figures of the records placed in [start, end), with the exits of that
 * same window. `conds` narrows the records — never by time.
 */
export function figuresQuery(start: Date, end: Date, conds: Array<SQL | undefined> = [], productId?: number) {
  const kg = kgMeasures(productId);
  // Keep the independent time predicates, including exits of records placed
  // before the period. Two scans, one database round trip and snapshot.
  const exitQuery = db
    .select({ exits: sql<number>`count(*)::int` })
    .from(T)
    .where(and(exitedBetween(start, end), ...conds));
  return db
    .select({
      records: RECORD_MEASURES.records.as("records"),
      entries: RECORD_MEASURES.entries.as("entries"),
      scaleKg: kg.scaleKg.as("scaleKg"),
      documentKg: kg.documentKg.as("documentKg"),
      historicalKg: kg.historicalKg.as("historicalKg"),
      historicalRecords: RECORD_MEASURES.historicalRecords.as("historicalRecords"),
      cancelled: RECORD_MEASURES.cancelled.as("cancelled"),
      exits: sql<number>`(${exitQuery})`.as("exits"),
    })
    .from(T)
    .where(and(placedBetween(start, end), ...conds));
}

export async function figuresBetween(start: Date, end: Date, conds: Array<SQL | undefined> = [], productId?: number): Promise<RecordFigures> {
  const [figures] = await figuresQuery(start, end, conds, productId);
  return { ...NO_FIGURES, ...figures };
}

export type Bucket = "day" | "week" | "month";
export type BucketFigures = Omit<RecordFigures, "historicalRecords"> & { start: string };

/** The first Baku day of the day, the week (Monday to Sunday) or the month a moment falls in, YYYY-MM-DD. */
export function bucketStartOf(moment: SQL | AnyPgColumn, bucket: Bucket): SQL<string> {
  return sql<string>`to_char(date_trunc(${sql.raw(`'${bucket}'`)}, (${moment}) at time zone 'Asia/Baku'), 'YYYY-MM-DD')`;
}

/**
 * The figures of every day, week or month between `dateFrom` and `dateTo`
 * that has any — the records placed in it, and the exits that happened in
 * it — keyed by the first day of the bucket. A week or a month that reaches
 * past the period counts only its days inside it. `conds` narrows the
 * records, never by time.
 */
export async function bucketFigures(
  dateFrom: string,
  dateTo: string,
  conds: Array<SQL | undefined> = [],
  bucket: Bucket = "day",
  productId?: number,
): Promise<Map<string, BucketFigures>> {
  const start = bakuDayStart(dateFrom);
  const end = bakuDayEnd(dateTo);
  const [placed, exited] = await Promise.all([
    db
      .select({
        start: bucketStartOf(effectiveAt, bucket),
        records: RECORD_MEASURES.records,
        entries: RECORD_MEASURES.entries,
        ...kgMeasures(productId),
        cancelled: RECORD_MEASURES.cancelled,
      })
      .from(T)
      .where(and(placedBetween(start, end), ...conds))
      .groupBy(sql`1`),
    exitsByBucket(start, end, conds, bucket),
  ]);
  const buckets = new Map<string, BucketFigures>();
  for (const p of placed) buckets.set(p.start, { ...p, exits: 0 });
  for (const [key, exits] of exited) {
    const known = buckets.get(key);
    if (known) known.exits = exits;
    else buckets.set(key, { start: key, records: 0, entries: 0, exits, scaleKg: 0, documentKg: 0, historicalKg: 0, cancelled: 0 });
  }
  return buckets;
}

/** Exits of [start, end) by the day, week or month of the exit. */
export async function exitsByBucket(start: Date, end: Date, conds: Array<SQL | undefined> = [], bucket: Bucket = "day"): Promise<Map<string, number>> {
  const rows = await db
    .select({ start: bucketStartOf(T.exitAt, bucket), exits: sql<number>`count(*)::int` })
    .from(T)
    .where(and(exitedBetween(start, end), ...conds))
    .groupBy(sql`1`);
  return new Map(rows.map((r) => [r.start, r.exits]));
}

/** Exits of [start, end) by the Baku day of the exit. */
export const exitsByDay = (start: Date, end: Date, conds: Array<SQL | undefined> = []): Promise<Map<string, number>> =>
  exitsByBucket(start, end, conds, "day");

/**
 * The period figures are asked for: `date` is one day, otherwise the days
 * from `dateFrom` to `dateTo`. Nothing given — today.
 */
export function periodOf(q: { date?: string; dateFrom?: string; dateTo?: string }, now: Date): { dateFrom: string; dateTo: string } {
  if (isValidDateString(q.date)) return { dateFrom: q.date, dateTo: q.date };
  const from = isValidDateString(q.dateFrom) ? q.dateFrom : undefined;
  const to = isValidDateString(q.dateTo) ? q.dateTo : undefined;
  const dateFrom = from ?? to ?? bakuDateString(now);
  const dateTo = to ?? dateFrom;
  return dateFrom <= dateTo ? { dateFrom, dateTo } : { dateFrom: dateTo, dateTo: dateFrom };
}

/** The seven Baku days that end with `dateTo`. */
export function lastSevenDays(dateTo: string): string[] {
  const first = addDays(dateTo, -6);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}
