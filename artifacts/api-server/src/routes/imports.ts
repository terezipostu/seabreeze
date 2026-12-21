import { verifyPostTarget, preparePostImport } from "../lib/imports/post-job";
import { verifiedRegisterStatus } from "../lib/imports/post-audit";
/**
 * «Tarixi Excel idxalı» — the workbooks of the bookkeeping kept before the
 * system: upload, the settings of every sheet, the trial of those settings,
 * processing, the lists of rows set aside and the report.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import multer from "multer";
import {
  ListImportsQueryParams,
  ListImportsResponse,
  UploadImportQueryParams,
  UploadImportResponse,
  GetImportParams,
  GetImportResponse,
  DeleteImportParams,
  DownloadImportFileParams,
  AttachImportFileParams,
  AttachImportFileResponse,
  UpdateImportSheetParams,
  UpdateImportSheetBody,
  UpdateImportSheetResponse,
  ListImportTypeLabelsParams,
  ListImportTypeLabelsResponse,
  ValidateImportParams,
  ValidateImportResponse,
  RunImportParams,
  RunImportBody,
  RunImportResponse,
  FixImportRowsParams,
  FixImportRowsBody,
  FixImportRowsResponse,
  DecideImportRowsParams,
  DecideImportRowsBody,
  DecideImportRowsResponse,
  ListImportPeriodTotalsParams,
  ListImportPeriodTotalsResponse,
  DownloadImportReportParams,
  ListImportRowsQueryParams,
  ListImportRowsResponse,
} from "@workspace/api-zod";
import type { ImportSessionRow } from "@workspace/db";
import { can, requirePermission } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { HttpError } from "../lib/http-error";
import {
  attachFile,
  createSession,
  decideRows,
  deleteSession,
  fixRows,
  listPeriodTotals,
  listRows,
  listSessions,
  listTypeLabels,
  loadFile,
  loadSession,
  loadSheets,
  resumeStalledRuns,
  serializeSession,
  serializeSessions,
  startRun,
  streamImportReport,
  updateSheet,
  validateSession,
} from "../lib/imports";
import { withdrawHaulingSession } from "../lib/hauling/history/process";

const router: IRouter = Router();
/**
 * The workbooks of both departments go through the same routes. Whoever may
 * import for either department passes this guard; what a request may touch
 * is then decided by the department of the session itself.
 */
const run = requirePermission("imports.run", "hauling.manage");
type Department = ImportSessionRow["department"];
const permissionOf = (department: Department) => (department === "hauling" ? ("hauling.manage" as const) : ("imports.run" as const));
const FORBIDDEN = "Bu əməliyyat üçün icazəniz yoxdur";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024 } });

const NOT_FOUND = "İdxal sessiyası tapılmadı";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Answers with the error when it is one a person can act on; anything else goes to the common handler. */
function sendError(res: Response, err: unknown): void {
  if (!(err instanceof HttpError)) throw err;
  res.status(err.status).json({ error: err.message, ...err.extra });
}

/** Multer hands the original name over as latin1; the department names files in Azerbaijani. */
function uploadedFile(req: Request, res: Response): { buffer: Buffer; fileName: string } | null {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "Fayl seçilməyib" });
    return null;
  }
  if (!/\.xlsx$/i.test(file.originalname)) {
    res.status(400).json({ error: "Yalnız .xlsx faylları dəstəklənir" });
    return null;
  }
  return { buffer: file.buffer, fileName: Buffer.from(file.originalname, "latin1").toString("utf8") };
}

/** The session, when it exists and belongs to a department the user may import for. */
async function sessionOf(req: Request, res: Response, id: number): Promise<ImportSessionRow | null> {
  const session = await loadSession(id);
  if (!session) {
    res.status(404).json({ error: NOT_FOUND });
    return null;
  }
  if (!can(req.user!, permissionOf(session.department))) {
    res.status(403).json({ error: FORBIDDEN });
    return null;
  }
  return session;
}

/** The department a list or an upload is for; the answer is already sent when the user may not import for it. */
function departmentOf(req: Request, res: Response, raw: unknown): Department | null {
  const department: Department = raw === "hauling" ? "hauling" : "scale";
  if (!can(req.user!, permissionOf(department))) {
    res.status(403).json({ error: FORBIDDEN });
    return null;
  }
  return department;
}

function attachment(res: Response, fileName: string): void {
  const ascii = fileName.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_");
  res.setHeader("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
}

// ---------------------------------------------------------------- sessions

router.get("/imports", run, async (req, res): Promise<void> => {
  const query = ListImportsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  const department = departmentOf(req, res, query.data.department);
  if (!department) return;
  res.json(ListImportsResponse.parse(await serializeSessions(await listSessions(department))));
});

let postBusy = false;
router.get("/imports/verified-register", requirePermission("imports.run"), async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (req.user!.role !== "admin" && req.user!.role !== "super_admin") {
    res.status(403).json({ error: FORBIDDEN });
    return;
  }
  try {
    const audit = await verifiedRegisterStatus();
    res.json({ ...audit, preparing: postBusy });
  } catch (err) { sendError(res, err); }
});

router.post("/imports/verified-register", requirePermission("imports.run"), async (_req,_res,next) => {
  await verifyPostTarget();
  if (postBusy) throw new HttpError(409,"Hesabat hazırda emal olunur");
  next();
}, upload.single("file"), async (req,res):Promise<void> => {
  const file = uploadedFile(req, res);
  if (!file) return;
  if (postBusy) throw new HttpError(409,"Hesabat hazırda emal olunur");
  postBusy = true;
  try {
    const job = await preparePostImport(file.buffer,file.fileName,req.user!);
    await logFromRequest(req, {action:"import.upload", entityType:"import",entityId:job.id,summary:"Sınaq — təsdiqlənmiş tərəzi hesabatı"});
    res.status(202).json({ id:job.id, status: job.status });
  } catch (err) { sendError(res,err); }
  finally { postBusy=false; }
});

router.post("/imports", run, upload.single("file"), async (req, res): Promise<void> => {
  const query = UploadImportQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  const department = departmentOf(req, res, query.data.department);
  if (!department) return;
  const file = uploadedFile(req, res);
  if (!file) return;
  try {
    const session = await createSession(file.buffer, file.fileName, req.user!, department);
    const info = await serializeSession(session);
    const what = department === "hauling" ? "Tarixi daşınma faylı yükləndi" : "İdxal faylı yükləndi";
    await logFromRequest(req, {
      action: "import.upload",
      entityType: "import",
      entityId: session.id,
      summary: `${what}: ${file.fileName} (${info.sheets.length} vərəq, ${info.sheets.reduce((n, s) => n + s.totalRows, 0)} sətir)`,
    });
    res.status(201).json(UploadImportResponse.parse(info));
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/imports/:id", run, async (req, res): Promise<void> => {
  const params = GetImportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  // Marked as running while nobody works on it: the server was restarted half-way — the run is continued.
  if (session.status === "running") await resumeStalledRuns();
  res.json(GetImportResponse.parse(await serializeSession(session)));
});

router.delete("/imports/:id", run, async (req, res): Promise<void> => {
  const params = DeleteImportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  try {
    if (session.department === "hauling") {
      // A hauling workbook can be withdrawn after processing too: its rows leave the operations, the journal entry is written there.
      await withdrawHaulingSession(session, req.user!);
    } else {
      await deleteSession(session);
      await logFromRequest(req, {
        action: "import.delete",
        entityType: "import",
        entityId: session.id,
        summary: `Emal edilməmiş idxal faylı silindi: ${session.fileName}`,
      });
    }
    res.status(204).end();
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------- the original file

router.get("/imports/:id/file", run, async (req, res): Promise<void> => {
  const params = DownloadImportFileParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  const file = await loadFile(session.id);
  if (!file) {
    res.status(404).json({ error: "Bu sessiyanın orijinal faylı saxlanılmayıb" });
    return;
  }
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Length", String(file.data.length));
  attachment(res, session.fileName);
  res.end(file.data);
});

router.post("/imports/:id/file", run, upload.single("file"), async (req, res): Promise<void> => {
  const params = AttachImportFileParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const file = uploadedFile(req, res);
  if (!file) return;
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  try {
    await attachFile(session, file.buffer);
    await logFromRequest(req, {
      action: "import.file",
      entityType: "import",
      entityId: session.id,
      summary: `İdxalın orijinal faylı əlavə edildi: ${session.fileName}`,
      details: { uploadedAs: file.fileName, sizeBytes: file.buffer.length },
    });
    res.json(AttachImportFileResponse.parse(await serializeSession((await loadSession(session.id))!)));
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------- sheet settings

router.put("/imports/:id/sheets/:sheetId", run, async (req, res): Promise<void> => {
  const params = UpdateImportSheetParams.safeParse(req.params);
  const body = UpdateImportSheetBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Vərəq ayarları tam deyil" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  try {
    await updateSheet(session, params.data.sheetId, body.data);
    res.json(UpdateImportSheetResponse.parse(await serializeSession((await loadSession(session.id))!)));
  } catch (err) {
    sendError(res, err);
  }
});

router.get("/imports/:id/sheets/:sheetId/type-labels", run, async (req, res): Promise<void> => {
  const params = ListImportTypeLabelsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  if (!(await sessionOf(req, res, params.data.id))) return;
  const sheet = (await loadSheets(params.data.id)).find((s) => s.id === params.data.sheetId);
  if (!sheet) {
    res.status(404).json({ error: "Vərəq tapılmadı" });
    return;
  }
  res.json(ListImportTypeLabelsResponse.parse(await listTypeLabels(sheet)));
});

// ---------------------------------------------------------------- trial and processing

router.post("/imports/:id/validate", run, async (req, res): Promise<void> => {
  const params = ValidateImportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  if (!(await sessionOf(req, res, params.data.id))) return;
  try {
    const session = await validateSession(params.data.id);
    res.json(ValidateImportResponse.parse(await serializeSession(session)));
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/imports/:id/run", run, async (req, res): Promise<void> => {
  const params = RunImportParams.safeParse(req.params);
  const body = RunImportBody.safeParse(req.body ?? {});
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  if (!(await sessionOf(req, res, params.data.id))) return;
  try {
    // The preview counts the rows set aside as errors as tried again, so the run it leads to tries them again
    // unless the request says otherwise.
    const session = await startRun(params.data.id, req.user!, body.data.retryErrors !== false);
    res.status(202).json(RunImportResponse.parse(await serializeSession(session)));
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------- rows

router.get("/import-rows", run, async (req, res): Promise<void> => {
  const query = ListImportRowsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  if (!(await sessionOf(req, res, query.data.sessionId))) return;
  res.json(ListImportRowsResponse.parse(await listRows(query.data)));
});

router.patch("/imports/:id/rows", run, async (req, res): Promise<void> => {
  const params = FixImportRowsParams.safeParse(req.params);
  const body = FixImportRowsBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Düzəliş üçün sətirlər və dəyərlər tələb olunur" });
    return;
  }
  if (!(await sessionOf(req, res, params.data.id))) return;
  try {
    const done = await fixRows(params.data.id, body.data.ids, body.data.fixes, req.user!);
    res.json(FixImportRowsResponse.parse(done));
  } catch (err) {
    sendError(res, err);
  }
});

router.post("/imports/:id/rows/decision", run, async (req, res): Promise<void> => {
  const params = DecideImportRowsParams.safeParse(req.params);
  const body = DecideImportRowsBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Qərar üçün sətirlər və seçim tələb olunur" });
    return;
  }
  if (!(await sessionOf(req, res, params.data.id))) return;
  try {
    const done = await decideRows(params.data.id, body.data.ids, body.data.decision, req.user!);
    res.json(DecideImportRowsResponse.parse(done));
  } catch (err) {
    sendError(res, err);
  }
});

// ---------------------------------------------------------------- period totals and the report

router.get("/imports/:id/period-totals", run, async (req, res): Promise<void> => {
  const params = ListImportPeriodTotalsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  res.json(ListImportPeriodTotalsResponse.parse(await listPeriodTotals(session.id)));
});

router.get("/imports/:id/report", run, async (req, res): Promise<void> => {
  const params = DownloadImportReportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const session = await sessionOf(req, res, params.data.id);
  if (!session) return;
  await streamImportReport(res, session);
});

export default router;
