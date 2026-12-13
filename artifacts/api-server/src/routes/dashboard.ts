import { sharedRead } from "../lib/shared-read";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { db, recordsTable, recordLinesTable, correctionRequestsTable } from "@workspace/db";
import {
  GetDashboardSummaryQueryParams,
  GetDashboardSummaryResponse,
  GetShiftSummaryResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { onSiteCondition, effectiveAt, serializeRecords } from "../lib/records";
import { listPeriodTotalsOverlapping } from "../lib/imports";
import { OPERATION_TYPE_LABELS } from "../lib/meta";
import { bakuDayStart, bakuDayEnd, addDays, shiftWindow, dateProblem } from "../lib/time";
import { exitsByDay, figuresBetween, madeInPanel, notCancelled, periodOf } from "../lib/record-measures";

const router: IRouter = Router();

const weightExpr = sql<number>`coalesce(${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0)`;

async function groupStat(
  column: typeof recordsTable.senderCompanyName | typeof recordsTable.projectName,
  start: Date,
  end: Date,
  limit = 8,
) {
  const rows = await db
    .select({
      key: column,
      count: sql<number>`count(*)::int`,
      netKg: sql<number>`coalesce(sum(${weightExpr}), 0)::float`,
    })
    .from(recordsTable)
    .where(and(notCancelled, gte(effectiveAt, start), lt(effectiveAt, end), sql`${column} is not null`))
    .groupBy(column)
    .orderBy(desc(sql`count(*)`), desc(sql`sum(${weightExpr})`))
    .limit(limit);
  return rows.map((r) => ({ key: r.key ?? "", label: r.key ?? "—", count: r.count, netKg: r.netKg }));
}

router.get("/dashboard/summary", requirePermission("dashboard.full"), async (req, res): Promise<void> => {
  const q = GetDashboardSummaryQueryParams.safeParse(req.query);
  const dateError = q.success ? dateProblem(q.data) : null;
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const { dateFrom, dateTo } = periodOf(q.success ? q.data : {}, new Date());
  res.json(await sharedRead(["dashboard", req.user!.role, dateFrom, dateTo], () => fullSummary(dateFrom, dateTo)));
});

async function fullSummary(dateFrom: string, dateTo: string) {
  const start = bakuDayStart(dateFrom);
  const end = bakuDayEnd(dateTo);
  // A historical record is placed by the date its source gives, so a past period counts it.
  const inDay = and(notCancelled, gte(effectiveAt, start), lt(effectiveAt, end));

  const weekStartStr = addDays(dateTo, -6);
  const weekStart = bakuDayStart(weekStartStr);

  // At most four queries in each wave (including the three inside
  // serializeRecords). Do not start all
  // dashboard reads together: the pool is also shared by other departments.
  // Independent counts share one SQL round trip, without changing predicates.
  const [counts, onSiteRows, recentRows, periodTotals] = await Promise.all([
    db.execute<{ on_site: number; pending: number }>(sql`
      select
        (select count(*)::int from ${recordsTable} where ${onSiteCondition}) as on_site,
        (select count(*)::int from ${correctionRequestsTable}
          where ${eq(correctionRequestsTable.status, "pending")}) as pending
    `),
    db.select().from(recordsTable).where(onSiteCondition)
      .orderBy(asc(sql`coalesce(${recordsTable.entryAt}, ${recordsTable.createdAt})`)).limit(12),
    db.select().from(recordsTable).where(lt(effectiveAt, end))
      .orderBy(desc(effectiveAt), desc(recordsTable.id)).limit(10),
    listPeriodTotalsOverlapping(dateFrom, dateTo),
  ]);

  // Preserve the shared period formulas and existing grouping/limit rules.
  const [totals, byCompany, byProject] = await Promise.all([
    figuresBetween(start, end),
    groupStat(recordsTable.senderCompanyName, start, end),
    groupStat(recordsTable.projectName, start, end),
  ]);

  // Placed records and exits use different time predicates, intentionally.
  const [typeRows, dayRows, dayExits, materialRows] = await Promise.all([
    db
      .select({
        key: recordsTable.operationType,
        count: sql<number>`count(*)::int`,
        netKg: sql<number>`coalesce(sum(${weightExpr}), 0)::float`,
      })
      .from(recordsTable)
      .where(inDay)
      .groupBy(recordsTable.operationType)
      .orderBy(desc(sql`count(*)`)),
    db
      .select({
        day: sql<string>`to_char((${effectiveAt}) at time zone 'Asia/Baku', 'YYYY-MM-DD')`,
        records: sql<number>`count(*)::int`,
        // The same count as the period's «giriş» card: records whose entry time falls on the day
        // (a record with an entry time is placed on that day). A historical row names no direction.
        entries: sql<number>`count(*) filter (where ${recordsTable.entryAt} is not null)::int`,
        netKg: sql<number>`coalesce(sum(${weightExpr}), 0)::float`,
      })
      .from(recordsTable)
      .where(and(notCancelled, gte(effectiveAt, weekStart), lt(effectiveAt, end)))
      .groupBy(sql`1`),
    exitsByDay(weekStart, end),
    db
      .select({
        key: recordLinesTable.productName,
        count: sql<number>`count(*)::int`,
        netKg: sql<number>`coalesce(sum(coalesce(${recordLinesTable.documentWeightKg}, ${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0)), 0)::float`,
      })
      .from(recordLinesTable)
      .innerJoin(recordsTable, eq(recordLinesTable.recordId, recordsTable.id))
      .where(and(inDay, ne(recordsTable.direction, "out")))
      .groupBy(recordLinesTable.productName)
      .orderBy(desc(sql`sum(coalesce(${recordLinesTable.documentWeightKg}, ${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0))`), desc(sql`count(*)`))
      .limit(1),
  ]);

  // Enrich the independent lists together, including any overlapping row.
  const [enriched, pmRows] = await Promise.all([
    serializeRecords([...onSiteRows, ...recentRows]),
    db
      .select({
        projectName: recordsTable.projectName,
        productName: recordLinesTable.productName,
        count: sql<number>`count(*)::int`,
        netKg: sql<number>`coalesce(sum(coalesce(${recordLinesTable.documentWeightKg}, ${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0)), 0)::float`,
      })
      .from(recordLinesTable)
      .innerJoin(recordsTable, eq(recordLinesTable.recordId, recordsTable.id))
      .where(and(inDay, sql`${recordsTable.projectName} is not null`))
      .groupBy(recordsTable.projectName, recordLinesTable.productName)
      .orderBy(desc(sql`sum(coalesce(${recordLinesTable.documentWeightKg}, ${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0))`), desc(sql`count(*)`))
      .limit(1),
  ]);

  const onSiteVehicles = enriched.slice(0, onSiteRows.length);
  const recentRecords = enriched.slice(onSiteRows.length);
  const byType = typeRows.map((r) => ({ key: r.key, label: OPERATION_TYPE_LABELS[r.key], count: r.count, netKg: r.netKg }));
  const dayMap = new Map(dayRows.map((r) => [r.day, r]));
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(weekStartStr, i);
    const r = dayMap.get(d);
    return { date: d, records: r?.records ?? 0, entries: r?.entries ?? 0, exits: dayExits.get(d) ?? 0, netKg: r?.netKg ?? 0 };
  });
  const topMaterial = materialRows[0]
    ? { key: materialRows[0].key, label: materialRows[0].key, count: materialRows[0].count, netKg: materialRows[0].netKg }
    : null;
  const topProjectMaterial = pmRows[0]
    ? { projectName: pmRows[0].projectName ?? "—", productName: pmRows[0].productName, netKg: pmRows[0].netKg, count: pmRows[0].count }
    : null;

  return GetDashboardSummaryResponse.parse({
      date: dateTo,
      dateFrom,
      dateTo,
      recordsToday: totals.records,
      entriesToday: totals.entries,
      exitsToday: totals.exits,
      scaleNetKgToday: totals.scaleKg,
      documentNetKgToday: totals.documentKg,
      historicalKgToday: totals.historicalKg,
      historicalRecordsToday: totals.historicalRecords,
      vehiclesOnSite: counts.rows[0]?.on_site ?? 0,
      pendingCorrectionRequests: counts.rows[0]?.pending ?? 0,
      onSiteVehicles,
      recentRecords,
      byCompany,
      byProject,
      byType,
      last7Days,
      topMaterial,
      topProjectMaterial,
      mostActiveCompany: byCompany[0] ?? null,
      mostActiveProject: byProject[0] ?? null,
      periodTotals,
    });
}

router.get("/dashboard/shift", requirePermission("dashboard.shift", "dashboard.full"), async (req, res): Promise<void> => {
  const user = req.user!;
  const q = GetDashboardSummaryQueryParams.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: "Tarix düzgün deyil." }); return; }
  const problem = dateProblem(q.data);
  if (problem) { res.status(400).json({ error: problem }); return; }
  const now = new Date();
  const selected = q.data.date || q.data.dateFrom || q.data.dateTo ? periodOf(q.data, now) : null;
  const shift = shiftWindow(now);
  // Without dates, preserve the original 08–20 / 20–08 shift endpoint.
  // Explicit period selections refer to Baku calendar days.
  const start = selected ? bakuDayStart(selected.dateFrom) : shift.start;
  const end = selected ? bakuDayEnd(selected.dateTo) : shift.end;
  const label = selected ? `${selected.dateFrom} — ${selected.dateTo}` : shift.label;
  // Only what the person made in the panel; no imported or other-user records.
  const own = and(eq(recordsTable.createdById, user.id), madeInPanel);
  const mine = and(own, gte(recordsTable.createdAt, start), lt(recordsTable.createdAt, end));
  // Independent reads under the existing authenticated operator scope.
  const [[t], [open], recent] = await Promise.all([
    db.select({
      recordsCount: sql<number>`count(*)::int`,
      entries: sql<number>`count(*) filter (where ${recordsTable.direction} <> 'out')::int`,
      exits: sql<number>`count(*) filter (where ${recordsTable.exitAt} is not null)::int`,
      netKg: sql<number>`coalesce(sum(${weightExpr}) filter (where ${recordsTable.status} <> 'cancelled'), 0)::float`,
    }).from(recordsTable).where(mine),
    db.select({ n: sql<number>`count(*)::int` })
      .from(recordsTable)
      .where(and(eq(recordsTable.createdById, user.id), onSiteCondition)),
    db.select()
      .from(recordsTable)
      .where(selected ? mine : own)
      .orderBy(desc(recordsTable.createdAt), desc(recordsTable.id))
      .limit(10),
  ]);
  res.json(
    GetShiftSummaryResponse.parse({
      shiftLabel: label,
      shiftStart: start,
      shiftEnd: end,
      recordsCount: t?.recordsCount ?? 0,
      entries: t?.entries ?? 0,
      exits: t?.exits ?? 0,
      netKg: t?.netKg ?? 0,
      openTrips: open?.n ?? 0,
      recentRecords: await serializeRecords(recent),
    }),
  );
});

export default router;
