import { constructionRole, constructionSummary } from "../lib/construction-dashboard";
import { materialShares, sources, ticketKg as weightExpr } from "../lib/record-weights";
import { readSummary } from "../lib/shared-read";
import { Router, type IRouter } from "express";
import { and, asc, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import { db, recordsTable, correctionRequestsTable } from "@workspace/db";
import {
  GetDashboardSummaryQueryParams,
  GetDashboardSummaryResponse,
  GetShiftSummaryResponse,
} from "@workspace/api-zod";
import { can, requirePermission } from "../lib/auth";
import type { Permission } from "../lib/permissions";
import { pendingCorrectionsQuery } from "../lib/corrections";
import { pendingDevicesQuery } from "../lib/devices";
import { pendingBotRequestsQuery } from "../lib/bot-records";
import { pendingCargoQuery } from "../lib/cargo";
import { onSiteCondition, effectiveAt, recordPageQuery } from "../lib/records";
import { overlappingQuery } from "../lib/imports/sessions";
import { combine, rawRows, runDashboard, selectedRows } from "../lib/summary-query";
import { OPERATION_TYPE_LABELS } from "../lib/meta";
import { bakuDayStart, bakuDayEnd, addDays, shiftWindow, dateProblem } from "../lib/time";
import { exitedBetween, figuresQuery, madeInPanel, notCancelled, periodOf, placedBetween, type RecordFigures } from "../lib/record-measures";

const router: IRouter = Router();

type Rank = { key: string; count: number; netKg: number };
type SummaryStats = {
  figures: RecordFigures;
  on_site: number;
  pending: number;
  days: { day: string; records: number; entries: number; netKg: number }[];
  exits: { day: string; exits: number }[];
  companies: Rank[];
  projects: Rank[];
  types: (Rank & { key: keyof typeof OPERATION_TYPE_LABELS })[];
  materials: Rank[];
  pairs: { projectName: string; productName: string; count: number; netKg: number }[];
};

/** The cards, seven fixed calendar days and rankings share one snapshot.
 * Exits use their own time, even if the vehicle entered before the window. */
function summaryStats(start: Date, end: Date, weekStart: Date, panel = false) {
  const r = recordsTable;
  const inDay = and(notCancelled, placedBetween(start, end));
  const fullTop = (key: typeof r.senderCompanyName | typeof r.projectName | typeof r.operationType, byType = false) => sql`
    (select coalesce(json_agg(g), '[]'::json) from (
      select ${key} as key, count(*)::int as count, coalesce(sum(${weightExpr}), 0)::float as "netKg"
      from ${r} where ${inDay} ${byType ? sql`` : sql`and ${key} is not null`}
      group by ${key} order by count(*) desc ${byType ? sql`` : sql`, sum(${weightExpr}) desc limit 8`}
    ) g)`;
  // Only the panel opts out of the two unused material leaders. Keep
  // the complete material-share calculation for every other API caller.
  const selected = sql`select ${sources}, ${r.projectName} as project, ${r.direction} as direction
    from ${r} where ${inDay}`;
  // The panel's company, project and operation rankings share a single
  // pass over active tickets. OFFSET 0 keeps a ticket's mass calculation
  // below GROUPING SETS, including the correlated document-line subtotal.
  const ranked = panel ? sql`ranked as (
      select sender, project, operation, count(*)::int as n, sum(kg) as kg
      from (
        select ${r.senderCompanyName} as sender, ${r.projectName} as project,
          ${r.operationType} as operation, ${weightExpr} as kg
        from ${r} where ${inDay} offset 0
      ) weights group by grouping sets ((sender), (project), (operation))
    )` : sql`items as (
      select ticket, project, direction, name as product,
        coalesce(sum(coalesce(part_scale, part_document, part_historical)), 0) as kg
      from (${materialShares(selected)}) allocated where name is not null
      group by ticket, project, direction, name
    )`;
  const panelTop = (key: "sender" | "project" | "operation") => {
    const col = sql.identifier(key);
    return sql`(select coalesce(json_agg(g), '[]'::json) from (
      select ${col} as key, n as count, kg::float as "netKg"
      from ranked where ${col} is not null
      order by n desc ${key === "operation" ? sql`, operation` : sql`, kg desc, ${col} limit 8`}
    ) g)`;
  };
  const leaders = panel ? sql`'[]'::json as materials, '[]'::json as pairs` : sql`
           (select coalesce(json_agg(g), '[]'::json) from (
             select product as key, count(*)::int as count, sum(kg)::float as "netKg"
             from items where direction <> 'out'
             group by product order by sum(kg) desc, count(*) desc limit 1
           ) g) as materials,
           (select coalesce(json_agg(g), '[]'::json) from (
             select project as "projectName", product as "productName",
                    count(*)::int as count, sum(kg)::float as "netKg"
             from items where project is not null
             group by project, product order by sum(kg) desc, count(*) desc limit 1
           ) g) as pairs`;
  return rawRows<SummaryStats>(sql`
    with ${ranked}
    select (select row_to_json(f) from (${figuresQuery(start, end)}) f) as figures,
           (select count(*)::int from ${r} where ${onSiteCondition}) as on_site,
           (select count(*)::int from ${correctionRequestsTable}
              where ${eq(correctionRequestsTable.status, "pending")}) as pending,
           (select coalesce(json_agg(g), '[]'::json) from (
             select (${effectiveAt} at time zone 'Asia/Baku')::date as day, count(*)::int as records,
                    count(*) filter (where ${r.entryAt} is not null)::int as entries,
                    coalesce(sum(${weightExpr}), 0)::float as "netKg"
             from ${r} where ${and(notCancelled, placedBetween(weekStart, end))} group by 1
           ) g) as days,
           (select coalesce(json_agg(g), '[]'::json) from (
             select (${r.exitAt} at time zone 'Asia/Baku')::date as day, count(*)::int as exits
             from ${r} where ${exitedBetween(weekStart, end)} group by 1
           ) g) as exits,
           ${panel ? panelTop("sender") : fullTop(r.senderCompanyName)} as companies,
           ${panel ? panelTop("project") : fullTop(r.projectName)} as projects,
           ${panel ? panelTop("operation") : fullTop(r.operationType, true)} as types,
           ${leaders}
  `);
}

// The scale shell needs four numbers only. Do not execute a subquery for
// a counter this account cannot see. Operators see only their own corrections.
export function navigationQuery(userId: number | SQL, allowed: (permission: Permission) => SQL) {
  const counters = rawRows<{
    corrections: number | null; devices: number | null; requests: number | null; cargo: number | null;
  }>(sql`select
    case when ${allowed("corrections.review")} then (${pendingCorrectionsQuery(userId, true)})
         when ${allowed("corrections.create")} then (${pendingCorrectionsQuery(userId, false)}) end as corrections,
    case when ${allowed("devices.review")} then (${pendingDevicesQuery()})::int end as devices,
    case when ${allowed("bot.requests.view")} then (${pendingBotRequestsQuery()})::int end as requests,
    case when ${allowed("cargo.view")} then (${pendingCargoQuery()})::int end as cargo`);
  return combine([counters], ([row]) => row);
}

router.get("/dashboard/navigation", requirePermission("records.view"), async (req, res): Promise<void> => {
  const user = req.user!;
  res.setHeader("Cache-Control", "private, no-store");
  res.json(res.locals.summary?.() ?? await navigationQuery(user.id, p => sql`${can(user, p)}`).run());
});

router.get("/dashboard/construction", requirePermission("dashboard.full"), async (req, res): Promise<void> => {
  if (!constructionRole(req.user!) || !can(req.user!, "records.view")) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  const q = GetDashboardSummaryQueryParams.safeParse(req.query);
  const problem = q.success ? dateProblem(q.data) : "Tarix düzgün deyil";
  if (!q.success || problem) {
    res.status(400).json({ error: problem });
    return;
  }
  const { dateFrom, dateTo } = periodOf(q.data, new Date());
  res.json(res.locals.summary?.() ?? await readSummary(req.sessionId, constructionSummary(req.user!.role, dateFrom, dateTo)));
});

router.get("/dashboard/summary", requirePermission("dashboard.full"), async (req, res): Promise<void> => {
  const q = GetDashboardSummaryQueryParams.safeParse(req.query);
  const dateError = q.success ? dateProblem(q.data) : null;
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const { dateFrom, dateTo } = periodOf(q.success ? q.data : {}, new Date());
  res.json(res.locals.summary?.() ?? await readSummary(req.sessionId, scaleSummary(req.user!.role, dateFrom, dateTo, req.query.projection === "panel")));
});

export function scaleSummary(role: string, dateFrom: string, dateTo: string, panel = false) {
  // Keep existing prepared-login keys for full reads. A projected response
  // must never satisfy a concurrent full API request, even for the same user.
  const key = ["dashboard", role, dateFrom, dateTo];
  if (panel) key.push("panel");
  return { key, run: () => runDashboard(scaleQuery(dateFrom, dateTo, panel)) };
}

export function scaleQuery(dateFrom: string, dateTo: string, panel = false) {
  const start = bakuDayStart(dateFrom);
  const end = bakuDayEnd(dateTo);
  const weekStartStr = addDays(dateTo, -6);
  const weekStart = bakuDayStart(weekStartStr);

  return combine([
    summaryStats(start, end, weekStart, panel),
    recordPageQuery(onSiteCondition, [asc(sql`coalesce(${recordsTable.entryAt}, ${recordsTable.createdAt})`)], 12),
    recordPageQuery(lt(effectiveAt, end), [desc(effectiveAt), desc(recordsTable.id)], 10),
    overlappingQuery(dateFrom, dateTo),
  ], ([ranked], onSiteVehicles, recentRecords, periodTotals) => {
    const { figures: totals, days: dayRows } = ranked;
    const dayExits = new Map(ranked.exits.map(r => [r.day, r.exits]));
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
      vehiclesOnSite: ranked.on_site,
      pendingCorrectionRequests: ranked.pending,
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
  res.json(res.locals.summary?.() ?? await readSummary(req.sessionId, operatorSummary(user, selected, now)));
});

export function operatorSummary(user: { id: number; role: string }, selected: { dateFrom: string; dateTo: string } | null, now: Date) {
  const shift = shiftWindow(now);
  // Without dates, preserve the original 08–20 / 20–08 shift endpoint.
  // Explicit period selections refer to Baku calendar days.
  const start = selected ? bakuDayStart(selected.dateFrom) : shift.start;
  const end = selected ? bakuDayEnd(selected.dateTo) : shift.end;
  const label = selected ? `${selected.dateFrom} — ${selected.dateTo}` : shift.label;
  const userId = user.id;
  return {
    key: ["shift", userId, user.role, label, start, end, !!selected],
    run: () => {
      const query = shiftQuery(userId, start, end, label, !!selected);
      return selected ? runDashboard(query) : query.run();
    },
  };
}

export function shiftQuery(userId: number | SQL, start: Date, end: Date, label: string, selected: boolean) {
  // Only what the person made in the panel; no imported or other-user records.
  const own = and(eq(recordsTable.createdById, userId), madeInPanel);
  // The operator activity list uses creation time and includes cancellations
  // for review. Operational counters only count valid events in the period.
  const mine = and(own, gte(recordsTable.createdAt, start), lt(recordsTable.createdAt, end));
  const exits = db.select({ n: sql<number>`count(*)::int` }).from(recordsTable)
    .where(and(own, exitedBetween(start, end)));
  const totals = {
    recordsCount: sql<number>`count(*) filter (where ${notCancelled})::int`,
    entries: sql<number>`count(*) filter (where ${notCancelled} and ${recordsTable.entryAt} is not null)::int`,
    exits: sql<number>`(${exits})`,
    netKg: sql<number>`coalesce(sum(${weightExpr}) filter (where ${notCancelled}), 0)::float`,
  };
  const openTrips = { n: sql<number>`count(*)::int` };
  return combine([
    selectedRows(totals, db.select(totals).from(recordsTable).where(mine)),
    selectedRows(openTrips, db.select(openTrips).from(recordsTable)
      .where(and(eq(recordsTable.createdById, userId), onSiteCondition))),
    recordPageQuery(selected ? mine : own, [desc(recordsTable.createdAt), desc(recordsTable.id)], 10),
  ], ([t], [open], recent) => GetShiftSummaryResponse.parse({
    shiftLabel: label,
    shiftStart: start,
    shiftEnd: end,
    recordsCount: t?.recordsCount ?? 0,
    entries: t?.entries ?? 0,
    exits: t?.exits ?? 0,
    netKg: t?.netKg ?? 0,
    openTrips: open?.n ?? 0,
    recentRecords: recent,
  }));
}

export default router;
