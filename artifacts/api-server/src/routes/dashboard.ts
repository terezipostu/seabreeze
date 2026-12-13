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
import { onSiteCondition, effectiveAt, recordPage } from "../lib/records";
import { listPeriodTotalsOverlapping } from "../lib/imports";
import { OPERATION_TYPE_LABELS } from "../lib/meta";
import { bakuDayStart, bakuDayEnd, addDays, shiftWindow, dateProblem } from "../lib/time";
import { exitsByDay, figuresBetween, madeInPanel, notCancelled, periodOf } from "../lib/record-measures";

const router: IRouter = Router();

const weightExpr = sql<number>`coalesce(${recordsTable.netKg}, ${recordsTable.documentWeightKg}, 0)`;

type Rank = { key: string; count: number; netKg: number };
type Rankings = {
  companies: Rank[];
  projects: Rank[];
  types: (Rank & { key: keyof typeof OPERATION_TYPE_LABELS })[];
  materials: Rank[];
  pairs: { projectName: string; productName: string; count: number; netKg: number }[];
};

/** Five small rankings in one round trip. Keep the original ordering, limits,
 * document-weight precedence and the different filters of the material lists. */
async function rankings(start: Date, end: Date) {
  const r = recordsTable;
  const l = recordLinesTable;
  const inDay = and(notCancelled, gte(effectiveAt, start), lt(effectiveAt, end));
  const top = (key: typeof r.senderCompanyName | typeof r.projectName | typeof r.operationType, byType = false) => sql`
    (select coalesce(json_agg(g), '[]'::json) from (
      select ${key} as key, count(*)::int as count, coalesce(sum(${weightExpr}), 0)::float as "netKg"
      from ${r} where ${inDay} ${byType ? sql`` : sql`and ${key} is not null`}
      group by ${key} order by count(*) desc ${byType ? sql`` : sql`, sum(${weightExpr}) desc limit 8`}
    ) g)`;
  const kg = sql`sum(coalesce(${l.documentWeightKg}, ${r.netKg}, ${r.documentWeightKg}, 0))`;
  const joined = sql`from ${l} inner join ${r} on ${l.recordId} = ${r.id} where ${inDay}`;
  const { rows } = await db.execute<Rankings>(sql`
    select ${top(r.senderCompanyName)} as companies,
           ${top(r.projectName)} as projects,
           ${top(r.operationType, true)} as types,
           (select coalesce(json_agg(g), '[]'::json) from (
             select ${l.productName} as key, count(*)::int as count, coalesce(${kg}, 0)::float as "netKg"
             ${joined} and ${ne(r.direction, "out")}
             group by ${l.productName} order by ${kg} desc, count(*) desc limit 1
           ) g) as materials,
           (select coalesce(json_agg(g), '[]'::json) from (
             select ${r.projectName} as "projectName", ${l.productName} as "productName",
                    count(*)::int as count, coalesce(${kg}, 0)::float as "netKg"
             ${joined} and ${r.projectName} is not null
             group by ${r.projectName}, ${l.productName} order by ${kg} desc, count(*) desc limit 1
           ) g) as pairs
  `);
  return rows[0]!;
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
  const weekStartStr = addDays(dateTo, -6);
  const weekStart = bakuDayStart(weekStartStr);

  // Two waves of four statements at most, keeping pool capacity for other departments.
  const [counts, onSiteVehicles, recentRecords, periodTotals] = await Promise.all([
    db.execute<{ on_site: number; pending: number }>(sql`
      select
        (select count(*)::int from ${recordsTable} where ${onSiteCondition}) as on_site,
        (select count(*)::int from ${correctionRequestsTable}
          where ${eq(correctionRequestsTable.status, "pending")}) as pending
    `),
    recordPage(onSiteCondition, [asc(sql`coalesce(${recordsTable.entryAt}, ${recordsTable.createdAt})`)], 12),
    recordPage(lt(effectiveAt, end), [desc(effectiveAt), desc(recordsTable.id)], 10),
    listPeriodTotalsOverlapping(dateFrom, dateTo),
  ]);

  const [totals, ranked, dayRows, dayExits] = await Promise.all([
    figuresBetween(start, end),
    rankings(start, end),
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
  ]);
  const label = (r: Rank) => ({ ...r, label: r.key });
  const byCompany = ranked.companies.map(label);
  const byProject = ranked.projects.map(label);
  const { types: typeRows, materials: materialRows, pairs: pmRows } = ranked;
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
    recordPage(selected ? mine : own, [desc(recordsTable.createdAt), desc(recordsTable.id)], 10),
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
      recentRecords: recent,
    }),
  );
});

export default router;
