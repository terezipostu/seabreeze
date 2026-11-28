/**
 * Daşınma — processing the rows of a historical workbook: what each row is,
 * the trip read from it and — once the rows are read — the operations their
 * days make together with everything else those days hold.
 *
 * The upload, the sheets, the stored rows and the lock are those of the
 * shared import (`../../imports`); only what a row becomes differs. A row is
 * never made into a weighbridge record, and whether a trip repeats one that
 * is already counted is decided by the resolver of the operation layer, not
 * here.
 */
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  db,
  haulingHistoryRowsTable,
  importFilesTable,
  importPeriodTotalsTable,
  importRowsTable,
  importSessionsTable,
  importSheetsTable,
  type ImportPreviewJson,
  type ImportRowOutcome,
  type ImportRowRow,
  type ImportSessionRow,
  type ImportSheetRow,
  type InsertHaulingHistoryRow,
  type User,
} from "@workspace/db";
import { logActivity } from "../../activity";
import { HttpError } from "../../http-error";
import { logger } from "../../logger";
import { buildPlan, classifyRow, REASON_LABELS, type ColumnPlan, type RowResult, type RowWarning } from "../../imports/parse";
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
  withImportLock,
  type ImportLock,
} from "../../imports/sessions";
import { excelKey, refreshDays, refreshDaysIn, tryRows, type TrialRow, type Tx } from "../operations/resolve";
import { asScaleSettings, buildHaulingPlan, classifyHaulingRow, haulingReasonLabel, type HaulingPlan, type ParsedHaulingRow } from "./parse";

const BATCH = 500;
const DRY_PAGE = 2000;
const DAYS_PER_STEP = 10;
/** The share of the progress bar the reading of the rows takes; the rest is the matching of their days. */
const READ_SHARE = 0.8;

type StoredRow = Pick<ImportRowRow, "id" | "rowNo" | "cells" | "fixes">;

const STORED_ROW = {
  id: importRowsTable.id,
  rowNo: importRowsTable.rowNo,
  cells: importRowsTable.cells,
  fixes: importRowsTable.fixes,
};

/** A total of a period is told from the weighbridge import's by its fingerprint: the two bookkeepings are never compared. */
const totalSignature = (signature: string): string => `h:${signature}`;

/** What one row is on its own — a trip, a total of a period, or a row set aside. */
type Reading = {
  row: StoredRow;
  outcome: ImportRowOutcome;
  code: string | null;
  reason: string | null;
  warnings: RowWarning[];
  /** A trip read from a detail sheet. */
  trip: ParsedHaulingRow | null;
  /** Totals of a period read from a totals sheet. */
  totals: RowResult["totals"];
  signature: string | null;
};

type SheetReader = { sheet: ImportSheetRow; detail: HaulingPlan | null; totals: ColumnPlan | null };

function readerOf(sheet: ImportSheetRow): SheetReader {
  return sheet.kind === "detail"
    ? { sheet, detail: buildHaulingPlan(sheet), totals: null }
    : { sheet, detail: null, totals: buildPlan(asScaleSettings(sheet)) };
}

function read(reader: SheetReader, row: StoredRow): Reading {
  if (reader.detail) {
    const r = classifyHaulingRow(reader.detail, row.cells, row.fixes);
    const trip = r.outcome === "record" ? r.row : null;
    return {
      row,
      outcome: r.outcome,
      // until the day is matched a trip counts as an operation of its own
      code: trip ? "own_operation" : r.code,
      reason: trip ? haulingReasonLabel("own_operation") : r.reason,
      warnings: r.warnings,
      trip,
      totals: [],
      signature: null,
    };
  }
  const r = classifyRow(reader.totals!, row.cells, row.fixes);
  // a totals sheet makes no trips: only totals of periods, notes and rows set aside
  return {
    row,
    outcome: r.outcome === "record" ? "note" : r.outcome,
    code: r.code,
    reason: r.reason,
    warnings: r.warnings,
    trip: null,
    totals: r.totals,
    signature: r.code === "period_total" && r.signature ? totalSignature(r.signature) : null,
  };
}

/** Totals of periods another sheet has already given: the same line is kept once. */
async function knownTotals(ex: Tx | typeof db, sheetId: number, signatures: string[]): Promise<Set<string>> {
  if (!signatures.length) return new Set();
  const rows = await ex
    .selectDistinct({ signature: importRowsTable.signature })
    .from(importRowsTable)
    .where(
      and(
        inArray(importRowsTable.signature, signatures),
        eq(importRowsTable.outcome, "total"),
        eq(importRowsTable.reasonCode, "period_total"),
        ne(importRowsTable.sheetId, sheetId),
      ),
    );
  return new Set(rows.map((r) => r.signature!));
}

function repeatTotal(r: Reading): void {
  r.outcome = "duplicate";
  r.code = "same_total";
  r.reason = REASON_LABELS["same_total"] ?? haulingReasonLabel("same_total");
  r.totals = [];
}

function tripValues(session: ImportSessionRow, sheet: ImportSheetRow, fileKey: string, r: Reading): InsertHaulingHistoryRow {
  return { rowId: r.row.id, sessionId: session.id, sheetId: sheet.id, sourceKey: excelKey(fileKey, sheet.sheetNo, r.row.rowNo), ...r.trip! };
}

/** Saves what a set of rows of one sheet became: the trips, the totals of periods and the result of every row — together. */
async function saveReadings(tx: Tx, session: ImportSessionRow, sheet: ImportSheetRow, fileKey: string, readings: Reading[]): Promise<void> {
  const signatures = readings.map((r) => r.signature).filter((s): s is string => !!s);
  const known = await knownTotals(tx, sheet.id, [...new Set(signatures)]);
  for (const r of readings) if (r.signature && known.has(r.signature)) repeatTotal(r);

  const trips = readings.filter((r) => r.trip);
  if (trips.length) {
    await tx.delete(haulingHistoryRowsTable).where(
      inArray(
        haulingHistoryRowsTable.rowId,
        trips.map((r) => r.row.id),
      ),
    );
    await tx.insert(haulingHistoryRowsTable).values(trips.map((r) => tripValues(session, sheet, fileKey, r)));
  }

  const totals = readings.flatMap((r) =>
    r.totals.map((t) => ({
      sessionId: session.id,
      sheetId: sheet.id,
      rowId: r.row.id,
      periodLabel: t.periodLabel,
      periodFrom: t.periodFrom,
      periodTo: t.periodTo,
      label: t.label,
      value: t.value,
      unitText: t.unitText,
    })),
  );
  if (totals.length) await tx.insert(importPeriodTotalsTable).values(totals);

  const payload = readings.map((r) => ({
    id: r.row.id,
    outcome: r.outcome,
    reason_code: r.code,
    reason: r.reason,
    warnings: r.trip && r.warnings.length ? r.warnings : undefined,
    signature: r.outcome === "total" ? r.signature : null,
  }));
  const saved = await tx.execute(sql`
    update import_rows r
       set outcome = v.outcome,
           record_id = null,
           reason_code = v.reason_code,
           reason = v.reason,
           warnings = v.warnings,
           signature = v.signature,
           identity_key = null,
           processed_at = now()
      from jsonb_to_recordset(${JSON.stringify(payload)}::jsonb)
        as v(id int, outcome text, reason_code text, reason text, warnings jsonb, signature text)
     where r.id = v.id and r.outcome is null`);
  if ((saved.rowCount ?? 0) !== readings.length) throw new RowsChanged();
}

/** The fingerprint of the uploaded file — part of the key every trip of it is known by. */
/**
 * A total of a period that two workbooks give is counted once: the line that
 * came second is kept as a repeat and holds no total of its own. When the
 * counted line is gone — its workbook withdrawn, its value corrected, its
 * sheet read again with other settings — the repeats are read again, sheet by
 * sheet, and a line that no other sheet gives any more is counted in its
 * place. A repeat whose line is still counted elsewhere is left as it is.
 */
async function reviveTotals(tx: Tx): Promise<number> {
  const repeats = await tx
    .select({ ...STORED_ROW, sheetId: importRowsTable.sheetId, sessionId: importRowsTable.sessionId })
    .from(importRowsTable)
    .innerJoin(importSessionsTable, eq(importSessionsTable.id, importRowsTable.sessionId))
    .where(and(eq(importSessionsTable.department, "hauling"), eq(importRowsTable.outcome, "duplicate"), eq(importRowsTable.reasonCode, "same_total")))
    .orderBy(asc(importRowsTable.sessionId), asc(importRowsTable.sheetId), asc(importRowsTable.rowNo), asc(importRowsTable.id));
  const sheetIds = [...new Set(repeats.map((r) => r.sheetId).filter((id): id is number => id !== null))];
  if (!sheetIds.length) return 0;
  const sheets = await tx.select().from(importSheetsTable).where(inArray(importSheetsTable.id, sheetIds)).orderBy(asc(importSheetsTable.sessionId), asc(importSheetsTable.sheetNo));
  const sessions = await tx.select().from(importSessionsTable).where(
    inArray(
      importSessionsTable.id,
      sheets.map((s) => s.sessionId),
    ),
  );

  let revived = 0;
  // one sheet after another: a line counted for an earlier sheet is known when the next one is looked at
  for (const sheet of sheets) {
    const session = sessions.find((s) => s.id === sheet.sessionId)!;
    const reader = readerOf(sheet);
    const readings = repeats.filter((r) => r.sheetId === sheet.id).map((r) => read(reader, r));
    const signatures = [...new Set(readings.map((r) => r.signature).filter((s): s is string => !!s))];
    const known = await knownTotals(tx, sheet.id, signatures);
    const orphans = readings.filter((r) => r.signature && !known.has(r.signature));
    if (!orphans.length) continue;
    await tx.update(importRowsTable).set(CLEARED).where(
      inArray(
        importRowsTable.id,
        orphans.map((r) => r.row.id),
      ),
    );
    await saveReadings(tx, session, sheet, await fileKeyOf(session), orphans);
    revived += orphans.length;
  }
  return revived;
}

async function fileKeyOf(session: ImportSessionRow): Promise<string> {
  const [file] = await db.select({ sha256: importFilesTable.sha256 }).from(importFilesTable).where(eq(importFilesTable.sessionId, session.id));
  return file?.sha256 ?? `s${session.id}`;
}

// ---------------------------------------------------------------- run

type Cursor = { rowNo: number; id: number };

function firstCursor(sheet: ImportSheetRow): Cursor {
  return { rowNo: sheet.headerRowNo, id: 2147483647 };
}

function pendingRows(sheet: ImportSheetRow, after: Cursor, alsoErrors = false) {
  return and(
    eq(importRowsTable.sheetId, sheet.id),
    alsoErrors ? or(isNull(importRowsTable.outcome), eq(importRowsTable.outcome, "error")) : isNull(importRowsTable.outcome),
    or(gt(importRowsTable.rowNo, after.rowNo), and(eq(importRowsTable.rowNo, after.rowNo), gt(importRowsTable.id, after.id))),
  );
}

async function sessionDays(sessionId: number): Promise<string[]> {
  const rows = await db.selectDistinct({ day: haulingHistoryRowsTable.day }).from(haulingHistoryRowsTable).where(eq(haulingHistoryRowsTable.sessionId, sessionId));
  return rows.map((r) => r.day).sort();
}

/**
 * Processes every row of a Daşınma session that has no result yet, then
 * matches the days its trips fall on. A run that stopped half-way continues
 * with the rows left and matches the days again — matching a day twice
 * changes nothing.
 */
export async function processHaulingSession(session: ImportSessionRow, lock: ImportLock, runner: User | null): Promise<void> {
  const started = Date.now();
  // The clock of the database, as text: the rows this run processes are stamped by the same clock.
  const startedAt = (await db.execute<{ now: string }>(sql`select now()::text as now`)).rows[0]!.now;
  const sheets = (await loadSheets(session.id)).filter((s) => s.selected);
  const problem = sessionProblem(sheets, "hauling");
  if (problem) throw new ImportStop(problem);
  const fileKey = await fileKeyOf(session);

  let pending = 0;
  for (const sheet of sheets) {
    const [c] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(importRowsTable)
      .where(pendingRows(sheet, firstCursor(sheet)));
    pending += c?.n ?? 0;
  }
  const toRead = Math.max(pending, 1);
  const progress = async (share: number): Promise<void> => {
    await db
      .update(importSessionsTable)
      .set({ progress: Math.min(99, Math.floor(share * 100)), heartbeatAt: new Date() })
      .where(eq(importSessionsTable.id, session.id));
  };

  let done = 0;
  for (const sheet of sheets) {
    const reader = readerOf(sheet);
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
      await db.transaction((tx) =>
        saveReadings(
          tx,
          session,
          sheet,
          fileKey,
          rows.map((r) => read(reader, r)),
        ),
      );
      done += rows.length;
      const last = rows[rows.length - 1]!;
      after = { rowNo: last.rowNo, id: last.id };
      await progress((Math.min(done, toRead) / toRead) * READ_SHARE);
    }
  }

  const days = await sessionDays(session.id);
  for (let i = 0; i < days.length; i += DAYS_PER_STEP) {
    await lock.ping();
    await refreshDays(days.slice(i, i + DAYS_PER_STEP));
    await progress(READ_SHARE + (Math.min(i + DAYS_PER_STEP, days.length) / days.length) * (1 - READ_SHARE));
  }
  // a sheet read again with other settings may no longer give a total another workbook repeats
  await db.transaction((tx) => reviveTotals(tx));

  const outcomes = await db
    .select({ outcome: importRowsTable.outcome, n: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .where(and(eq(importRowsTable.sessionId, session.id), sql`${importRowsTable.processedAt} >= ${startedAt}::timestamptz`))
    .groupBy(importRowsTable.outcome);
  const processed = outcomes.reduce((n, o) => n + o.n, 0);
  const made = outcomes.find((o) => o.outcome === "record")?.n ?? 0;
  const result = { importedRows: made, skippedRows: processed - made, durationMs: Date.now() - started };
  await db
    .update(importSessionsTable)
    .set({ status: "done", progress: 100, error: null, result, preview: null, finishedAt: new Date(), heartbeatAt: new Date() })
    .where(eq(importSessionsTable.id, session.id));

  // Started by Super Admin: no journal entry.
  if (runner) {
    const counts = await sessionCounts(session.id);
    await logActivity(runner, {
      action: "import.run",
      entityType: "import",
      entityId: session.id,
      summary: `Tarixi daşınma faylı emal edildi: ${session.fileName} — ${made} əməliyyat yarandı (xətalı ${counts.errors}, yoxlama ${counts.review}, təkrar ${counts.duplicates})`,
      details: { ...result, counts, department: "hauling" },
    });
  }
}

// ---------------------------------------------------------------- dry run

/**
 * What the rows without a result (and those set aside as errors) would become
 * with the current settings, beside everything their days already hold.
 * Saves nothing.
 */
export async function dryRunHauling(session: ImportSessionRow, sheets: ImportSheetRow[]): Promise<ImportPreviewJson> {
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
  const count = (outcome: ImportRowOutcome, code: string | null): void => {
    preview.rows += 1;
    preview[field[outcome]] += 1;
    if (outcome === "record") return;
    const key = `${outcome}|${code ?? ""}`;
    const entry = reasons.get(key) ?? { outcome, code: code ?? "", count: 0 };
    entry.count += 1;
    reasons.set(key, entry);
  };

  const fileKey = await fileKeyOf(session);
  const trial: TrialRow[] = [];
  const tripWarnings = new Map<string, RowWarning[]>();
  /** Totals the sheets tried earlier in this dry run would keep. */
  const tried = new Set<string>();

  for (const sheet of sheets) {
    const reader = readerOf(sheet);
    const ofSheet = new Set<string>();
    let after = firstCursor(sheet);
    for (;;) {
      const rows = await db
        .select(STORED_ROW)
        .from(importRowsTable)
        .where(pendingRows(sheet, after, true))
        .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id))
        .limit(DRY_PAGE);
      if (!rows.length) break;
      const readings = rows.map((r) => read(reader, r));
      const known = await knownTotals(db, sheet.id, [...new Set(readings.map((r) => r.signature).filter((s): s is string => !!s))]);
      for (const r of readings) {
        if (r.trip) {
          const key = excelKey(fileKey, sheet.sheetNo, r.row.rowNo);
          trial.push({
            // not stored yet: told from the stored rows by an id no stored row has
            id: -r.row.id,
            key,
            sheetId: sheet.id,
            order: [session.id, sheet.sheetNo, r.row.rowNo],
            receiptNo: r.trip.receiptNo,
            project: r.trip.projectName,
            point: r.trip.pointName,
            quantity: r.trip.quantity,
            unit: r.trip.unitName,
            trips: r.trip.trips,
            day: r.trip.day,
            plate: r.trip.plateNormalized,
          });
          if (r.warnings.length) tripWarnings.set(key, r.warnings);
          continue;
        }
        if (r.signature) {
          if (known.has(r.signature) || tried.has(r.signature)) repeatTotal(r);
          else ofSheet.add(r.signature);
        }
        if (r.outcome === "total") preview.periodTotals += r.totals.length;
        count(r.outcome, r.code);
      }
      const last = rows[rows.length - 1]!;
      after = { rowNo: last.rowNo, id: last.id };
    }
    // rows of one sheet are never compared with each other
    for (const s of ofSheet) tried.add(s);
  }

  const verdicts = await tryRows(trial);
  for (const t of trial) {
    const v = verdicts.get(t.key) ?? { outcome: "record" as const, code: "own_operation" };
    count(v.outcome, v.code);
    if (v.outcome === "record" || v.outcome === "review")
      for (const w of tripWarnings.get(t.key) ?? []) warnings.set(w.code, (warnings.get(w.code) ?? 0) + 1);
  }

  preview.reasons = [...reasons.values()].sort(compareReasons);
  preview.warnings = [...warnings.entries()]
    .map(([code, n]) => ({ code, count: n }))
    .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return preview;
}

// ---------------------------------------------------------------- corrections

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
 * Corrects values of rows that were set aside and reads those rows again —
 * the correction, the trips made from them and the matching of their days
 * are saved together. The cells read from the file stay as they are.
 */
export async function fixHaulingRows(
  session: ImportSessionRow,
  rows: ImportRowRow[],
  sheets: Map<number, ImportSheetRow>,
  fixes: Record<string, string | null>,
  actor: User,
) {
  const ids = rows.map((r) => r.id);
  const set: Record<string, string> = {};
  const remove: string[] = [];
  for (const [p, value] of Object.entries(fixes)) {
    if (value === null) remove.push(p);
    else set[p] = value;
  }
  const fileKey = await fileKeyOf(session);
  let made = 0;
  await db.transaction(async (tx) => {
    await tx.delete(importPeriodTotalsTable).where(inArray(importPeriodTotalsTable.rowId, ids));
    await tx.delete(haulingHistoryRowsTable).where(inArray(haulingHistoryRowsTable.rowId, ids));
    const cleared = await tx
      .update(importRowsTable)
      .set({
        ...CLEARED,
        fixes: sql`nullif((coalesce(${importRowsTable.fixes}, '{}'::jsonb) || ${JSON.stringify(set)}::jsonb) - array(select jsonb_array_elements_text(${JSON.stringify(remove)}::jsonb)), '{}'::jsonb)`,
      })
      .where(inArray(importRowsTable.id, ids))
      .returning({ ...STORED_ROW, sheetId: importRowsTable.sheetId });
    await tx.update(importSessionsTable).set({ preview: null }).where(eq(importSessionsTable.id, session.id));

    const days = new Set<string>();
    for (const sheet of sheets.values()) {
      const mine = cleared.filter((r) => r.sheetId === sheet.id).sort((a, b) => a.rowNo - b.rowNo || a.id - b.id);
      if (!mine.length) continue;
      const reader = readerOf(sheet);
      const readings = mine.map((r) => read(reader, r));
      await saveReadings(tx, session, sheet, fileKey, readings);
      for (const r of readings) if (r.trip) days.add(r.trip.day);
    }
    // a corrected total is another total: a line that only repeated the old one is counted now
    await reviveTotals(tx);
    await refreshDaysIn(tx, days);
    const [c] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(importRowsTable)
      .where(and(inArray(importRowsTable.id, ids), eq(importRowsTable.outcome, "record")));
    made = c?.n ?? 0;
  });

  await logActivity(actor, {
    action: "import.fix",
    entityType: "import",
    entityId: session.id,
    summary: `Tarixi daşınma faylının sətirləri düzəldildi: ${session.fileName} — ${ids.length} sətir, ${made} əməliyyat yarandı`,
    details: { rows: rows.map((r) => r.rowNo), fixes, department: "hauling" },
  });
  const after = await db
    .select()
    .from(importRowsTable)
    .where(inArray(importRowsTable.id, ids))
    .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id));
  return { rows: await serializeRows(after), counts: await sessionCounts(session.id) };
}

// ---------------------------------------------------------------- withdrawal

/**
 * Takes an uploaded workbook back, also after it was processed: its file,
 * sheets, rows and trips go, and the days its trips fell on are matched again
 * in the same step — so what the other sources hold for those days is counted
 * as if the file had never been there. A total of a period the file gave and
 * another workbook repeats is counted from that workbook from now on. The
 * decisions made on «Yoxlama» stay: the same file uploaded again is not asked
 * about twice.
 */
export async function withdrawHaulingSession(session: ImportSessionRow, actor: User): Promise<void> {
  await withImportLock(async () => {
    const fresh = await loadSession(session.id);
    if (!fresh) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    if (fresh.status === "running") throw new HttpError(409, BUSY_MESSAGE);
    const days = await sessionDays(session.id);
    await db.transaction(async (tx) => {
      await tx.delete(importSessionsTable).where(eq(importSessionsTable.id, session.id));
      await reviveTotals(tx);
      await refreshDaysIn(tx, days);
    });
    await logActivity(actor, {
      action: "import.delete",
      entityType: "import",
      entityId: session.id,
      summary: days.length
        ? `Tarixi daşınma faylı geri çəkildi: ${session.fileName} (${days.length} günün əməliyyatları yenidən hesablandı)`
        : `Emal edilməmiş tarixi daşınma faylı silindi: ${session.fileName}`,
      details: { department: "hauling", days: days.length },
    });
    logger.info({ sessionId: session.id, days: days.length }, "hauling history file withdrawn");
  });
}
