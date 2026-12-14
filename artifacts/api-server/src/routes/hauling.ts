import { datePeriods, haulingFilterParams, validDateRanges } from "../lib/hauling/filter-values";
import { readSummary, sharedRead } from "../lib/shared-read";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  GetHaulingStatusResponse,
  RequestHaulingRefreshResponse,
  GetHaulingDashboardQueryParams,
  GetHaulingDashboardResponse,
  ListHaulingReceiptsQueryParams,
  ListHaulingReceiptsResponse,
  ExportHaulingReceiptsQueryParams,
  ListHaulingShiftsQueryParams,
  ListHaulingShiftsResponse,
  ListHaulingPointsQueryParams,
  ListHaulingPointsResponse,
  ListHaulingProjectsQueryParams,
  ListHaulingProjectsResponse,
  ListHaulingTransportTypesQueryParams,
  ListHaulingTransportTypesResponse,
  ListHaulingUnitsResponse,
  ListHaulingPeredoksResponse,
  GetHaulingOverviewQueryParams,
  GetHaulingOverviewResponse,
  GetHaulingReportQueryParams,
  GetHaulingReportResponse,
  ExportHaulingReportQueryParams,
  GetHaulingOperationParams,
  GetHaulingOperationResponse,
  GetHaulingFiltersResponse,
  ListHaulingMatchReviewsQueryParams,
  ListHaulingMatchReviewsResponse,
  DecideHaulingMatchReviewsBody,
  DecideHaulingMatchReviewsResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { getSettings } from "../lib/settings";
import { bakuDateString, formatBakuDate, dateProblem } from "../lib/time";
import { HaulingError, requestSync, sourceState } from "../lib/hauling/sync";
import {
  dashboard,
  listReceipts,
  iterateReceipts,
  listShifts,
  pointShiftActivity,
  pointShiftReceipts,
  type PointShiftReceiptFilter,
  parsePointShiftColumnFilters,
  listPoints,
  listProjects,
  listTransportTypes,
  listUnits,
  listPeredoks,
  overview,
  report,
  REPORT_TITLES,
} from "../lib/hauling/queries";
import { streamReceiptsXlsx, streamReportXlsx } from "../lib/hauling/excel";
import { countMatchReviews, decideMatchReviews, getOperation, listFilterNames, listMatchReviews } from "../lib/hauling/operations/reviews";

const router: IRouter = Router();

const view = requirePermission("hauling.view");
const exporter = requirePermission("hauling.export");
const manage = requirePermission("hauling.manage");

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HaulingError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

function bad(res: Response, message: string): void {
  res.status(400).json({ error: message });
}

function periodLabel(from: string, to: string, ranges?: string): string {
  if (ranges) return datePeriods(from, to, ranges).map(d => periodLabel(d.from, d.to)).join(", ");
  const a = formatBakuDate(new Date(`${from}T00:00:00+04:00`));
  const b = formatBakuDate(new Date(`${to}T00:00:00+04:00`));
  return a === b ? a : `${a} — ${b}`;
}

// ---------------------------------------------------------------- reading state

/** One word about the reading. No time, no address and no name of the source ever leave the server. */
router.get("/hauling/status", view, async (_req, res): Promise<void> => {
  res.json(GetHaulingStatusResponse.parse({ state: res.locals.summary?.() ?? await sourceState() }));
});

/**
 * Somebody opened Daşınma. A read is started in the background when the last
 * attempt is old enough; the answer never waits for it. This is what brings
 * the data up to date after the server has been asleep.
 */
router.post("/hauling/refresh", view, async (_req, res): Promise<void> => {
  const { started } = await requestSync("open");
  res.json(RequestHaulingRefreshResponse.parse({ started }));
});

// ---------------------------------------------------------------- operations

router.get("/hauling/dashboard", view, async (req, res): Promise<void> => {
  const q = GetHaulingDashboardQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(res.locals.summary?.() ?? await readSummary(req.sessionId, haulingSummary(req.user!.role, q.data)));
});

export function haulingSummary(role: string, params: ReturnType<typeof GetHaulingDashboardQueryParams.parse>) {
  const period = haulingPeriod(params);
  const leadership = role === "manager" || role === "top_manager";
  return {
    key: ["hauling", role, bakuDateString(new Date()), params],
    run: async () => GetHaulingDashboardResponse.parse(await dashboard(period, { leadership })),
  };
}

export function haulingPeriod(params: ReturnType<typeof GetHaulingDashboardQueryParams.parse>) {
  const { date, ...filters } = params;
  const filtered = Object.values(filters).some(value => value !== undefined);
  return filtered ? { ...filters, dateFrom: filters.dateFrom ?? date, dateTo: filters.dateTo ?? date } : date;
}

router.get("/hauling/receipts", view, async (req, res): Promise<void> => {
  const q = ListHaulingReceiptsQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const { page = 1, pageSize = 50, ...filters } = q.data;
  res.json(ListHaulingReceiptsResponse.parse(await listReceipts(filters, page, pageSize)));
});

router.get("/hauling/receipts/export", exporter, async (req, res): Promise<void> => {
  const q = ExportHaulingReceiptsQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const settings = await getSettings();
  const today = bakuDateString(new Date());
  const from = q.data.dateFrom ?? today;
  const to = q.data.dateTo ?? today;
  const label = periodLabel(from, to, q.data.dateRanges);
  await logFromRequest(req, { action: "hauling.export", entityType: "export", summary: `Daşınma: çeklər Excel ixracı (${label})`, details: q.data as Record<string, unknown> });
  await streamReceiptsXlsx(
    res,
    { companyName: settings.companyName, title: "Çeklər", periodLabel: label, generatedBy: req.user!.fullName },
    `dasinma-cekler-${from}_${to}.xlsx`,
    (emit) => iterateReceipts(q.data, emit),
  );
});

/** The names for the filter lists — as the operations carry them, never from a catalog of ids. */
router.get("/hauling/filters", view, async (_req, res): Promise<void> => {
  res.json(GetHaulingFiltersResponse.parse(await listFilterNames()));
});

router.get("/hauling/receipts/:id", view, async (req, res): Promise<void> => {
  const params = GetHaulingOperationParams.safeParse(req.params);
  if (!params.success) return bad(res, "Yanlış əməliyyat nömrəsi");
  try {
    res.json(GetHaulingOperationResponse.parse(await getOperation(params.data.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// ---------------------------------------------------------------- «Yoxlama»: doubtful matches

// The navigation badge needs no source records or candidate operations.
router.get("/hauling/match-reviews/count", manage, async (_req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ total: res.locals.summary?.() ?? await countMatchReviews() });
});

router.get("/hauling/match-reviews", manage, async (req, res): Promise<void> => {
  const q = ListHaulingMatchReviewsQueryParams.safeParse(req.query);
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(ListHaulingMatchReviewsResponse.parse(await listMatchReviews(q.data.page ?? 1, q.data.pageSize ?? 50)));
});

router.post("/hauling/match-reviews/decision", manage, async (req, res): Promise<void> => {
  const body = DecideHaulingMatchReviewsBody.safeParse(req.body);
  if (!body.success) return bad(res, "Sətirlər və qərar göstərilməlidir");
  try {
    res.json(DecideHaulingMatchReviewsResponse.parse(await decideMatchReviews(body.data, req.user!)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// Read-only, derived from the existing operation and point tables.
router.get("/hauling/point-shift-activity", view, async (req, res): Promise<void> => {
  const q = GetHaulingDashboardQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const problem = dateProblem(q.data);
  if (problem) return bad(res, problem);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(res.locals.summary?.() ?? await pointShiftActivity(q.data.dateFrom, q.data.dateTo, new Date(), q.data.dateRanges));
});

export const mayReadPointReceipts = (user: { role: string }) => user.role === "manager" || user.role === "top_manager";

// The session projection and the standalone route must accept exactly the same filters.
export function pointReceiptParams(query: Request["query"]): string | {
  filter: PointShiftReceiptFilter; page: number; pageSize: number;
} {
  const { pointKey, part, dateFrom, dateTo, startedAt, dateRanges } = query;
  if (!validDateRanges(dateRanges, dateFrom, dateTo)) return "Yanlış sorğu parametrləri";
  if (typeof pointKey !== "string" || !/^(id:.+|name:.*)$/.test(pointKey) ||
      (part !== "day" && part !== "night" && part !== "total" && part !== "open") ||
      typeof dateFrom !== "string" || !dateFrom || typeof dateTo !== "string" || !dateTo) {
    return "Yanlış sorğu parametrləri";
  }
  const problem = dateProblem({ dateFrom, dateTo });
  if (problem) return problem;
  const pageRaw = query.page ?? "1";
  const sizeRaw = query.pageSize ?? "50";
  if (typeof pageRaw !== "string" || typeof sizeRaw !== "string" || !/^\d+$/.test(pageRaw) || !/^\d+$/.test(sizeRaw)) return "Yanlış səhifə";
  const page = Number(pageRaw);
  const pageSize = Number(sizeRaw);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) return "Yanlış səhifə";
  const start = typeof startedAt === "string" ? new Date(startedAt) : undefined;
  if (part === "open" && (!start || !Number.isFinite(start.getTime()))) return "Yanlış açılış vaxtı";
  const columns = parsePointShiftColumnFilters(query);
  if (!columns) return "Yanlış filtr parametrləri";
  return { filter: { pointKey, part, dateFrom, dateTo, dateRanges, startedAt: start, columns }, page, pageSize };
}

// The leadership drilldown is read-only and does not unlock the receipts menu.
router.get("/hauling/point-shift-receipts", view, async (req, res): Promise<void> => {
  if (!mayReadPointReceipts(req.user!)) {
    res.status(403).json({ error: "Bu əməliyyat üçün icazəniz yoxdur" });
    return;
  }
  const params = pointReceiptParams(req.query);
  if (typeof params === "string") return bad(res, params);
  const { vehicles, ...list } = res.locals.summary?.() ??
    await pointShiftReceipts(params.filter, params.page, params.pageSize);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ ...ListHaulingReceiptsResponse.parse(list), vehicles });
});

router.get("/hauling/shifts", view, async (req, res): Promise<void> => {
  const q = ListHaulingShiftsQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const { page = 1, pageSize = 50, ...filters } = q.data;
  res.json(ListHaulingShiftsResponse.parse(await listShifts(filters, page, pageSize)));
});

// ---------------------------------------------------------------- catalogs (view only)

router.get("/hauling/points", view, async (req, res): Promise<void> => {
  const q = ListHaulingPointsQueryParams.safeParse(req.query);
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(ListHaulingPointsResponse.parse(await listPoints(q.data.q)));
});

router.get("/hauling/projects", view, async (req, res): Promise<void> => {
  const q = ListHaulingProjectsQueryParams.safeParse(req.query);
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(ListHaulingProjectsResponse.parse(await listProjects(q.data.q)));
});

router.get("/hauling/transport-types", view, async (req, res): Promise<void> => {
  const q = ListHaulingTransportTypesQueryParams.safeParse(req.query);
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(ListHaulingTransportTypesResponse.parse(await listTransportTypes(q.data.q)));
});

router.get("/hauling/units", view, async (_req, res): Promise<void> => {
  res.json(ListHaulingUnitsResponse.parse(await listUnits()));
});

router.get("/hauling/peredoks", view, async (_req, res): Promise<void> => {
  res.json(ListHaulingPeredoksResponse.parse(await listPeredoks()));
});

// ---------------------------------------------------------------- reports

router.get("/hauling/reports/overview", view, async (req, res): Promise<void> => {
  const q = GetHaulingOverviewQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const key = ["hauling-overview", req.user!.role, bakuDateString(new Date()), q.data];
  res.json(await sharedRead(key, async () => GetHaulingOverviewResponse.parse(await overview(q.data))));
});

router.get("/hauling/reports/detail", view, async (req, res): Promise<void> => {
  const q = GetHaulingReportQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  try {
    const { kind, ...filters } = q.data;
    const leadership = req.user!.role === "manager" || req.user!.role === "top_manager";
    const key = ["hauling-report", req.user!.role, bakuDateString(new Date()), q.data];
    res.json(await sharedRead(key, async () => GetHaulingReportResponse.parse(await report(kind, filters, { leadership }))));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.get("/hauling/reports/detail/export", exporter, async (req, res): Promise<void> => {
  const q = ExportHaulingReportQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  try {
    const { kind, ...filters } = q.data;
    const leadership = req.user!.role === "manager" || req.user!.role === "top_manager";
    const table = await report(kind, filters, { leadership });
    const settings = await getSettings();
    const label = periodLabel(table.dateFrom, table.dateTo, q.data.dateRanges);
    await logFromRequest(req, { action: "hauling.export", entityType: "export", summary: `Daşınma: «${REPORT_TITLES[kind]}» hesabatı Excel ixracı (${label})`, details: q.data as Record<string, unknown> });
    await streamReportXlsx(
      res,
      { companyName: settings.companyName, title: table.title, periodLabel: label, generatedBy: req.user!.fullName },
      `dasinma-hesabat-${kind}-${table.dateFrom}_${table.dateTo}.xlsx`,
      table,
    );
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

export default router;
