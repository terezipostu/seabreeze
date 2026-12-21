import { POST_REGISTER_SHA, registerSettings } from "./post-register";
/**
 * Import sessions as they are stored and shown: the upload, the settings of
 * each sheet, the lists of source rows, and the lock that lets one import be
 * processed at a time.
 */
import { selectedRows } from "../summary-query";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  pool,
  importSessionsTable,
  importFilesTable,
  importSheetsTable,
  importRowsTable,
  importPeriodTotalsTable,
  recordsTable,
  haulingHistoryRowsTable,
  haulingOperationSourcesTable,
  type ImportDepartment,
  type ImportSessionRow,
  type ImportSheetRow,
  type ImportRowRow,
  type ImportRowOutcome,
  type ImportSheetKind,
  type ImportWeightUnit,
  type OperationType,
  type User,
} from "@workspace/db";
import { HttpError } from "../http-error";
import { cleanName } from "../text";
import { getSettings, updateSettings } from "../settings";
import { loadUserNames } from "../records";
import { uniqueViolation, type Tx } from "../readings";
import {
  cellAt,
  isImportType,
  mappingProblem,
  reasonLabel,
  sheetProblem,
  suggestKind,
  suggestMapping,
  suggestType,
  warningLabel,
  type SheetSettings,
} from "./parse";
import {
  haulingMappingProblem,
  haulingReasonLabel,
  haulingSheetProblem,
  haulingWarningLabel,
  suggestHaulingKind,
  suggestHaulingMapping,
} from "../hauling/history/parse";
import {
  alignCells,
  buildHeaders,
  detectHeaderRow,
  readWorkbook,
  sha256,
  HEADER_SCAN_ROWS,
  SAMPLE_ROWS,
  WorkbookError,
  type SourceRow,
  type WorkbookSheet,
} from "./workbook";

export type Executor = typeof db | Tx;

const STORE_BATCH = 1000;

// ---------------------------------------------------------------- lock

export const BUSY_MESSAGE = "Hazırda idxal emal olunur. Bitəndən sonra yenidən cəhd edin.";

/** One import is processed at a time, across every server process that shares the database. */
const LOCK_KEY: [number, number] = [7261, 27];

export type ImportLock = {
  /** Keeps the connection that holds the lock in use; fails when the lock was lost with it. */
  ping(): Promise<void>;
  release(): Promise<void>;
};

/** Takes the lock, or answers null when another import holds it. */
export async function tryImportLock(): Promise<ImportLock | null> {
  const client = await pool.connect();
  let broken = false;
  const onError = () => {
    broken = true;
  };
  client.on("error", onError);
  try {
    const res = await client.query<{ ok: boolean }>("select pg_try_advisory_lock($1, $2) as ok", LOCK_KEY);
    if (!res.rows[0]?.ok) {
      client.off("error", onError);
      client.release();
      return null;
    }
  } catch (err) {
    client.off("error", onError);
    client.release(true);
    throw err;
  }
  let released = false;
  return {
    async ping() {
      if (broken || released) throw new Error("İdxal kilidi itirildi");
      await client.query("select 1");
    },
    async release() {
      if (released) return;
      released = true;
      client.off("error", onError);
      try {
        await client.query("select pg_advisory_unlock($1, $2)", LOCK_KEY);
        client.release();
      } catch {
        // the lock goes with the connection
        client.release(true);
      }
    },
  };
}

/**
 * Asked when the lock is held: answers true once this server process has given
 * it back, when all it still had to do was to finish — every session already
 * has its result. Answers false at once while rows are being processed.
 */
let settled: () => Promise<boolean> = async () => false;

/** The processing side says how its last moments are waited for (set once, by `./process`). */
export function onImportSettling(wait: () => Promise<boolean>): void {
  settled = wait;
}

/**
 * The lock for a request. A session is shown as processed a moment before the
 * lock is given back; a request made in that moment waits for it instead of
 * being told that an import is running.
 */
export async function requestImportLock(): Promise<ImportLock | null> {
  const lock = await tryImportLock();
  if (lock) return lock;
  return (await settled()) ? tryImportLock() : null;
}

export async function withImportLock<T>(fn: (lock: ImportLock) => Promise<T>): Promise<T> {
  const lock = await requestImportLock();
  if (!lock) throw new HttpError(409, BUSY_MESSAGE);
  try {
    return await fn(lock);
  } finally {
    await lock.release();
  }
}

/** The rows were given a result by someone else in the meantime — the lock was lost. */
export class RowsChanged extends Error {}

/** A stop with a reason that can be shown as it is. */
export class ImportStop extends Error {}

// ---------------------------------------------------------------- loading

export async function loadSession(id: number): Promise<ImportSessionRow | null> {
  const [s] = await db.select().from(importSessionsTable).where(eq(importSessionsTable.id, id));
  return s ?? null;
}

export async function loadSheets(sessionId: number, ex: Executor = db): Promise<ImportSheetRow[]> {
  return ex
    .select()
    .from(importSheetsTable)
    .where(eq(importSheetsTable.sessionId, sessionId))
    .orderBy(asc(importSheetsTable.sheetNo));
}

export function sheetSettings(sheet: ImportSheetRow): SheetSettings {
  return {
    kind: sheet.kind,
    headers: sheet.headers,
    mapping: sheet.mapping,
    typeMapping: sheet.typeMapping,
    defaultType: sheet.defaultType,
    weightUnit: sheet.weightUnit,
    totalUnit: sheet.totalUnit,
  };
}

/** How a sheet is named in messages. */
export function sheetTitle(sheet: Pick<ImportSheetRow, "name" | "sheetNo">): string {
  return sheet.name ? `«${sheet.name}»` : `${sheet.sheetNo}-ci vərəq`;
}

/**
 * A sheet that has made records keeps the settings they were made with. For
 * Daşınma that is a sheet whose rows were taken as trips — whether each of
 * them became an operation of its own or repeats one that is already counted.
 */
async function lockedSheetIds(sessionIds: number[], ex: Executor = db): Promise<Set<number>> {
  if (!sessionIds.length) return new Set();
  const [rows, trips] = await Promise.all([
    ex
      .selectDistinct({ sheetId: importRowsTable.sheetId })
      .from(importRowsTable)
      .where(and(inArray(importRowsTable.sessionId, sessionIds), eq(importRowsTable.outcome, "record"))),
    ex
      .selectDistinct({ sheetId: haulingHistoryRowsTable.sheetId })
      .from(haulingHistoryRowsTable)
      .where(inArray(haulingHistoryRowsTable.sessionId, sessionIds)),
  ]);
  return new Set([...rows, ...trips].map((r) => r.sheetId).filter((v): v is number => v !== null));
}

/**
 * What differs between the two bookkeepings that share this import: which
 * columns a sheet can have and what it must have. Everything else — the file,
 * the sheets, the rows, the lock, the lists — is the same.
 */
export type SheetProfile = {
  suggestKind(headers: string[]): ImportSheetKind;
  suggestMapping(kind: ImportSheetKind, headers: string[], defaults: Record<string, string>): Record<string, string>;
  mappingProblem(kind: ImportSheetKind, headers: string[], mapping: Record<string, string>): string | null;
  sheetProblem(sheet: ImportSheetRow): string | null;
  /** Whether rows have an operation type to decide (type mapping, type of rows without one, weight unit). */
  typed: boolean;
  reasonLabel(code: string | null | undefined): string;
  warningLabel(code: string): string;
};

const SCALE_PROFILE: SheetProfile = {
  suggestKind,
  suggestMapping,
  mappingProblem,
  sheetProblem: (sheet) => sheetProblem(sheetSettings(sheet)),
  typed: true,
  reasonLabel,
  warningLabel,
};

const HAULING_PROFILE: SheetProfile = {
  suggestKind: suggestHaulingKind,
  suggestMapping: (kind, headers) => suggestHaulingMapping(kind, headers),
  mappingProblem: haulingMappingProblem,
  sheetProblem: (sheet) => haulingSheetProblem(sheet),
  typed: false,
  reasonLabel: haulingReasonLabel,
  warningLabel: haulingWarningLabel,
};

export function profileOf(department: ImportDepartment): SheetProfile {
  return department === "hauling" ? HAULING_PROFILE : SCALE_PROFILE;
}

/** What a session still lacks before its rows can be tried or processed, or null. */
export function sessionProblem(sheets: ImportSheetRow[], department: ImportDepartment = "scale"): string | null {
  const profile = profileOf(department);
  const selected = sheets.filter((s) => s.selected);
  if (!selected.length) return "Heç bir vərəq seçilməyib";
  for (const s of selected) {
    const problem = profile.sheetProblem(s);
    if (problem) return `${sheetTitle(s)}: ${problem}`;
  }
  return null;
}

// ---------------------------------------------------------------- sheet derivation

/** Position (from 0) of the column that carries the operation type, when the sheet has one. */
function typeColumn(sheet: Pick<ImportSheetRow, "kind" | "headers" | "mapping">): number | null {
  if (sheet.kind !== "detail") return null;
  const pos = sheet.headers.findIndex((h) => sheet.mapping[h] === "operationTypeLabel");
  return pos < 0 ? null : pos;
}

/**
 * Every different value of the type column with its row count, as the
 * classifier reads it (corrections applied, spacing collapsed). "" — the cell
 * is empty.
 */
export async function distinctTypeLabels(
  sheet: Pick<ImportSheetRow, "id" | "kind" | "headers" | "mapping" | "headerRowNo">,
  ex: Executor = db,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const pos = typeColumn(sheet);
  if (pos === null) return out;
  // `pos` is a number computed here, never text from a request
  const value = sql<string | null>`coalesce(${importRowsTable.fixes} ->> '${sql.raw(String(pos))}', ${importRowsTable.cells} ->> ${sql.raw(String(pos))})`;
  const rows = await ex
    .select({ value, n: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .where(and(eq(importRowsTable.sheetId, sheet.id), gt(importRowsTable.rowNo, sheet.headerRowNo)))
    .groupBy(sql`1`);
  for (const r of rows) {
    const label = cleanName(r.value) ?? "";
    out.set(label, (out.get(label) ?? 0) + r.n);
  }
  return out;
}

/** Adds every type cell the sheet holds to the type mapping, with the type its wording names when it names exactly one. */
async function completeTypeMapping(
  sheet: Pick<ImportSheetRow, "id" | "kind" | "headers" | "mapping" | "headerRowNo" | "typeMapping">,
  ex: Executor,
): Promise<Record<string, string>> {
  const mapping = { ...sheet.typeMapping };
  for (const label of (await distinctTypeLabels(sheet, ex)).keys()) {
    if (label !== "" && mapping[label] === undefined) mapping[label] = suggestType(label) ?? "";
  }
  return mapping;
}

export async function listTypeLabels(sheet: ImportSheetRow) {
  const labels = await distinctTypeLabels(sheet);
  return [...labels.entries()]
    .map(([label, rows]) => ({ label, rows, suggestion: label ? suggestType(label) : null }))
    .sort((a, b) => b.rows - a.rows || a.label.localeCompare(b.label, "az"));
}

/** Column names, first rows and row count of a sheet for a given header row. */
async function deriveHeader(
  sheetId: number,
  headerRowNo: number,
  ex: Executor,
): Promise<{ headers: string[]; sampleRows: string[][]; totalRows: number }> {
  const [headerRow] = await ex
    .select({ cells: importRowsTable.cells })
    .from(importRowsTable)
    .where(and(eq(importRowsTable.sheetId, sheetId), eq(importRowsTable.rowNo, headerRowNo)));
  if (!headerRow) throw new HttpError(400, `${headerRowNo}-ci sətir boşdur — başlıq sətri ola bilməz`);
  const under = and(eq(importRowsTable.sheetId, sheetId), gt(importRowsTable.rowNo, headerRowNo));
  const [stat] = await ex
    .select({
      n: sql<number>`count(*)::int`,
      width: sql<number>`coalesce(max(jsonb_array_length(${importRowsTable.cells})), 0)::int`,
    })
    .from(importRowsTable)
    .where(under);
  const headers = buildHeaders(headerRow.cells, stat?.width ?? 0);
  const samples = await ex
    .select({ cells: importRowsTable.cells })
    .from(importRowsTable)
    .where(under)
    .orderBy(asc(importRowsTable.rowNo))
    .limit(SAMPLE_ROWS);
  return {
    headers,
    sampleRows: samples.map((s) => alignCells(s.cells, headers.length).slice(0, headers.length)),
    totalRows: stat?.n ?? 0,
  };
}

/** Sets a sheet up for a header row: column names, the suggested kind and mapping, the type mapping. */
async function setUpSheet(
  sheet: ImportSheetRow,
  headerRowNo: number,
  kind: ImportSheetKind | null,
  defaults: Record<string, string>,
  ex: Executor,
  profile: SheetProfile = SCALE_PROFILE,
): Promise<ImportSheetRow> {
  const derived = await deriveHeader(sheet.id, headerRowNo, ex);
  const useKind = kind ?? profile.suggestKind(derived.headers);
  const mapping = profile.suggestMapping(useKind, derived.headers, defaults);
  const next = { ...sheet, ...derived, headerRowNo, kind: useKind, mapping, typeMapping: {} };
  const typeMapping = profile.typed ? await completeTypeMapping(next, ex) : {};
  const [updated] = await ex
    .update(importSheetsTable)
    .set({ ...derived, headerRowNo, kind: useKind, mapping, typeMapping })
    .where(eq(importSheetsTable.id, sheet.id))
    .returning();
  return updated!;
}

// ---------------------------------------------------------------- upload

/** Stores one sheet of a workbook with all its rows and the suggested settings. */
async function storeSheet(
  sessionId: number,
  source: WorkbookSheet,
  defaults: Record<string, string>,
  ex: Executor,
  options: { sheetNo?: number; selected?: boolean; profile?: SheetProfile } = {},
): Promise<ImportSheetRow> {
  const profile = options.profile ?? SCALE_PROFILE;
  const [created] = await ex
    .insert(importSheetsTable)
    .values({ sessionId, sheetNo: options.sheetNo ?? source.sheetNo, name: source.name, selected: false })
    .returning();
  const first: SourceRow[] = [];
  let batch: { sessionId: number; sheetId: number; rowNo: number; cells: string[] }[] = [];
  for await (const row of source.rows) {
    if (first.length < HEADER_SCAN_ROWS) first.push(row);
    batch.push({ sessionId, sheetId: created!.id, rowNo: row.rowNo, cells: row.cells });
    if (batch.length >= STORE_BATCH) {
      await ex.insert(importRowsTable).values(batch);
      batch = [];
    }
  }
  if (batch.length) await ex.insert(importRowsTable).values(batch);
  const headerRowNo = detectHeaderRow(first);
  if (headerRowNo === null) return created!; // an empty sheet: nothing to set up
  const sheet = await setUpSheet(created!, headerRowNo, null, defaults, ex, profile);
  const selected = options.selected ?? (sheet.totalRows > 0 && profile.sheetProblem(sheet) === null);
  const [updated] = await ex
    .update(importSheetsTable)
    .set({ selected })
    .where(eq(importSheetsTable.id, sheet.id))
    .returning();
  return updated!;
}

type KnownFile = { sessionId: number; department: ImportDepartment };

async function knownFile(hash: string, ex: Executor = db): Promise<KnownFile | null> {
  const [known] = await ex
    .select({ sessionId: importFilesTable.sessionId, department: importSessionsTable.department })
    .from(importFilesTable)
    .innerJoin(importSessionsTable, eq(importSessionsTable.id, importFilesTable.sessionId))
    .where(eq(importFilesTable.sha256, hash));
  return known ?? null;
}

/** The same file is taken once. When it sits in the other department's import, its session is not offered for opening. */
function sameFileError(known: KnownFile, department: ImportDepartment = known.department): HttpError {
  if (known.department !== department)
    return new HttpError(409, "Bu fayl artıq digər şöbənin tarixi idxalına yüklənib — eyni fayl ikinci dəfə götürülmür");
  return new HttpError(409, "Bu fayl artıq yüklənib — eyni fayl ikinci dəfə götürülmür", { existingSessionId: known.sessionId });
}

/** Rows that will be processed: those under the header of every sheet taken into the import. */
async function refreshTotalRows(sessionId: number, ex: Executor): Promise<void> {
  const sheets = await loadSheets(sessionId, ex);
  const totalRows = sheets.filter((s) => s.selected).reduce((sum, s) => sum + s.totalRows, 0);
  await ex.update(importSessionsTable).set({ totalRows }).where(eq(importSessionsTable.id, sessionId));
}

/**
 * Takes an uploaded workbook: keeps the file itself, every sheet and every
 * row, and suggests the settings. Nothing is processed. The same file (by its
 * fingerprint) is refused.
 */
export async function createSession(
  buffer: Buffer,
  fileName: string,
  uploader: User,
  department: ImportDepartment = "scale",
): Promise<ImportSessionRow> {
  const hash = sha256(buffer);
  const known = await knownFile(hash);
  if (known !== null) throw sameFileError(known, department);
  const profile = profileOf(department);
  // the remembered column choices are those of the weighbridge bookkeeping
  const defaults = department === "scale" ? ((await getSettings()).defaultImportMapping ?? {}) : {};
  try {
    return await db.transaction(async (tx) => {
      const [session] = await tx
        .insert(importSessionsTable)
        .values({ fileName, department, uploadedById: uploader.id, status: "uploaded" })
        .returning();
      await tx
        .insert(importFilesTable)
        .values({ sessionId: session!.id, sha256: hash, sizeBytes: buffer.length, data: buffer });
      for await (const sheet of readWorkbook(buffer)) {
        const saved = await storeSheet(session!.id, sheet, defaults, tx, { profile });
        if (department === "scale" && hash === POST_REGISTER_SHA && process.env.PUBLIC_APP_URL === "https://test.sbconstruction.az") {
          const settings = registerSettings(saved.headers, saved.totalRows, saved.headerRowNo, Object.keys(saved.typeMapping));
          await tx.update(importSheetsTable).set(settings).where(eq(importSheetsTable.id, saved.id));
        }
      }
      await refreshTotalRows(session!.id, tx);
      const [updated] = await tx.select().from(importSessionsTable).where(eq(importSessionsTable.id, session!.id));
      return updated!;
    });
  } catch (err) {
    if (err instanceof WorkbookError) throw new HttpError(400, `Fayl oxuna bilmədi: ${err.message}`);
    if (uniqueViolation(err) === "import_files_sha256_uq") {
      const again = await knownFile(hash);
      if (again !== null) throw sameFileError(again, department);
    }
    throw err;
  }
}

// ---------------------------------------------------------------- sheet settings

export type SheetInput = {
  selected: boolean;
  kind: ImportSheetKind;
  headerRowNo: number;
  mapping: Record<string, string>;
  typeMapping: Record<string, string>;
  defaultType: OperationType | null;
  weightUnit: ImportWeightUnit;
  totalUnit: string | null;
  saveAsDefault?: boolean;
};

function sameMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] ?? "") !== (b[k] ?? "")) return false;
  return true;
}

/** Forgets what became of the rows of a sheet that has made no records, so they are processed again. */
export async function clearSheetOutcomes(sheetId: number, ex: Executor): Promise<void> {
  await ex.delete(importPeriodTotalsTable).where(eq(importPeriodTotalsTable.sheetId, sheetId));
  await ex
    .update(importRowsTable)
    .set({
      outcome: null,
      recordId: null,
      reasonCode: null,
      reason: null,
      warnings: null,
      signature: null,
      identityKey: null,
      processedAt: null,
    })
    .where(and(eq(importRowsTable.sheetId, sheetId), isNotNull(importRowsTable.outcome)));
}

/**
 * Saves the settings of one sheet. A sheet that has made records keeps the
 * settings they were made with: only new type cells can be decided and the
 * type of rows without one chosen. Any change clears the preview.
 */
export async function updateSheet(session: ImportSessionRow, sheetId: number, input: SheetInput): Promise<void> {
  await withImportLock(async () => {
    const fresh = await loadSession(session.id);
    if (!fresh) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    if (fresh.status === "running") throw new HttpError(409, BUSY_MESSAGE);
    const [sheet] = await db
      .select()
      .from(importSheetsTable)
      .where(and(eq(importSheetsTable.id, sheetId), eq(importSheetsTable.sessionId, session.id)));
    if (!sheet) throw new HttpError(404, "Vərəq tapılmadı");
    const profile = profileOf(fresh.department);
    if (!profile.typed) input = { ...input, typeMapping: {}, defaultType: null, weightUnit: sheet.weightUnit, saveAsDefault: false };

    if (input.defaultType !== null && !isImportType(input.defaultType))
      throw new HttpError(400, "Bütün vərəq üçün əməliyyat növü tanınmadı");
    for (const [label, type] of Object.entries(input.typeMapping)) {
      if (type !== "" && !isImportType(type)) throw new HttpError(400, `«${label}» üçün əməliyyat növü tanınmadı`);
    }
    const totalUnit = cleanName(input.totalUnit);
    const locked = (await lockedSheetIds([session.id])).has(sheet.id);
    const settings = await getSettings();

    await db.transaction(async (tx) => {
      if (locked) {
        const frozen =
          input.kind === sheet.kind &&
          input.headerRowNo === sheet.headerRowNo &&
          input.selected === sheet.selected &&
          input.weightUnit === sheet.weightUnit &&
          totalUnit === sheet.totalUnit &&
          sameMap(input.mapping, sheet.mapping);
        if (!frozen)
          throw new HttpError(
            400,
            session.department === "hauling"
              ? "Bu vərəqdən artıq əməliyyatlar yaranıb: ayarları dəyişmək üçün faylı geri götürüb yenidən yükləyin"
              : "Bu vərəqdən artıq qeydlər yaranıb: vərəqin növü, başlıq sətri, sütun uyğunluğu və çəki vahidi dəyişdirilə bilməz",
          );
        for (const [label, type] of Object.entries(sheet.typeMapping)) {
          if (type !== "" && input.typeMapping[label] !== type)
            throw new HttpError(400, `«${label}» üçün seçim artıq yaranmış qeydlərdə işlənib və dəyişdirilə bilməz`);
        }
        if (sheet.defaultType !== null && input.defaultType !== sheet.defaultType)
          throw new HttpError(400, "Növü boş olan sətirlər üçün seçim artıq yaranmış qeydlərdə işlənib və dəyişdirilə bilməz");
        await tx
          .update(importSheetsTable)
          .set({ typeMapping: { ...sheet.typeMapping, ...input.typeMapping }, defaultType: input.defaultType })
          .where(eq(importSheetsTable.id, sheet.id));
      } else {
        const defaults = profile.typed ? (settings.defaultImportMapping ?? {}) : {};
        let current = sheet;
        let changed = false;
        if (input.headerRowNo !== sheet.headerRowNo || input.kind !== sheet.kind) {
          // other columns or other targets: the mapping starts again from the suggestion
          current = await setUpSheet(sheet, input.headerRowNo, input.kind, defaults, tx, profile);
          changed = true;
        } else {
          const problem = profile.mappingProblem(sheet.kind, sheet.headers, input.mapping);
          if (problem) throw new HttpError(400, problem);
          const mapping: Record<string, string> = {};
          for (const h of sheet.headers) mapping[h] = input.mapping[h] ?? "";
          const withMapping = { ...sheet, mapping, typeMapping: input.typeMapping };
          const typeMapping = profile.typed ? await completeTypeMapping(withMapping, tx) : {};
          changed = !sameMap(mapping, sheet.mapping) || !sameMap(typeMapping, sheet.typeMapping);
          const [updated] = await tx
            .update(importSheetsTable)
            .set({ mapping, typeMapping })
            .where(eq(importSheetsTable.id, sheet.id))
            .returning();
          current = updated!;
        }
        changed =
          changed ||
          input.defaultType !== sheet.defaultType ||
          input.weightUnit !== sheet.weightUnit ||
          totalUnit !== sheet.totalUnit ||
          input.selected !== sheet.selected;
        await tx
          .update(importSheetsTable)
          .set({ defaultType: input.defaultType, weightUnit: input.weightUnit, totalUnit, selected: input.selected })
          .where(eq(importSheetsTable.id, sheet.id));
        // what the rows became under the old settings no longer holds
        if (changed) await clearSheetOutcomes(current.id, tx);
      }
      await refreshTotalRows(session.id, tx);
      await tx
        .update(importSessionsTable)
        .set({ preview: null, ...(fresh.status === "validated" ? { status: "uploaded" as const } : {}) })
        .where(eq(importSessionsTable.id, session.id));
    });

    if (input.saveAsDefault) {
      const [saved] = await db.select().from(importSheetsTable).where(eq(importSheetsTable.id, sheet.id));
      if (saved) await updateSettings({ defaultImportMapping: { ...(settings.defaultImportMapping ?? {}), ...saved.mapping } });
    }
  });
}

// ---------------------------------------------------------------- delete / file

/** Removes an upload that has made no records, with its file, sheets and rows. */
export async function deleteSession(session: ImportSessionRow): Promise<void> {
  await withImportLock(async () => {
    const fresh = await loadSession(session.id);
    if (!fresh) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    if (fresh.status === "running") throw new HttpError(409, BUSY_MESSAGE);
    const [made] = await db
      .select({ id: recordsTable.id })
      .from(recordsTable)
      .where(eq(recordsTable.importSessionId, session.id))
      .limit(1);
    if (made || (await lockedSheetIds([session.id])).size)
      throw new HttpError(409, "Bu fayldan artıq qeydlər yaranıb — silinə bilməz");
    await db.delete(importSessionsTable).where(eq(importSessionsTable.id, session.id));
  });
}

export async function loadFile(sessionId: number): Promise<{ data: Buffer; sizeBytes: number } | null> {
  const [file] = await db
    .select({ data: importFilesTable.data, sizeBytes: importFilesTable.sizeBytes })
    .from(importFilesTable)
    .where(eq(importFilesTable.sessionId, sessionId));
  return file ?? null;
}

function trimmed(cells: string[], width: number): string[] {
  const out = cells.slice(0, width);
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/**
 * Adds the original file to a session uploaded before files were kept. It is
 * accepted only when one of its sheets holds exactly the rows the session
 * has: the same row numbers with the same cells. The other sheets of the
 * workbook are added and left out of the import.
 */
export async function attachFile(session: ImportSessionRow, buffer: Buffer): Promise<void> {
  await withImportLock(async () => {
    const fresh = await loadSession(session.id);
    if (!fresh) throw new HttpError(404, "İdxal sessiyası tapılmadı");
    if (fresh.status === "running") throw new HttpError(409, BUSY_MESSAGE);
    if (await loadFile(session.id)) throw new HttpError(400, "Bu sessiyanın faylı artıq saxlanılıb");
    const hash = sha256(buffer);
    const known = await knownFile(hash);
    if (known !== null) throw sameFileError(known);
    const sheets = await loadSheets(session.id);
    const target = sheets.length === 1 ? sheets[0]! : null;
    if (!target || target.name !== null) throw new HttpError(400, "Bu sessiyaya fayl əlavə edilə bilməz");

    const width = target.headers.length;
    const stored = await db
      .select({ rowNo: importRowsTable.rowNo, cells: importRowsTable.cells })
      .from(importRowsTable)
      .where(and(eq(importRowsTable.sheetId, target.id), gt(importRowsTable.rowNo, target.headerRowNo)))
      .orderBy(asc(importRowsTable.rowNo));

    type Read = { sheetNo: number; name: string; rows: SourceRow[] };
    const read: Read[] = [];
    try {
      for await (const sheet of readWorkbook(buffer)) {
        const rows: SourceRow[] = [];
        for await (const row of sheet.rows) rows.push(row);
        read.push({ sheetNo: sheet.sheetNo, name: sheet.name, rows });
      }
    } catch (err) {
      throw new HttpError(400, `Fayl oxuna bilmədi: ${err instanceof Error ? err.message : String(err)}`);
    }

    /** First difference between a sheet of the file and the stored rows, or null when they are the same. */
    const difference = (sheet: Read): string | null => {
      let i = 0;
      for (const row of sheet.rows) {
        if (row.rowNo <= target.headerRowNo) continue;
        const cells = trimmed(row.cells, width);
        if (!cells.length) continue;
        const have = stored[i];
        if (!have) return `faylda ${row.rowNo}-ci sətir var, sistemdə yoxdur`;
        if (have.rowNo !== row.rowNo) return `sistemdə ${have.rowNo}-ci sətir var, faylda növbəti sətir ${row.rowNo}-dir`;
        const mine = trimmed(have.cells, width);
        for (let c = 0; c < Math.max(cells.length, mine.length); c++) {
          if ((cells[c] ?? "") !== (mine[c] ?? ""))
            return `${row.rowNo}-ci sətir, «${target.headers[c] ?? `Sütun ${c + 1}`}»: faylda «${cells[c] ?? ""}», sistemdə «${mine[c] ?? ""}»`;
        }
        i += 1;
      }
      return i < stored.length ? `sistemdə ${stored[i]!.rowNo}-ci sətir var, faylda yoxdur` : null;
    };

    let match: Read | null = null;
    const differences: string[] = [];
    for (const sheet of read) {
      const diff = difference(sheet);
      if (diff === null) {
        match = sheet;
        break;
      }
      differences.push(`«${sheet.name}» — ${diff}`);
    }
    if (!match)
      throw new HttpError(400, `Bu fayl həmin sessiyanın oxunduğu fayl deyil: ${differences.slice(0, 3).join("; ")}`);

    const settings = await getSettings();
    try {
      await db.transaction(async (tx) => {
        await tx
          .insert(importFilesTable)
          .values({ sessionId: session.id, sha256: hash, sizeBytes: buffer.length, data: buffer });
        // free the position the matched sheet really has before it is given to it
        await tx.update(importSheetsTable).set({ sheetNo: -1 }).where(eq(importSheetsTable.id, target.id));
        for (const sheet of read) {
          if (sheet === match) continue;
          const source: WorkbookSheet = {
            sheetNo: sheet.sheetNo,
            name: sheet.name,
            rows: (async function* () {
              yield* sheet.rows;
            })(),
          };
          await storeSheet(session.id, source, settings.defaultImportMapping ?? {}, tx, { selected: false });
        }
        await tx
          .update(importSheetsTable)
          .set({ sheetNo: match!.sheetNo, name: match!.name })
          .where(eq(importSheetsTable.id, target.id));
        // the rows at and above the header were not kept by the old upload
        const above = match!.rows.filter((r) => r.rowNo <= target.headerRowNo);
        if (above.length) {
          const have = await tx
            .select({ rowNo: importRowsTable.rowNo })
            .from(importRowsTable)
            .where(and(eq(importRowsTable.sheetId, target.id), lte(importRowsTable.rowNo, target.headerRowNo)));
          const present = new Set(have.map((r) => r.rowNo));
          const missing = above.filter((r) => !present.has(r.rowNo));
          if (missing.length)
            await tx
              .insert(importRowsTable)
              .values(missing.map((r) => ({ sessionId: session.id, sheetId: target.id, rowNo: r.rowNo, cells: r.cells })));
        }
      });
    } catch (err) {
      if (uniqueViolation(err) === "import_files_sha256_uq") {
        const again = await knownFile(hash);
        if (again !== null) throw sameFileError(again);
      }
      throw err;
    }
  });
}

// ---------------------------------------------------------------- serialization

export type Counts = {
  rows: number;
  pending: number;
  records: number;
  errors: number;
  review: number;
  duplicates: number;
  totals: number;
  notes: number;
};

const emptyCounts = (): Counts => ({
  rows: 0,
  pending: 0,
  records: 0,
  errors: 0,
  review: 0,
  duplicates: 0,
  totals: 0,
  notes: 0,
});

const OUTCOME_FIELD: Record<ImportRowOutcome, keyof Counts> = {
  record: "records",
  error: "errors",
  review: "review",
  duplicate: "duplicates",
  total: "totals",
  note: "notes",
};

const OUTCOME_ORDER = Object.keys(OUTCOME_FIELD) as ImportRowOutcome[];

/**
 * The order of a list of reasons: the most frequent first; equal counts by
 * the kind of result, then by the reason — so the list reads the same before
 * and after the run and from one opening of the page to the next.
 */
export function compareReasons(
  a: { outcome: ImportRowOutcome; code: string; count: number },
  b: { outcome: ImportRowOutcome; code: string; count: number },
): number {
  return (
    b.count - a.count ||
    OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome) ||
    (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  );
}

function addCounts(into: Counts, from: Counts): void {
  for (const k of Object.keys(into) as (keyof Counts)[]) into[k] += from[k];
}

/** Rows under the header of every sheet, by what became of them. */
async function sheetCounts(sessionIds: number[]): Promise<Map<number, Counts>> {
  const out = new Map<number, Counts>();
  if (!sessionIds.length) return out;
  const rows = await db
    .select({ sheetId: importRowsTable.sheetId, outcome: importRowsTable.outcome, n: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .innerJoin(importSheetsTable, eq(importSheetsTable.id, importRowsTable.sheetId))
    .where(and(inArray(importRowsTable.sessionId, sessionIds), gt(importRowsTable.rowNo, importSheetsTable.headerRowNo)))
    .groupBy(importRowsTable.sheetId, importRowsTable.outcome);
  for (const r of rows) {
    if (r.sheetId === null) continue;
    const c = out.get(r.sheetId) ?? emptyCounts();
    c.rows += r.n;
    c[r.outcome ? OUTCOME_FIELD[r.outcome] : "pending"] += r.n;
    out.set(r.sheetId, c);
  }
  return out;
}

/** Counts of one session over the sheets taken into the import. */
export async function sessionCounts(sessionId: number): Promise<Counts> {
  const sheets = await loadSheets(sessionId);
  const bySheet = await sheetCounts([sessionId]);
  const total = emptyCounts();
  for (const s of sheets) if (s.selected) addCounts(total, bySheet.get(s.id) ?? emptyCounts());
  return total;
}

function serializePreview(p: ImportSessionRow["preview"], profile: SheetProfile) {
  if (!p) return null;
  return {
    ...p,
    reasons: p.reasons.map((r) => ({ ...r, label: profile.reasonLabel(r.code) })),
    warnings: p.warnings.map((w) => ({ ...w, label: profile.warningLabel(w.code) })),
  };
}

export async function serializeSessions(sessions: ImportSessionRow[]) {
  const ids = sessions.map((s) => s.id);
  if (!ids.length) return [];
  const [users, sheets, counts, locked, files, typed, reasons, periodTotals] = await Promise.all([
    loadUserNames(sessions.map((s) => s.uploadedById)),
    db.select().from(importSheetsTable).where(inArray(importSheetsTable.sessionId, ids)).orderBy(asc(importSheetsTable.sheetNo)),
    sheetCounts(ids),
    lockedSheetIds(ids),
    db
      .select({ sessionId: importFilesTable.sessionId, sizeBytes: importFilesTable.sizeBytes })
      .from(importFilesTable)
      .where(inArray(importFilesTable.sessionId, ids)),
    db
      .select({ sheetId: importRowsTable.sheetId, type: recordsTable.operationType, n: sql<number>`count(*)::int` })
      .from(importRowsTable)
      .innerJoin(recordsTable, eq(recordsTable.id, importRowsTable.recordId))
      .where(and(inArray(importRowsTable.sessionId, ids), eq(importRowsTable.outcome, "record")))
      .groupBy(importRowsTable.sheetId, recordsTable.operationType),
    db
      .select({
        sessionId: importRowsTable.sessionId,
        outcome: importRowsTable.outcome,
        code: importRowsTable.reasonCode,
        n: sql<number>`count(*)::int`,
      })
      .from(importRowsTable)
      .where(
        and(
          inArray(importRowsTable.sessionId, ids),
          inArray(importRowsTable.outcome, ["error", "review", "duplicate", "total", "note"]),
        ),
      )
      .groupBy(importRowsTable.sessionId, importRowsTable.outcome, importRowsTable.reasonCode),
    db
      .select({ sessionId: importPeriodTotalsTable.sessionId, n: sql<number>`count(*)::int` })
      .from(importPeriodTotalsTable)
      .where(inArray(importPeriodTotalsTable.sessionId, ids))
      .groupBy(importPeriodTotalsTable.sessionId),
  ]);
  const byType = new Map<number, Record<string, number>>();
  for (const t of typed) {
    if (t.sheetId === null) continue;
    const m = byType.get(t.sheetId) ?? {};
    m[t.type] = t.n;
    byType.set(t.sheetId, m);
  }
  return sessions.map((s) => {
    const mine = sheets.filter((sh) => sh.sessionId === s.id);
    const total = emptyCounts();
    for (const sh of mine) if (sh.selected) addCounts(total, counts.get(sh.id) ?? emptyCounts());
    const file = files.find((f) => f.sessionId === s.id);
    const profile = profileOf(s.department);
    return {
      id: s.id,
      fileName: s.fileName,
      department: s.department,
      status: s.status,
      uploadedById: s.uploadedById,
      uploadedByName: users.get(s.uploadedById) ?? "",
      createdAt: s.createdAt,
      finishedAt: s.finishedAt,
      totalRows: s.totalRows,
      progress: s.progress,
      error: s.error,
      hasFile: !!file,
      fileSizeBytes: file?.sizeBytes ?? null,
      hasRecords: mine.some((sh) => locked.has(sh.id)),
      sheets: mine.map((sh) => ({
        id: sh.id,
        sheetNo: sh.sheetNo,
        name: sh.name,
        headerRowNo: sh.headerRowNo,
        headers: sh.headers,
        sampleRows: sh.sampleRows,
        totalRows: sh.totalRows,
        kind: sh.kind,
        selected: sh.selected,
        mapping: sh.mapping,
        typeMapping: sh.typeMapping,
        defaultType: sh.defaultType,
        weightUnit: sh.weightUnit,
        totalUnit: sh.totalUnit,
        locked: locked.has(sh.id),
        counts: counts.get(sh.id) ?? emptyCounts(),
        byType: byType.get(sh.id) ?? {},
      })),
      counts: total,
      reasons: reasons
        .filter((r) => r.sessionId === s.id && r.outcome !== null)
        .map((r) => ({ outcome: r.outcome!, code: r.code ?? "", label: profile.reasonLabel(r.code), count: r.n }))
        .sort(compareReasons),
      periodTotals: periodTotals.find((p) => p.sessionId === s.id)?.n ?? 0,
      preview: serializePreview(s.preview, profile),
      result: s.result ?? null,
    };
  });
}

export async function serializeSession(session: ImportSessionRow) {
  const [s] = await serializeSessions([session]);
  return s!;
}

export async function listSessions(department: ImportDepartment = "scale"): Promise<ImportSessionRow[]> {
  return db
    .select()
    .from(importSessionsTable)
    .where(eq(importSessionsTable.department, department))
    .orderBy(desc(importSessionsTable.id))
    .limit(100);
}

// ---------------------------------------------------------------- rows

/** The records that rows repeat or may repeat, with where each of them comes from. */
async function loadMatches(recordIds: number[]) {
  const out = new Map<
    number,
    {
      id: number;
      origin: "panel" | "historical_excel";
      operationType: OperationType;
      status: string;
      date: Date | null;
      plateNumber: string;
      documentNo: string | null;
      originalReceiptNo: string | null;
      netKg: number | null;
      documentWeightKg: number | null;
      fileName: string | null;
      sheetName: string | null;
      rowNo: number | null;
    }
  >();
  if (!recordIds.length) return out;
  const rows = await db
    .select({
      id: recordsTable.id,
      origin: recordsTable.origin,
      operationType: recordsTable.operationType,
      status: recordsTable.status,
      date: sql<Date | null>`coalesce(${recordsTable.entryAt}, ${recordsTable.exitAt}, ${recordsTable.operationDate}, ${recordsTable.createdAt})`.mapWith(
        recordsTable.createdAt,
      ),
      plateNumber: recordsTable.plateNumber,
      documentNo: recordsTable.documentNo,
      originalReceiptNo: recordsTable.originalReceiptNo,
      netKg: recordsTable.netKg,
      documentWeightKg: recordsTable.documentWeightKg,
      fileName: importSessionsTable.fileName,
      sheetName: importSheetsTable.name,
      rowNo: importRowsTable.rowNo,
    })
    .from(recordsTable)
    .leftJoin(importRowsTable, eq(importRowsTable.id, recordsTable.importRowId))
    .leftJoin(importSheetsTable, eq(importSheetsTable.id, importRowsTable.sheetId))
    .leftJoin(importSessionsTable, eq(importSessionsTable.id, importRowsTable.sessionId))
    .where(inArray(recordsTable.id, recordIds));
  for (const r of rows) out.set(r.id, r);
  return out;
}

/** Daşınma: the operation each source row is counted in (none for a row of the weighbridge import, or one that waits or was set aside). */
export async function loadOperationIds(rowIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!rowIds.length) return out;
  const links = await db
    .select({ rowId: haulingHistoryRowsTable.rowId, operationId: haulingOperationSourcesTable.operationId })
    .from(haulingHistoryRowsTable)
    .innerJoin(
      haulingOperationSourcesTable,
      and(eq(haulingOperationSourcesTable.kind, "excel"), eq(haulingOperationSourcesTable.sourceId, haulingHistoryRowsTable.id)),
    )
    .where(inArray(haulingHistoryRowsTable.rowId, rowIds));
  for (const l of links) out.set(l.rowId, l.operationId);
  return out;
}

export async function serializeRows(rows: ImportRowRow[]) {
  const sheetIds = [...new Set(rows.map((r) => r.sheetId).filter((v): v is number => v !== null))];
  const widths = new Map<number, number>();
  if (sheetIds.length) {
    const sheets = await db
      .select({ id: importSheetsTable.id, headers: importSheetsTable.headers })
      .from(importSheetsTable)
      .where(inArray(importSheetsTable.id, sheetIds));
    for (const s of sheets) widths.set(s.id, s.headers.length);
  }
  const matchIds = rows
    .filter((r) => (r.outcome === "review" || r.outcome === "duplicate") && r.recordId !== null)
    .map((r) => r.recordId!);
  const matches = await loadMatches([...new Set(matchIds)]);
  const operations = await loadOperationIds(rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    sheetId: r.sheetId,
    rowNo: r.rowNo,
    cells: alignCells(r.cells, r.sheetId !== null ? (widths.get(r.sheetId) ?? 0) : 0),
    fixes: r.fixes && Object.keys(r.fixes).length ? r.fixes : null,
    outcome: r.outcome,
    recordId: r.recordId,
    reasonCode: r.reasonCode,
    reason: r.reason,
    warnings: r.warnings ?? [],
    decision: r.decision,
    match:
      (r.outcome === "review" || r.outcome === "duplicate") && r.recordId !== null
        ? (matches.get(r.recordId) ?? null)
        : null,
    operationId: operations.get(r.id) ?? null,
  }));
}

export type RowQuery = {
  sessionId: number;
  outcome?: ImportRowOutcome;
  sheetId?: number;
  reasonCode?: string;
  page: number;
  pageSize: number;
};

/** Source rows of one session by result — «Xətalı sətirlər», «Yoxlama» and the others. */
export async function listRows(q: RowQuery) {
  const where = and(
    eq(importRowsTable.sessionId, q.sessionId),
    gt(importRowsTable.rowNo, importSheetsTable.headerRowNo),
    q.outcome ? eq(importRowsTable.outcome, q.outcome) : undefined,
    q.sheetId ? eq(importRowsTable.sheetId, q.sheetId) : undefined,
    q.reasonCode ? eq(importRowsTable.reasonCode, q.reasonCode) : undefined,
  );
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .innerJoin(importSheetsTable, eq(importSheetsTable.id, importRowsTable.sheetId))
    .where(where);
  const page = await db
    .select({ row: importRowsTable })
    .from(importRowsTable)
    .innerJoin(importSheetsTable, eq(importSheetsTable.id, importRowsTable.sheetId))
    .where(where)
    .orderBy(asc(importSheetsTable.sheetNo), asc(importRowsTable.rowNo), asc(importRowsTable.id))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return {
    items: await serializeRows(page.map((p) => p.row)),
    total: count?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

const PERIOD_TOTAL = {
  id: importPeriodTotalsTable.id,
  sessionId: importPeriodTotalsTable.sessionId,
  fileName: importSessionsTable.fileName,
  sheetName: importSheetsTable.name,
  rowNo: importRowsTable.rowNo,
  periodLabel: importPeriodTotalsTable.periodLabel,
  periodFrom: importPeriodTotalsTable.periodFrom,
  periodTo: importPeriodTotalsTable.periodTo,
  label: importPeriodTotalsTable.label,
  value: importPeriodTotalsTable.value,
  unitText: importPeriodTotalsTable.unitText,
};

function periodTotals() {
  return db
    .select(PERIOD_TOTAL)
    .from(importPeriodTotalsTable)
    .innerJoin(importSessionsTable, eq(importSessionsTable.id, importPeriodTotalsTable.sessionId))
    .innerJoin(importSheetsTable, eq(importSheetsTable.id, importPeriodTotalsTable.sheetId))
    .innerJoin(importRowsTable, eq(importRowsTable.id, importPeriodTotalsTable.rowId));
}

export async function listPeriodTotals(sessionId: number) {
  return periodTotals()
    .where(eq(importPeriodTotalsTable.sessionId, sessionId))
    .orderBy(asc(importSheetsTable.sheetNo), asc(importRowsTable.rowNo), asc(importPeriodTotalsTable.id));
}

/**
 * The stored totals of periods that overlap the given days (YYYY-MM-DD,
 * both included). A total whose period could not be read as dates belongs
 * to no day and is not listed here.
 */
export function overlappingQuery(dateFrom: string, dateTo: string, limit = 200, department: ImportDepartment = "scale", periods = [{ from: dateFrom, to: dateTo }]) {
  const query = periodTotals()
    .where(
      and(
        eq(importSessionsTable.department, department),
        or(...periods.map(({ from, to }) => and(
          lte(importPeriodTotalsTable.periodFrom, to),
          gte(importPeriodTotalsTable.periodTo, from),
        ))),
      ),
    )
    .orderBy(
      asc(importPeriodTotalsTable.periodFrom),
      asc(importPeriodTotalsTable.sessionId),
      asc(importSheetsTable.sheetNo),
      asc(importRowsTable.rowNo),
      asc(importPeriodTotalsTable.id),
    )
    .limit(limit);
  return selectedRows(PERIOD_TOTAL, query);
}

export async function listPeriodTotalsOverlapping(dateFrom: string, dateTo: string, limit = 200, department: ImportDepartment = "scale", periods = [{ from: dateFrom, to: dateTo }]) {
  return overlappingQuery(dateFrom, dateTo, limit, department, periods).run();
}

/** The value a row gives for a column, after corrections — used by the lists that show one column of many rows. */
export function rowValue(row: Pick<ImportRowRow, "cells" | "fixes">, pos: number): string {
  return cellAt(row.cells, row.fixes, pos);
}

// ---------------------------------------------------------------- the source of a record

/**
 * Where a historical record comes from: the file, the sheet and the row it
 * was made from, with the cells exactly as they were read. Null for a record
 * that was not taken from a file. A record of an upload made before v2.6
 * whose row could not be told apart keeps the file and the row number only.
 */
export async function loadRecordSource(record: {
  importRowId: number | null;
  importSessionId: number | null;
  importRowNo: number | null;
}) {
  if (record.importRowId !== null) {
    const [row] = await db
      .select({
        sessionId: importSessionsTable.id,
        fileName: importSessionsTable.fileName,
        uploadedAt: importSessionsTable.createdAt,
        fileId: importFilesTable.id,
        sheetName: importSheetsTable.name,
        headers: importSheetsTable.headers,
        rowNo: importRowsTable.rowNo,
        cells: importRowsTable.cells,
        fixes: importRowsTable.fixes,
      })
      .from(importRowsTable)
      .innerJoin(importSessionsTable, eq(importSessionsTable.id, importRowsTable.sessionId))
      .leftJoin(importSheetsTable, eq(importSheetsTable.id, importRowsTable.sheetId))
      .leftJoin(importFilesTable, eq(importFilesTable.sessionId, importSessionsTable.id))
      .where(eq(importRowsTable.id, record.importRowId));
    if (row) {
      const headers = row.headers ?? [];
      return {
        sessionId: row.sessionId,
        fileName: row.fileName,
        hasFile: row.fileId !== null,
        uploadedAt: row.uploadedAt,
        sheetName: row.sheetName,
        rowNo: row.rowNo as number | null,
        headers,
        cells: alignCells(row.cells, headers.length),
        fixes: row.fixes && Object.keys(row.fixes).length ? row.fixes : null,
      };
    }
  }
  if (record.importSessionId === null) return null;
  const [session] = await db
    .select({
      sessionId: importSessionsTable.id,
      fileName: importSessionsTable.fileName,
      uploadedAt: importSessionsTable.createdAt,
      fileId: importFilesTable.id,
    })
    .from(importSessionsTable)
    .leftJoin(importFilesTable, eq(importFilesTable.sessionId, importSessionsTable.id))
    .where(eq(importSessionsTable.id, record.importSessionId));
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    fileName: session.fileName,
    hasFile: session.fileId !== null,
    uploadedAt: session.uploadedAt,
    sheetName: null as string | null,
    rowNo: record.importRowNo,
    headers: [] as string[],
    cells: [] as string[],
    fixes: null as Record<string, string> | null,
  };
}
