/**
 * Processing the stored source rows: what each row is, whether the system
 * already holds the operation, and — when it is a new one — the record made
 * from it. One import is processed at a time; a run that stopped half-way
 * continues with the rows that have no result yet.
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  db,
  importSessionsTable,
  importRowsTable,
  importPeriodTotalsTable,
  recordsTable,
  recordLinesTable,
  recordVersionsTable,
  usersTable,
  type ImportSessionRow,
  type ImportSheetRow,
  type ImportRowRow,
  type ImportRowOutcome,
  type ImportPreviewJson,
  type ImportReviewDecision,
  type InsertRecord,
  type InsertRecordLine,
  type OperationType,
  type User,
} from "@workspace/db";
import { catalogName } from "../catalog-aliases";
import { CatalogCache, resolveCompany, resolveDriver, resolveProduct, resolveProject, resolveVehicle } from "../catalogs";
import { effectiveAt, historicalWeightSource } from "../records";
import { HttpError } from "../http-error";
import { changed } from "../live-updates";
import { linkCentralWarehouseBatch } from "../cargo-reconcile";
import { logActivity } from "../activity";
import { logger } from "../logger";
import { shutdownWork } from "../shutdown-work";
import { bakuDateString } from "../time";
import type { Tx } from "../readings";
import { dryRunHauling, fixHaulingRows, processHaulingSession } from "../hauling/history/process";
import {
  buildPlan,
  classifyRow,
  normText,
  REASON_LABELS,
  type ColumnPlan,
  type ParsedOperation,
  type RowResult,
} from "./parse";
import {
  BUSY_MESSAGE,
  ImportStop,
  RowsChanged,
  compareReasons,
  loadSession,
  loadSheets,
  serializeRows,
  sessionCounts,
  sessionProblem,
  sheetSettings,
  onImportSettling,
  requestImportLock,
  tryImportLock,
  withImportLock,
  type ImportLock,
} from "./sessions";

const BATCH = 500;
const DRY_PAGE = 2000;
const DAY_MS = 86400000;

export type StoredRow = Pick<ImportRowRow, "id" | "rowNo" | "cells" | "fixes" | "decision">;

const STORED_ROW = {
  id: importRowsTable.id,
  rowNo: importRowsTable.rowNo,
  cells: importRowsTable.cells,
  fixes: importRowsTable.fixes,
  decision: importRowsTable.decision,
};

/** What a row becomes once it has been compared with what the system already holds. */
export type Verdict = {
  row: StoredRow;
  result: RowResult;
  outcome: ImportRowOutcome;
  code: string | null;
  reason: string | null;
  /** `duplicate` / `review`: the record the row repeats or may repeat. */
  matchId: number | null;
};

// ---------------------------------------------------------------- comparison with what is already there

/**
 * What the sheets tried earlier in one dry run would make. Nothing of a dry
 * run is saved, so the later sheets are compared with this instead.
 */
class Simulation {
  private signatures = new Map<string, number>();
  private identities = new Set<string>();
  private totals = new Set<string>();
  private sheet = {
    signatures: new Map<string, number>(),
    identities: new Set<string>(),
    totals: new Set<string>(),
    used: new Map<string, number>(),
  };

  /** Rows of one sheet are never compared with each other: what a sheet would make is seen by the next sheets only. */
  nextSheet(): void {
    for (const [sig, n] of this.sheet.signatures) this.signatures.set(sig, (this.signatures.get(sig) ?? 0) + n);
    for (const key of this.sheet.identities) this.identities.add(key);
    for (const sig of this.sheet.totals) this.totals.add(sig);
    this.sheet = { signatures: new Map(), identities: new Set(), totals: new Set(), used: new Map() };
  }

  /** One simulated record with these values is matched by one row of the current sheet, not by all of them. */
  takeSignature(sig: string): boolean {
    const used = this.sheet.used.get(sig) ?? 0;
    if (used >= (this.signatures.get(sig) ?? 0)) return false;
    this.sheet.used.set(sig, used + 1);
    return true;
  }

  hasSignature(sig: string): boolean {
    return (this.signatures.get(sig) ?? 0) > 0;
  }

  hasIdentity(key: string): boolean {
    return this.identities.has(key);
  }

  hasTotal(sig: string): boolean {
    return this.totals.has(sig);
  }

  addRecord(sig: string, key: string | null): void {
    this.sheet.signatures.set(sig, (this.sheet.signatures.get(sig) ?? 0) + 1);
    if (key) this.sheet.identities.add(key);
  }

  addTotal(sig: string): void {
    this.sheet.totals.add(sig);
  }
}

type PanelRecord = { id: number; type: OperationType; day: string; doc: string; receipt: string };

function identityReason(key: string): string {
  return key.startsWith("t|")
    ? "Eyni tarix, NV və giriş vaxtı üzrə fərqli dəyərli əməliyyat artıq sistemdədir"
    : "Eyni tarix, NV və sənəd nömrəsi üzrə fərqli dəyərli əməliyyat artıq sistemdədir";
}

/**
 * Compares the rows of one sheet with the records made from other sheets and
 * with the records made in the panel:
 *  - every value the same as a row another sheet made a record from — the
 *    same line of bookkeeping, nothing is added (one row per such record:
 *    three equal lines against two records leave one line over, and that
 *    one is doubtful);
 *  - the same type, day, vehicle and document (or entry time) with other
 *    values — doubtful, waits for a decision;
 *  - a record made in the panel for the same type, day, vehicle and document
 *    or receipt number — doubtful as well.
 * Rows of the same sheet are never merged with each other, and a number
 * alone never makes two rows the same operation.
 */
class Matcher {
  private free = new Map<string, number[]>();
  private taken = new Set<number>();
  private identities = new Map<string, number>();
  private panel = new Map<string, PanelRecord[]>();
  private knownTotals = new Set<string>();

  constructor(
    private readonly sheetId: number,
    private readonly sim: Simulation | null = null,
  ) {}

  /** Looks up, for one batch of rows, everything `decide` needs. */
  async prepare(results: RowResult[]): Promise<void> {
    this.free.clear();
    this.identities.clear();
    this.panel.clear();
    this.knownTotals.clear();

    const ops = results.filter((r) => r.outcome === "record" && r.op && r.signature);
    const signatures = [...new Set(ops.map((r) => r.signature!))];
    if (signatures.length) {
      const rows = await db
        .select({
          signature: importRowsTable.signature,
          recordId: importRowsTable.recordId,
          sheetId: importRowsTable.sheetId,
          outcome: importRowsTable.outcome,
        })
        .from(importRowsTable)
        .where(
          and(
            inArray(importRowsTable.signature, signatures),
            inArray(importRowsTable.outcome, ["record", "duplicate"]),
            isNotNull(importRowsTable.recordId),
          ),
        )
        .orderBy(asc(importRowsTable.id));
      for (const r of rows) {
        if (r.sheetId === this.sheetId) {
          // a record of another sheet this sheet has already matched with one of its rows
          if (r.outcome === "duplicate") this.taken.add(r.recordId!);
          continue;
        }
        if (r.outcome !== "record") continue;
        const list = this.free.get(r.signature!) ?? [];
        list.push(r.recordId!);
        this.free.set(r.signature!, list);
      }
    }

    const keys = [...new Set(ops.map((r) => r.identityKey).filter((k): k is string => !!k))];
    if (keys.length) {
      const rows = await db
        .select({ key: importRowsTable.identityKey, recordId: importRowsTable.recordId })
        .from(importRowsTable)
        .where(
          and(
            inArray(importRowsTable.identityKey, keys),
            eq(importRowsTable.outcome, "record"),
            ne(importRowsTable.sheetId, this.sheetId),
            isNotNull(importRowsTable.recordId),
          ),
        )
        .orderBy(asc(importRowsTable.id));
      for (const r of rows) if (!this.identities.has(r.key!)) this.identities.set(r.key!, r.recordId!);
    }

    const totals = [...new Set(results.filter((r) => r.code === "period_total" && r.signature).map((r) => r.signature!))];
    if (totals.length) {
      const rows = await db
        .selectDistinct({ signature: importRowsTable.signature })
        .from(importRowsTable)
        .where(
          and(
            inArray(importRowsTable.signature, totals),
            eq(importRowsTable.outcome, "total"),
            eq(importRowsTable.reasonCode, "period_total"),
            ne(importRowsTable.sheetId, this.sheetId),
          ),
        );
      for (const r of rows) this.knownTotals.add(r.signature!);
    }

    await this.loadPanel(ops.map((r) => r.op!));
  }

  private async loadPanel(ops: ParsedOperation[]): Promise<void> {
    const numbered = ops.filter((op) => op.plateNumber && (op.documentNo || op.originalReceiptNo));
    if (!numbered.length) return;
    const plates = [...new Set(numbered.map((op) => op.plateNumber))];
    let from = Number.POSITIVE_INFINITY;
    let to = Number.NEGATIVE_INFINITY;
    for (const op of numbered) {
      const t = op.operationDate.getTime();
      if (t < from) from = t;
      if (t > to) to = t;
    }
    const rows = await db
      .select({
        id: recordsTable.id,
        type: recordsTable.operationType,
        plate: recordsTable.plateNumber,
        at: sql<Date>`${effectiveAt}`.mapWith(recordsTable.createdAt),
        documentNo: recordsTable.documentNo,
        receiptNo: recordsTable.receiptNo,
      })
      .from(recordsTable)
      .where(
        and(
          eq(recordsTable.origin, "panel"),
          inArray(recordsTable.plateNumber, plates),
          gte(effectiveAt, new Date(from)),
          lt(effectiveAt, new Date(to + DAY_MS)),
        ),
      )
      .orderBy(asc(recordsTable.id));
    for (const r of rows) {
      const list = this.panel.get(r.plate) ?? [];
      list.push({ id: r.id, type: r.type, day: bakuDateString(r.at), doc: normText(r.documentNo), receipt: normText(r.receiptNo) });
      this.panel.set(r.plate, list);
    }
  }

  private panelMatch(op: ParsedOperation): PanelRecord | null {
    const doc = normText(op.documentNo);
    const receipt = normText(op.originalReceiptNo);
    if (!op.plateNumber || (!doc && !receipt)) return null;
    const day = bakuDateString(op.operationDate);
    for (const p of this.panel.get(op.plateNumber) ?? []) {
      if (p.type !== op.operationType || p.day !== day) continue;
      if ((doc && p.doc === doc) || (receipt && p.receipt === receipt)) return p;
    }
    return null;
  }

  /** Call for the rows of a batch in sheet order. */
  decide(row: StoredRow, result: RowResult): Verdict {
    const keep = (): Verdict => ({ row, result, outcome: result.outcome, code: result.code, reason: result.reason, matchId: null });
    const repeat = (code: string, matchId: number | null): Verdict => ({
      row,
      result,
      outcome: "duplicate",
      code,
      reason: REASON_LABELS[code]!,
      matchId,
    });

    if (result.code === "period_total" && result.signature) {
      if (this.knownTotals.has(result.signature) || this.sim?.hasTotal(result.signature)) return repeat("same_total", null);
      this.sim?.addTotal(result.signature);
      return keep();
    }
    if (result.outcome !== "record" || !result.op || !result.signature) return keep();

    const free = this.free.get(result.signature)?.find((id) => !this.taken.has(id));
    if (free !== undefined) {
      this.taken.add(free);
      return repeat("same_values", free);
    }
    if (this.sim?.takeSignature(result.signature)) return repeat("same_values", null);

    // «Ayrı əməliyyatdır» was answered for this row before: it is not asked again.
    if (row.decision !== "separate") {
      let match: { code: string; reason: string; recordId: number | null } | null = null;
      // The same values are there already, only fewer times than this sheet repeats them.
      const equal = this.free.get(result.signature);
      if (equal?.length || this.sim?.hasSignature(result.signature))
        match = { code: "same_values_extra", reason: REASON_LABELS["same_values_extra"]!, recordId: equal?.[0] ?? null };
      const key = result.identityKey;
      if (!match && key) {
        const known = this.identities.get(key);
        if (known !== undefined || this.sim?.hasIdentity(key))
          match = { code: "same_identity", reason: identityReason(key), recordId: known ?? null };
      }
      if (!match) {
        const p = this.panelMatch(result.op);
        if (p) match = { code: "panel_record", reason: REASON_LABELS["panel_record"]!, recordId: p.id };
      }
      if (match) {
        // «Eyni əməliyyatdır» holds only while the operation it was compared with is still there.
        if (row.decision === "same") return repeat("decided_same", match.recordId);
        return { row, result, outcome: "review", code: match.code, reason: match.reason, matchId: match.recordId };
      }
    }
    this.sim?.addRecord(result.signature, result.identityKey);
    return keep();
  }

  /** A match that was not saved after all. */
  release(recordId: number): void {
    this.taken.delete(recordId);
  }
}

// ---------------------------------------------------------------- making records

type RunContext = {
  session: ImportSessionRow;
  /** The account the records are made under. */
  creator: User;
  cache: CatalogCache;
  lock: ImportLock;
};

type SheetContext = { sheet: ImportSheetRow; plan: ColumnPlan; matcher: Matcher };

function sheetContext(sheet: ImportSheetRow): SheetContext {
  return { sheet, plan: buildPlan(sheetSettings(sheet)), matcher: new Matcher(sheet.id) };
}

type Prepared = { record: InsertRecord; line: Omit<InsertRecordLine, "recordId"> | null };

/**
 * The record of one historical operation. Except for approved catalog merges, names are stored as the source
 * writes them; the catalog entry they belong to is only linked. Nothing the
 * source does not give is filled in.
 */
async function prepareRecord(ctx: RunContext, row: StoredRow, op: ParsedOperation): Promise<Prepared> {
  const by = ctx.creator.id;
  const vehicle = op.plateNumber ? await resolveVehicle(op.plateNumber, op.vehicleMake, by, ctx.cache) : null;
  // the phone of a driver card is not replaced by one from an old sheet
  const driver = await resolveDriver(null, op.driverName, null, by, ctx.cache);
  const sender = await resolveCompany(null, op.senderCompany, by, ctx.cache);
  const receiver = await resolveCompany(null, op.receiverCompany, by, ctx.cache);
  const project = await resolveProject(null, op.project, by, ctx.cache);
  const product = op.productName ? await resolveProduct(null, op.productName, op.unit, by, ctx.cache) : null;
  return {
    record: {
      operationType: op.operationType,
      direction: op.direction,
      status: "active",
      origin: "historical_excel",
      operationDate: op.operationDate,
      entryAt: op.entryAt,
      exitAt: op.exitAt,
      plateNumber: op.plateNumber,
      vehicleId: vehicle?.id ?? null,
      vehicleMake: op.vehicleMake,
      driverId: driver?.id ?? null,
      driverName: op.driverName,
      driverPhone: op.driverPhone,
      senderCompanyId: sender?.id ?? null,
      senderCompanyName: catalogName(op.senderCompany),
      receiverCompanyId: receiver?.id ?? null,
      receiverCompanyName: catalogName(op.receiverCompany),
      projectId: project?.id ?? null,
      projectName: catalogName(op.project),
      documentNo: op.documentNo,
      order1cNo: op.order1cNo,
      originalReceiptNo: op.originalReceiptNo,
      tareKg: op.tareKg,
      grossKg: op.grossKg,
      netKg: op.netKg,
      documentWeightKg: op.documentWeightKg,
      weightSource: historicalWeightSource(op),
      receivedBy: op.receivedBy,
      note: op.note,
      createdById: by,
      importSessionId: ctx.session.id,
      importRowNo: row.rowNo,
      importRowId: row.id,
      version: 1,
    },
    line: op.productName
      ? {
          productId: product?.id ?? null,
          productName: op.productName,
          quantity: op.quantity,
          unit: op.unit,
          unitText: op.unitText,
          documentWeightKg: null,
          sortOrder: 0,
        }
      : null,
  };
}

function fail(v: Verdict, err: unknown): void {
  v.outcome = "error";
  v.code = "failed";
  v.reason = `${REASON_LABELS["failed"]}: ${err instanceof Error ? err.message : String(err)}`;
  v.matchId = null;
}

/** Saves what a set of rows became — records, their lines and history, period totals, the result of every row — together. */
async function saveVerdicts(
  tx: Tx,
  ctx: RunContext,
  sheet: ImportSheetRow,
  verdicts: Verdict[],
  prepared: Map<number, Prepared>,
): Promise<void> {
  const made = new Map<number, number>();
  const making = verdicts.filter((v) => v.outcome === "record");
  if (making.length) {
    const inserted = await tx
      .insert(recordsTable)
      .values(making.map((v) => prepared.get(v.row.id)!.record))
      .returning({ id: recordsTable.id, rowId: recordsTable.importRowId });
    for (const r of inserted) if (r.rowId !== null) made.set(r.rowId, r.id);
    const lines: InsertRecordLine[] = [];
    for (const v of making) {
      const line = prepared.get(v.row.id)!.line;
      if (line) lines.push({ ...line, recordId: made.get(v.row.id)! });
    }
    if (lines.length) await tx.insert(recordLinesTable).values(lines);
    await linkCentralWarehouseBatch(tx, making.map(({ row }) => {
      const r = prepared.get(row.id)!.record;
      return { id: made.get(row.id)!, direction: r.direction, projectName: r.projectName,
        receiverCompanyName: r.receiverCompanyName, senderCompanyName: r.senderCompanyName };
    }), ctx.creator);
    // Super Admin leaves no trace: no history row either.
    if (ctx.creator.role !== "super_admin") {
      await tx.insert(recordVersionsTable).values(
        inserted.map((r) => ({
          recordId: r.id,
          version: 1,
          changeType: "import" as const,
          changedById: ctx.creator.id,
          changedByName: ctx.creator.fullName,
          reason: `İdxal #${ctx.session.id} (${ctx.session.fileName})`,
          changes: [],
        })),
      );
    }
  }

  const totals = verdicts
    .filter((v) => v.outcome === "total")
    .flatMap((v) =>
      v.result.totals.map((t) => ({
        sessionId: ctx.session.id,
        sheetId: sheet.id,
        rowId: v.row.id,
        periodLabel: t.periodLabel,
        periodFrom: t.periodFrom,
        periodTo: t.periodTo,
        label: t.label,
        value: t.value,
        unitText: t.unitText,
      })),
    );
  if (totals.length) await tx.insert(importPeriodTotalsTable).values(totals);

  const payload = verdicts.map((v) => {
    const compared = v.outcome !== "error" && v.outcome !== "note";
    return {
      id: v.row.id,
      outcome: v.outcome,
      record_id: v.outcome === "record" ? (made.get(v.row.id) ?? null) : v.matchId,
      reason_code: v.code,
      reason: v.reason,
      warnings: v.outcome !== "error" && v.result.warnings.length ? v.result.warnings : undefined,
      signature: compared ? v.result.signature : null,
      identity_key: compared ? v.result.identityKey : null,
    };
  });
  const saved = await tx.execute(sql`
    update import_rows r
       set outcome = v.outcome,
           record_id = v.record_id,
           reason_code = v.reason_code,
           reason = v.reason,
           warnings = v.warnings,
           signature = v.signature,
           identity_key = v.identity_key,
           processed_at = now()
      from jsonb_to_recordset(${JSON.stringify(payload)}::jsonb)
        as v(id int, outcome text, record_id int, reason_code text, reason text, warnings jsonb, signature text, identity_key text)
     where r.id = v.id and r.outcome is null`);
  if ((saved.rowCount ?? 0) !== verdicts.length) throw new RowsChanged();
}

/** Classifies, compares and saves one batch of rows of a sheet (in sheet order). */
async function processBatch(ctx: RunContext, sc: SheetContext, rows: StoredRow[]): Promise<Verdict[]> {
  const results = rows.map((r) => classifyRow(sc.plan, r.cells, r.fixes));
  await sc.matcher.prepare(results);
  const verdicts = rows.map((row, i) => sc.matcher.decide(row, results[i]!));

  const prepared = new Map<number, Prepared>();
  for (const v of verdicts) {
    if (v.outcome !== "record" || !v.result.op) continue;
    try {
      prepared.set(v.row.id, await prepareRecord(ctx, v.row, v.result.op));
    } catch (err) {
      logger.warn({ err, sessionId: ctx.session.id, rowNo: v.row.rowNo }, "Import row could not be prepared");
      fail(v, err);
    }
  }

  try {
    await db.transaction((tx) => saveVerdicts(tx, ctx, sc.sheet, verdicts, prepared));
    return verdicts;
  } catch (err) {
    if (err instanceof RowsChanged) throw err;
    logger.warn({ err, sessionId: ctx.session.id, sheetId: sc.sheet.id }, "Import batch failed; saving its rows one by one");
  }

  // One row that cannot be saved must not hold back the others — unless the database itself is gone.
  await ctx.lock.ping();
  for (const v of verdicts) {
    try {
      await db.transaction((tx) => saveVerdicts(tx, ctx, sc.sheet, [v], prepared));
    } catch (err) {
      if (err instanceof RowsChanged) throw err;
      logger.warn({ err, sessionId: ctx.session.id, rowNo: v.row.rowNo }, "Import row could not be saved");
      if (v.matchId !== null) sc.matcher.release(v.matchId);
      fail(v, err);
      await db.transaction((tx) => saveVerdicts(tx, ctx, sc.sheet, [v], prepared));
    }
  }
  return verdicts;
}

// ---------------------------------------------------------------- accounts

async function loadUser(id: number | null): Promise<User | null> {
  if (id === null) return null;
  const [u] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  return u ?? null;
}

async function uploaderOf(session: ImportSessionRow): Promise<User> {
  const uploader = await loadUser(session.uploadedById);
  if (!uploader) throw new ImportStop("faylı yükləyən hesab tapılmadı");
  return uploader;
}

/** Records are made under the account that started the processing; under the uploader's when Super Admin started it. */
async function creatorFor(session: ImportSessionRow, actor: User | null): Promise<User> {
  return actor && actor.role !== "super_admin" ? actor : uploaderOf(session);
}

// ---------------------------------------------------------------- run

type Cursor = { rowNo: number; id: number };

/** Before the first row under the header: the header row itself (the largest id there can be) is never taken. */
function firstCursor(sheet: ImportSheetRow): Cursor {
  return { rowNo: sheet.headerRowNo, id: 2147483647 };
}

function pendingRows(sheet: ImportSheetRow, after: Cursor, alsoErrors = false) {
  return and(
    eq(importRowsTable.sheetId, sheet.id),
    alsoErrors ? or(isNull(importRowsTable.outcome), eq(importRowsTable.outcome, "error")) : isNull(importRowsTable.outcome),
    or(
      gt(importRowsTable.rowNo, after.rowNo),
      and(eq(importRowsTable.rowNo, after.rowNo), gt(importRowsTable.id, after.id)),
    ),
  );
}

/** Processes every row of a session that has no result yet. */
async function processSession(session: ImportSessionRow, lock: ImportLock): Promise<void> {
  // Daşınma: the rows become trips of the operation layer, never weighbridge records.
  if (session.department === "hauling") return processHaulingSession(session, lock, await loadUser(session.runById));
  const started = Date.now();
  const sheets = (await loadSheets(session.id)).filter((s) => s.selected);
  const problem = sessionProblem(sheets);
  if (problem) throw new ImportStop(problem);
  const runner = await loadUser(session.runById);
  const ctx: RunContext = { session, creator: await creatorFor(session, runner), cache: new CatalogCache(), lock };
  await ctx.cache.load();

  const total = Math.max(session.totalRows, 1);
  let pending = 0;
  for (const sheet of sheets) {
    const [c] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(importRowsTable)
      .where(pendingRows(sheet, firstCursor(sheet)));
    pending += c?.n ?? 0;
  }

  let processed = 0;
  let made = 0;
  for (const sheet of sheets) {
    const sc = sheetContext(sheet);
    let after = firstCursor(sheet);
    for (;;) {
      const rows = await db
        .select(STORED_ROW)
        .from(importRowsTable)
        .where(pendingRows(sheet, after))
        .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id))
        .limit(BATCH);
      if (!rows.length) break;
      await lock.ping();
      const verdicts = await processBatch(ctx, sc, rows);
      processed += rows.length;
      made += verdicts.filter((v) => v.outcome === "record").length;
      pending = Math.max(0, pending - rows.length);
      const last = rows[rows.length - 1]!;
      after = { rowNo: last.rowNo, id: last.id };
      await db
        .update(importSessionsTable)
        .set({ progress: Math.min(99, Math.floor(((total - pending) / total) * 100)), heartbeatAt: new Date() })
        .where(eq(importSessionsTable.id, session.id));
    }
  }

  const result = { importedRows: made, skippedRows: processed - made, durationMs: Date.now() - started };
  await db
    .update(importSessionsTable)
    .set({ status: "done", progress: 100, error: null, result, preview: null, finishedAt: new Date(), heartbeatAt: new Date() })
    .where(eq(importSessionsTable.id, session.id));

  // The upload request finishes before the background import commits.
  if (made) { changed("scale"); changed("requests"); }
  // Started by Super Admin or by the clean start: no journal entry.
  if (runner) {
    const counts = await sessionCounts(session.id);
    await logActivity(runner, {
      action: "import.run",
      entityType: "import",
      entityId: session.id,
      summary: `İdxal emal edildi: ${session.fileName} — ${made} qeyd yarandı (xətalı ${counts.errors}, yoxlama ${counts.review}, təkrar ${counts.duplicates})`,
      details: { ...result, counts },
    });
  }
}

/** True while this server process is working through the sessions. */
let driving = false;
/** Settles when the current drive has finished; tests wait for it. */
let drive: Promise<void> = Promise.resolve();

/**
 * Works through every session marked as running, oldest first, then gives
 * the lock back. A session that cannot be processed is marked as failed and
 * the next one is taken.
 */
function startDriving(lock: ImportLock): Promise<void> {
  driving = true;
  drive = shutdownWork.track((async () => {
    try {
      for (;;) {
        const [session] = await db
          .select()
          .from(importSessionsTable)
          .where(eq(importSessionsTable.status, "running"))
          .orderBy(asc(importSessionsTable.id))
          .limit(1);
        if (!session) break;
        try {
          await processSession(session, lock);
        } catch (err) {
          logger.error({ err, sessionId: session.id }, "Import stopped");
          // Without the lock nothing may be decided about the session: it stays marked as running and is continued later.
          const held =
            !(err instanceof RowsChanged) &&
            (await lock.ping().then(
              () => true,
              () => false,
            ));
          if (!held) break;
          const reason = err instanceof ImportStop ? err.message : "gözlənilməz xəta";
          // If this cannot be saved either, the session stays marked as running and is continued later.
          await db
            .update(importSessionsTable)
            .set({
              status: "failed",
              error: `Emal dayandı: ${reason}. Emal yenidən başladıla bilər — nəticəsi olan sətirlər təkrar emal edilmir.`,
              finishedAt: new Date(),
            })
            .where(eq(importSessionsTable.id, session.id));
        }
      }
    } catch (err) {
      logger.error({ err }, "Import processing interrupted");
    } finally {
      driving = false;
      await lock.release();
    }
  })());
  return drive;
}

/** Settles when nothing is being processed by this server process any more. */
export function whenIdle(): Promise<void> {
  return drive;
}

// A session gets its result while the lock is still held (the journal entry and
// the look for a next session follow). Nobody can mark a session as running
// without the lock, so once none is, the lock comes back without more work.
onImportSettling(async () => {
  if (!driving) return false;
  const [running] = await db.select({ id: importSessionsTable.id }).from(importSessionsTable).where(eq(importSessionsTable.status, "running")).limit(1);
  if (running) return false;
  await drive;
  return true;
});

/**
 * Continues a run that stopped half-way (the server was restarted while it
 * worked). Does nothing while the rows are being processed — here or by
 * another server process: whoever processes holds the lock.
 */
export async function resumeStalledRuns(): Promise<void> {
  if (driving) return;
  const [running] = await db
    .select({ id: importSessionsTable.id })
    .from(importSessionsTable)
    .where(eq(importSessionsTable.status, "running"))
    .limit(1);
  if (!running) return;
  const lock = await tryImportLock();
  if (!lock) return;
  void startDriving(lock);
}

/**
 * Starts processing the rows of a session that have no result yet, in the
 * background. `retryErrors` also takes the rows set aside as errors again.
 */
export function startRun(sessionId: number, actor: User, retryErrors: boolean): Promise<ImportSessionRow> {
  return shutdownWork.track(startRunInner(sessionId, actor, retryErrors));
}

async function startRunInner(sessionId: number, actor: User, retryErrors: boolean): Promise<ImportSessionRow> {
  const lock = await requestImportLock();
  if (!lock) throw new HttpError(409, BUSY_MESSAGE);
  let handedOver = false;
  try {
    const session = await loadSession(sessionId);
    if (!session) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    // Marked as running with nobody holding the lock: a run that stopped half-way — it is simply continued.
    if (session.status !== "running") {
      if (session.status === "uploaded") throw new HttpError(400, "Əvvəlcə yoxlama aparılmalıdır");
      const sheets = await loadSheets(sessionId);
      const problem = sessionProblem(sheets, session.department);
      if (problem) throw new HttpError(400, problem);
      const selected = sheets.filter((s) => s.selected).map((s) => s.id);
      await db.transaction(async (tx) => {
        if (retryErrors) {
          await tx
            .update(importRowsTable)
            .set({ outcome: null, reasonCode: null, reason: null, warnings: null, signature: null, identityKey: null, processedAt: null })
            .where(and(inArray(importRowsTable.sheetId, selected), eq(importRowsTable.outcome, "error")));
        }
        await tx
          .update(importSessionsTable)
          .set({
            status: "running",
            progress: 0,
            error: null,
            result: null,
            preview: null,
            finishedAt: null,
            runById: actor.role === "super_admin" ? null : actor.id,
            heartbeatAt: new Date(),
          })
          .where(eq(importSessionsTable.id, sessionId));
      });
    }
    handedOver = true;
    void startDriving(lock);
    return (await loadSession(sessionId))!;
  } finally {
    if (!handedOver) await lock.release();
  }
}

// ---------------------------------------------------------------- dry run

/** What the rows without a result (and those set aside as errors) would become with the current settings. Saves nothing. */
async function dryRun(sheets: ImportSheetRow[]): Promise<ImportPreviewJson> {
  const sim = new Simulation();
  const preview: ImportPreviewJson = {
    rows: 0,
    records: 0,
    errors: 0,
    review: 0,
    duplicates: 0,
    totals: 0,
    notes: 0,
    periodTotals: 0,
    byType: {},
    reasons: [],
    warnings: [],
  };
  const reasons = new Map<string, { outcome: ImportRowOutcome; code: string; count: number }>();
  const warnings = new Map<string, number>();
  const field = { record: "records", error: "errors", review: "review", duplicate: "duplicates", total: "totals", note: "notes" } as const;

  for (const sheet of sheets) {
    sim.nextSheet();
    const plan = buildPlan(sheetSettings(sheet));
    const matcher = new Matcher(sheet.id, sim);
    let after = firstCursor(sheet);
    for (;;) {
      const rows = await db
        .select(STORED_ROW)
        .from(importRowsTable)
        .where(pendingRows(sheet, after, true))
        .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id))
        .limit(DRY_PAGE);
      if (!rows.length) break;
      const results = rows.map((r) => classifyRow(plan, r.cells, r.fixes));
      await matcher.prepare(results);
      rows.forEach((row, i) => {
        const v = matcher.decide(row, results[i]!);
        preview.rows += 1;
        preview[field[v.outcome]] += 1;
        if (v.outcome === "record") {
          const type = v.result.op!.operationType;
          preview.byType[type] = (preview.byType[type] ?? 0) + 1;
        } else {
          const key = `${v.outcome}|${v.code ?? ""}`;
          const entry = reasons.get(key) ?? { outcome: v.outcome, code: v.code ?? "", count: 0 };
          entry.count += 1;
          reasons.set(key, entry);
        }
        if (v.outcome === "total") preview.periodTotals += v.result.totals.length;
        if (v.outcome === "record" || v.outcome === "review")
          for (const w of v.result.warnings) warnings.set(w.code, (warnings.get(w.code) ?? 0) + 1);
      });
      const last = rows[rows.length - 1]!;
      after = { rowNo: last.rowNo, id: last.id };
    }
  }
  preview.reasons = [...reasons.values()].sort(compareReasons);
  preview.warnings = [...warnings.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return preview;
}

/** Tries the current settings on the rows and keeps the counts as the preview of the session. */
export async function validateSession(sessionId: number): Promise<ImportSessionRow> {
  return withImportLock(async () => {
    const session = await loadSession(sessionId);
    if (!session) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    if (session.status === "running") throw new HttpError(409, BUSY_MESSAGE);
    const sheets = await loadSheets(sessionId);
    const problem = sessionProblem(sheets, session.department);
    if (problem) throw new HttpError(400, problem);
    const selected = sheets.filter((s) => s.selected);
    const preview = session.department === "hauling" ? await dryRunHauling(session, selected) : await dryRun(selected);
    const [updated] = await db
      .update(importSessionsTable)
      .set({ preview, ...(session.status === "uploaded" ? { status: "validated" as const } : {}) })
      .where(eq(importSessionsTable.id, sessionId))
      .returning();
    return updated!;
  });
}

// ---------------------------------------------------------------- corrections and decisions

/** Processes a handful of rows of one session at once (after a correction or a decision). */
async function processNow(session: ImportSessionRow, actor: User, ids: number[], lock: ImportLock) {
  const sheets = await loadSheets(session.id);
  const ctx: RunContext = { session, creator: await creatorFor(session, actor), cache: new CatalogCache(), lock };
  await ctx.cache.load();
  let made = 0;
  for (const sheet of sheets) {
    const rows = await db
      .select(STORED_ROW)
      .from(importRowsTable)
      .where(and(eq(importRowsTable.sheetId, sheet.id), inArray(importRowsTable.id, ids), isNull(importRowsTable.outcome)))
      .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id));
    if (!rows.length) continue;
    const verdicts = await processBatch(ctx, sheetContext(sheet), rows);
    made += verdicts.filter((v) => v.outcome === "record").length;
  }
  const rows = await db
    .select()
    .from(importRowsTable)
    .where(inArray(importRowsTable.id, ids))
    .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id));
  if (made) { changed("scale"); changed("requests"); }
  return { made, rows: await serializeRows(rows), counts: await sessionCounts(session.id) };
}

/** The rows of a request, checked: they belong to the session, lie under the header of a sheet taken into the import, and the import is not being processed. */
async function rowsForChange(sessionId: number, ids: number[]) {
  const session = await loadSession(sessionId);
  if (!session) throw new HttpError(404, "İdxal sessiyası tapılmadı");
  if (session.status === "running") throw new HttpError(409, BUSY_MESSAGE);
  const unique = [...new Set(ids)];
  const rows = await db
    .select()
    .from(importRowsTable)
    .where(and(eq(importRowsTable.sessionId, sessionId), inArray(importRowsTable.id, unique)));
  if (rows.length !== unique.length) throw new HttpError(404, "Sətir tapılmadı");
  const sheets = await loadSheets(sessionId);
  const problem = sessionProblem(sheets, session.department);
  if (problem) throw new HttpError(400, problem);
  const byId = new Map(sheets.map((s) => [s.id, s]));
  for (const r of rows) {
    const sheet = r.sheetId !== null ? byId.get(r.sheetId) : undefined;
    if (!sheet || r.rowNo <= sheet.headerRowNo) throw new HttpError(400, `${r.rowNo}-ci sətir əməliyyat sətri deyil`);
    if (!sheet.selected) throw new HttpError(400, `${r.rowNo}-ci sətrin vərəqi idxala daxil edilməyib`);
  }
  return { session, rows, sheets: byId, ids: unique };
}

const CLEARED = {
  outcome: null,
  recordId: null,
  reasonCode: null,
  reason: null,
  warnings: null,
  signature: null,
  identityKey: null,
  processedAt: null,
} as const;

/**
 * Corrects values of rows that were set aside and processes those rows
 * again. The cells read from the file stay as they are: the correction is
 * kept next to them. A correction of `null` takes an earlier one back.
 */
export async function fixRows(sessionId: number, ids: number[], fixes: Record<string, string | null>, actor: User) {
  return withImportLock(async (lock) => {
    const { session, rows, sheets, ids: unique } = await rowsForChange(sessionId, ids);
    const positions = Object.keys(fixes);
    if (!positions.length) throw new HttpError(400, "Düzəliş verilməyib");
    for (const r of rows) {
      if (r.outcome !== "error" && r.outcome !== "total" && r.outcome !== "note")
        throw new HttpError(400, `${r.rowNo}-ci sətir düzəldilə bilməz: yalnız xətalı, cəm və qeyd sətirləri düzəldilir`);
      const width = sheets.get(r.sheetId!)!.headers.length;
      for (const p of positions) {
        if (!/^\d+$/.test(p) || Number(p) >= width) throw new HttpError(400, "Düzəliş edilən sütun bu vərəqdə yoxdur");
      }
    }
    if (session.department === "hauling") return fixHaulingRows(session, rows, sheets, fixes, actor);
    const set: Record<string, string> = {};
    const remove: string[] = [];
    for (const [p, value] of Object.entries(fixes)) {
      if (value === null) remove.push(p);
      else set[p] = value;
    }
    await db.transaction(async (tx) => {
      await tx.delete(importPeriodTotalsTable).where(inArray(importPeriodTotalsTable.rowId, unique));
      await tx
        .update(importRowsTable)
        .set({
          ...CLEARED,
          fixes: sql`nullif((coalesce(${importRowsTable.fixes}, '{}'::jsonb) || ${JSON.stringify(set)}::jsonb) - array(select jsonb_array_elements_text(${JSON.stringify(remove)}::jsonb)), '{}'::jsonb)`,
        })
        .where(inArray(importRowsTable.id, unique));
      await tx.update(importSessionsTable).set({ preview: null }).where(eq(importSessionsTable.id, sessionId));
    });
    const done = await processNow(session, actor, unique, lock);
    await logActivity(actor, {
      action: "import.fix",
      entityType: "import",
      entityId: sessionId,
      summary: `İdxal sətirləri düzəldildi: ${session.fileName} — ${unique.length} sətir, ${done.made} qeyd yarandı`,
      details: { rows: rows.map((r) => r.rowNo), fixes },
    });
    return { rows: done.rows, counts: done.counts };
  });
}

/**
 * The answer for rows that wait on «Yoxlama»: the same operation as the one
 * already in the system (nothing is added) or a separate one (a record is
 * made). The answer stays with the row, so it is not asked again.
 */
export async function decideRows(sessionId: number, ids: number[], decision: ImportReviewDecision, actor: User) {
  return withImportLock(async (lock) => {
    const { session, rows, ids: unique } = await rowsForChange(sessionId, ids);
    // Daşınma: a doubtful trip is decided beside the operations it may repeat, on the department's own list.
    if (session.department === "hauling") throw new HttpError(400, "Daşınma üzrə qərar «Yoxlama» siyahısında verilir");
    for (const r of rows) {
      if (r.outcome !== "review") throw new HttpError(400, `${r.rowNo}-ci sətir yoxlama gözləmir`);
    }
    await db.transaction(async (tx) => {
      await tx.update(importRowsTable).set({ ...CLEARED, decision }).where(inArray(importRowsTable.id, unique));
      await tx.update(importSessionsTable).set({ preview: null }).where(eq(importSessionsTable.id, sessionId));
    });
    const done = await processNow(session, actor, unique, lock);
    await logActivity(actor, {
      action: "import.decision",
      entityType: "import",
      entityId: sessionId,
      summary:
        decision === "same"
          ? `İdxal yoxlaması: ${session.fileName} — ${unique.length} sətir «eyni əməliyyat» sayıldı`
          : `İdxal yoxlaması: ${session.fileName} — ${unique.length} sətir «ayrı əməliyyat» sayıldı, ${done.made} qeyd yarandı`,
      details: { rows: rows.map((r) => r.rowNo), decision },
    });
    return { rows: done.rows, counts: done.counts };
  });
}
