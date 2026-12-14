import { Router, type IRouter, type Request, type Response } from "express";
import {
  GetScaleReportQueryParams,
  GetScaleReportResponse,
  ExportScaleReportQueryParams,
  GetDailyDigestQueryParams,
  GetDailyDigestResponse,
  GetTvBoardQueryParams,
  GetTvBoardResponse,
  type ReportScopeParameter,
} from "@workspace/api-zod";
import type { User } from "@workspace/db";
import { can, requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { getSettings } from "../lib/settings";
import { periodText, scaleReport, scaleReportExport, type ScaleReportKind } from "../lib/reports/scale";
import { streamScaleReportXlsx } from "../lib/reports/excel";
import { dailyDigest, tvBoard } from "../lib/reports/daily";
import { dateProblem } from "../lib/time";

const router: IRouter = Router();

/** The reports are for whoever has the whole dashboard; an operator has no such section. */
const reader = requirePermission("dashboard.full");
/** A file leaves the panel only under the right that lets the records list be exported whole. */
const exporter = requirePermission("records.export.full");
/** The digest and the wall screen open for a person who may enter either department. */
const eitherDepartment = requirePermission("dashboard.full", "hauling.view");

const BAD_REQUEST = "Hesabat sorğusu düzgün deyil";

const FILE_SLUG: Record<ScaleReportKind, string> = {
  period: "dovr",
  company: "sirket",
  project: "layihe",
  material: "material",
  operator: "operator",
  duplicate_invoices: "tekrar-qaime",
  discrepancies: "uygunsuzluq",
};

// Permissions authorize a single requested scope. Never union the figures of
// every department a manager can open. Legacy unscoped requests are Tərəzi.
function mayRead(user: User, scope: ReportScopeParameter) {
  return can(user, scope === "scale" ? "dashboard.full" : "hauling.view");
}

router.get("/reports/scale", reader, async (req, res): Promise<void> => {
  const q = GetScaleReportQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: BAD_REQUEST });
    return;
  }
  const dateError = dateProblem(q.data);
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const { page, pageSize, ...params } = q.data;
  res.json(GetScaleReportResponse.parse(await scaleReport(params, req.user!, new Date(), page, pageSize)));
});

router.get("/reports/scale/export", reader, exporter, async (req: Request, res: Response): Promise<void> => {
  const q = ExportScaleReportQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: BAD_REQUEST });
    return;
  }
  const dateError = dateProblem(q.data);
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const user = req.user!;
  const now = new Date();
  // everything but the rows is worked out before the first byte goes out
  const file = await scaleReportExport(q.data, user, now);
  const settings = await getSettings();
  const { title, dateFrom, dateTo } = file.report;
  await logFromRequest(req, {
    action: "export.report",
    entityType: "export",
    summary: `«${title}» hesabatı Excel ixracı (${periodText(dateFrom, dateTo)})`,
    details: q.data as Record<string, unknown>,
  });
  await streamScaleReportXlsx(
    res,
    { companyName: settings.companyName, checkpointName: settings.checkpointName, generatedBy: user.fullName, generatedAt: now },
    `terezi-hesabat-${FILE_SLUG[q.data.kind]}-${dateFrom}_${dateTo}.xlsx`,
    file,
  );
});

router.get("/reports/daily", eitherDepartment, async (req, res): Promise<void> => {
  const q = GetDailyDigestQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: BAD_REQUEST });
    return;
  }
  const dateError = dateProblem(q.data);
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const scope = q.data.scope ?? "scale";
  if (!mayRead(req.user!, scope)) {
    res.status(403).json({ error: BAD_REQUEST });
    return;
  }
  res.json(GetDailyDigestResponse.parse(await dailyDigest(q.data.date, req.user!, scope, new Date())));
});

router.get("/reports/tv", eitherDepartment, async (req, res): Promise<void> => {
  const q = GetTvBoardQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: BAD_REQUEST });
    return;
  }
  const scope = q.data.scope ?? "scale";
  if (!mayRead(req.user!, scope)) {
    res.status(403).json({ error: BAD_REQUEST });
    return;
  }
  res.json(GetTvBoardResponse.parse(await tvBoard(req.user!, scope, new Date())));
});

export default router;
