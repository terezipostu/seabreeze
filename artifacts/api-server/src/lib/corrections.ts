import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  db, correctionRequestsTable,
  recordsTable,
  type CorrectionRequestRow,
  type User,
  type Direction,
  type Unit,
} from "@workspace/db";
import { snapshot, loadUserNames, updateRecord, HttpError, getRecordRow, loadLines, requireBothWeights, type RecordUpdateInput } from "./records";
import { fieldLabel, CORRECTABLE_FIELDS, DIRECTION_LABELS, UNIT_LABELS } from "./meta";
import { parseBakuDateTime } from "./time";

export function pendingCorrectionsQuery(userId: number | SQL, reviewer: boolean) {
  const c = correctionRequestsTable;
  return db.select({ pending: sql<number>`count(*)::int` }).from(c)
    .where(and(eq(c.status, "pending"), reviewer ? undefined : eq(c.requestedById, userId)));
}

export async function serializeCorrectionRequests(rows: CorrectionRequestRow[]) {
  const recordIds = [...new Set(rows.map((r) => r.recordId))];
  if (!recordIds.length) return [];
  const [records, users] = await Promise.all([
    db.select({
      id: recordsTable.id,
      plateNumber: recordsTable.plateNumber,
      operationType: recordsTable.operationType,
    }).from(recordsTable).where(inArray(recordsTable.id, recordIds)),
    loadUserNames(rows.flatMap((r) => [r.requestedById, r.reviewedById])),
  ]);
  const rMap = new Map(records.map((r) => [r.id, r]));
  return rows.map((r) => {
    const rec = rMap.get(r.recordId);
    return formatCorrection(r, rec, users.get(r.requestedById), r.reviewedById ? users.get(r.reviewedById) : null);
  });
}

export function formatCorrection(
  r: CorrectionRequestRow,
  rec: { plateNumber: string; operationType: typeof recordsTable.$inferSelect.operationType } | undefined,
  requestedBy: string | null | undefined,
  reviewedBy: string | null | undefined,
) {
  return {
    id: r.id,
    recordId: r.recordId,
    recordPlateNumber: rec?.plateNumber ?? "",
    recordOperationType: rec?.operationType ?? "unassigned",
    field: r.field,
    fieldLabel: fieldLabel(r.field),
    beforeValue: r.beforeValue,
    afterValue: r.afterValue,
    reason: r.reason,
    status: r.status,
    requestedById: r.requestedById,
    requestedByName: requestedBy ?? "",
    createdAt: r.createdAt,
    reviewedById: r.reviewedById,
    reviewedByName: reviewedBy ?? null,
    reviewedAt: r.reviewedAt,
    reviewComment: r.reviewComment,
  };
}

function parseNumber(v: string | null): number | null {
  if (v === null || v.trim() === "") return null;
  const n = Number(v.replace(/\s|\u00a0/g, "").replace(",", "."));
  if (Number.isNaN(n)) throw new HttpError(400, `"${v}" rəqəm deyil`);
  return n;
}

function parseDirection(v: string | null): Direction {
  if (!v) throw new HttpError(400, "İstiqamət boş ola bilməz");
  const key = (Object.keys(DIRECTION_LABELS) as Direction[]).find(
    (k) => k === v || DIRECTION_LABELS[k].toLowerCase() === v.trim().toLowerCase(),
  );
  if (!key) throw new HttpError(400, `İstiqamət tanınmadı: ${v}`);
  return key;
}

function parseUnit(v: string | null): Unit | null {
  if (!v) return null;
  const key = (Object.keys(UNIT_LABELS) as Unit[]).find(
    (k) => k === v || UNIT_LABELS[k].toLowerCase() === v.trim().toLowerCase(),
  );
  if (!key) throw new HttpError(400, `Vahid tanınmadı: ${v}`);
  return key;
}

function parseDate(v: string | null): Date | null {
  if (v === null || v.trim() === "") return null;
  const d = parseBakuDateTime(v);
  if (!d) throw new HttpError(400, `Tarix tanınmadı: ${v}`);
  return d;
}

/**
 * Builds the record patch for a single-field correction.
 * `field` must be one of CORRECTABLE_FIELDS; values are plain strings from the request.
 * Weights are not correctable: they only come from the indicator.
 */
export async function buildCorrectionPatch(
  recordId: number,
  field: string,
  afterValue: string | null,
  expectedBefore?: string | null,
): Promise<RecordUpdateInput> {
  if (!CORRECTABLE_FIELDS.includes(field)) throw new HttpError(400, `Bu sahə düzəliş üçün açıq deyil: ${field}`);
  const existing = await getRecordRow(recordId);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (expectedBefore !== undefined) {
    const lines = (await loadLines([recordId])).get(recordId) ?? [];
    if ((snapshot(existing, lines)[field] ?? null) !== expectedBefore)
      throw new HttpError(409, "Sorğudan sonra bu sahə dəyişib. Cari məlumatı yoxlayın.");
  }
  const patch: RecordUpdateInput = { version: existing.version };
  const v = afterValue === null ? null : afterValue.trim() === "" ? null : afterValue.trim();
  switch (field) {
    case "direction":
      patch.direction = parseDirection(v);
      break;
    case "entryAt":
      patch.entryAt = parseDate(v);
      break;
    case "exitAt":
      patch.exitAt = parseDate(v);
      break;
    case "plateNumber":
      if (!v) throw new HttpError(400, "NV nömrəsi boş ola bilməz");
      patch.plateNumber = v;
      break;
    case "driverName":
      patch.driverId = null;
      patch.driverName = v;
      break;
    case "driverPhone":
      patch.driverPhone = v;
      break;
    case "senderCompany":
      patch.senderCompanyId = null;
      patch.senderCompanyName = v;
      break;
    case "receiverCompany":
      patch.receiverCompanyId = null;
      patch.receiverCompanyName = v;
      break;
    case "project":
      patch.projectId = null;
      patch.projectName = v;
      break;
    case "documentNo":
      patch.documentNo = v;
      break;
    case "documentWeightKg":
      patch.documentWeightKg = parseNumber(v);
      break;
    case "receivedBy":
      patch.receivedBy = v;
      break;
    case "note":
      patch.note = v;
      break;
    case "productName":
    case "quantity":
    case "unit": {
      const lines = (await loadLines([recordId])).get(recordId) ?? [];
      if (!lines.length) throw new HttpError(400, "Qeyddə mal sətri yoxdur");
      const mapped = lines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        quantity: l.quantity,
        unit: l.unit,
        documentWeightKg: l.documentWeightKg,
      }));
      const first = mapped[0]!;
      if (field === "productName") {
        if (!v) throw new HttpError(400, "Malın adı boş ola bilməz");
        first.productId = null;
        first.productName = v;
      } else if (field === "quantity") {
        first.quantity = parseNumber(v);
      } else {
        first.unit = parseUnit(v);
      }
      patch.lines = mapped;
      break;
    }
  }
  return patch;
}

/**
 * Refuses, already when it is asked for, a correction that could not be
 * approved as the record stands: an exit time for a weighbridge trip that
 * still lacks a weight. The missing weight is read at «Çıxışı qeyd et»; the
 * rule itself is applied again on approval (updateRecord).
 */
export function checkCorrectionRequest(
  record: { operationType: string; status: string; exitAt: Date | null; grossKg: number | null; tareKg: number | null },
  field: string,
  afterValue: string | null,
): void {
  if (field !== "exitAt" || !afterValue?.trim()) return;
  if (record.operationType !== "scale" || record.status === "archive_import" || record.exitAt !== null) return;
  requireBothWeights(record.grossKg, record.tareKg);
}

export async function applyCorrection(
  recordId: number,
  field: string,
  afterValue: string | null,
  reviewer: User,
  reason: string,
  expectedBefore?: string | null,
) {
  const patch = await buildCorrectionPatch(recordId, field, afterValue, expectedBefore);
  return updateRecord(recordId, patch, reviewer, { changeType: "correction", reason });
}
