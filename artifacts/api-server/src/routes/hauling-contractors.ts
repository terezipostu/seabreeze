/**
 * Daşınma — «Podratçı hesabatları» (contractor «Daşıntı» Excel reports).
 * Separate from the ADS mirror routes in `./hauling.ts` on purpose: these rows
 * come from uploaded files, never from the ADS synchronisation.
 */
import { datePeriods, haulingFilterParams } from "../lib/hauling/filter-values";
import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import {
  PreviewContractorReportResponse,
  ImportContractorReportResponse,
  ListContractorReportFilesResponse,
  DeleteContractorReportFileParams,
  ListContractorReportRowsQueryParams,
  ListContractorReportRowsResponse,
  ExportContractorReportRowsQueryParams,
  GetContractorReportSummaryQueryParams,
  GetContractorReportSummaryResponse,
  ExportContractorReportSummaryQueryParams,
  GetContractorReportFiltersResponse,
} from "@workspace/api-zod";
import { requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { getSettings } from "../lib/settings";
import { formatBakuDate } from "../lib/time";
import { HaulingError } from "../lib/hauling/sync";
import {
  previewContractorReport,
  importContractorReport,
  serializeFile,
  listFiles,
  deleteFile,
  listRows,
  iterateRows,
  summary,
  markSummaryReset,
  filterOptions,
  type ContractorRowFilter,
} from "../lib/hauling/contractor-reports";
import { streamContractorRowsXlsx, streamContractorSummaryXlsx } from "../lib/hauling/contractor-excel";

const router: IRouter = Router();

const view = requirePermission("hauling.view");
const exporter = requirePermission("hauling.export");
const manage = requirePermission("hauling.manage");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });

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

/** Multer hands the original name over as latin1; the department names files in Azerbaijani. */
function uploadedFile(req: Request, res: Response): { buffer: Buffer; fileName: string } | null {
  const file = req.file;
  if (!file) {
    bad(res, "Fayl seçilməyib");
    return null;
  }
  if (!/\.xlsx$/i.test(file.originalname)) {
    bad(res, "Yalnız .xlsx faylları dəstəklənir");
    return null;
  }
  return { buffer: file.buffer, fileName: Buffer.from(file.originalname, "latin1").toString("utf8") };
}

function periodLabel(from: string | null | undefined, to: string | null | undefined, ranges?: string): string {
  if (ranges && from && to) return datePeriods(from, to, ranges).map(d => periodLabel(d.from, d.to)).join(", ");
  if (!from && !to) return "bütün dövr";
  const d = (s: string) => formatBakuDate(new Date(`${s}T00:00:00+04:00`));
  if (from && to) return from === to ? d(from) : `${d(from)} — ${d(to)}`;
  return from ? `${d(from)} —` : `— ${d(to!)}`;
}

const filterOf = (q: ContractorRowFilter): ContractorRowFilter => q;

// ---------------------------------------------------------------- import

router.post("/hauling/contractor-reports/preview", manage, upload.single("file"), async (req, res): Promise<void> => {
  const file = uploadedFile(req, res);
  if (!file) return;
  try {
    res.json(PreviewContractorReportResponse.parse(await previewContractorReport(file.buffer, file.fileName)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/hauling/contractor-reports/files", manage, upload.single("file"), async (req, res): Promise<void> => {
  const file = uploadedFile(req, res);
  if (!file) return;
  const body = req.body as Record<string, unknown>;
  const contractorName = typeof body["contractorName"] === "string" ? body["contractorName"] : "";
  let sheets: string[] = [];
  try {
    const raw = body["sheets"];
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed) || parsed.some((s) => typeof s !== "string")) throw new Error("bad");
    sheets = parsed as string[];
  } catch {
    return bad(res, "Vərəq seçimi oxunmadı");
  }
  try {
    const row = await importContractorReport({ buffer: file.buffer, fileName: file.fileName, contractorName, sheets, user: req.user! });
    const selected = row.sheets.filter((s) => s.selected).map((s) => s.name);
    await logFromRequest(req, {
      action: "hauling.contractor_report.import",
      entityType: "contractor_report",
      entityId: row.id,
      summary: `Daşınma: «${row.contractorName}» podratçı hesabatı idxal edildi — ${row.fileName} (${row.rowCount} sətir, ${row.trips} reys, ${row.volume} m³)`,
      details: { fileName: row.fileName, contractorName: row.contractorName, sheets: selected, rowCount: row.rowCount, trips: row.trips, volume: row.volume, dateFrom: row.dateFrom, dateTo: row.dateTo },
    });
    res.status(201).json(ImportContractorReportResponse.parse(serializeFile(row)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// ---------------------------------------------------------------- files

router.get("/hauling/contractor-reports/files", view, async (_req, res): Promise<void> => {
  res.json(ListContractorReportFilesResponse.parse((await listFiles()).map(serializeFile)));
});

router.delete("/hauling/contractor-reports/files/:id", manage, async (req, res): Promise<void> => {
  const params = DeleteContractorReportFileParams.safeParse(req.params);
  if (!params.success) return bad(res, "Yanlış ID");
  try {
    const row = await deleteFile(params.data.id);
    await logFromRequest(req, {
      action: "hauling.contractor_report.delete",
      entityType: "contractor_report",
      entityId: row.id,
      summary: `Daşınma: «${row.contractorName}» podratçı hesabatı silindi — ${row.fileName} (${row.rowCount} sətir)`,
      details: { fileName: row.fileName, contractorName: row.contractorName, rowCount: row.rowCount, trips: row.trips, volume: row.volume, dateFrom: row.dateFrom, dateTo: row.dateTo, uploadedByName: row.uploadedByName },
    });
    res.status(204).end();
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// ---------------------------------------------------------------- rows

router.get("/hauling/contractor-reports/filters", view, async (_req, res): Promise<void> => {
  res.json(GetContractorReportFiltersResponse.parse(await filterOptions()));
});

router.get("/hauling/contractor-reports/rows", view, async (req, res): Promise<void> => {
  const q = ListContractorReportRowsQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const { page = 1, pageSize = 50, ...filters } = q.data;
  res.json(ListContractorReportRowsResponse.parse(await listRows(filterOf(filters), page, pageSize)));
});

router.get("/hauling/contractor-reports/rows/export", exporter, async (req, res): Promise<void> => {
  const q = ExportContractorReportRowsQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const settings = await getSettings();
  const label = periodLabel(q.data.dateFrom, q.data.dateTo, q.data.dateRanges);
  await logFromRequest(req, { action: "hauling.export", entityType: "export", summary: `Daşınma: podratçı hesabat sətirləri Excel ixracı (${label})`, details: q.data as Record<string, unknown> });
  await streamContractorRowsXlsx(
    res,
    { companyName: settings.companyName, title: "Podratçı hesabatları — sətirlər", periodLabel: label, generatedBy: req.user!.fullName },
    `dasinma-podratci-setirler-${q.data.dateFrom ?? "baslangic"}_${q.data.dateTo ?? "son"}.xlsx`,
    (emit) => iterateRows(filterOf(q.data), emit),
  );
});

// ---------------------------------------------------------------- summary

router.get("/hauling/contractor-reports/summary", view, async (req, res): Promise<void> => {
  const q = GetContractorReportSummaryQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  res.json(GetContractorReportSummaryResponse.parse(await summary(filterOf(q.data))));
});

for (const [path, reset] of [["reset", true], ["restore", false]] as const) {
  router.post(`/hauling/contractor-reports/summary/${path}`, manage, async (req, res): Promise<void> => {
    await markSummaryReset(reset);
    await logFromRequest(req, {
      action: "hauling.summary.reset",
      entityType: "export",
      summary: reset
        ? "Daşınma: podratçı hesabatları xülasəsi sıfırlandı (idxal olunmuş fayllar və sətirlər saxlanıldı)"
        : "Daşınma: podratçı hesabatları xülasəsinin sıfırlanması geri qaytarıldı",
      details: { reset },
    });
    res.json(GetContractorReportSummaryResponse.parse(await summary({})));
  });
}

router.get("/hauling/contractor-reports/summary/export", exporter, async (req, res): Promise<void> => {
  const q = ExportContractorReportSummaryQueryParams.safeParse(haulingFilterParams(req.query));
  if (!q.success) return bad(res, "Yanlış sorğu parametrləri");
  const data = await summary(filterOf(q.data));
  const settings = await getSettings();
  const label = periodLabel(q.data.dateFrom ?? data.dateFrom, q.data.dateTo ?? data.dateTo, q.data.dateRanges);
  await logFromRequest(req, { action: "hauling.export", entityType: "export", summary: `Daşınma: podratçı hesabatları xülasəsi Excel ixracı (${label})`, details: q.data as Record<string, unknown> });
  await streamContractorSummaryXlsx(
    res,
    { companyName: settings.companyName, title: "Podratçı hesabatları — xülasə", periodLabel: label, generatedBy: req.user!.fullName },
    `dasinma-podratci-xulase-${q.data.dateFrom ?? data.dateFrom ?? "baslangic"}_${q.data.dateTo ?? data.dateTo ?? "son"}.xlsx`,
    data,
  );
});

export default router;
