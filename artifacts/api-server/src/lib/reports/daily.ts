/**
 * The daily digest («Gündəlik icmal») and the wall screen («TV ekranı»).
 *
 * The digest is about one operational day: from 08:00 of the chosen day to
 * 08:00 of the next, in two shifts — 08:00–20:00 and 20:00–08:00. 07:59 is
 * still the night shift of the day before.
 *
 *  - A weighbridge record is put into a shift by the moment it is placed by
 *    (entry, else exit). A row that carries a day and no time — some rows of
 *    the historical Excel — belongs to no shift: it is shown apart, on the
 *    calendar day it carries. So every record is in the digest of exactly one
 *    day, and the digest's total is the two shifts plus those rows.
 *  - A hauling operation goes the same way by the time of its unloading; an
 *    operation known by its day only is shown apart.
 *  - Everything else is counted as everywhere: cancelled records outside the
 *    figures, the three kinds of weight in three figures, a quantity only
 *    within its unit, a name as it is written.
 *
 * The wall screen shows calendar days — today and the six before it — the
 * same figures the two dashboards give for those days.
 *
 * Each department's block is built only for a caller who may enter that
 * department. Both functions take the moment that counts as now, and nothing
 * here writes.
 */
import { and, asc, eq, gte, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { db, recordsTable, correctionRequestsTable, haulingOperationsTable, OPERATION_TYPES, type OperationType, type User } from "@workspace/db";
import { RECORD_MEASURES, bucketFigures, exitedBetween, figuresBetween, lastSevenDays } from "../record-measures";
import { writtenName } from "../record-filters";
import { onSiteCondition, recordScope } from "../records";
import { OPERATION_TYPE_LABELS } from "../meta";
import { operationTotals, unitTotalsBy, type UnitTotal, type UnitTotalGroup } from "../hauling/queries";
import { bakuDateString, bakuDayEnd, bakuDayStart, isValidDateString } from "../time";

const T = recordsTable;
const R = haulingOperationsTable;
const M = RECORD_MEASURES;
const HOUR = 3_600_000;

export type ShiftKey = "day" | "night" | "untimed";
export const SHIFT_LABELS: Record<ShiftKey, string> = {
  day: "Gündüz növbəsi 08:00–20:00",
  night: "Gecə növbəsi 20:00–08:00",
  untimed: "Vaxtı göstərilməyən",
};
const NOT_GIVEN = "Göstərilməyib";

/** Which departments' figures the caller may see. */
export type DigestAccess = { scale: boolean; hauling: boolean };

/** The operational day a moment belongs to — the Baku day whose 08:00 opened it. */
export function operationalDayOf(moment: Date): string {
  return bakuDateString(new Date(moment.getTime() - 8 * HOUR));
}

type Window = {
  /** The calendar day the operational day starts on. */
  date: string;
  calendarStart: Date;
  calendarEnd: Date;
  /** 08:00, 20:00 and 08:00 of the next day. */
  dayStart: Date;
  nightStart: Date;
  end: Date;
};

export function operationalWindow(date: string): Window {
  const midnight = bakuDayStart(date).getTime();
  const at = (hour: number): Date => new Date(midnight + hour * HOUR);
  return { date, calendarStart: at(0), calendarEnd: at(24), dayStart: at(8), nightStart: at(20), end: at(32) };
}

// ---------------------------------------------------------------- weighbridge

/** The moment a record is placed by, when it carries one. A row known by its day only has none. */
const timedAt = sql`coalesce(${T.entryAt}, ${T.exitAt}, case when ${T.operationDate} is null then ${T.createdAt} end)`;

/** The part of the operational day a record belongs to; nothing — the record is not of that day. */
function recordShift(w: Window): SQL<ShiftKey | null> {
  return sql<ShiftKey | null>`case
    when ${timedAt} >= ${w.dayStart} and ${timedAt} < ${w.nightStart} then 'day'
    when ${timedAt} >= ${w.nightStart} and ${timedAt} < ${w.end} then 'night'
    when ${T.entryAt} is null and ${T.exitAt} is null and ${T.operationDate} >= ${w.calendarStart} and ${T.operationDate} < ${w.calendarEnd} then 'untimed'
  end`;
}

const FIGURES = { records: M.records, entries: M.entries, scaleKg: M.scaleKg, documentKg: M.documentKg, historicalKg: M.historicalKg, cancelled: M.cancelled };
type Figures = { records: number; entries: number; scaleKg: number; documentKg: number; historicalKg: number; cancelled: number };
const NOTHING: Figures = { records: 0, entries: 0, scaleKg: 0, documentKg: 0, historicalKg: 0, cancelled: 0 };

async function onSiteNow(scope: SQL | undefined) {
  const where = and(onSiteCondition, scope);
  // the ones that have waited longest
  const [[count], first] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(T).where(where),
    db.select({ recordId: T.id, plateNumber: T.plateNumber, entryAt: T.entryAt, senderCompanyName: T.senderCompanyName })
      .from(T).where(where)
      .orderBy(asc(sql`coalesce(${T.entryAt}, ${T.createdAt})`), asc(T.id)).limit(12),
  ]);
  return { vehiclesOnSite: count?.n ?? 0, onSiteVehicles: first };
}

async function scaleDigest(w: Window, user: Pick<User, "role">) {
  const scope = recordScope(user);
  const shift = recordShift(w);
  const ofTheDay = and(sql`(${shift}) is not null`, scope);

  // the total is asked of the database as well: kilograms are not added up a second time here
  const [perShift, [whole], [exits]] = await Promise.all([
    db.select({ shift, ...FIGURES }).from(T).where(ofTheDay).groupBy(sql`1`),
    db.select(FIGURES).from(T).where(ofTheDay),
    db.select({
      day: sql<number>`(count(*) filter (where ${T.exitAt} < ${w.nightStart}))::int`,
      night: sql<number>`(count(*) filter (where ${T.exitAt} >= ${w.nightStart}))::int`,
    }).from(T).where(and(exitedBetween(w.dayStart, w.end), scope)),
  ]);
  const exitsOf: Record<ShiftKey, number> = { day: exits?.day ?? 0, night: exits?.night ?? 0, untimed: 0 };

  const figuresOf = new Map(perShift.map((s) => [s.shift, s]));
  const shifts = (["day", "night", "untimed"] as const)
    // the two shifts always; the rows without a time only when the day has some
    .filter((key) => key !== "untimed" || figuresOf.has(key))
    .map((key) => {
      const { shift: _shift, ...figures } = figuresOf.get(key) ?? { shift: key, ...NOTHING };
      return { key, label: SHIFT_LABELS[key], ...figures, exits: exitsOf[key] };
    });

  const perType = await db
    .select({ shift, type: T.operationType, records: M.records })
    .from(T)
    .where(ofTheDay)
    .groupBy(sql`1`, T.operationType);
  const types = new Map<OperationType, Record<ShiftKey, number>>();
  for (const row of perType) {
    if (row.shift === null || row.records === 0) continue;
    const counts = types.get(row.type) ?? { day: 0, night: 0, untimed: 0 };
    counts[row.shift] += row.records;
    types.set(row.type, counts);
  }
  const byType = [...types]
    .map(([key, counts]) => ({ key, label: OPERATION_TYPE_LABELS[key], ...counts, total: counts.day + counts.night + counts.untimed }))
    .sort((a, b) => b.total - a.total || OPERATION_TYPES.indexOf(a.key) - OPERATION_TYPES.indexOf(b.key));

  const [pending] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(correctionRequestsTable)
    .where(eq(correctionRequestsTable.status, "pending"));

  return {
    shifts,
    total: { ...NOTHING, ...whole, exits: exitsOf.day + exitsOf.night },
    byType,
    ...(await onSiteNow(scope)),
    pendingCorrectionRequests: pending?.n ?? 0,
  };
}

// ---------------------------------------------------------------- hauling

function operationShift(w: Window): SQL<ShiftKey | null> {
  return sql<ShiftKey | null>`case
    when ${R.unloadedAt} >= ${w.dayStart} and ${R.unloadedAt} < ${w.nightStart} then 'day'
    when ${R.unloadedAt} >= ${w.nightStart} and ${R.unloadedAt} < ${w.end} then 'night'
    when ${R.unloadedAt} is null and ${R.day} = ${w.date} then 'untimed'
  end`;
}

type NamedTotals = { label: string; trips: number; totals: UnitTotal[] };

/** Groups by a name: the busiest first, the operations that give no name last. */
function named(groups: UnitTotalGroup[]): NamedTotals[] {
  const row = (g: UnitTotalGroup): NamedTotals => ({ label: g.key ?? NOT_GIVEN, trips: g.trips, totals: g.totals });
  return [...groups.filter((g) => g.key !== null), ...groups.filter((g) => g.key === null)].map(row);
}

async function haulingDigest(w: Window, calendarDay = false) {
  const ofTheDay = calendarDay ? eq(R.day, w.date) : or(and(gte(R.unloadedAt, w.dayStart), lt(R.unloadedAt, w.end)), and(isNull(R.unloadedAt), eq(R.day, w.date)))!;
  const [whole, shiftGroups] = await Promise.all([
    operationTotals(ofTheDay),
    calendarDay ? Promise.resolve([] as UnitTotalGroup[]) : unitTotalsBy(ofTheDay, operationShift(w)),
  ]);
  const perShift = new Map(shiftGroups.map((g) => [g.key, g]));
  const shifts = (["day", "night", "untimed"] as const)
    .filter((key) => !calendarDay && (key !== "untimed" || perShift.has(key)))
    .map((key) => ({ key, label: SHIFT_LABELS[key], trips: perShift.get(key)?.trips ?? 0, totals: perShift.get(key)?.totals ?? [] }));
  const [byPoint, byProject, byContractor] = await Promise.all([
    unitTotalsBy(ofTheDay, writtenName(R.pointName)),
    unitTotalsBy(ofTheDay, writtenName(R.projectName)),
    unitTotalsBy(ofTheDay, writtenName(R.contractorName)),
  ]);
  return {
    shifts,
    trips: whole.trips,
    vehicles: whole.vehicles,
    totals: whole.totals,
    // a name as the operation writes it: two spellings are two rows
    byPoint: named(byPoint),
    byProject: named(byProject),
    byContractor: named(byContractor),
  };
}

// ---------------------------------------------------------------- the digest

/**
 * The digest of the operational day that starts on `date`; without a date —
 * of the one that is running at `now`.
 */
export async function dailyDigest(date: string | undefined, user: Pick<User, "role">, access: DigestAccess, now: Date, haulingOnly = false) {
  const currentDate = haulingOnly ? bakuDateString(now) : operationalDayOf(now);
  const w = operationalWindow(isValidDateString(date) ? date : currentDate);
  return {
    date: w.date,
    currentDate,
    scale: access.scale && !haulingOnly ? await scaleDigest(w, user) : null,
    hauling: access.hauling ? await haulingDigest(w, haulingOnly) : null,
  };
}

// ---------------------------------------------------------------- the wall screen

async function scaleBoard(date: string, days: string[], user: Pick<User, "role">) {
  const scope = recordScope(user);
  const conds = scope ? [scope] : [];
  const today = await figuresBetween(bakuDayStart(date), bakuDayEnd(date), conds);
  const perDay = await bucketFigures(days[0]!, date, conds, "day");
  const [onSite] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(T)
    .where(and(onSiteCondition, scope));
  return {
    records: today.records,
    entries: today.entries,
    exits: today.exits,
    scaleKg: today.scaleKg,
    documentKg: today.documentKg,
    historicalKg: today.historicalKg,
    vehiclesOnSite: onSite?.n ?? 0,
    last7Days: days.map((day) => {
      const d = perDay.get(day);
      return {
        date: day,
        records: d?.records ?? 0,
        entries: d?.entries ?? 0,
        exits: d?.exits ?? 0,
        scaleKg: d?.scaleKg ?? 0,
        documentKg: d?.documentKg ?? 0,
        historicalKg: d?.historicalKg ?? 0,
      };
    }),
  };
}

async function haulingBoard(date: string, days: string[]) {
  const today = await operationTotals(eq(R.day, date));
  const perDay = new Map((await unitTotalsBy(and(gte(R.day, days[0]!), lte(R.day, date)), R.day)).map((g) => [g.key, g]));
  return {
    trips: today.trips,
    vehicles: today.vehicles,
    totals: today.totals,
    last7Days: days.map((day) => ({ date: day, trips: perDay.get(day)?.trips ?? 0, totals: perDay.get(day)?.totals ?? [] })),
  };
}

/** Today and the six days before it, for each department the caller may enter. */
export async function tvBoard(user: Pick<User, "role">, access: DigestAccess, now: Date) {
  const date = bakuDateString(now);
  const days = lastSevenDays(date);
  return {
    date,
    scale: access.scale ? await scaleBoard(date, days, user) : null,
    hauling: access.hauling ? await haulingBoard(date, days) : null,
  };
}
