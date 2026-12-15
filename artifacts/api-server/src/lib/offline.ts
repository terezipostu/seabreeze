import { and, eq, gte, isNotNull, lte, ne, sql } from "drizzle-orm";
import {
  db,
  recordsTable,
  receiptPrintsTable,
  receiptRangesTable,
  syncConflictsTable,
  settingsTable,
  type RecordRow,
  type SyncConflictRow,
  type SyncConflictStatus,
  type SyncOpKind,
  type User,
} from "@workspace/db";
import { SubmitOfflineOperationBody } from "@workspace/api-zod";
import { HttpError } from "./http-error";
import { can } from "./auth";
import { logActivity } from "./activity";
import { canSeeRecord, createRecordWithCargo, registrationQuery, getRecordRow, logReceiptPrint, registerExit } from "./records";
import { createdRecordDetail } from "./record-detail";
import { logCargoLink, type CargoLinkOutcome } from "./cargo-links";
import { uniqueViolation, type Tx } from "./readings";
import { OPERATION_TYPE_LABELS } from "./meta";
import { getSettings } from "./settings";
import { combine, runSnapshot, selectedRows } from "./summary-query";
import { WIPED_OPERATION_REASON, predatesWipe } from "./scale-wipe-guard";
import { formatBakuDateTime } from "./time";

/**
 * Work without connection (v2.6). The weighbridge post keeps working when the
 * internet is down: the panel stores what the operator does on the post
 * computer and delivers it afterwards, one operation per request.
 *
 * Four things hold for every delivery:
 *  - an operation is delivered only under the account that made it: the panel
 *    sends that account's id with it, and under any other session the server
 *    answers `wrong_account` before it looks at anything else (two tabs of one
 *    browser share the session cookie, so a tab left open by one operator
 *    could otherwise deliver its queue in the name of the next one);
 *  - an operation is applied once, however often it is sent (its key is stored
 *    with what it made, and a second delivery finds that);
 *  - a record keeps the receipt number it was printed with (the post computer
 *    numbers from a block set aside for it out of the server's own sequence);
 *  - an operation that cannot be applied overwrites nothing and is not stored
 *    on the server: it stays on the post computer with the reason and is sent
 *    again by itself (no Admin step; the permission and data rules still hold).
 */

/** How many receipt numbers one request sets aside. */
export const RANGE_BLOCK = 200;
/** A browser may not hold more unused numbers than this; a request beyond it is refused. */
export const DEVICE_MAX_UNUSED = 600;

export const SYNC_OP_KIND_LABELS: Record<SyncOpKind, string> = {
  record: "Yeni tərəzi qeydi",
  exit: "Çıxışın qeydi",
  print: "Qəbzin çapı",
};

export const SYNC_CONFLICT_STATUS_LABELS: Record<SyncConflictStatus, string> = {
  pending_check: "Yoxlama gözləyir",
  accepted: "Qəbul edildi",
  closed: "Bağlandı",
};

/** One operation as the panel sends it (already validated against the API schema). */
export type PostOperation = ReturnType<typeof SubmitOfflineOperationBody.parse>;

/** The `code` of the 409 that says: this session is not the account the operation was made under. */
export const WRONG_ACCOUNT = "wrong_account";

/**
 * An operation belongs to the account that made it at the post. Checked before
 * anything else, so under another session nothing is applied, nothing is kept
 * for a check and nothing is told about where the operation stands.
 */
function requireOwnAccount(op: Pick<PostOperation, "userId">, actor: User): void {
  if (op.userId !== actor.id)
    throw new HttpError(409, "Bu əməliyyat başqa hesabla edilib; onu yalnız həmin hesab göndərə bilər", {
      code: WRONG_ACCOUNT,
    });
}

export type OperationResult = {
  clientKey: string;
  state: "applied" | "conflict" | "closed";
  detail?: ReturnType<typeof createdRecordDetail>;
  duplicate: boolean;
  recordId: number | null;
  receiptNo: string | null;
  reason: string | null;
  note: string | null;
};

type Standing = Omit<OperationResult, "clientKey" | "duplicate">;
type RecordRef = Pick<RecordRow, "id" | "receiptNo" | "plateNumber">;

// ---------------------------------------------------------------- receipt number blocks

async function unusedNumbers(tx: Tx, deviceKey: string): Promise<number> {
  // `spent` — numbers taken by records (or operations waiting for a check) that the one-time reset removed.
  const [issued] = await tx
    .select({
      n: sql<number>`coalesce(sum(${receiptRangesTable.toNo} - ${receiptRangesTable.fromNo} + 1), 0)::int`,
      spent: sql<number>`coalesce(sum(${receiptRangesTable.usedBeforeReset}), 0)::int`,
    })
    .from(receiptRangesTable)
    .where(eq(receiptRangesTable.deviceKey, deviceKey));
  // The CASE keeps the cast away from receipt numbers of another shape (records made before v2.6).
  const [used] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(recordsTable)
    .where(
      and(
        isNotNull(recordsTable.clientKey),
        sql`exists (select 1 from ${receiptRangesTable} g where g.device_key = ${deviceKey} and (case when ${recordsTable.receiptNo} ~ '^[0-9]{2}-[0-9]+$' then split_part(${recordsTable.receiptNo}, '-', 2)::int end) between g.from_no and g.to_no)`,
      ),
    );
  // A record that waits for a check (or was closed) holds its number as well.
  const [held] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(syncConflictsTable)
    .where(
      and(
        eq(syncConflictsTable.deviceKey, deviceKey),
        eq(syncConflictsTable.kind, "record"),
        ne(syncConflictsTable.status, "accepted"),
      ),
    );
  return (issued?.n ?? 0) - (issued?.spent ?? 0) - (used?.n ?? 0) - (held?.n ?? 0);
}

/**
 * Sets the next block of the receipt sequence aside for one browser. The
 * counter moves in the same transaction, so the server itself and every other
 * browser number past the block.
 *
 * The browser names each request with a key and keeps it until the answer is
 * stored. A request repeated with the same key — the answer was lost on the
 * way, or the page was closed before it was written down — gets the same
 * block again: no number is wasted and the browser is not left holding blocks
 * it never received.
 */
export async function issueReceiptRange(
  deviceKey: string,
  requestKey: string,
  actor: User,
): Promise<{ from: number; to: number }> {
  await getSettings(); // makes sure the settings row exists
  return db.transaction(async (tx) => {
    // Taking the counter row first makes two requests wait for each other.
    await tx.select({ id: settingsTable.id }).from(settingsTable).where(eq(settingsTable.id, 1)).for("update");
    const [again] = await tx
      .select({ from: receiptRangesTable.fromNo, to: receiptRangesTable.toNo })
      .from(receiptRangesTable)
      .where(and(eq(receiptRangesTable.deviceKey, deviceKey), eq(receiptRangesTable.requestKey, requestKey)));
    if (again) return again;
    const [row] = await tx
      .update(settingsTable)
      .set({ receiptCounter: sql`${settingsTable.receiptCounter} + ${RANGE_BLOCK}` })
      .where(eq(settingsTable.id, 1))
      .returning({ counter: settingsTable.receiptCounter });
    if (!row) throw new Error("settings row is missing");
    // Thrown inside the transaction, so the counter does not move for a refused request.
    if ((await unusedNumbers(tx, deviceKey)) + RANGE_BLOCK > DEVICE_MAX_UNUSED)
      throw new HttpError(409, "Bu kompüterə ayrılmış qəbz nömrələri hələ istifadə olunmayıb");
    const from = row.counter - RANGE_BLOCK + 1;
    const hidden = actor.role === "super_admin"; // Super Admin leaves no trace
    await tx.insert(receiptRangesTable).values({
      deviceKey,
      fromNo: from,
      toNo: row.counter,
      requestKey,
      issuedToId: hidden ? null : actor.id,
      issuedToName: hidden ? null : actor.fullName,
    });
    return { from, to: row.counter };
  });
}

const RECEIPT_NO = /^\d{2}-(\d{6,9})$/;

function receiptCounter(receiptNo: string) {
  const m = RECEIPT_NO.exec(receiptNo);
  const counter = m ? Number(m[1]) : NaN;
  return m && m[1] === String(counter).padStart(6, "0") ? counter : null;
}

function receiptCheckQuery(op: PostOperation) {
  const receiptNo = op.kind === "record" ? op.receiptNo ?? "" : "";
  const counter = receiptCounter(receiptNo);
  const taken = db.select({ id: recordsTable.id }).from(recordsTable)
    .where(eq(recordsTable.receiptNo, receiptNo)).limit(1);
  const fields = { takenId: sql<number | null>`(${taken})` };
  return selectedRows(fields, db.select(fields).from(receiptRangesTable)
    .where(counter === null ? sql`false` : and(
      eq(receiptRangesTable.deviceKey, op.deviceKey),
      lte(receiptRangesTable.fromNo, counter),
      gte(receiptRangesTable.toNo, counter),
    )).limit(1));
}

/** Keep validation after the idempotency, wipe and account checks. */
function requireDeviceNumber(receiptNo: string, range?: { takenId: number | null }): void {
  if (receiptCounter(receiptNo) === null) throw new HttpError(400, "Qəbz nömrəsi düzgün deyil");
  if (!range) throw new HttpError(409, `Qəbz №${receiptNo} bu kompüterə ayrılmış nömrələrdən deyil`);
  if (range.takenId != null)
    throw new HttpError(409, `Qəbz №${receiptNo} artıq başqa qeyddədir (qeyd №${range.takenId})`, {
      existingRecordId: range.takenId,
    });
}

// ---------------------------------------------------------------- what is already stored

/** The record an operation made, when it was applied before. */
function appliedRecordQuery(op: Pick<PostOperation, "clientKey" | "kind">) {
  const cols = { id: recordsTable.id, receiptNo: recordsTable.receiptNo };
  if (op.kind === "record" || op.kind === "exit") {
    const key = op.kind === "record" ? recordsTable.clientKey : recordsTable.exitClientKey;
    return selectedRows(cols, db.select(cols).from(recordsTable).where(eq(key, op.clientKey)));
  }
  return selectedRows(cols, db.select(cols).from(receiptPrintsTable)
    .innerJoin(recordsTable, eq(recordsTable.id, receiptPrintsTable.recordId))
    .where(eq(receiptPrintsTable.clientKey, op.clientKey)));
}

async function conflictByKey(clientKey: string): Promise<SyncConflictRow | null> {
  const [row] = await db.select().from(syncConflictsTable).where(eq(syncConflictsTable.clientKey, clientKey));
  return row ?? null;
}

/** Where an operation stands when the server has seen it before; null when it is new. */
function standingQuery(op: Pick<PostOperation, "clientKey" | "kind">) {
  const c = syncConflictsTable;
  const fields = { recordId: c.recordId, receiptNo: c.receiptNo, status: c.status, reason: c.reason, resolutionNote: c.resolutionNote };
  const conflict = selectedRows(fields, db.select(fields).from(c).where(eq(c.clientKey, op.clientKey)));
  return combine([appliedRecordQuery(op), conflict], ([record], [kept]): Standing | null => {
    if (record) return { state: "applied", recordId: record.id, receiptNo: record.receiptNo, reason: null, note: null };
    if (!kept) return null;
    const about = { recordId: kept.recordId, receiptNo: kept.receiptNo };
    // Kept by the earlier «yoxlama» stage and never decided: it is tried again like any new delivery.
    if (kept.status === "pending_check") return null;
    if (kept.status === "closed") return { state: "closed", ...about, reason: kept.reason, note: kept.resolutionNote };
    // Accepted, and what it made leaves no key behind (a print by Super Admin).
    return { state: "applied", ...about, reason: null, note: null };
  });
}

// All checks use one snapshot of the current database, never a cached
// approval. Receipt and reading uniqueness are also enforced at insert.
function deliveryQuery(op: PostOperation) {
  const fields = { scaleWipedAt: settingsTable.scaleWipedAt, scaleConfirmedAt: settingsTable.scaleConfirmedAt };
  const settings = selectedRows(fields, db.select(fields).from(settingsTable).where(eq(settingsTable.id, 1)));
  return combine([standingQuery(op), settings, receiptCheckQuery(op)],
    (known, [config], [range]) => ({ known, config, range }));
}

export function deliveryRegistrationQuery(op: PostOperation & { record: NonNullable<PostOperation["record"]> }) {
  return combine([deliveryQuery(op), registrationQuery(op.record)], (checks, prepared) => ({ ...checks, prepared }));
}

type DeliveryRead = ReturnType<ReturnType<typeof deliveryRegistrationQuery>["decode"]>;

async function deliveryChecks(op: PostOperation, read?: DeliveryRead) {
  const result = read ?? await runSnapshot(deliveryQuery(op));
  return { ...result, config: result.config ?? await getSettings(), prepared: read?.prepared };
}

// ---------------------------------------------------------------- applying one operation

/** The rules that may be waived for one delivery; no delivery waives any. */
type Waived = { connection: boolean; permission: boolean };
const NOTHING_WAIVED: Waived = { connection: false, permission: false };

async function targetRecord(op: Pick<PostOperation, "recordId" | "recordClientKey">): Promise<RecordRow> {
  if (op.recordId) {
    const row = await getRecordRow(op.recordId);
    if (!row) throw new HttpError(404, "Qeyd tapılmadı");
    return row;
  }
  if (!op.recordClientKey) throw new HttpError(400, "Əməliyyatın hansı qeydə aid olduğu göstərilməyib");
  const [row] = await db.select().from(recordsTable).where(eq(recordsTable.clientKey, op.recordClientKey));
  if (row) return row;
  const parent = await conflictByKey(op.recordClientKey);
  const name = parent?.receiptNo ? ` (qəbz №${parent.receiptNo})` : "";
  if (parent?.status === "closed") throw new HttpError(409, `Aid olduğu qeyd${name} yoxlamada bağlanıb`);
  throw new HttpError(409, "Aid olduğu qeyd serverə çatmayıb");
}

/**
 * Applies one operation through the same functions the panel's ordinary
 * requests use, so every rule of a weighbridge record holds here too: the
 * readings are decoded again, an exit needs both weights, Brutto may not be
 * below Tara. Throws HttpError with the reason when a rule is broken.
 */
async function apply(
  op: PostOperation,
  actor: User,
  waived: Waived,
  now: Date,
  checks: Awaited<ReturnType<typeof deliveryChecks>>,
  detail: boolean,
): Promise<{ record: RecordRef; isReprint?: boolean; cargo?: CargoLinkOutcome | null; detail?: OperationResult["detail"] }> {
  // The time is the operator's; a clock that runs ahead cannot put it into the future.
  const at = op.occurredAt.getTime() > now.getTime() ? now : op.occurredAt;
  const origin = { clientKey: op.clientKey, at, skipConnectionCheck: waived.connection };
  const allowed = (permission: "records.create.scale" | "records.exit" | "records.print") =>
    waived.permission || can(actor, permission);

  if (op.kind === "record") {
    if (!op.record || !op.receiptNo) throw new HttpError(400, "Qeydin məlumatı göndərilməyib");
    if (op.record.operationType !== "scale")
      throw new HttpError(400, `Oflayn yalnız «${OPERATION_TYPE_LABELS.scale}» növündə qeyd yaradılır`);
    if (!allowed("records.create.scale"))
      throw new HttpError(403, `${OPERATION_TYPE_LABELS.scale} növündə qeyd yaratmaq icazəniz yoxdur`);
    requireDeviceNumber(op.receiptNo, checks.range);
    try {
      // Mərkəzi Anbar: the operator is still at the form only while the operation is sent to be
      // refused on an error. Delivered after the fact, a weighing is never held back by its
      // cargo — it is stored without the link and the journal says why.
      const lenientCargo = op.onConflict === "store" || waived.permission;
      const result = await createRecordWithCargo(
        op.record,
        actor,
        { ...origin, receiptNo: op.receiptNo, receivedAt: now },
        { lenientCargo, detail, operatorForm: true, connection: checks.config, prepared: checks.prepared, journal: { late: lateLabel(op, now) } },
      );
      return { record: result.created, cargo: result.cargo, detail: detail ? createdRecordDetail(result, actor) : undefined };
    } catch (err) {
      // Two different records sent with one number at the same moment: the index lets one through.
      if (uniqueViolation(err) === "records_receipt_no_uq")
        throw new HttpError(409, `Qəbz №${op.receiptNo} artıq başqa qeyddədir`);
      throw err;
    }
  }

  const target = await targetRecord(op);
  // A record outside the operator's scope is reported as missing, not as forbidden.
  if (!waived.permission && !canSeeRecord(actor, target)) throw new HttpError(404, "Qeyd tapılmadı");

  if (op.kind === "exit") {
    if (!op.exit) throw new HttpError(400, "Çıxış vaxtı tələb olunur");
    if (!allowed("records.exit")) throw new HttpError(403, "Çıxışı qeyd etmək icazəniz yoxdur");
    if (target.operationType !== "scale")
      throw new HttpError(400, `Oflayn çıxış yalnız «${OPERATION_TYPE_LABELS.scale}» qeydi üçün qeyd edilir`);
    return { record: await registerExit(target.id, op.exit, actor, origin) };
  }

  if (!allowed("records.print")) throw new HttpError(403, "Qəbzi çap etmək icazəniz yoxdur");
  const { record, isReprint } = await logReceiptPrint(target.id, actor, origin);
  return { record, isReprint };
}

function lateLabel(op: PostOperation, now: Date) {
  return now.getTime() - op.occurredAt.getTime() > 60_000
    ? ` (oflayn edilib: ${formatBakuDateTime(op.occurredAt)})` : "";
}

/** The journal line of an applied operation — the same text as for the panel's ordinary request. */
async function logApplied(
  op: PostOperation,
  actor: User,
  done: { record: RecordRef; isReprint?: boolean; cargo?: CargoLinkOutcome | null },
  now: Date,
): Promise<void> {
  const { record } = done;
  const late = lateLabel(op, now);
  if (op.kind === "record") {
    // Creation was journalled by the atomic record write.
    if (done.cargo && !(done.cargo.linked && done.cargo.opened)) await logCargoLink(actor, record.id, done.cargo);
  } else if (op.kind === "exit") {
    await logActivity(actor, {
      action: "record.exit",
      entityType: "record",
      entityId: record.id,
      recordId: record.id,
      summary: `Qeyd №${record.id}: ${record.plateNumber} çıxışı qeyd edildi${late}`,
      details: { offline: !!late },
    });
  } else {
    await logActivity(actor, {
      action: "record.print",
      entityType: "record",
      entityId: record.id,
      recordId: record.id,
      summary: `Qeyd №${record.id}: qəbz №${record.receiptNo} ${done.isReprint ? "təkrar çap edildi" : "çap edildi"}${late}`,
      details: { receiptNo: record.receiptNo, reprint: !!done.isReprint, offline: !!late },
    });
  }
}

// ---------------------------------------------------------------- delivering one operation

/**
 * Delivers one operation. A broken rule comes back as the ordinary error and
 * nothing is stored on the server: the operation stays on the post computer
 * with that reason and is sent again by itself (there is no Admin check).
 * `onConflict: "reject"` — the operator is still at the form; `"store"` — the
 * operation is delivered after the fact, so a weighing is not held back by its
 * cargo link (it is stored without the link and the journal says why).
 */
export async function submitOperation(op: PostOperation, actor: User, read?: DeliveryRead, detail = false): Promise<OperationResult> {
  requireOwnAccount(op, actor);
  const checks = await deliveryChecks(op, read);
  const { known } = checks;
  if (known) return { clientKey: op.clientKey, duplicate: true, ...known };
  // Made before the Tərəzi data was wiped and kept on a post computer since: it must not bring the wiped data back.
  if (predatesWipe(op.occurredAt, checks.config.scaleWipedAt))
    return { clientKey: op.clientKey, state: "closed", duplicate: false, recordId: null, receiptNo: null, reason: WIPED_OPERATION_REASON, note: null };

  const now = new Date();
  try {
    const done = await apply(op, actor, NOTHING_WAIVED, now, checks, detail);
    await logApplied(op, actor, done, now);
    return {
      clientKey: op.clientKey,
      state: "applied",
      duplicate: false,
      ...(done.detail && { detail: done.detail }),
      recordId: done.record.id,
      receiptNo: done.record.receiptNo,
      reason: null,
      note: null,
    };
  } catch (err) {
    // The same operation sent twice at once: the other request stored it, so there is nothing to report here.
    const twin = await runSnapshot(standingQuery(op));
    if (twin) return { clientKey: op.clientKey, duplicate: true, ...twin };
    throw err;
  }
}
