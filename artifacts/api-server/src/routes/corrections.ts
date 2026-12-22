import { Router, type IRouter } from "express";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db, correctionRequestsTable, recordLinesTable } from "@workspace/db";
import {
  ListCorrectionRequestsQueryParams,
  ListCorrectionRequestsResponse,
  CreateCorrectionRequestBody,
  CreateCorrectionRequestResponse,
  ApproveCorrectionRequestParams,
  ApproveCorrectionRequestBody,
  ApproveCorrectionRequestResponse,
  RejectCorrectionRequestParams,
  RejectCorrectionRequestBody,
  RejectCorrectionRequestResponse,
} from "@workspace/api-zod";
import { requirePermission, can } from "../lib/auth";
import { logFromRequest } from "../lib/activity";
import { HttpError, snapshot, getRecordRow, canSeeRecord } from "../lib/records";
import { pendingCorrectionsQuery, serializeCorrectionRequests, applyCorrection, checkCorrectionRequest } from "../lib/corrections";
import { CORRECTABLE_FIELDS, fieldLabel } from "../lib/meta";

const router: IRouter = Router();

// A reviewer sees every request, anyone else of Tərəzi only their own; a role without Tərəzi records has no such list.
router.get("/correction-requests", requirePermission("records.view"), async (req, res): Promise<void> => {
  const q = ListCorrectionRequestsQueryParams.safeParse(req.query);
  if (!q.success) {
    res.status(400).json({ error: "Yanlış sorğu parametrləri" });
    return;
  }
  const user = req.user!;
  const conds: SQL[] = [];
  const reviewer = can(user, "corrections.review");
  if (!reviewer) conds.push(eq(correctionRequestsTable.requestedById, user.id));
  if (q.data.status) conds.push(eq(correctionRequestsTable.status, q.data.status));
  if (q.data.recordId) conds.push(eq(correctionRequestsTable.recordId, q.data.recordId));
  const where = conds.length ? and(...conds) : undefined;
  // A tab may filter by record or status. The badge still counts every
  // pending request in the caller's scope, even on an empty page.
  const [[{ total, pendingCount }], rows] = await Promise.all([
    db.select({
      total: sql<number>`count(*)::int`,
      pendingCount: sql<number>`(${pendingCorrectionsQuery(user.id, reviewer)})`,
    }).from(correctionRequestsTable).where(where),
    db.select().from(correctionRequestsTable).where(where)
      .orderBy(desc(correctionRequestsTable.id))
      .limit(q.data.pageSize)
      .offset((q.data.page - 1) * q.data.pageSize),
  ]);
  res.json(
    ListCorrectionRequestsResponse.parse({
      items: await serializeCorrectionRequests(rows),
      total,
      page: q.data.page,
      pageSize: q.data.pageSize,
      pendingCount,
    }),
  );
});

router.post("/correction-requests", requirePermission("corrections.create"), async (req, res): Promise<void> => {
  const parsed = CreateCorrectionRequestBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Sahə, yeni dəyər və səbəb (ən azı 3 simvol) tələb olunur" });
    return;
  }
  const { recordId, field, afterValue, reason } = parsed.data;
  if (!CORRECTABLE_FIELDS.includes(field)) {
    res.status(400).json({ error: `Bu sahə düzəliş üçün açıq deyil: ${field}` });
    return;
  }
  const record = await getRecordRow(recordId);
  // A record outside the operator's scope is reported as missing, exactly as when opening it (no old values leak).
  if (!record || !canSeeRecord(req.user!, record)) {
    res.status(404).json({ error: "Qeyd tapılmadı" });
    return;
  }
  try {
    checkCorrectionRequest(record, field, afterValue);
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
  const lines = await db
    .select()
    .from(recordLinesTable)
    .where(eq(recordLinesTable.recordId, recordId))
    .orderBy(recordLinesTable.sortOrder);
  if (Number(req.get("X-Record-Version")) !== record.version) {
    res.status(409).json({error:"Qeyd dəyişib. Səhifəni yeniləyin."});
    return;
  }
  const before = snapshot(record, lines)[field] ?? null;
  const [row] = await db
    .insert(correctionRequestsTable)
    .values({
      recordId,
      field,
      beforeValue: before,
      afterValue: afterValue === null ? null : afterValue.trim(),
      reason: reason.trim(),
      requestedById: req.user!.id,
    })
    .returning();
  await logFromRequest(req, {
    action: "correction.create",
    entityType: "correction_request",
    entityId: row!.id,
    recordId,
    summary: `Qeyd №${recordId} üçün düzəliş sorğusu: ${fieldLabel(field)} «${before ?? "—"}» → «${afterValue ?? "—"}»`,
    details: { field, before, after: afterValue, reason },
  });
  const [s] = await serializeCorrectionRequests([row!]);
  res.status(201).json(CreateCorrectionRequestResponse.parse(s));
});

router.post("/correction-requests/:id/approve", requirePermission("corrections.review"), async (req, res): Promise<void> => {
  const params = ApproveCorrectionRequestParams.safeParse(req.params);
  const parsed = ApproveCorrectionRequestBody.safeParse(req.body ?? {});
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const [reqRow] = await db
    .select()
    .from(correctionRequestsTable)
    .where(eq(correctionRequestsTable.id, params.data.id));
  if (!reqRow) {
    res.status(404).json({ error: "Sorğu tapılmadı" });
    return;
  }
  if (reqRow.status !== "pending") {
    res.status(400).json({ error: "Sorğuya artıq baxılıb" });
    return;
  }
  try {
    await applyCorrection(reqRow.recordId, reqRow.field, reqRow.afterValue, req.user!, reqRow.reason, reqRow.beforeValue);
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, ...err.extra });
      return;
    }
    throw err;
  }
  const [updated] = await db
    .update(correctionRequestsTable)
    .set({
      status: "approved",
      reviewedById: req.user!.id,
      reviewedAt: new Date(),
      reviewComment: parsed.data.comment?.trim() || null,
    })
    .where(eq(correctionRequestsTable.id, reqRow.id))
    .returning();
  await logFromRequest(req, {
    action: "correction.approve",
    entityType: "correction_request",
    entityId: reqRow.id,
    recordId: reqRow.recordId,
    summary: `Qeyd №${reqRow.recordId} düzəliş sorğusu təsdiqləndi: ${fieldLabel(reqRow.field)} → «${reqRow.afterValue ?? "—"}»`,
    details: { field: reqRow.field, before: reqRow.beforeValue, after: reqRow.afterValue, comment: parsed.data.comment },
  });
  const [s] = await serializeCorrectionRequests([updated!]);
  res.json(ApproveCorrectionRequestResponse.parse(s));
});

router.post("/correction-requests/:id/reject", requirePermission("corrections.review"), async (req, res): Promise<void> => {
  const params = RejectCorrectionRequestParams.safeParse(req.params);
  const parsed = RejectCorrectionRequestBody.safeParse(req.body ?? {});
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: "Yanlış sorğu" });
    return;
  }
  const [reqRow] = await db
    .select()
    .from(correctionRequestsTable)
    .where(eq(correctionRequestsTable.id, params.data.id));
  if (!reqRow) {
    res.status(404).json({ error: "Sorğu tapılmadı" });
    return;
  }
  if (reqRow.status !== "pending") {
    res.status(400).json({ error: "Sorğuya artıq baxılıb" });
    return;
  }
  const [updated] = await db
    .update(correctionRequestsTable)
    .set({
      status: "rejected",
      reviewedById: req.user!.id,
      reviewedAt: new Date(),
      reviewComment: parsed.data.comment?.trim() || null,
    })
    .where(eq(correctionRequestsTable.id, reqRow.id))
    .returning();
  await logFromRequest(req, {
    action: "correction.reject",
    entityType: "correction_request",
    entityId: reqRow.id,
    recordId: reqRow.recordId,
    summary: `Qeyd №${reqRow.recordId} düzəliş sorğusu rədd edildi: ${fieldLabel(reqRow.field)}`,
    details: { field: reqRow.field, comment: parsed.data.comment },
  });
  const [s] = await serializeCorrectionRequests([updated!]);
  res.json(RejectCorrectionRequestResponse.parse(s));
});

export default router;
