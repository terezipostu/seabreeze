/**
 * Everything the Daşınma screens and exports show. The figures are computed
 * from hauling operations — a trip counted once, whichever of the sources
 * (an unloading receipt, a row of a historical workbook, a contractor line)
 * knows it. Rules that run through the whole file:
 *
 *  - an operation is placed in time by its Baku day (the day of the unloading),
 *    never by when its row was created or printed; the hour is known only
 *    where the source gives a time;
 *  - quantities are added up only within one unit — every total is a list with
 *    one line per unit, and an operation without a unit is a line of its own;
 *  - trips are the sum of `trips` (a contractor line may stand for several),
 *    vehicles are counted by the normalised number. A shift's own
 *    `receiptCount` and totals are shown on the shift and never added to them;
 *  - names are compared exactly as written: two spellings are two names.
 *
 * Rows the source no longer lists stay counted and carry `missingInSource`.
 * Nothing here writes.
 */
import { catalogName } from "./catalog-name";
import { datePeriods, inPeriods, values, type Choices } from "./filter-values";
import { combine, rawRows, runDashboard, runSnapshot, selectedRows, type SummaryQuery } from "../summary-query";
import { getTableColumns, and, arrayOverlaps, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  db,
  haulingPointsTable,
  haulingUnitsTable,
  haulingTransportTypesTable,
  haulingPeredoksTable,
  haulingProjectsTable,
  haulingShiftsTable,
  haulingReceiptsTable,
  haulingOperationsTable,
  haulingMatchReviewsTable,
  type HaulingOperationRow,
  type HaulingShiftRow,
  type HaulingSourceKind,
} from "@workspace/db";
import { addDays, bakuDateString, bakuDayEnd, bakuDayStart, isRealDate, isValidDateString } from "../time";
import { normalizePlate } from "../text";
import { listPeriodTotalsOverlapping } from "../imports/sessions";
import { HaulingError } from "./sync";

/** The operations — what every figure is counted from. */
const R = haulingOperationsTable;
/** The receipt behind an operation, for the few facts only a receipt has. */
const L = haulingReceiptsTable;

// ---------------------------------------------------------------- filters

export type PeriodFilter = {
  dateFrom?: string;
  dateTo?: string;
  dateRanges?: string;
  pointId?: number;
  projectId?: number;
  transportTypeId?: number;
  /** Vehicle number; compared by its normalised form. */
  plate?: string;
  /** Names, exactly as written. */
  project?: Choices;
  point?: Choices;
  transportType?: Choices;
  contractor?: Choices;
  source?: Choices<HaulingSourceKind>;
  q?: string;
};

export type ResolvedPeriod = { dateFrom: string; dateTo: string; where: SQL };

const SOURCE_FLAG = { live: R.hasLive, excel: R.hasExcel, contractor: R.hasContractor } as const;

function sourceWhere(source?: Choices<HaulingSourceKind>) {
  return or(...values(source).map(kind => eq(SOURCE_FLAG[kind], true)));
}

/** Resolves the Baku-day period (default: today) and the other filters into one WHERE for operations. */
export async function resolveReceiptFilter(f: PeriodFilter, defaults: { dateFrom?: string; dateTo?: string } = {}, options: { leadershipMaterials?: boolean } = {}): Promise<ResolvedPeriod> {
  return receiptFilter(f, defaults, options);
}

function receiptFilter(f: PeriodFilter, defaults: { dateFrom?: string; dateTo?: string }, options: { leadershipMaterials?: boolean }): ResolvedPeriod {
  const today = bakuDateString(new Date());
  let dateFrom = isValidDateString(f.dateFrom) ? f.dateFrom : (defaults.dateFrom ?? today);
  let dateTo = isValidDateString(f.dateTo) ? f.dateTo : (defaults.dateTo ?? today);
  if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];
  const conds: SQL[] = [inPeriods(dateFrom, dateTo, f.dateRanges, (from, to) => and(gte(R.day, from), lte(R.day, to))!)];
  // Resolve catalog IDs inside each consuming SQL statement. A missing
  // catalog entry still matches no rows, without a separate WAN round trip.
  if (f.pointId) {
    conds.push(inArray(R.pointExtId, db.select({ extId: haulingPointsTable.extId })
      .from(haulingPointsTable).where(eq(haulingPointsTable.id, f.pointId))));
  }
  if (f.projectId) {
    conds.push(inArray(R.projectExtId, db.select({ extId: haulingProjectsTable.extId })
      .from(haulingProjectsTable).where(eq(haulingProjectsTable.id, f.projectId))));
  }
  if (f.transportTypeId) {
    conds.push(inArray(R.transportTypeExtId, db.select({ extId: haulingTransportTypesTable.extId })
      .from(haulingTransportTypesTable).where(eq(haulingTransportTypesTable.id, f.transportTypeId))));
  }
  if (f.plate?.trim()) {
    const key = normalizePlate(f.plate);
    conds.push(key ? eq(R.plateNormalized, key) : eq(R.plateNumber, f.plate.trim()));
  }
  const projects = values(f.project), points = values(f.point), materials = values(f.transportType);
  if (projects.length) conds.push(inArray(R.projectName, projects));
  if (points.length) conds.push(inArray(R.pointName, points));
  if (materials.length) {
    const matches = [inArray(R.transportTypeName, materials)];
    if (options.leadershipMaterials) {
      // Old clients sent category names. Allow an alias only if it is not
      // itself a filter choice, e.g. "Qum" must never absorb "Dəniz qumu".
      const material = sql`lower(btrim(${R.transportTypeName}))`;
      for (const type of ["Qum", "Torpaq", "Skala"]) {
        if (!materials.includes(type)) continue;
        const alias = type === "Qum"
          ? sql`${material} ~ '(^|[[:space:]])qum(u)?$'`
          : sql`${material} = ${type.toLowerCase()}`;
        matches.push(sql`(not exists (select 1 from ${R} where ${R.transportTypeName} = ${type}) and ${alias})`);
      }
    }
    conds.push(or(...matches)!);
  }
  // Each operation counts once even when multiple contractors or sources match.
  const contractors = values(f.contractor);
  if (contractors.length) conds.push(arrayOverlaps(R.contractorNames, contractors));
  const source = sourceWhere(f.source);
  if (source) conds.push(source);
  const q = f.q?.trim();
  if (q) {
    const like = `%${q}%`;
    conds.push(
      or(
        ilike(R.receiptNo, like),
        ilike(R.plateNumber, like),
        ilike(R.driverName, like),
        ilike(R.cardNo, like),
        ilike(R.projectName, like),
        ilike(R.pointName, like),
        ilike(R.operatorName, like),
        ilike(R.contractorName, like),
        ilike(R.fromPlace, like),
      )!,
    );
  }
  return { dateFrom, dateTo, where: and(...conds)! };
}

// ---------------------------------------------------------------- serializers

/** An operation with what only its receipt knows (empty for an operation no receipt stands behind). */
export type HaulingOperationView = HaulingOperationRow & {
  extId: string | null;
  tripNo: number | null;
  driverPhone: string | null;
  createdAtExt: Date | null;
  lastPrintedAt: Date | null;
};

const receiptFields = { extId: L.extId, tripNo: L.tripNo, driverPhone: L.driverPhone, createdAtExt: L.createdAtExt, lastPrintedAt: L.lastPrintedAt };
const operationFields = { ...getTableColumns(R), ...receiptFields };
const views = () => db.select({ op: R, ...receiptFields }).from(R).leftJoin(L, and(eq(R.primaryKind, "live"), eq(L.id, R.primaryId)));
type ViewRow = Awaited<ReturnType<typeof views>>[number];
const flat = (v: ViewRow): HaulingOperationView => ({ ...v.op, extId: v.extId, tripNo: v.tripNo, driverPhone: v.driverPhone, createdAtExt: v.createdAtExt, lastPrintedAt: v.lastPrintedAt });

export function operationSources(o: Pick<HaulingOperationRow, "hasLive" | "hasExcel" | "hasContractor">): HaulingSourceKind[] {
  return [...(o.hasLive ? ["live" as const] : []), ...(o.hasExcel ? ["excel" as const] : []), ...(o.hasContractor ? ["contractor" as const] : [])];
}

export function serializeReceipt(r: HaulingOperationView) {
  return {
    id: r.id,
    extId: r.extId,
    receiptNo: r.receiptNo,
    day: r.day,
    unloadedAt: r.unloadedAt,
    createdAt: r.createdAtExt,
    plateNumber: r.plateNumber,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    isCardless: r.isCardless,
    cardNo: r.cardNo,
    projectName: r.projectName,
    transportTypeName: r.transportTypeName,
    quantity: r.quantity,
    unitName: r.unitName,
    trips: r.trips,
    tripNo: r.tripNo,
    pointName: r.pointName,
    fromPlace: r.fromPlace,
    shiftNo: r.shiftNo,
    shiftLabel: r.shiftLabel,
    operatorName: r.operatorName,
    peredokName: r.peredokName,
    printCount: r.printCount,
    lastPrintedAt: r.lastPrintedAt,
    note: r.note,
    contractorName: r.contractorName,
    sources: operationSources(r),
    missingInSource: r.missingSince !== null,
  };
}

/** One operation by id, as the lists show it. */
export async function loadOperationView(id: number): Promise<HaulingOperationView | null> {
  const [v] = await views().where(eq(R.id, id));
  return v ? flat(v) : null;
}

export function serializeShift(s: HaulingShiftRow) {
  return {
    id: s.id,
    extId: s.extId,
    shiftNo: s.shiftNo,
    shiftDate: s.shiftDate,
    title: s.title,
    pointName: s.pointName,
    operatorName: s.operatorName,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    status: s.status,
    statusText: s.statusText,
    /** The shift's own figures from the source — shown on the shift, never added to receipt totals. */
    unloadCount: s.unloadCount,
    totals: s.totals,
    missingInSource: s.missingSince !== null,
    historical: false,
  };
}

// ---------------------------------------------------------------- units

/** One line of a total: a quantity is only ever a sum within one unit. `unit` null — operations that carry no unit. */
export type UnitTotal = { unit: string | null; quantity: number; trips: number };
export type UnitShare = UnitTotal & { share: number };

const TRIPS = sql<number>`coalesce(sum(${R.trips}),0)::int`;
/** A vehicle is its number without spaces, dashes and letter case; a number that leaves nothing after that is taken as written. */
const VEHICLE_KEY = sql`coalesce(nullif(${R.plateNormalized}, ''), ${R.plateNumber})`;
const VEHICLES = sql<number>`count(distinct ${VEHICLE_KEY})::int`;
const QTY = sql<number>`coalesce(sum(${R.quantity}),0)::float`;
/** The source's own «cardless» flag; an operation without the flag is not counted as cardless. */
const CARDLESS = sql<number>`coalesce(sum(${R.trips}) filter (where ${R.isCardless} is true),0)::int`;
/** Baku local time of the unloading (fixed UTC+4, as everywhere else in the panel); empty when the source gives a day only. */
// Convert timestamptz to a zone-independent UTC wall time before adding the fixed offset.
const LOCAL = sql`((${R.unloadedAt} at time zone 'UTC') + interval '4 hours')`;
const LOCAL_DAY = sql`to_char(${R.day}, 'YYYY-MM-DD')`;
const MOST_TRIPS = desc(sql`sum(${R.trips})`);

const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The units of the filtered operations with their totals: most trips first, then by name, operations without a unit last. */
export async function unitTotals(where: SQL | undefined): Promise<UnitTotal[]> {
  return db
    .select({ unit: R.unitName, quantity: QTY, trips: TRIPS })
    .from(R)
    .where(where)
    .groupBy(R.unitName)
    .orderBy(MOST_TRIPS, sql`${R.unitName} asc nulls last`);
}

/** Trips, vehicles and the per-unit totals of any set of operations. */
export async function operationTotals(where: SQL | undefined): Promise<{ trips: number; vehicles: number; totals: UnitTotal[] }> {
  const [[tot], totals] = await Promise.all([
    db.select({ trips: TRIPS, vehicles: VEHICLES }).from(R).where(where),
    unitTotals(where),
  ]);
  return { trips: tot?.trips ?? 0, vehicles: tot?.vehicles ?? 0, totals };
}

export type UnitTotalGroup = { key: string | null; trips: number; totals: UnitTotal[] };

/** Nothing sorts last; otherwise by the alphabet, and two texts the alphabet takes for one — by their characters. */
function namedFirst(a: string | null, b: string | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a.localeCompare(b, "az") || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The trips and per-unit totals of the filtered operations for every value of
 * `group` — a name exactly as written, a day, a part of the day. A value that
 * is empty is a group of its own (`key` null). Most trips first, then by the
 * value; inside a group the units go the same way.
 */
export async function unitTotalsBy(where: SQL | undefined, group: SQL | AnyPgColumn): Promise<UnitTotalGroup[]> {
  const rows = await db
    .select({ key: sql<string | null>`(${group})::text`, unit: R.unitName, quantity: QTY, trips: TRIPS })
    .from(R)
    .where(where)
    .groupBy(sql`1`, R.unitName);
  return groupUnitTotals(rows);
}

type UnitRow = UnitTotal & { key: string | null };

/** Read several independent breakdowns from one set of operations. Each
 * operation contributes once to each requested axis, even for null names.
 * Pass null for a disabled axis to get an empty list without grouping by it. */
export async function unitBreakdowns<Key extends string>(where: SQL, axes: Record<Key, SQL | null>) {
  const names = Object.keys(axes) as Key[];
  const values = names.filter((name) => axes[name] !== null).map((name) => sql`(${name}::text, (${axes[name]})::text)`);
  if (!values.length) throw new Error("Missing breakdown");
  const { rows } = await db.execute<UnitRow & { axis: Key }>(sql`
    select part.axis, part.key, ${R.unitName} as unit, ${QTY} as quantity, ${TRIPS} as trips
    from ${R}
    cross join lateral (values ${sql.join(values, sql`, `)}) as part(axis, key)
    where ${where}
    group by part.axis, part.key, ${R.unitName}
  `);
  return Object.fromEntries(names.map((name) => [name, groupUnitTotals(rows.filter((r) => r.axis === name))])) as Record<Key, UnitTotalGroup[]>;
}

function groupUnitTotals(rows: UnitRow[]): UnitTotalGroup[] {
  const groups = new Map<string | null, UnitTotalGroup>();
  for (const r of rows) {
    let g = groups.get(r.key);
    if (!g) groups.set(r.key, (g = { key: r.key, trips: 0, totals: [] }));
    g.trips += r.trips;
    g.totals.push({ unit: r.unit, quantity: r.quantity, trips: r.trips });
  }
  const out = [...groups.values()];
  for (const g of out) g.totals.sort((a, b) => b.trips - a.trips || namedFirst(a.unit, b.unit));
  return out.sort((a, b) => b.trips - a.trips || namedFirst(a.key, b.key));
}

const sameUnit = (unit: string | null): SQL => (unit === null ? sql`${R.unitName} is null` : sql`${R.unitName} = ${unit}`);
const unitQty = (unit: string | null): SQL<number> => sql<number>`coalesce(sum(${R.quantity}) filter (where ${sameUnit(unit)}), 0)::float`;

/** Per-unit quantity (`q0`, `q1` …) and trips (`n0`, `n1` …) for a grouped query. */
function unitAggregates(units: UnitTotal[]): Record<string, SQL> {
  const out: Record<string, SQL> = {};
  units.forEach((u, i) => {
    out[`q${i}`] = unitQty(u.unit);
    out[`n${i}`] = sql<number>`coalesce(sum(${R.trips}) filter (where ${sameUnit(u.unit)}), 0)::int`;
  });
  return out;
}

/** The unit lines of one grouped row; `share` is the row's part of that unit's total. */
function unitLines(row: Record<string, unknown>, units: UnitTotal[]): UnitShare[] {
  return units
    .map((u, i) => {
      const quantity = Number(row[`q${i}`] ?? 0);
      return { unit: u.unit, quantity, trips: Number(row[`n${i}`] ?? 0), share: pct(quantity, u.quantity) };
    })
    .filter((line) => line.trips > 0);
}

const plain = (lines: UnitShare[]): UnitTotal[] => lines.map(({ unit, quantity, trips }) => ({ unit, quantity, trips }));

// ---------------------------------------------------------------- lists

/** Latest first; within a day the operations with a time come first, the ones known by day only after them. */
const LATEST_FIRST = [desc(R.day), sql`${R.unloadedAt} desc nulls last`, desc(R.id)];
const OLDEST_FIRST = [asc(R.day), sql`${R.unloadedAt} asc nulls last`, asc(R.id)];

export async function listReceipts(f: PeriodFilter, page: number, pageSize: number) {
  const { where } = await resolveReceiptFilter(f);
  return listReceiptsWhere(where, page, pageSize);
}

/** The receipt list and point-shift drilldown share the same serializers and paging. */
async function listReceiptsWhere(where: SQL, page: number, pageSize: number) {
  // Count operations in the same pass as the units. A contractor row may
  // represent multiple trips, and a page past the end still needs the total.
  const [groups, rows] = await Promise.all([
    db.select({ unit: R.unitName, quantity: QTY, trips: TRIPS, rows: sql<number>`count(*)::int` })
      .from(R).where(where).groupBy(R.unitName)
      .orderBy(MOST_TRIPS, sql`${R.unitName} asc nulls last`),
    views().where(where).orderBy(...LATEST_FIRST).limit(pageSize).offset((page - 1) * pageSize),
  ]);
  return receiptPage(groups, rows.map(flat), page, pageSize);
}

function receiptPage(groups: (UnitTotal & { rows: number })[], rows: HaulingOperationView[], page: number, pageSize: number) {
  const totals = groups.map(({ unit, quantity, trips }) => ({ unit, quantity, trips }));
  return {
    items: rows.map(serializeReceipt),
    total: groups.reduce((n, g) => n + g.rows, 0),
    trips: totals.reduce((n, u) => n + u.trips, 0),
    page,
    pageSize,
    totals,
  };
}

/** Streams every filtered operation in batches (for the Excel export). */
export async function iterateReceipts(f: PeriodFilter, emit: (r: HaulingOperationView) => void): Promise<void> {
  const { where } = await resolveReceiptFilter(f);
  const batch = 1000;
  for (let offset = 0; ; offset += batch) {
    const rows = await views()
      .where(where)
      .orderBy(...OLDEST_FIRST)
      .limit(batch)
      .offset(offset);
    for (const v of rows) emit(flat(v));
    if (rows.length < batch) break;
  }
}

export type ShiftFilter = { dateFrom?: string; dateTo?: string; dateRanges?: string; pointId?: number; point?: Choices; status?: Choices<"open" | "closed"> };

/** A shift a historical workbook names: its day, its label as written and its point. It has no row of its own. */
type HistoricalShiftKey = { day: string; label: string; point: string | null; firstId: number };

/** Operations that belong to a shift only a workbook names. */
const HISTORICAL_SHIFT = and(isNull(R.shiftExtId), isNotNull(R.shiftLabel))!;

const sameText = (a: string | null, b: string | null): boolean => a === b;

async function historicalShiftItems(keys: HistoricalShiftKey[]) {
  if (!keys.length) return [];
  const days = [...new Set(keys.map((k) => k.day))];
  const lines = await db
    .select({
      day: R.day,
      label: R.shiftLabel,
      point: R.pointName,
      unit: R.unitName,
      trips: TRIPS,
      quantity: QTY,
      withQuantity: sql<number>`count(${R.quantity})::int`,
      first: sql`min(${R.unloadedAt})`.mapWith(R.unloadedAt),
      last: sql`max(${R.unloadedAt})`.mapWith(R.unloadedAt),
      operators: sql<string[]>`coalesce(array_agg(distinct ${R.operatorName}) filter (where ${R.operatorName} is not null), '{}')`,
    })
    .from(R)
    .where(and(HISTORICAL_SHIFT, inArray(R.day, days)))
    .groupBy(R.day, R.shiftLabel, R.pointName, R.unitName)
    .orderBy(MOST_TRIPS, sql`${R.unitName} asc nulls last`);
  return keys.map((k) => {
    const mine = lines.filter((l) => l.day === k.day && l.label === k.label && sameText(l.point, k.point));
    const operators = [...new Set(mine.flatMap((l) => l.operators))];
    const times = mine.flatMap((l) => [l.first, l.last]).filter((t): t is Date => t instanceof Date);
    return {
      // Negative: the shift is a group of operations, and no stored shift can have this id.
      id: -k.firstId,
      extId: null,
      shiftNo: null,
      shiftDate: k.day,
      title: k.label,
      pointName: k.point,
      /** Named only when every operation of the shift names the same operator. */
      operatorName: operators.length === 1 ? operators[0]! : null,
      startedAt: times.length ? new Date(Math.min(...times.map((t) => t.getTime()))) : null,
      endedAt: times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null,
      status: "closed" as const,
      statusText: null,
      unloadCount: mine.reduce((n, l) => n + l.trips, 0),
      totals: mine.filter((l) => l.withQuantity > 0).map((l) => ({ unit: l.unit, quantity: l.quantity })),
      missingInSource: false,
      historical: true,
    };
  });
}

/**
 * The shifts of the period, latest first: the ones the live source lists, and
 * the ones only historical workbooks name (a day, a shift label and a point).
 * A historical shift is never open and has no id in the point catalog, so the
 * «open» filter and the point-id filter leave it out.
 */
export async function listShifts(f: ShiftFilter, page: number, pageSize: number) {
  const S = haulingShiftsTable;
  const today = bakuDateString(new Date());
  let dateFrom = isValidDateString(f.dateFrom) ? f.dateFrom : addDays(today, -30);
  let dateTo = isValidDateString(f.dateTo) ? f.dateTo : today;
  if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];
  const conds: SQL[] = [inPeriods(dateFrom, dateTo, f.dateRanges, (from, to) =>
    and(gte(S.startedAt, bakuDayStart(from)), lt(S.startedAt, bakuDayEnd(to)))!)];
  const statuses = values(f.status), points = values(f.point);
  if (statuses.length) conds.push(inArray(S.status, statuses));
  if (f.pointId) {
    conds.push(inArray(S.pointExtId, db.select({ extId: haulingPointsTable.extId })
      .from(haulingPointsTable).where(eq(haulingPointsTable.id, f.pointId))));
  }
  const pointName = catalogName(S.pointName, haulingPointsTable.name);
  const pointJoin = eq(haulingPointsTable.extId, S.pointExtId);
  if (points.length) conds.push(inArray(pointName, points));
  const [stored, history] = await Promise.all([
    db.select({ id: S.id, at: S.startedAt }).from(S).leftJoin(haulingPointsTable, pointJoin).where(and(...conds)),
    (statuses.length && !statuses.includes("closed")) || f.pointId ? [] : db
      .select({ day: R.day, label: R.shiftLabel, point: R.pointName, firstId: sql<number>`min(${R.id})::int` })
      .from(R)
      .where(and(HISTORICAL_SHIFT,
        inPeriods(dateFrom, dateTo, f.dateRanges, (from, to) => and(gte(R.day, from), lte(R.day, to))!),
        points.length ? inArray(R.pointName, points) : undefined))
      .groupBy(R.day, R.shiftLabel, R.pointName),
  ]);
  const historical: HistoricalShiftKey[] = history.map(h => ({ ...h, label: h.label! }));

  type Key = { at: number; stored: number | null; historical: HistoricalShiftKey | null };
  const keys: Key[] = [
    ...stored.map((s) => ({ at: s.at.getTime(), stored: s.id, historical: null })),
    ...historical.map((h) => ({ at: bakuDayStart(h.day).getTime(), stored: null, historical: h })),
  ];
  keys.sort(
    (a, b) =>
      b.at - a.at ||
      (b.stored ?? 0) - (a.stored ?? 0) ||
      (a.historical?.label ?? "").localeCompare(b.historical?.label ?? "", "az") ||
      (a.historical?.point ?? "").localeCompare(b.historical?.point ?? "", "az") ||
      (a.historical?.firstId ?? 0) - (b.historical?.firstId ?? 0),
  );
  const pageKeys = keys.slice((page - 1) * pageSize, page * pageSize);
  const storedIds = pageKeys.flatMap((k) => (k.stored === null ? [] : [k.stored]));
  const [storedRows, historicalItems] = await Promise.all([
    storedIds.length ? db.select({ ...getTableColumns(S), pointName }).from(S)
      .leftJoin(haulingPointsTable, pointJoin).where(inArray(S.id, storedIds)) : [],
    historicalShiftItems(pageKeys.flatMap((k) => (k.historical ? [k.historical] : []))),
  ]);
  const storedById = new Map(storedRows.map((s) => [s.id, serializeShift(s)]));
  const historicalById = new Map(historicalItems.map((h) => [h.id, h]));
  const items = pageKeys.flatMap((k) => {
    const item = k.stored !== null ? storedById.get(k.stored) : historicalById.get(-k.historical!.firstId);
    return item ? [item] : [];
  });
  return { items, total: keys.length, page, pageSize };
}

// ---------------------------------------------------------------- catalogs (view only)

function nameLike(col: AnyPgColumn, q: string | undefined): SQL | undefined {
  const s = q?.trim();
  return s ? ilike(col, `%${s}%`) : undefined;
}

/** Active first, then the ones whose status wording is not recognised, then inactive; by name within each. */
const catalogOrder = (isActive: AnyPgColumn, name: AnyPgColumn): SQL[] => [sql`${isActive} desc nulls last`, sql`${name} asc nulls last`];

type CatalogRow = { id: number; extId: string; name: string | null; status: string | null; isActive: boolean | null; missingSince: Date | null };

const catalogBase = (r: CatalogRow) => ({ id: r.id, extId: r.extId, name: r.name });
const catalogState = (r: CatalogRow) => ({ status: r.status, isActive: r.isActive, missingInSource: r.missingSince !== null });

export async function listPoints(q?: string) {
  const P = haulingPointsTable;
  const rows = await db.select().from(P).where(nameLike(P.name, q)).orderBy(...catalogOrder(P.isActive, P.name), asc(P.id));
  return rows.map((p) => ({ ...catalogBase(p), phone: p.phone, address: p.address, ...catalogState(p) }));
}

export async function listProjects(q?: string) {
  const P = haulingProjectsTable;
  const T = haulingTransportTypesTable;
  // The source gives a project only the id of its type; the name is read from the type catalog.
  const rows = await db
    .select({ project: P, transportTypeName: T.name })
    .from(P)
    .leftJoin(T, eq(T.extId, P.transportTypeExtId))
    .where(nameLike(P.name, q))
    .orderBy(...catalogOrder(P.isActive, P.name), asc(P.id));
  return rows.map(({ project, transportTypeName }) => ({ ...catalogBase(project), transportTypeName, ...catalogState(project) }));
}

export async function listTransportTypes(q?: string) {
  const T = haulingTransportTypesTable;
  const rows = await db.select().from(T).where(nameLike(T.name, q)).orderBy(...catalogOrder(T.isActive, T.name), asc(T.id));
  const ids = [...new Set(rows.flatMap((r) => r.pointExtIds))];
  const points = ids.length
    ? await db.select({ extId: haulingPointsTable.extId, name: haulingPointsTable.name }).from(haulingPointsTable).where(inArray(haulingPointsTable.extId, ids))
    : [];
  const byId = new Map(points.map((p) => [p.extId, p.name]));
  return rows.map((t) => ({
    ...catalogBase(t),
    unitName: t.unitName,
    /** One entry per point of the type; null where the point's name is not known — no name is made up. */
    pointNames: t.pointExtIds.map((id) => byId.get(id) ?? null),
    allPoints: t.allPoints,
    ...catalogState(t),
  }));
}

export async function listUnits() {
  const U = haulingUnitsTable;
  const rows = await db.select().from(U).orderBy(...catalogOrder(U.isActive, U.name), asc(U.id));
  return rows.map((u) => ({ ...catalogBase(u), ...catalogState(u) }));
}

export async function listPeredoks() {
  const P = haulingPeredoksTable;
  const rows = await db.select().from(P).orderBy(...catalogOrder(P.isActive, P.name), asc(P.id));
  return rows.map((p) => ({ ...catalogBase(p), standardQuantity: p.standardQuantity, ...catalogState(p) }));
}

// ---------------------------------------------------------------- dashboard

type PointDay = {
  extId: string | null;
  name: string | null;
  openShiftNo: number | null;
  openShiftSince: Date | null;
  operatorName: string | null;
  unloads: number;
  vehicles: number;
  totals: UnitTotal[];
};

/** Return point and unit totals together. GROUPING flags distinguish a real
 * null unit or a point without an external ID from an omitted grouping key.
 * Distinct vehicles must be counted again at each level, never summed. */
function dashboardTotals(where: SQL) {
  const loose = sql`case when ${R.pointExtId} is null then ${R.pointName} end`;
  type Group = {
    all_points: number; all_units: number; point_id: string | null; point_name: string | null;
    unit: string | null; trips: number; vehicles: number; quantity: number;
  };
  const query = rawRows<Group>(sql`
    select grouping(${R.pointExtId}) as all_points, grouping(${R.unitName}) as all_units,
      ${R.pointExtId} as point_id, max(${R.pointName}) as point_name,
      ${R.unitName} as unit, ${TRIPS} as trips, ${VEHICLES} as vehicles, ${QTY} as quantity
    from ${R} where ${where}
    group by grouping sets ((), (${R.unitName}), (${R.pointExtId}, ${loose}),
      (${R.pointExtId}, ${loose}, ${R.unitName}))
    order by ${MOST_TRIPS}, ${R.pointExtId} asc nulls last, ${loose} asc nulls last, ${R.unitName} asc nulls last
  `);
  return combine([query], rows => {
    const units: UnitTotal[] = [];
    const points: Group[] = [];
    const perUnit = new Map<string, Map<string | null, UnitTotal>>();
    const key = (g: Group) => JSON.stringify([g.point_id, g.point_id === null ? g.point_name : null]);
    let unloads = 0, vehicles = 0;
    for (const g of rows) {
      if (g.all_units) {
        if (g.all_points) { unloads = g.trips; vehicles = g.vehicles; }
        else points.push(g);
      } else {
        const line = { unit: g.unit, trips: g.trips, quantity: g.quantity };
        if (g.all_points) units.push(line);
        else if (line.trips > 0) {
          const k = key(g);
          const group = perUnit.get(k) ?? new Map<string | null, UnitTotal>();
          group.set(line.unit, line);
          perUnit.set(k, group);
        }
      }
    }
    const perPoint = points.map(g => {
      const group = perUnit.get(key(g));
      return {
        pointExtId: g.point_id, pointName: g.point_name, unloads: g.trips, vehicles: g.vehicles,
        totals: units.flatMap(u => group?.get(u.unit) ?? []),
      };
    });
    return { units, unloads, vehicles, perPoint };
  });
}

export async function dashboard(dateParam?: string | PeriodFilter, options: { leadership?: boolean } = {}) {
  const query = haulingQuery(dateParam, options);
  return typeof dateParam === "object" && dateParam?.transportType ? query.run() : runDashboard(query);
}

export function haulingQuery(dateParam?: string | PeriodFilter, options: { leadership?: boolean } = {}) {
  const filtered = typeof dateParam === "object" && dateParam !== null;
  const single = typeof dateParam === "string" ? dateParam : undefined;
  const period = receiptFilter(typeof dateParam === "object" ? dateParam : { dateFrom: single, dateTo: single }, {}, { leadershipMaterials: options.leadership === true });
  const date = period.dateFrom;
  const P = haulingPointsTable;
  const S = haulingShiftsTable;
  const point = { extId: P.extId, name: P.name };
  const shift = { pointExtId: S.pointExtId, shiftNo: S.shiftNo, startedAt: S.startedAt, operatorName: S.operatorName };
  const operation = operationFields;
  // A filtered dashboard has no recent-operations block. Its projection is
  // a constant so it cannot scan the operations table a second time.
  const recentRows = selectedRows(operation, db.select(operation).from(R)
    .leftJoin(L, and(eq(R.primaryKind, "live"), eq(L.id, R.primaryId)))
    .orderBy(...LATEST_FIRST).limit(20));
  return combine([
    dashboardTotals(period.where),
    selectedRows(point, db.select(point).from(P)
      .where(and(isNull(P.missingSince), sql`${P.isActive} is distinct from false`))
      .orderBy(sql`${P.name} asc nulls last`, asc(P.id))),
    selectedRows(shift, db.select(shift).from(S)
      .where(and(eq(S.status, "open"), isNull(S.missingSince), isNotNull(S.pointExtId)))
      .orderBy(desc(S.startedAt), desc(S.id))),
    filtered ? { expression: sql`'[]'::json`, decode: () => [], run: async () => [] } : recentRows,
  ], ({ units, unloads, vehicles, perPoint }, points, openShifts, recent) => {
    type PointTotal = (typeof perPoint)[number];
    const openByPoint = new Map<string, (typeof openShifts)[number]>();
    for (const s of openShifts) if (s.pointExtId && !openByPoint.has(s.pointExtId)) openByPoint.set(s.pointExtId, s);
    const dayByPoint = new Map<string, PointTotal>();
    for (const p of perPoint) if (p.pointExtId !== null) dayByPoint.set(p.pointExtId, p);

    const row = (extId: string | null, name: string | null, agg: PointTotal | undefined): PointDay => {
      const open = extId === null ? undefined : openByPoint.get(extId);
      return {
        extId,
        name,
        openShiftNo: open?.shiftNo ?? null,
        openShiftSince: open?.startedAt ?? null,
        operatorName: open?.operatorName ?? null,
        unloads: agg?.unloads ?? 0,
        vehicles: agg?.vehicles ?? 0,
        totals: agg?.totals ?? [],
      };
    };
    const listed = new Set(points.map((p) => p.extId));
    const rows: PointDay[] = points.map((p) => row(p.extId, p.name, dayByPoint.get(p.extId)));
    // Operations of the day at a point that is not in the list above (inactive, no longer listed, or without an id).
    for (const p of perPoint) {
      const extId = p.pointExtId;
      if (extId !== null && listed.has(extId)) continue;
      rows.push(row(extId, p.pointName, p));
    }

    const destinations = new Set(values(typeof dateParam === "object" ? dateParam.point : undefined));
    const currentOpenShifts = points.filter((p) => openByPoint.get(p.extId)?.shiftNo != null).length;
    return {
      date,
      unloads,
      vehicles,
      totals: units,
      // Keep every configured point visible, even if the selected period or
      // material has no operations there. Only an explicit destination filter
      // narrows the point list; matched historical points are kept as well.
      points: destinations.size
        ? rows.filter((p) => (p.name !== null && destinations.has(p.name)) || (p.extId !== null && dayByPoint.has(p.extId)))
        : rows,
      currentOpenShifts,
      currentPointCount: points.length,
      recentReceipts: recent.map(serializeReceipt),
    };
  });
}

// ---------------------------------------------------------------- leadership point activity

type PointPeriodTotals = { trips: number; totals: UnitTotal[] };
type PointActivityRow = {
  key: string;
  name: string | null;
  pointNo: number;
  active: boolean;
  open: { startedAt: string; unloadCount: number | null; totals: { unit: string | null; quantity: number }[] } | null;
  day: PointPeriodTotals;
  night: PointPeriodTotals;
  untimed: PointPeriodTotals;
  outside: PointPeriodTotals;
  total: PointPeriodTotals;
  hourlyTrips: number[];
  lastRegistrationAt: string | null;
};
const emptyPointTotals = (): PointPeriodTotals => ({ trips: 0, totals: [] });

const activityHour = sql`extract(hour from (${R.unloadedAt} at time zone 'Asia/Baku'))`;

type ActivityCatalogPoint = { extId: string; name: string | null };
function activityCatalogNames(catalog: readonly ActivityCatalogPoint[]) {
  const names = new Map<string, string | null>();
  for (const point of catalog) {
    if (point.name !== null) names.set(point.name, names.has(point.name) ? null : "id:" + point.extId);
  }
  return names;
}

function activityPointKey(id: string | null, name: string | null, names: Map<string, string | null>): string {
  return id !== null ? "id:" + id : (name !== null ? names.get(name) : null) ?? "name:" + (name ?? "");
}

/** The inverse of the grouping in pointShiftActivity. A name-only import is
 * assigned to a catalog point only when that exact name is unique. */
function activityPointWhere(key: string): SQL {
  const P = haulingPointsTable;
  if (key.startsWith("id:")) {
    const extId = key.slice(3);
    // Resolve a unique name once in this snapshot, including inactive catalog entries.
    const unique = sql`(select ${P.name} from ${P} group by ${P.name}
      having count(*) = 1 and min(${P.extId}) = ${extId})`;
    return or(eq(R.pointExtId, extId), and(isNull(R.pointExtId), eq(R.pointName, unique)))!;
  }
  if (!key.startsWith("name:")) return sql`false`;
  const name = key.slice(5);
  const unmapped = sql`(select count(*) from ${P} where ${P.name} = ${name}) <> 1`;
  const byName = and(eq(R.pointName, name), unmapped);
  return and(isNull(R.pointExtId), name === "" ? or(isNull(R.pointName), byName) : byName)!;
}

const POINT_SHIFT_TEXT_FILTERS = [
  "filterReceiptNo", "filterPlate", "filterDriver", "filterCard", "filterFrom",
  "filterPoint", "filterProject", "filterTransportType", "filterContractor",
  "filterShift", "filterOperator", "filterNote",
] as const;

export type PointShiftColumnFilters = Partial<Record<(typeof POINT_SHIFT_TEXT_FILTERS)[number], string>> & {
  filterDate?: string;
  filterTime?: string;
  filterQuantity?: number;
  filterTrips?: number;
  filterPrintCount?: number;
  filterSource?: Choices<HaulingSourceKind>;
};

/** Parse only the documented column filters. Zero is a valid numeric filter. */
export function parsePointShiftColumnFilters(query: Record<string, unknown>): PointShiftColumnFilters | null {
  const out: PointShiftColumnFilters = {};
  for (const key of POINT_SHIFT_TEXT_FILTERS) {
    const value = query[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || value.length > 160) return null;
    if (value.trim()) out[key] = value.trim();
  }
  const date = query.filterDate;
  if (date !== undefined && date !== "") {
    if (typeof date !== "string" || !isRealDate(date)) return null;
    out.filterDate = date;
  }
  const time = query.filterTime;
  if (time !== undefined && time !== "") {
    if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
    out.filterTime = time;
  }
  for (const key of ["filterQuantity", "filterTrips", "filterPrintCount"] as const) {
    const value = query[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || value.length > 32 || !/^-?\d+(?:[.,]\d+)?$/.test(value)) return null;
    const n = Number(value.replace(",", "."));
    if (!Number.isFinite(n) || Math.abs(n) > 100_000_000_000 ||
        (key !== "filterQuantity" && (!Number.isInteger(n) || n < 0 || n > 2_147_483_647))) return null;
    out[key] = n;
  }
  const source = query.filterSource;
  if (source !== undefined && source !== "") {
    const sources = Array.isArray(source) ? source : [source];
    if (!sources.every((kind): kind is HaulingSourceKind =>
      kind === "live" || kind === "excel" || kind === "contractor")) return null;
    out.filterSource = [...new Set(sources)];
  }
  return out;
}

/** Literal case-insensitive substring, not SQL wildcard matching. */
function pointShiftContains(column: AnyPgColumn | SQL, value: string): SQL {
  return sql`strpos(lower(coalesce((${column})::text, '')), lower(${value})) > 0`;
}

function pointShiftColumnWhere(f: PointShiftColumnFilters, pointLabel: SQL | string | null): SQL[] {
  const conditions: SQL[] = [];
  const fields: [string | undefined, AnyPgColumn | SQL][] = [
    [f.filterReceiptNo, R.receiptNo],
    [f.filterDriver, R.driverName],
    [f.filterCard, sql`coalesce(${R.cardNo}, case when ${R.isCardless} then 'Kartsız Без карты' end)`],
    [f.filterFrom, sql`coalesce(${R.fromPlace}, ${R.projectName})`],
    [f.filterPoint, sql`coalesce(${R.pointName}, ${pointLabel})`],
    [f.filterProject, R.projectName],
    [f.filterTransportType, R.transportTypeName],
    [f.filterContractor, R.contractorName],
    [f.filterShift, sql`coalesce(${R.shiftNo}::text, ${R.shiftLabel})`],
    [f.filterOperator, R.operatorName],
    [f.filterNote, R.note],
  ];
  for (const [value, column] of fields) {
    if (value) conditions.push(pointShiftContains(column, value));
  }
  if (f.filterPlate) {
    const normalized = normalizePlate(f.filterPlate);
    const raw = pointShiftContains(R.plateNumber, f.filterPlate);
    conditions.push(normalized ? or(raw, pointShiftContains(R.plateNormalized, normalized))! : raw);
  }
  // The visible timestamp is in Baku local time, not the database UTC time.
  if (f.filterDate) conditions.push(sql`to_char(${R.unloadedAt} at time zone 'Asia/Baku', 'YYYY-MM-DD') = ${f.filterDate}`);
  if (f.filterTime) conditions.push(sql`to_char(${R.unloadedAt} at time zone 'Asia/Baku', 'HH24:MI') = ${f.filterTime}`);
  if (f.filterQuantity !== undefined) conditions.push(eq(R.quantity, f.filterQuantity));
  if (f.filterTrips !== undefined) conditions.push(eq(R.trips, f.filterTrips));
  if (f.filterPrintCount !== undefined) conditions.push(eq(R.printCount, f.filterPrintCount));
  const source = sourceWhere(f.filterSource);
  if (source) conditions.push(source);
  return conditions;
}

export type PointShiftReceiptFilter = {
  pointKey: string;
  dateRanges?: string;
  part: "day" | "night" | "total" | "open";
  dateFrom: string;
  dateTo: string;
  startedAt?: Date;
  columns?: PointShiftColumnFilters;
};

/** Read-only drilldown into the very same unified operations as the period tables.
 * The open-shift source counter is not an operation list: its drilldown instead
 * shows timed operations at the point from its actual opening until now. */
export async function pointShiftReceipts(f: PointShiftReceiptFilter, page: number, pageSize: number, now = new Date()) {
  return runSnapshot(pointShiftReceiptsQuery(f, page, pageSize, now));
}

export function pointShiftReceiptsQuery(f: PointShiftReceiptFilter, page: number, pageSize: number, now = new Date()) {
  const point = activityPointWhere(f.pointKey);
  let time: SQL;
  if (f.part === "open") {
    time = f.startedAt && Number.isFinite(f.startedAt.getTime())
      ? and(gte(R.unloadedAt, f.startedAt), lte(R.unloadedAt, now))!
      : sql`false`;
  } else {
    const hours = f.part === "day" ? sql`${activityHour} >= 8 and ${activityHour} < 18`
      : f.part === "night" ? sql`${activityHour} >= 18` : sql`${activityHour} >= 8`;
    time = and(hours, inPeriods(f.dateFrom, f.dateTo, f.dateRanges, (from, to) =>
      and(gte(R.unloadedAt, bakuDayStart(from)), lt(R.unloadedAt, bakuDayEnd(to)))!))!;
  }
  const P = haulingPointsTable;
  const pointLabel = f.pointKey.startsWith("id:")
    ? sql`(select ${P.name} from ${P} where ${P.extId} = ${f.pointKey.slice(3)})`
    : f.pointKey.slice(5) || null;
  const where = and(point, time, ...pointShiftColumnWhere(f.columns ?? {}, pointLabel))!;

  // Evaluate the annual filter once. Keep only the fields needed for totals
  // and stable paging, then fetch full operation and receipt fields for this page.
  const matches = sql`select ${R.id}, ${R.day}, ${R.unloadedAt}, ${R.unitName} as unit,
      ${R.quantity}, ${R.trips}, ${VEHICLE_KEY} as vehicle
    from ${R} where ${where}`;
  const groups = rawRows<UnitTotal & { rows: number }>(sql`
    select unit, coalesce(sum(quantity),0)::float as quantity, sum(trips)::int as trips, count(*)::int as rows
    from matches group by unit order by sum(trips) desc, unit asc nulls last`);
  const count = rawRows<{ vehicles: number }>(sql`select count(distinct vehicle)::int as vehicles from matches`);
  const ids = sql`(select id from matches order by day desc, unloaded_at desc nulls last, id desc
    limit ${pageSize} offset ${(page - 1) * pageSize})`;
  const rows = selectedRows(operationFields, db.select(operationFields).from(R)
    .leftJoin(L, and(eq(R.primaryKind, "live"), eq(L.id, R.primaryId)))
    .where(inArray(R.id, ids)).orderBy(...LATEST_FIRST));
  const result = combine([groups, count, rows], (units, counts, items) => ({
    ...receiptPage(units, items, page, pageSize), vehicles: counts[0]!.vehicles,
  }));
  const plan: SummaryQuery<ReturnType<typeof result.decode>> = {
    expression: sql`(with matches as (${matches}) select ${result.expression})`,
    decode: result.decode,
    run: () => runSnapshot(plan),
  };
  return plan;
}

function addPointLine(target: PointPeriodTotals, line: UnitTotal) {
  target.trips += line.trips;
  const same = target.totals.find(u => u.unit === line.unit);
  if (same) { same.quantity += line.quantity; same.trips += line.trips; }
  // The grouped SQL row has point/hour metadata; a UnitTotal must not carry it.
  else target.totals.push({ unit: line.unit, quantity: line.quantity, trips: line.trips });
}

/**
 * The requested shifts are 08:00–18:00 and 18:00–00:00, Baku local time.
 * Count unified operations, never cumulative source shift counters.
 * 18:00 belongs to night; midnight starts the next calendar day.
 * Operations before 08:00 and date-only historical rows are reported
 * separately, outside the two-shift total.
 */
export async function pointShiftActivity(dateFromParam?: string, dateToParam?: string, now = new Date(), dateRanges?: string) {
  return runSnapshot(pointShiftActivityQuery(dateFromParam, dateToParam, now, dateRanges));
}

export function pointShiftActivityQuery(dateFromParam?: string, dateToParam?: string, now = new Date(), dateRanges?: string) {
  const today = bakuDateString(now);
  let dateFrom = isValidDateString(dateFromParam) ? dateFromParam : today;
  let dateTo = isValidDateString(dateToParam) ? dateToParam : dateFrom;
  if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];
  const looseName = sql`case when ${R.pointExtId} is null then ${R.pointName} end`;
  const where = inPeriods(dateFrom, dateTo, dateRanges, (from, to) => or(
    and(gte(R.unloadedAt, bakuDayStart(from)), lt(R.unloadedAt, bakuDayEnd(to))),
    and(isNull(R.unloadedAt), gte(R.day, from), lte(R.day, to)),
  )!);
  const P = haulingPointsTable;
  const S = haulingShiftsTable;
  const point = { extId: P.extId, name: P.name, isActive: P.isActive, missingSince: P.missingSince };
  const shift = { pointExtId: S.pointExtId, pointName: S.pointName, startedAt: S.startedAt, unloadCount: S.unloadCount, totals: S.totals };
  const line = {
    extId: R.pointExtId, name: sql<string | null>`max(${R.pointName})`, unit: R.unitName, quantity: QTY, trips: TRIPS,
    hour: sql<number | null>`${activityHour}::int`,
    latest: sql<string | null>`to_char(max(${R.unloadedAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  };
  return combine([
    selectedRows(point, db.select(point).from(P).orderBy(asc(P.name), asc(P.id))),
    selectedRows(shift, db.select(shift).from(S).where(and(eq(S.status, "open"), isNull(S.missingSince)))
      .orderBy(desc(S.startedAt), desc(S.id))),
    selectedRows(line, db.select(line).from(R).where(where).groupBy(R.pointExtId, looseName, R.unitName, activityHour)
      .orderBy(asc(R.pointExtId), sql`${looseName} asc nulls last`, asc(R.unitName))),
  ], (catalog, openShifts, lines) => {
    const rows = new Map<string, PointActivityRow>();
    const catalogNames = activityCatalogNames(catalog);
    const make = (key: string, name: string | null, active: boolean): PointActivityRow => ({
      key, name, active, pointNo: 0, open: null, day: emptyPointTotals(), night: emptyPointTotals(),
      untimed: emptyPointTotals(), outside: emptyPointTotals(), total: emptyPointTotals(),
      hourlyTrips: Array.from({ length: 24 }, () => 0), lastRegistrationAt: null,
    });
    for (const point of catalog) {
      const key = "id:" + point.extId;
      rows.set(key, make(key, point.name, point.missingSince === null && point.isActive !== false));
    }
    const findPoint = (id: string | null, name: string | null) => {
      const key = activityPointKey(id, name, catalogNames);
      let row = rows.get(key);
      if (!row) { row = make(key, name, false); rows.set(key, row); }
      return row;
    };
    for (const shift of openShifts) {
      const point = findPoint(shift.pointExtId, shift.pointName);
      if (!point.open) point.open = {
        startedAt: shift.startedAt.toISOString(),
        unloadCount: shift.unloadCount,
        totals: shift.totals,
      };
    }
    for (const line of lines) {
      const point = findPoint(line.extId, line.name);
      const bucket = line.hour === null ? "untimed" : line.hour < 8 ? "outside" : line.hour < 18 ? "day" : "night";
      addPointLine(point[bucket], line);
      if (bucket === "day" || bucket === "night") {
        addPointLine(point.total, line);
        if (line.hour !== null && line.hour >= 8 && line.hour < 24) {
          point.hourlyTrips[line.hour] = (point.hourlyTrips[line.hour] ?? 0) + line.trips;
        }
        if (line.latest && (!point.lastRegistrationAt || line.latest > point.lastRegistrationAt)) point.lastRegistrationAt = line.latest;
      }
    }
    const points = [...rows.values()]
      .filter(row => row.active || row.open !== null || row.total.trips > 0 || row.untimed.trips > 0 || row.outside.trips > 0)
      .sort((x,y) => Number(y.active) - Number(x.active) || namedFirst(x.name,y.name) || x.key.localeCompare(y.key));
    points.forEach((row, i) => { row.pointNo = i + 1; });
    return { dateFrom, dateTo, ...(dateRanges && { dateRanges }), points };
  });
}

// ---------------------------------------------------------------- reports

type StatRow = { key: string; label: string; sub?: string; trips: number; vehicles: number; totals: UnitShare[] };

/**
 * Rows of one grouping: most trips first, then the largest quantity in the
 * main unit, then by name. `group` is what makes a row — a name exactly as
 * written, or the normalised number of a vehicle; `label` is how it is shown.
 */
function groupStat(where: SQL, units: UnitTotal[], group: SQL | AnyPgColumn, label: SQL | AnyPgColumn, limit: number | null, sub?: SQL) {
  const shown = sql`max(${label})`;
  const fields = {
    key: sql<string | null>`${group}::text`,
    label: sql<string | null>`${shown}::text`,
    sub: sub ? sql<string | null>`${sub}::text` : sql<string | null>`null`,
    trips: TRIPS,
    vehicles: VEHICLES,
    ...unitAggregates(units),
  };
  const q = db.select(fields)
    .from(R)
    .where(where)
    .groupBy(group)
    .orderBy(MOST_TRIPS, ...(units[0] ? [desc(unitQty(units[0].unit))] : []), sql`${shown} asc nulls last`, sql`${group} asc nulls last`);
  const rows = selectedRows(fields, limit ? q.limit(limit) : q);
  return combine([rows], (values): StatRow[] => values.map((r) => {
    const label = typeof r["label"] === "string" && r["label"].trim() ? r["label"] : "—";
    const sub = typeof r["sub"] === "string" && r["sub"] ? r["sub"] : null;
    return {
      key: typeof r["key"] === "string" ? r["key"] : "—",
      label,
      ...(sub ? { sub } : {}),
      trips: Number(r["trips"] ?? 0),
      vehicles: Number(r["vehicles"] ?? 0),
      totals: unitLines(r, units),
    };
  }));
}

/**
 * Totals of periods that historical workbooks give without detail, with what
 * the operations of the same period add up to beside each. A total makes no
 * trips of its own, and is compared only with a quantity of its own unit.
 */
async function periodTotalsWithDetail(dateFrom: string, dateTo: string, dateRanges?: string) {
  const totals = await listPeriodTotalsOverlapping(dateFrom, dateTo, 200, "hauling", datePeriods(dateFrom, dateTo, dateRanges));
  // Historical totals can contain many distinct, overlapping ranges. Ask for
  // their per-unit detail in one bounded set-based query, not up to 200
  // separate pool requests. The ranges come from the existing period totals.
  type Range = { period_key: string; from_day: string; to_day: string };
  type Line = { unit: string | null; trips: number; quantity: number; withQuantity: number };
  const ranges = new Map<string, Range>();
  for (const t of totals) {
    if (!t.periodFrom || !t.periodTo) continue;
    const key = `${t.periodFrom}|${t.periodTo}`;
    ranges.set(key, { period_key: key, from_day: t.periodFrom, to_day: t.periodTo });
  }
  const detail = new Map<string, Line[]>();
  if (ranges.size) {
    const result = await db.execute<{
      period_key: string; unit: string | null; trips: number; quantity: number; with_quantity: number;
    }>(sql`
      select p.period_key, ${R.unitName} as unit, ${TRIPS} as trips,
        ${QTY} as quantity, count(${R.quantity})::int as with_quantity
      from jsonb_to_recordset(${JSON.stringify([...ranges.values()])}::jsonb)
        as p(period_key text, from_day date, to_day date)
      join ${R} on ${R.day} between p.from_day and p.to_day
      group by p.period_key, ${R.unitName}
    `);
    for (const row of result.rows) {
      let lines = detail.get(row.period_key);
      if (!lines) detail.set(row.period_key, (lines = []));
      lines.push({ unit: row.unit, trips: row.trips, quantity: row.quantity, withQuantity: row.with_quantity });
    }
  }
  return totals.map((t) => {
    const lines = t.periodFrom && t.periodTo ? detail.get(`${t.periodFrom}|${t.periodTo}`) ?? [] : [];
    const unit = t.unitText?.trim() || null;
    const own = unit === null ? undefined : lines.find((l) => l.unit === unit && l.withQuantity > 0);
    return { ...t, detailTrips: lines.reduce((n, l) => n + l.trips, 0), detailQuantity: own ? own.quantity : null };
  });
}

export async function overview(f: PeriodFilter) {
  const { dateFrom, dateTo, where } = await resolveReceiptFilter(f);
  const S = haulingShiftsTable;
  const V = haulingMatchReviewsTable;
  // Start the independent period details as soon as the filter is known.
  const [units, [tot], [status], periodTotals] = await Promise.all([
    unitTotals(where),
    db.select({
      trips: TRIPS,
      vehicles: VEHICLES,
      cardless: CARDLESS,
      unprinted: sql<number>`(count(*) filter (where ${R.printCount} = 0))::int`,
      missing: sql<number>`(count(*) filter (where ${R.missingSince} is not null))::int`,
    }).from(R).where(where),
    db.select({
      longOpen: sql<number>`(select count(*)::int from ${S} where ${S.status} = 'open'
        and ${S.missingSince} is null and ${S.startedAt} < ${new Date(Date.now() - 24 * 3600_000).toISOString()}::timestamptz)`,
      pending: sql<number>`count(*)::int`,
    }).from(V).where(inPeriods(dateFrom, dateTo, f.dateRanges, (from, to) => and(gte(V.day, from), lte(V.day, to))!)),
    // Historical details intentionally do not inherit point/material filters.
    periodTotalsWithDetail(dateFrom, dateTo, f.dateRanges),
  ]);
  // All groupings depend only on the unit order. The three top lists
  // together return at most 30 rows and occupy just one pool slot.
  const [dayRows, byType, byPoint, [topVehicles, topDrivers, topProjects]] = await Promise.all([
    db.select({ date: sql<string>`${LOCAL_DAY}`, trips: TRIPS, ...unitAggregates(units) } as never)
      .from(R).where(where).groupBy(R.day).orderBy(R.day),
    groupStat(where, units, R.transportTypeName, R.transportTypeName, null).run(),
    groupStat(where, units, R.pointName, R.pointName, null).run(),
    runSnapshot(combine([
      groupStat(where, units, VEHICLE_KEY, R.plateNumber, 10, sql`max(${R.driverName})`),
      groupStat(where, units, R.driverName, R.driverName, 10, sql`max(${R.plateNumber})`),
      groupStat(where, units, R.projectName, R.projectName, 10, sql`max(${R.transportTypeName})`),
    ], (vehicles, drivers, projects) => [vehicles, drivers, projects] as const)),
  ]);
  const days = dayRows as Array<Record<string, unknown>>;
  const trips = tot?.trips ?? 0;
  return {
    dateFrom,
    dateTo,
    trips,
    vehicles: tot?.vehicles ?? 0,
    totals: units,
    cardlessTrips: tot?.cardless ?? 0,
    cardlessShare: pct(tot?.cardless ?? 0, trips),
    unprintedReceipts: tot?.unprinted ?? 0,
    missingReceipts: tot?.missing ?? 0,
    longOpenShifts: status?.longOpen ?? 0,
    byTransportType: byType,
    byPoint,
    topVehicles,
    topDrivers,
    topProjects,
    byDay: days.map((d) => ({ date: String(d["date"]), trips: Number(d["trips"] ?? 0), totals: plain(unitLines(d, units)) })),
    pendingReviews: status?.pending ?? 0,
    periodTotals,
  };
}

export const REPORT_KINDS = ["transport_type", "project", "point", "shift", "operator", "hour", "weekday", "vehicle", "driver", "peredok", "history"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_TITLES: Record<ReportKind, string> = {
  transport_type: "Daşıma növü üzrə",
  project: "Layihə üzrə",
  point: "Məntəqə üzrə",
  shift: "Növbə (kassa) üzrə",
  operator: "Operator üzrə",
  hour: "Saat üzrə",
  weekday: "Həftə günü üzrə",
  vehicle: "Maşın üzrə",
  driver: "Sürücü üzrə",
  peredok: "Peredok üzrə",
  history: "Boşaltma tarixçəsi",
};

export type ColType = "text" | "int" | "qty" | "pct" | "datetime" | "date" | "time";
/**
 * `unit` is present on the columns that exist once per unit (quantity, share,
 * average); null there means «operations without a unit».
 */
export type ReportColumn = { key: string; label: string; type: ColType; unit?: string | null };
export type ReportTable = {
  kind: ReportKind;
  title: string;
  dateFrom: string;
  dateTo: string;
  /** The units of the period, the main one first. */
  units: Array<string | null>;
  columns: ReportColumn[];
  rows: Record<string, unknown>[];
  totals: Record<string, unknown>;
};

const WEEKDAYS = ["Bazar ertəsi", "Çərşənbə axşamı", "Çərşənbə", "Cümə axşamı", "Cümə", "Şənbə", "Bazar"];

/**
 * A dimension of a report. `hidden` — part of the grouping, never a column;
 * `optional` — a column only when some row has a value for it; `computed` —
 * worked out per group (shown, but not part of the grouping).
 */
type Dim = { key: string; label: string; type: ColType; expr: SQL; hidden?: boolean; optional?: boolean; computed?: boolean };

const STD_MEASURES: ReportColumn[] = [
  { key: "trips", label: "Boşaltma (səfər)", type: "int" },
  { key: "vehicles", label: "Maşın", type: "int" },
  { key: "quantity", label: "Miqdar", type: "qty" },
  { key: "share", label: "Pay", type: "pct" },
];
const AVG: ReportColumn = { key: "avg", label: "Orta / səfər", type: "qty" };

/** Measures that exist once per unit. */
const PER_UNIT = new Set(["quantity", "share", "avg"]);
/** Key of a per-unit value: the main unit keeps the plain key, the others get `_2`, `_3` … */
export const unitKey = (key: string, index: number): string => (index === 0 ? key : `${key}_${index + 1}`);

const HOUR = sql`extract(hour from ${LOCAL})::int`;

function dims(kind: ReportKind): { dims: Dim[]; measures: ReportColumn[]; order: "trips" | "key" } {
  switch (kind) {
    case "transport_type":
      return { dims: [{ key: "label", label: "Daşıma növü", type: "text", expr: sql`coalesce(${R.transportTypeName}, '—')` }], measures: STD_MEASURES, order: "trips" };
    case "project":
      return {
        dims: [
          { key: "label", label: "Layihə", type: "text", expr: sql`coalesce(${R.projectName}, '—')` },
          { key: "type", label: "Daşıma növü", type: "text", expr: sql`coalesce(${R.transportTypeName}, '—')` },
        ],
        measures: STD_MEASURES,
        order: "trips",
      };
    case "point":
      return { dims: [{ key: "label", label: "Məntəqə", type: "text", expr: sql`coalesce(${R.pointName}, '—')` }], measures: STD_MEASURES, order: "trips" };
    case "shift":
      return {
        dims: [
          { key: "shiftExtId", label: "", type: "text", expr: sql`coalesce(${R.shiftExtId}, '')`, hidden: true },
          // A shift only a workbook names is that label on that day; the two columns appear when the period has such shifts.
          { key: "shiftDay", label: "Tarix", type: "date", expr: sql`case when ${HISTORICAL_SHIFT} then ${LOCAL_DAY} end`, optional: true },
          { key: "shiftLabel", label: "Növbə", type: "text", expr: sql`case when ${R.shiftExtId} is null then ${R.shiftLabel} end`, optional: true },
          { key: "shiftNo", label: "Növbə №", type: "int", expr: sql`${R.shiftNo}` },
          { key: "point", label: "Məntəqə", type: "text", expr: sql`coalesce(${R.pointName}, '—')` },
          { key: "operator", label: "Operator", type: "text", expr: sql`coalesce(${R.operatorName}, '—')` },
        ],
        measures: [
          { key: "first", label: "İlk çek", type: "datetime" },
          { key: "last", label: "Son çek", type: "datetime" },
          ...STD_MEASURES,
        ],
        order: "key",
      };
    case "operator":
      return { dims: [{ key: "label", label: "Operator", type: "text", expr: sql`coalesce(${R.operatorName}, '—')` }], measures: STD_MEASURES, order: "trips" };
    case "hour":
      // An operation known by its day only has no hour: it is a row of its own, after the hours.
      return {
        dims: [
          { key: "hour", label: "Saat", type: "int", expr: HOUR, hidden: true },
          {
            key: "label",
            label: "Saat",
            type: "text",
            expr: sql`case when ${R.unloadedAt} is null then 'Saatı göstərilməyib' else lpad(${HOUR}::text, 2, '0') || ':00–' || lpad(((${HOUR} + 1) % 24)::text, 2, '0') || ':00' end`,
          },
        ],
        measures: STD_MEASURES,
        order: "key",
      };
    case "weekday":
      return { dims: [{ key: "dow", label: "", type: "int", expr: sql`extract(isodow from ${R.day})::int`, hidden: true }], measures: STD_MEASURES, order: "key" };
    case "vehicle":
      return {
        dims: [
          { key: "plateKey", label: "", type: "text", expr: sql`coalesce(${VEHICLE_KEY}, '')`, hidden: true },
          { key: "label", label: "Maşın", type: "text", expr: sql`coalesce(max(${R.plateNumber}), '—')`, computed: true },
        ],
        measures: [{ key: "drivers", label: "Sürücü", type: "text" }, ...STD_MEASURES.filter((m) => m.key !== "vehicles"), AVG],
        order: "trips",
      };
    case "driver":
      return {
        dims: [{ key: "label", label: "Sürücü", type: "text", expr: sql`coalesce(${R.driverName}, '—')` }],
        measures: [{ key: "plates", label: "Maşın", type: "text" }, ...STD_MEASURES.filter((m) => m.key !== "vehicles"), AVG],
        order: "trips",
      };
    case "peredok":
      return {
        dims: [{ key: "label", label: "Peredok", type: "text", expr: sql`coalesce(${R.peredokName}, '—')` }],
        measures: [...STD_MEASURES, AVG],
        order: "trips",
      };
    case "history":
      return {
        dims: [{ key: "date", label: "Tarix", type: "date", expr: LOCAL_DAY }],
        measures: [...STD_MEASURES.slice(0, 3), { key: "cardless", label: "Kartsız", type: "int" }, ...STD_MEASURES.slice(3)],
        order: "key",
      };
  }
}

export async function report(kind: ReportKind, f: PeriodFilter, options: { leadership?: boolean } = {}): Promise<ReportTable> {
  if (!REPORT_KINDS.includes(kind)) throw new HaulingError(400, "Naməlum hesabat növü");
  const { dateFrom, dateTo, where } = await resolveReceiptFilter(f, {}, { leadershipMaterials: options.leadership === true });
  const spec = dims(kind);
  const [units, [tot]] = await Promise.all([
    unitTotals(where),
    db.select({ vehicles: VEHICLES }).from(R).where(where),
  ]);
  const select: Record<string, SQL> = {};
  for (const d of spec.dims) select[d.key] = sql`${d.expr}`;
  select["trips"] = TRIPS;
  select["vehicles"] = VEHICLES;
  Object.assign(select, unitAggregates(units));
  if (kind === "history") select["cardless"] = CARDLESS;
  if (kind === "shift") {
    select["first"] = sql`min(${R.unloadedAt})`.mapWith(R.unloadedAt);
    select["last"] = sql`max(${R.unloadedAt})`.mapWith(R.unloadedAt);
  }
  if (kind === "vehicle") select["drivers"] = sql`string_agg(distinct ${R.driverName}, ', ')`;
  if (kind === "driver") select["plates"] = sql`string_agg(distinct ${R.plateNumber}, ', ')`;

  const groupExprs = spec.dims.filter((d) => !d.computed).map((d) => d.expr);
  const byKey = spec.dims.map((d) => asc(d.expr));
  const orderBy = spec.order === "trips" ? [MOST_TRIPS, ...(units[0] ? [desc(unitQty(units[0].unit))] : []), ...byKey] : byKey;
  const raw = (await db.select(select as never).from(R).where(where).groupBy(...groupExprs).orderBy(...orderBy)) as Record<string, unknown>[];

  const hasAvg = spec.measures.some((m) => m.key === "avg");
  const rows = raw.map((r) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(r)) if (!/^[qn]\d+$/.test(key)) out[key] = value;
    out["trips"] = Number(r["trips"] ?? 0);
    out["vehicles"] = Number(r["vehicles"] ?? 0);
    units.forEach((u, i) => {
      const quantity = Number(r[`q${i}`] ?? 0);
      const trips = Number(r[`n${i}`] ?? 0);
      out[unitKey("quantity", i)] = quantity;
      out[unitKey("share", i)] = pct(quantity, u.quantity);
      if (hasAvg) out[unitKey("avg", i)] = trips ? round2(quantity / trips) : 0;
    });
    if (kind === "weekday") out["label"] = WEEKDAYS[Number(r["dow"]) - 1] ?? "—";
    // The compare key groups two spellings of one plate; it is not a value of the row.
    if (kind === "vehicle") delete out["plateKey"];
    if (kind === "history") out["cardless"] = Number(r["cardless"] ?? 0);
    return out;
  });
  const totals: Record<string, unknown> = { trips: units.reduce((n, u) => n + u.trips, 0), vehicles: tot?.vehicles ?? 0 };
  // With no operation in the period there is no unit either: the plain columns stay, at zero.
  const shown: UnitTotal[] = units.length ? units : [{ unit: null, quantity: 0, trips: 0 }];
  shown.forEach((u, i) => {
    totals[unitKey("quantity", i)] = u.quantity;
    totals[unitKey("share", i)] = u.quantity > 0 ? 100 : 0;
    if (hasAvg) totals[unitKey("avg", i)] = u.trips ? round2(u.quantity / u.trips) : 0;
  });
  if (kind === "history") totals["cardless"] = rows.reduce((a, r) => a + Number(r["cardless"] ?? 0), 0);

  const measures = spec.measures.flatMap((m): ReportColumn[] => (PER_UNIT.has(m.key) ? shown.map((u, i) => ({ ...m, key: unitKey(m.key, i), unit: u.unit })) : [m]));
  const has = (key: string): boolean => rows.some((r) => r[key] !== null && r[key] !== undefined && r[key] !== "");
  const columns: ReportColumn[] = [
    ...(kind === "weekday" ? [{ key: "label", label: "Həftə günü", type: "text" as const }] : []),
    ...spec.dims.filter((d) => !d.hidden && (!d.optional || has(d.key))).map(({ key, label, type }) => ({ key, label, type })),
    ...measures,
  ];
  const reportColumns = options.leadership ? columns.map(c => c.key === "trips" ? { ...c, label: "Reys sayı" } : c) : columns;
  return { kind, title: REPORT_TITLES[kind], dateFrom, dateTo, units: units.map((u) => u.unit), columns: reportColumns, rows, totals };
}
