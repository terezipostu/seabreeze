import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, recordsTable, correctionRequestsTable, type User } from "@workspace/db";
import {
  ListRecordsQueryParams,
  ListRecordsResponse,
  CreateRecordBody,
  CreateRecordResponse,
  ListOnSiteVehiclesResponse,
  CheckDuplicateDocumentQueryParams,
  CheckDuplicateDocumentResponse,
  ExportRecordsQueryParams,
  GetRecordParams,
  GetRecordResponse,
  UpdateRecordParams,
  UpdateRecordBody,
  UpdateRecordResponse,
  DeleteRecordParams,
  RegisterExitParams,
  RegisterExitBody,
  RegisterExitResponse,
  CancelRecordParams,
  CancelRecordBody,
  CancelRecordResponse,
  RestoreRecordParams,
  RestoreRecordResponse,
  GetRecordHistoryParams,
  GetRecordHistoryResponse,
  SelectFinalWeightsParams,
  SelectFinalWeightsBody,
  SelectFinalWeightsResponse,
  LogReceiptPrintParams,
  LogReceiptPrintResponse,
} from "@workspace/api-zod";
import { requirePermission, can } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import {
  HttpError,
  createRecordWithCargo,
  updateRecord,
  registerExit,
  cancelRecord,
  restoreRecord,
  serializeRecords,
  serializeRecordById,
  loadHistory,
  findDuplicateInvoice,
  onSiteCondition,
  recordScope,
  canSeeRecord,
  effectiveAt,
  getRecordRow,
  iterateRecordsForExport,
  selectFinalWeights,
  logReceiptPrint,
} from "../lib/records";
import { serializeReadings, loadReceiptPrints } from "../lib/readings";
import { logCargoLink } from "../lib/cargo-links";
import { recordCargo } from "../lib/cargo";
import { serializeCorrectionRequests } from "../lib/corrections";
import { streamRecordsXlsx } from "../lib/excel";
import { loadRecordSource } from "../lib/imports";
import { getSettings } from "../lib/settings";
import { OPERATION_TYPE_LABELS } from "../lib/meta";
import { isValidDateString, bakuDateString, addDays, dateProblem } from "../lib/time";
import { buildRecordConditions, queryFlag, type RecordFilters } from "../lib/record-filters";

const router: IRouter = Router();

function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return true;
  }
  return false;
}

function canCreateType(user: User, type: string): boolean {
  if (type === "scale") return can(user, "records.create.scale");
  if (type === "unassigned") return false;
  if (type === "scale_receipt") return user.role === "op_excel" && can(user, "records.create.other");
  return can(user, "records.create.other");
}

/**
 * The filters of a list or export request. The two flags are read from the
 * raw query: the generated parser takes any text — "false" too — for true.
 */
function filtersOf(parsed: RecordFilters, query: Request["query"]): RecordFilters {
  return { ...parsed, onSite: queryFlag(query["onSite"]), excludeCancelled: queryFlag(query["excludeCancelled"]) };
}

// ------------------------------------------------------------ list

router.get("/records", requirePermission("records.view"), async (req, res): Promise<void> => {
  const q = ListRecordsQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  const dateError = dateProblem(q.data);
  if (dateError) {
    res.status(400).json({ error: dateError });
    return;
  }
  const conds = buildRecordConditions(filtersOf(q.data, req.query));
  const scope = recordScope(req.user!);
  if (scope) conds.push(scope);
  const where = conds.length ? and(...conds) : undefined;
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(recordsTable)
    .where(where);
  const rows = await db
    .select()
    .from(recordsTable)
    .where(where)
    .orderBy(desc(effectiveAt), desc(recordsTable.id))
    .limit(q.data.pageSize)
    .offset((q.data.page - 1) * q.data.pageSize);
  res.json(
    ListRecordsResponse.parse({
      items: await serializeRecords(rows),
      total,
      page: q.data.page,
      pageSize: q.data.pageSize,
    }),
  );
});

// ------------------------------------------------------------ create

router.post("/records", requirePermission("records.create.scale", "records.create.other"), async (req, res): Promise<void> => {
  const parsed = CreateRecordBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Forma məlumatları düzgün deyil: " + parsed.error.issues.map((i) => i.path.join(".")).join(", ") });
    return;
  }
  if (!canCreateType(req.user!, parsed.data.operationType)) {
    res.status(403).json({
      error: `${OPERATION_TYPE_LABELS[parsed.data.operationType]} növündə qeyd yaratmaq icazəniz yoxdur`,
    });
    return;
  }
  try {
    const { created, cargo } = await createRecordWithCargo(parsed.data, req.user!, undefined, { operatorForm: true });
    await logFromRequest(req, {
      action: "record.create",
      entityType: "record",
      entityId: created.id,
      recordId: created.id,
      summary: `Yeni qeyd №${created.id}: ${OPERATION_TYPE_LABELS[created.operationType]} · ${created.plateNumber}`,
      details: { operationType: created.operationType, plateNumber: created.plateNumber, documentNo: created.documentNo },
    });
    if (cargo) await logCargoLink(req.user!, created.id, cargo);
    res.status(201).json(CreateRecordResponse.parse(await serializeRecordById(created.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// ------------------------------------------------------------ on-site / duplicate / export (static paths before :id)

router.get("/records/on-site", requirePermission("records.view"), async (req, res): Promise<void> => {
  const rows = await db
    .select()
    .from(recordsTable)
    .where(and(onSiteCondition, recordScope(req.user!)))
    .orderBy(asc(sql`coalesce(${recordsTable.entryAt}, ${recordsTable.createdAt})`), asc(recordsTable.id))
    .limit(500);
  res.json(ListOnSiteVehiclesResponse.parse(await serializeRecords(rows)));
});

router.get("/records/duplicate-check", requirePermission("records.view"), async (req, res): Promise<void> => {
  const q = CheckDuplicateDocumentQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "documentNo tələb olunur" });
    return;
  }
  const dup = await findDuplicateInvoice(q.data.documentNo, q.data.excludeId);
  const record = dup ? (await serializeRecords([dup]))[0] : null;
  res.json(CheckDuplicateDocumentResponse.parse({ exists: !!dup, record: record ?? null }));
});

router.get(
  "/records/export",
  requirePermission("records.export.full", "records.export.own7d"),
  async (req: Request, res: Response): Promise<void> => {
    const q = ExportRecordsQueryParams.safeParse(req.query);
    if (!q.success) {
      res.status(400).json({ error: "Yanlış sorğu parametrləri" });
      return;
    }
    const dateError = dateProblem(q.data);
    if (dateError) {
      res.status(400).json({ error: dateError });
      return;
    }
    const user = req.user!;
    const filters: RecordFilters = filtersOf(q.data, req.query);
    const full = can(user, "records.export.full");
    if (!full) {
      // operators: own records of the last 7 days only
      const minDate = addDays(bakuDateString(new Date()), -7);
      filters.createdById = user.id;
      if (!isValidDateString(filters.dateFrom) || filters.dateFrom < minDate) filters.dateFrom = minDate;
    }
    const conds = buildRecordConditions(filters);
    const scope = recordScope(user);
    if (scope) conds.push(scope);
    const where = conds.length ? and(...conds) : undefined;
    const settings = await getSettings();
    const periodLabel =
      filters.dateFrom || filters.dateTo
        ? `${filters.dateFrom ?? "…"} — ${filters.dateTo ?? "…"}`
        : "bütün dövr";
    const fileName = `terezi-qeydleri-${bakuDateString(new Date())}.xlsx`;

    await logFromRequest(req, {
      action: "export.records",
      entityType: "export",
      summary: `Excel ixrac (${periodLabel})`,
      details: filters as Record<string, unknown>,
    });

    await streamRecordsXlsx(
      res,
      {
        companyName: settings.companyName,
        checkpointName: settings.checkpointName,
        periodLabel,
        generatedBy: user.fullName,
      },
      fileName,
      (emit) => iterateRecordsForExport(where, emit),
    );
  },
);

// ------------------------------------------------------------ detail

router.get("/records/:id", requirePermission("records.view"), async (req, res): Promise<void> => {
  const params = GetRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const record = await serializeRecordById(params.data.id);
  // A record outside the operator's scope is reported as missing, not as forbidden.
  if (!record || !canSeeRecord(req.user!, record)) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  // Operators do not see the change history; they only see the record and its correction requests.
  const history = can(req.user!, "records.history") ? await loadHistory(record.id) : [];
  const requests = await db
    .select()
    .from(correctionRequestsTable)
    .where(eq(correctionRequestsTable.recordId, record.id))
    .orderBy(desc(correctionRequestsTable.id));
  const correctionRequests = await serializeCorrectionRequests(requests);
  // The raw indicator frame of a reading is for the roles that set the connection up.
  const readings = await serializeReadings(record, can(req.user!, "scale.configure"));
  const receiptPrints = await loadReceiptPrints(record.id);
  // A historical record: the row of the file it was made from, as it was read.
  const row = await getRecordRow(record.id);
  const source = row ? await loadRecordSource(row) : null;
  // Mərkəzi Anbar: the cargo this record belongs to, for the roles that see cargo in Tərəzi.
  const cargo = can(req.user!, "cargo.view") ? await recordCargo(record.id) : null;
  res.json(GetRecordResponse.parse({ ...record, source, readings, receiptPrints, history, correctionRequests, cargo }));
});

router.patch("/records/:id", requirePermission("records.edit"), async (req, res): Promise<void> => {
  const params = UpdateRecordParams.safeParse(req.params);
  const parsed = UpdateRecordBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Forma məlumatları düzgün deyil" });
    return;
  }
  try {
    const { updated, changes } = await updateRecord(params.data.id, parsed.data, req.user!);
    await logFromRequest(req, {
      action: "record.update",
      entityType: "record",
      entityId: updated.id,
      recordId: updated.id,
      summary: `Qeyd №${updated.id} redaktə edildi (${changes.length} dəyişiklik)`,
      details: { changes },
    });
    res.json(UpdateRecordResponse.parse(await serializeRecordById(updated.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.delete("/records/:id", requirePermission("records.delete"), async (req, res): Promise<void> => {
  const params = DeleteRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const existing = await getRecordRow(params.data.id);
  if (!existing) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  // Physical delete without trace: record, lines, versions, requests (cascade) and related journal rows.
  await db.transaction(async (tx) => {
    await tx.delete(recordsTable).where(eq(recordsTable.id, existing.id));
    await tx.execute(sql`delete from activity_log where record_id = ${existing.id}`);
  });
  res.sendStatus(204);
});

router.post("/records/:id/exit", requirePermission("records.exit"), async (req, res): Promise<void> => {
  const params = RegisterExitParams.safeParse(req.params);
  const parsed = RegisterExitBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Çıxış vaxtı tələb olunur" });
    return;
  }
  const target = await getRecordRow(params.data.id);
  if (!target || !canSeeRecord(req.user!, target)) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  try {
    const updated = await registerExit(params.data.id, parsed.data, req.user!);
    await logFromRequest(req, {
      action: "record.exit",
      entityType: "record",
      entityId: updated.id,
      recordId: updated.id,
      summary: `Qeyd №${updated.id}: ${updated.plateNumber} çıxışı qeyd edildi`,
    });
    res.json(RegisterExitResponse.parse(await serializeRecordById(updated.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// Choose which stored readings the calculation uses. Weights are never typed.
router.post("/records/:id/final-weights", requirePermission("records.edit"), async (req, res): Promise<void> => {
  const params = SelectFinalWeightsParams.safeParse(req.params);
  const parsed = SelectFinalWeightsBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Forma məlumatları düzgün deyil" });
    return;
  }
  try {
    const { updated, changes } = await selectFinalWeights(params.data.id, parsed.data, req.user!);
    if (changes.length) {
      await logFromRequest(req, {
        action: "record.weight_select",
        entityType: "record",
        entityId: updated.id,
        recordId: updated.id,
        summary: `Qeyd №${updated.id}: yekun hesablama üçün başqa oxunuş seçildi`,
        details: { changes },
      });
    }
    res.json(SelectFinalWeightsResponse.parse(await serializeRecordById(updated.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

// The receipt was sent to the printer. A reprint adds a row to the print list and nothing else.
router.post("/records/:id/receipt-prints", requirePermission("records.print"), async (req, res): Promise<void> => {
  const params = LogReceiptPrintParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    const { record, isReprint, prints } = await logReceiptPrint(params.data.id, req.user!);
    await logFromRequest(req, {
      action: "record.print",
      entityType: "record",
      entityId: record.id,
      recordId: record.id,
      summary: `Qeyd №${record.id}: qəbz №${record.receiptNo} ${isReprint ? "təkrar çap edildi" : "çap edildi"}`,
      details: { receiptNo: record.receiptNo, reprint: isReprint },
    });
    res.json(LogReceiptPrintResponse.parse(prints));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/records/:id/cancel", requirePermission("records.cancel"), async (req, res): Promise<void> => {
  const params = CancelRecordParams.safeParse(req.params);
  const parsed = CancelRecordBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Ləğv səbəbi (ən azı 3 simvol) tələb olunur" });
    return;
  }
  try {
    const { updated } = await cancelRecord(params.data.id, parsed.data.reason.trim(), req.user!);
    await logFromRequest(req, {
      action: "record.cancel",
      entityType: "record",
      entityId: updated.id,
      recordId: updated.id,
      summary: `Qeyd №${updated.id} ləğv edildi: ${parsed.data.reason.trim()}`,
      details: { reason: parsed.data.reason.trim() },
    });
    res.json(CancelRecordResponse.parse(await serializeRecordById(updated.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.post("/records/:id/restore", requirePermission("records.cancel"), async (req, res): Promise<void> => {
  const params = RestoreRecordParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  try {
    const updated = await restoreRecord(params.data.id, req.user!);
    await logFromRequest(req, {
      action: "record.restore",
      entityType: "record",
      entityId: updated.id,
      recordId: updated.id,
      summary: `Qeyd №${updated.id} bərpa edildi`,
    });
    res.json(RestoreRecordResponse.parse(await serializeRecordById(updated.id)));
  } catch (err) {
    if (!sendError(res, err)) throw err;
  }
});

router.get("/records/:id/history", requirePermission("records.history"), async (req, res): Promise<void> => {
  const params = GetRecordHistoryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Yanlış ID" });
    return;
  }
  const existing = await getRecordRow(params.data.id);
  if (!existing) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  res.json(GetRecordHistoryResponse.parse(await loadHistory(existing.id)));
});

export default router;
