/**
 * «İlkin sıfırlama» — the one-time clean start of Tərəzi and Daşınma (v2.6).
 *
 * Once, before the historical Excel import, the records with everything that
 * hangs on them and the unloading mirror of Daşınma are removed. What the
 * earlier uploads kept — every source row with its original cells — stays and
 * is processed again under the new rules, so each valid row comes back as an
 * ordinary record of its type. The mirror is only a copy: whatever the source
 * of the unloading data still lists is read again by the next reading, and
 * rows it no longer lists are gone for good.
 *
 * Only Super Admin can do it, only once, and only after downloading the full
 * export of what it removes: the export is accepted while the data still is
 * what the file contains. Nothing about it is written to the journal.
 */
import { createHash } from "node:crypto";
import type { Response } from "express";
import ExcelJS from "exceljs";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  settingsTable,
  usersTable,
  companiesTable,
  projectsTable,
  productsTable,
  recordsTable,
  recordLinesTable,
  recordVersionsTable,
  correctionRequestsTable,
  receiptPrintsTable,
  scaleReadingsTable,
  syncConflictsTable,
  haulingReceiptsTable,
  haulingShiftsTable,
  importSessionsTable,
  type ChangeType,
  type CorrectionStatus,
  type HaulingShiftStatus,
  type RecordLineRow,
  type SettingsRow,
} from "@workspace/db";
import { EXPORT_COLUMN_WIDTHS, HEAD_FILL, commitWorkbook, recordTemplateRows, xlsxDownloadHeaders, type ExportCell } from "./excel";
import { HttpError } from "./http-error";
import { BUSY_MESSAGE, adoptLegacySessions, resumeStalledRuns, tryImportLock } from "./imports";
import { logger } from "./logger";
import {
  EXPORT_COLUMNS,
  ORIGIN_LABELS,
  READING_KIND_LABELS,
  STATUS_LABELS,
  WEIGHT_SOURCE_LABELS,
  fieldLabel,
} from "./meta";
import { SYNC_CONFLICT_STATUS_LABELS, SYNC_OP_KIND_LABELS } from "./offline";
import type { Tx } from "./readings";
import { SAMPLE_CATALOG_NAMES } from "./seed";
import { getSettings } from "./settings";
import { bakuDateString, formatBakuDate, formatBakuDateTime } from "./time";
import { LIVE_RECEIPT_COLS, receiptCells } from "./hauling/excel";
import { refreshAll } from "./hauling/operations/resolve";

type Executor = typeof db | Tx;

/** What has to be typed to confirm. */
export const RESET_PHRASE = "SIFIRLA";

const ALREADY_DONE = "İlkin sıfırlama artıq icra olunub. Bu əməliyyat yalnız bir dəfə icra edilir.";
const NOTHING_TO_EXPORT = "İlkin sıfırlama artıq icra olunub: ixrac ediləcək məlumat qalmayıb.";
const NO_EXPORT = "Əvvəlcə tam Excel ixracı yüklənməlidir.";
const STALE_EXPORT = "Tam Excel ixracı yükləndikdən sonra məlumat dəyişib. İxracı yenidən yükləyin.";
const DB_BUSY = "Baza hazırda məşğuldur: başqa bir əməliyyat bitməyib. Bir az sonra yenidən cəhd edin.";

export type ResetCount = { key: string; label: string; count: number };

export type ResetStatus = {
  done: boolean;
  doneAt: Date | null;
  exportAt: Date | null;
  exportFresh: boolean;
  importRunning: boolean;
  phrase: string;
  removes: ResetCount[];
  keeps: ResetCount[];
};

// ---------------------------------------------------------------- what is removed and what stays

const REMOVE_LABELS = {
  panelRecords: "Paneldə yaradılmış qeydlər",
  historicalRecords: "Tarixi Excel idxalından yaranmış qeydlər",
  recordLines: "Qeydlərin mal sətirləri",
  recordVersions: "Qeydlərin dəyişiklik tarixçəsi",
  correctionRequests: "Düzəliş sorğuları",
  scaleReadings: "İndikator oxunuşları",
  receiptPrints: "Qəbz çapı qeydləri",
  syncConflicts: "Oflayn əməliyyatların yoxlama siyahısı",
  haulingReceipts: "Daşınma: boşaltma çekləri",
  haulingShifts: "Daşınma: növbələr",
  sampleCatalogNames: "İstifadə olunmayan nümunə soraqça adları",
} as const;

const KEEP_LABELS = {
  importSessions: "İdxal faylları",
  importRows: "İdxal sətirləri (ilkin dəyərləri ilə)",
  vehicles: "Maşın kartları",
  drivers: "Sürücü kartları",
  companies: "Şirkətlər",
  projects: "Layihələr",
  products: "Mallar",
  users: "İstifadəçilər",
  journal: "Fəaliyyət jurnalının yazıları",
  contractorReportFiles: "Podratçı hesabatı faylları",
  contractorReportRows: "Podratçı hesabatı sətirləri",
  receiptBlocks: "Oflayn iş üçün ayrılmış qəbz nömrəsi blokları",
  haulingCatalogs: "Daşınma: soraqçalar",
} as const;

type RemoveKey = keyof typeof REMOVE_LABELS;
type KeepKey = keyof typeof KEEP_LABELS;
type CountKey = Exclude<RemoveKey, "sampleCatalogNames"> | KeepKey;

/**
 * A record a person made in the panel. Every other record comes from the
 * Excel bookkeeping kept before the system and is made again from its kept
 * source row.
 */
const PANEL_MADE = sql.raw(`(r.origin = 'panel' and r.import_session_id is null and r.status <> 'archive_import')`);

async function loadCounts(ex: Executor): Promise<Record<CountKey, number>> {
  const res = await ex.execute<Record<CountKey, number>>(sql`
    select
      (select count(*) from records r where ${PANEL_MADE})::int as "panelRecords",
      (select count(*) from records r where not ${PANEL_MADE})::int as "historicalRecords",
      (select count(*) from record_lines)::int as "recordLines",
      (select count(*) from record_versions)::int as "recordVersions",
      (select count(*) from correction_requests)::int as "correctionRequests",
      (select count(*) from scale_readings)::int as "scaleReadings",
      (select count(*) from receipt_prints)::int as "receiptPrints",
      (select count(*) from sync_conflicts)::int as "syncConflicts",
      (select count(*) from hauling_receipts)::int as "haulingReceipts",
      (select count(*) from hauling_shifts)::int as "haulingShifts",
      (select count(*) from import_sessions)::int as "importSessions",
      (select count(*) from import_rows)::int as "importRows",
      (select count(*) from vehicles)::int as "vehicles",
      (select count(*) from drivers)::int as "drivers",
      (select count(*) from companies)::int as "companies",
      (select count(*) from projects)::int as "projects",
      (select count(*) from products)::int as "products",
      (select count(*) from users)::int as "users",
      (select count(*) from activity_log)::int as "journal",
      (select count(*) from contractor_report_files)::int as "contractorReportFiles",
      (select count(*) from contractor_report_rows)::int as "contractorReportRows",
      (select count(*) from receipt_ranges)::int as "receiptBlocks",
      ((select count(*) from hauling_points) + (select count(*) from hauling_units)
        + (select count(*) from hauling_transport_types) + (select count(*) from hauling_peredoks)
        + (select count(*) from hauling_projects))::int as "haulingCatalogs"`);
  return res.rows[0]!;
}

type SampleKind = keyof typeof SAMPLE_CATALOG_NAMES;
type SampleName = { kind: SampleKind; id: number; name: string };

const SAMPLE_KIND_LABELS: Record<SampleKind, string> = {
  companies: KEEP_LABELS.companies,
  projects: KEEP_LABELS.projects,
  products: KEEP_LABELS.products,
};

/**
 * The example names the first installs were given by code and that nothing
 * needs: no historical record carries them and no vehicle card names them as
 * its owner. A name is only ever taken from the fixed list — a name a person
 * added is never touched.
 */
async function removableSamples(ex: Executor): Promise<SampleName[]> {
  const names = (kind: SampleKind) => JSON.stringify(SAMPLE_CATALOG_NAMES[kind]);
  const res = await ex.execute<SampleName>(sql`
    select 'companies' as kind, c.id, c.name
      from companies c
     where c.name in (select jsonb_array_elements_text(${names("companies")}::jsonb))
       and not exists (select 1 from records r
                        where (r.sender_company_id = c.id or r.receiver_company_id = c.id) and not ${PANEL_MADE})
       and not exists (select 1 from vehicles v where v.owner_company_id = c.id)
    union all
    select 'projects', p.id, p.name
      from projects p
     where p.name in (select jsonb_array_elements_text(${names("projects")}::jsonb))
       and not exists (select 1 from records r where r.project_id = p.id and not ${PANEL_MADE})
    union all
    select 'products', p.id, p.name
      from products p
     where p.name in (select jsonb_array_elements_text(${names("products")}::jsonb))
       and not exists (select 1 from record_lines l join records r on r.id = l.record_id
                        where l.product_id = p.id and not ${PANEL_MADE})
     order by 1, 2`);
  return res.rows.map((r) => ({ kind: r.kind, id: Number(r.id), name: r.name }));
}

function buildLists(n: Record<CountKey, number>, samples: SampleName[]): Pick<ResetStatus, "removes" | "keeps"> {
  const removed = (kind: SampleKind) => samples.filter((s) => s.kind === kind).length;
  const removeCount = (key: RemoveKey) => (key === "sampleCatalogNames" ? samples.length : n[key]);
  const keepCount = (key: KeepKey) =>
    key === "companies" || key === "projects" || key === "products" ? n[key] - removed(key) : n[key];
  return {
    removes: (Object.keys(REMOVE_LABELS) as RemoveKey[]).map((key) => ({ key, label: REMOVE_LABELS[key], count: removeCount(key) })),
    keeps: (Object.keys(KEEP_LABELS) as KeepKey[]).map((key) => ({ key, label: KEEP_LABELS[key], count: keepCount(key) })),
  };
}

// ---------------------------------------------------------------- fingerprint

/**
 * The unloading mirror of Daşınma is exported and removed as well, but it is
 * not part of the fingerprint: while the unloading data is being read it
 * changes every few minutes (a new receipt, a reprint), so an export could
 * never stay «fresh» long enough to confirm the reset — and a mirror row that
 * arrives after the export loses nothing, the next reading brings it back.
 */
const MARKED_TABLES: { table: string; row?: string }[] = [
  { table: "records" },
  { table: "record_lines" },
  { table: "record_versions" },
  { table: "correction_requests" },
  { table: "receipt_prints" },
  { table: "scale_readings" },
  { table: "sync_conflicts" },
];

/**
 * A fingerprint of everything the reset removes: for every table the number
 * of rows, the largest id and a sum over the hash of every row, plus the
 * example names that would go. Any change of that data gives another one.
 * Needs a transaction: the rows are written out as text, and the time zone
 * that text depends on is fixed for the transaction.
 */
async function fingerprint(tx: Tx): Promise<{ mark: string; samples: SampleName[] }> {
  await tx.execute(sql`set local timezone = 'UTC'`);
  const parts = MARKED_TABLES.map(
    ({ table, row }) =>
      `'${table}', (select jsonb_build_array(count(*), coalesce(max(t.id), 0), ` +
      `coalesce(sum(('x' || substr(md5(${row ?? "t::text"}), 1, 16))::bit(64)::bigint), 0)::text) from ${table} t)`,
  );
  const res = await tx.execute<{ mark: Record<string, unknown> }>(sql`select jsonb_build_object(${sql.raw(parts.join(", "))}) as mark`);
  const tables = MARKED_TABLES.map(({ table }) => [table, res.rows[0]!.mark[table]]);
  const samples = await removableSamples(tx);
  const mark = createHash("sha256").update(JSON.stringify({ tables, samples })).digest("hex");
  return { mark, samples };
}

// ---------------------------------------------------------------- status

async function importRunning(ex: Executor = db): Promise<boolean> {
  const [running] = await ex
    .select({ id: importSessionsTable.id })
    .from(importSessionsTable)
    .where(eq(importSessionsTable.status, "running"))
    .limit(1);
  return !!running;
}

/**
 * Settles when an export whose file has just gone out is written down. The
 * screen asks for the state the moment the last byte arrives — it must not be
 * told that there is no export yet.
 */
let exportBeingNoted: Promise<void> = Promise.resolve();

export async function getInitialResetStatus(): Promise<ResetStatus> {
  await exportBeingNoted;
  const settings = await getSettings();
  const base = {
    doneAt: settings.initialResetAt,
    exportAt: settings.resetExportAt,
    importRunning: await importRunning(),
    phrase: RESET_PHRASE,
  };
  if (settings.initialResetAt) return { ...base, done: true, exportFresh: false, removes: [], keeps: [] };
  return db.transaction(
    async (tx) => {
      // Without a downloaded export there is nothing to compare the data with.
      const current = settings.resetExportMark ? await fingerprint(tx) : { mark: null, samples: await removableSamples(tx) };
      return {
        ...base,
        done: false,
        exportFresh: current.mark !== null && current.mark === settings.resetExportMark,
        ...buildLists(await loadCounts(tx), current.samples),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

// ---------------------------------------------------------------- full export

const PAGE = 2000;
/** Excel takes 1 048 576 rows on a sheet; past this the list continues on another sheet. */
const SHEET_ROW_LIMIT = 1_000_000;
/** Excel takes 32 767 characters in a cell; a longer text continues on the next row. */
const CELL_LIMIT = 32_000;

type Col = { header: string; width: number };

/** The person downloading went away: nothing more is written and the export does not count. */
class Aborted extends Error {}

function textChunks(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += CELL_LIMIT) out.push(text.slice(i, i + CELL_LIMIT));
  return out;
}

/**
 * One list of the export. It opens its sheet with the first row (or when it
 * is closed empty), continues on a sheet of the same name with a number when
 * Excel's row limit is reached, and puts a text too long for one cell on
 * further rows that repeat the leading key columns.
 */
class SheetWriter {
  private sheet: ExcelJS.Worksheet | null = null;
  private part = 0;
  private rows = 0;

  constructor(
    private readonly workbook: ExcelJS.stream.xlsx.WorkbookWriter,
    private readonly name: string,
    private readonly cols: Col[],
    private readonly keyCols = 1,
  ) {}

  private open(): ExcelJS.Worksheet {
    this.sheet?.commit();
    this.part += 1;
    this.rows = 0;
    const sheet = this.workbook.addWorksheet(this.part === 1 ? this.name : `${this.name} (${this.part})`, {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    sheet.columns = this.cols.map((c) => ({ width: c.width }));
    const head = sheet.addRow(this.cols.map((c) => c.header));
    head.font = { bold: true };
    head.fill = HEAD_FILL;
    head.commit();
    this.sheet = sheet;
    return sheet;
  }

  add(cells: ExportCell[]): void {
    const long = cells.map((c) => (typeof c === "string" && c.length > CELL_LIMIT ? textChunks(c) : null));
    const rows = Math.max(1, ...long.map((p) => p?.length ?? 0));
    for (let i = 0; i < rows; i++) {
      const sheet = !this.sheet || this.rows >= SHEET_ROW_LIMIT ? this.open() : this.sheet;
      sheet
        .addRow(
          cells.map((c, col) => {
            const parts = long[col];
            if (parts) return parts[i] ?? "";
            return i === 0 || col < this.keyCols ? c : "";
          }),
        )
        .commit();
      this.rows += 1;
    }
  }

  close(): void {
    (this.sheet ?? this.open()).commit();
  }
}

/** Walks a table by its id, a page at a time. */
async function eachPage<T>(res: Response, load: (after: number) => Promise<T[]>, idOf: (row: T) => number, emit: (rows: T[]) => Promise<void> | void): Promise<void> {
  let after = 0;
  for (;;) {
    if (res.destroyed) throw new Aborted();
    const page = await load(after);
    if (page.length) await emit(page);
    if (page.length < PAGE) return;
    after = idOf(page[page.length - 1]!);
  }
}

const RECORD_COLS: Col[] = [
  { header: "Qeyd №", width: 10 },
  ...EXPORT_COLUMNS.map((header, i) => ({ header, width: EXPORT_COLUMN_WIDTHS[i] ?? 14 })),
  { header: "Status", width: 16 },
  { header: "Mənşə", width: 20 },
  { header: "Çəki mənbəyi", width: 20 },
  { header: "Giriş (tarix və vaxt)", width: 18 },
  { header: "Çıxış (tarix və vaxt)", width: 18 },
  { header: "Əməliyyat tarixi", width: 14 },
  { header: "Sürücü telefonu", width: 16 },
  { header: "Sifariş №", width: 14 },
  { header: "İlkin qəbz №", width: 14 },
  { header: "Ləğv səbəbi", width: 26 },
  { header: "Ləğv vaxtı", width: 18 },
  { header: "Ləğv edən", width: 20 },
  { header: "Versiya", width: 9 },
  { header: "Yaradan", width: 20 },
  { header: "Yaradılıb", width: 18 },
  { header: "Yenilənib", width: 18 },
  { header: "Serverə çatıb", width: 18 },
  { header: "İdxal faylı", width: 30 },
  { header: "İdxal sətri №", width: 12 },
];

const READING_COLS: Col[] = [
  { header: "Oxunuş №", width: 10 },
  { header: "Qeyd №", width: 10 },
  { header: "Növ", width: 10 },
  { header: "Çəki (kq)", width: 12 },
  { header: "Oxunma vaxtı", width: 18 },
  { header: "Operator", width: 22 },
  { header: "Yekun hesablamada işlənir", width: 14 },
  { header: "İndikatorun sətri (hex)", width: 44 },
  { header: "Saxlanılıb", width: 18 },
  { header: "Oxunuşun açarı", width: 38 },
];

const PRINT_COLS: Col[] = [
  { header: "Çap №", width: 10 },
  { header: "Qeyd №", width: 10 },
  { header: "Çap edən", width: 22 },
  { header: "Çap vaxtı", width: 18 },
];

const VERSION_COLS: Col[] = [
  { header: "Qeyd №", width: 10 },
  { header: "Versiya", width: 9 },
  { header: "Əməliyyat", width: 22 },
  { header: "Kim", width: 22 },
  { header: "Vaxt", width: 18 },
  { header: "Səbəb", width: 30 },
  { header: "Sahə", width: 22 },
  { header: "Əvvəl", width: 30 },
  { header: "Sonra", width: 30 },
];

const CORRECTION_COLS: Col[] = [
  { header: "Sorğu №", width: 10 },
  { header: "Qeyd №", width: 10 },
  { header: "Sahə", width: 22 },
  { header: "Əvvəlki dəyər", width: 28 },
  { header: "Yeni dəyər", width: 28 },
  { header: "Səbəb", width: 30 },
  { header: "Status", width: 14 },
  { header: "Sorğu edən", width: 22 },
  { header: "Sorğu vaxtı", width: 18 },
  { header: "Baxan", width: 22 },
  { header: "Baxılma vaxtı", width: 18 },
  { header: "Rəy", width: 30 },
];

const CONFLICT_COLS: Col[] = [
  { header: "№", width: 8 },
  { header: "Əməliyyat", width: 20 },
  { header: "Vəziyyət", width: 18 },
  { header: "Qəbz №", width: 12 },
  { header: "NV nömrəsi", width: 12 },
  { header: "Kim yazıb", width: 22 },
  { header: "Yazılıb", width: 18 },
  { header: "Serverə çatıb", width: 18 },
  { header: "Qəbul edilməmə səbəbi", width: 40 },
  { header: "Qeyd №", width: 10 },
  { header: "Qərar verən", width: 22 },
  { header: "Qərar vaxtı", width: 18 },
  { header: "Qərar qeydi", width: 30 },
  { header: "Kompüterin açarı", width: 38 },
  { header: "Əməliyyatın açarı", width: 38 },
  { header: "Aid olduğu qeydin açarı", width: 38 },
  { header: "Göndərilən məlumat", width: 60 },
];

/** The receipts sheet is the Daşınma receipts export itself plus the identifier the source gives a receipt. */
const HAULING_RECEIPT_COLS: Col[] = [...LIVE_RECEIPT_COLS, { header: "Mənbədəki identifikator", width: 24 }];

const HAULING_SHIFT_COLS: Col[] = [
  { header: "Növbə №", width: 9 },
  { header: "Növbə günü", width: 12 },
  { header: "Ad", width: 22 },
  { header: "Məntəqə", width: 18 },
  { header: "Operator", width: 20 },
  { header: "Başlayıb", width: 18 },
  { header: "Bitib", width: 18 },
  { header: "Vəziyyət", width: 10 },
  { header: "Vəziyyət (mənbədəki yazılış)", width: 18 },
  { header: "Çek sayı", width: 10 },
  { header: "Cəmlər (vahid üzrə)", width: 26 },
  { header: "Mənbədə görünmür", width: 12 },
  { header: "Mənbədəki identifikator", width: 24 },
];

const SHIFT_STATUS_LABELS: Record<HaulingShiftStatus, string> = { open: "Açıq", closed: "Bağlı" };

/** The words the panel shows for a change of a record and for the state of a correction request. */
const CHANGE_TYPE_LABELS: Record<ChangeType, string> = {
  create: "Yaradıldı",
  update: "Redaktə edildi",
  correction: "Düzəliş təsdiqləndi",
  cancel: "Ləğv edildi",
  restore: "Bərpa edildi",
  exit: "Çıxış qeydə alındı",
  import: "İdxal edildi",
  weight_select: "Yekun oxunuş seçildi",
};

const CORRECTION_STATUS_LABELS: Record<CorrectionStatus, string> = {
  pending: "Gözləyir",
  approved: "Təsdiqlənib",
  rejected: "Rədd edilib",
};

const SAMPLE_COLS: Col[] = [
  { header: "Soraqça", width: 16 },
  { header: "Ad", width: 40 },
];

function writeSummary(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  settings: SettingsRow,
  lists: Pick<ResetStatus, "removes" | "keeps">,
): void {
  const sheet = workbook.addWorksheet("Xülasə");
  sheet.columns = [{ width: 60 }, { width: 14 }];
  const head = (cells: string[]) => {
    const row = sheet.addRow(cells);
    row.font = { bold: true };
    row.fill = HEAD_FILL;
    row.commit();
  };
  const title = sheet.addRow([`${settings.companyName} — ilkin sıfırlamadan əvvəl tam ixrac`]);
  title.font = { bold: true, size: 14 };
  title.commit();
  sheet.addRow([`Hazırlanıb: ${formatBakuDateTime(new Date())}`]).commit();
  sheet.addRow(["Bu faylda ilkin sıfırlamanın sildiyi məlumatın hamısı var. Saxlanılan məlumat fayla daxil edilməyib."]).commit();
  sheet.addRow([]).commit();
  head(["Sıfırlama zamanı silinir", "Say"]);
  for (const r of lists.removes) sheet.addRow([r.label, r.count]).commit();
  sheet.addRow([]).commit();
  head(["Saxlanılır", "Say"]);
  for (const k of lists.keeps) sheet.addRow([k.label, k.count]).commit();
  sheet.commit();
}

/** Writes every list of the export from the transaction's snapshot. */
async function writeExport(tx: Tx, res: Response, workbook: ExcelJS.stream.xlsx.WorkbookWriter, samples: SampleName[]): Promise<void> {
  const settings = await getSettings();
  writeSummary(workbook, settings, buildLists(await loadCounts(tx), samples));

  const userNames = new Map<number, string>();
  for (const u of await tx.select({ id: usersTable.id, fullName: usersTable.fullName }).from(usersTable)) userNames.set(u.id, u.fullName);
  const user = (id: number | null) => (id === null ? "" : (userNames.get(id) ?? ""));
  const fileNames = new Map<number, string>();
  for (const s of await tx.select({ id: importSessionsTable.id, fileName: importSessionsTable.fileName }).from(importSessionsTable))
    fileNames.set(s.id, s.fileName);

  // ---- records, one row per cargo line
  const records = new SheetWriter(workbook, "Qeydlər", RECORD_COLS);
  await eachPage(
    res,
    (after) => tx.select().from(recordsTable).where(gt(recordsTable.id, after)).orderBy(asc(recordsTable.id)).limit(PAGE),
    (r) => r.id,
    async (page) => {
      const lines = new Map<number, RecordLineRow[]>();
      const lineRows = await tx
        .select()
        .from(recordLinesTable)
        .where(
          inArray(
            recordLinesTable.recordId,
            page.map((r) => r.id),
          ),
        )
        .orderBy(asc(recordLinesTable.sortOrder), asc(recordLinesTable.id));
      for (const l of lineRows) {
        const list = lines.get(l.recordId);
        if (list) list.push(l);
        else lines.set(l.recordId, [l]);
      }
      for (const r of page) {
        const tail: ExportCell[] = [
          STATUS_LABELS[r.status],
          ORIGIN_LABELS[r.origin],
          WEIGHT_SOURCE_LABELS[r.weightSource],
          formatBakuDateTime(r.entryAt),
          formatBakuDateTime(r.exitAt),
          formatBakuDate(r.operationDate),
          r.driverPhone ?? "",
          r.order1cNo ?? "",
          r.originalReceiptNo ?? "",
          r.cancelReason ?? "",
          formatBakuDateTime(r.cancelledAt),
          user(r.cancelledById),
          r.version,
          user(r.createdById),
          formatBakuDateTime(r.createdAt),
          formatBakuDateTime(r.updatedAt),
          formatBakuDateTime(r.receivedAt),
          r.importSessionId === null ? "" : (fileNames.get(r.importSessionId) ?? ""),
          r.importRowNo,
        ];
        for (const cells of recordTemplateRows(r, lines.get(r.id) ?? [])) records.add([r.id, ...cells, ...tail]);
      }
    },
  );
  records.close();

  // ---- indicator readings
  const readings = new SheetWriter(workbook, "İndikator oxunuşları", READING_COLS);
  await eachPage(
    res,
    (after) =>
      tx
        .select({
          reading: scaleReadingsTable,
          final: sql<boolean>`coalesce(${recordsTable.grossReadingId} = ${scaleReadingsTable.id} or ${recordsTable.tareReadingId} = ${scaleReadingsTable.id}, false)`,
        })
        .from(scaleReadingsTable)
        .innerJoin(recordsTable, eq(recordsTable.id, scaleReadingsTable.recordId))
        .where(gt(scaleReadingsTable.id, after))
        .orderBy(asc(scaleReadingsTable.id))
        .limit(PAGE),
    (r) => r.reading.id,
    (page) => {
      for (const { reading: r, final } of page)
        readings.add([
          r.id,
          r.recordId,
          READING_KIND_LABELS[r.kind],
          r.kg,
          formatBakuDateTime(r.readAt),
          r.operatorName,
          final ? "Bəli" : "Xeyr",
          r.rawHex,
          formatBakuDateTime(r.createdAt),
          r.clientKey,
        ]);
    },
  );
  readings.close();

  // ---- receipt prints
  const prints = new SheetWriter(workbook, "Qəbz çapları", PRINT_COLS);
  await eachPage(
    res,
    (after) => tx.select().from(receiptPrintsTable).where(gt(receiptPrintsTable.id, after)).orderBy(asc(receiptPrintsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const p of page) prints.add([p.id, p.recordId, p.printedByName, formatBakuDateTime(p.printedAt)]);
    },
  );
  prints.close();

  // ---- change history, one row per changed field
  const versions = new SheetWriter(workbook, "Dəyişiklik tarixçəsi", VERSION_COLS, 6);
  await eachPage(
    res,
    (after) => tx.select().from(recordVersionsTable).where(gt(recordVersionsTable.id, after)).orderBy(asc(recordVersionsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const v of page) {
        const lead: ExportCell[] = [
          v.recordId,
          v.version,
          CHANGE_TYPE_LABELS[v.changeType],
          v.changedByName,
          formatBakuDateTime(v.changedAt),
          v.reason ?? "",
        ];
        if (!v.changes.length) versions.add([...lead, "", "", ""]);
        for (const c of v.changes) versions.add([...lead, fieldLabel(c.field), c.before ?? "", c.after ?? ""]);
      }
    },
  );
  versions.close();

  // ---- correction requests
  const corrections = new SheetWriter(workbook, "Düzəliş sorğuları", CORRECTION_COLS, 2);
  await eachPage(
    res,
    (after) =>
      tx.select().from(correctionRequestsTable).where(gt(correctionRequestsTable.id, after)).orderBy(asc(correctionRequestsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const c of page)
        corrections.add([
          c.id,
          c.recordId,
          fieldLabel(c.field),
          c.beforeValue ?? "",
          c.afterValue ?? "",
          c.reason,
          CORRECTION_STATUS_LABELS[c.status],
          user(c.requestedById),
          formatBakuDateTime(c.createdAt),
          user(c.reviewedById),
          formatBakuDateTime(c.reviewedAt),
          c.reviewComment ?? "",
        ]);
    },
  );
  corrections.close();

  // ---- what was done without connection and waits for (or got) a decision
  const conflicts = new SheetWriter(workbook, "Oflayn yoxlama siyahısı", CONFLICT_COLS);
  await eachPage(
    res,
    (after) => tx.select().from(syncConflictsTable).where(gt(syncConflictsTable.id, after)).orderBy(asc(syncConflictsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const c of page)
        conflicts.add([
          c.id,
          SYNC_OP_KIND_LABELS[c.kind],
          SYNC_CONFLICT_STATUS_LABELS[c.status],
          c.receiptNo ?? "",
          c.plateNumber ?? "",
          c.userName,
          formatBakuDateTime(c.occurredAt),
          formatBakuDateTime(c.receivedAt),
          c.reason,
          c.recordId,
          c.resolvedByName ?? "",
          formatBakuDateTime(c.resolvedAt),
          c.resolutionNote ?? "",
          c.deviceKey,
          c.clientKey,
          c.recordClientKey ?? "",
          JSON.stringify(c.payload),
        ]);
    },
  );
  conflicts.close();

  // ---- the unloading mirror of Daşınma
  const haulingReceipts = new SheetWriter(workbook, "Daşınma çekləri", HAULING_RECEIPT_COLS);
  await eachPage(
    res,
    (after) =>
      tx.select().from(haulingReceiptsTable).where(gt(haulingReceiptsTable.id, after)).orderBy(asc(haulingReceiptsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const r of page)
        haulingReceipts.add([...receiptCells(r), r.extId]);
    },
  );
  haulingReceipts.close();

  const haulingShifts = new SheetWriter(workbook, "Daşınma növbələri", HAULING_SHIFT_COLS);
  await eachPage(
    res,
    (after) => tx.select().from(haulingShiftsTable).where(gt(haulingShiftsTable.id, after)).orderBy(asc(haulingShiftsTable.id)).limit(PAGE),
    (r) => r.id,
    (page) => {
      for (const s of page)
        haulingShifts.add([
          s.shiftNo ?? "",
          s.shiftDate ? formatBakuDate(new Date(`${s.shiftDate}T00:00:00+04:00`)) : "",
          s.title ?? "",
          s.pointName ?? "",
          s.operatorName ?? "",
          formatBakuDateTime(s.startedAt),
          formatBakuDateTime(s.endedAt),
          SHIFT_STATUS_LABELS[s.status],
          s.statusText ?? "",
          s.unloadCount ?? "",
          // Each unit on its own — quantities of different units are never added up.
          s.totals.map((t) => (t.unit ? `${t.quantity} ${t.unit}` : String(t.quantity))).join("; "),
          s.missingSince ? "Bəli" : "",
          s.extId,
        ]);
    },
  );
  haulingShifts.close();

  // ---- example names that go with the reset
  const sampleSheet = new SheetWriter(workbook, "Nümunə soraqça adları", SAMPLE_COLS);
  for (const s of samples) sampleSheet.add([SAMPLE_KIND_LABELS[s.kind], s.name]);
  sampleSheet.close();
}

/**
 * Checks that the export can be made now; throws the reason otherwise.
 * Sessions uploaded before v2.6 are brought to the current model first, so
 * the file shows the records as the reset will find them.
 */
async function prepareExport(): Promise<void> {
  const settings = await getSettings();
  if (settings.initialResetAt) throw new HttpError(409, NOTHING_TO_EXPORT);
  const lock = await tryImportLock();
  if (!lock) throw new HttpError(409, BUSY_MESSAGE);
  try {
    await adoptLegacySessions(lock);
    if (await importRunning()) throw new HttpError(409, BUSY_MESSAGE);
  } finally {
    await lock.release();
  }
}

/**
 * Streams the full export of what the reset removes. The export counts —
 * its moment and the fingerprint of the data it shows are written down —
 * only when the whole file reached the person downloading it.
 * Throws an `HttpError` before anything is sent when it cannot be made.
 */
export async function downloadResetExport(res: Response): Promise<void> {
  await prepareExport();
  xlsxDownloadHeaders(res, `ilkin-sifirlama-tam-ixrac-${bakuDateString(new Date())}.xlsx`);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  let mark: string;
  try {
    // One snapshot for the file and its fingerprint: what is written down is exactly what the file shows.
    mark = await db.transaction(
      async (tx) => {
        const current = await fingerprint(tx);
        await writeExport(tx, res, workbook, current.samples);
        return current.mark;
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  } catch (err) {
    if (!(err instanceof Aborted)) logger.error({ err }, "Full export before the initial reset failed");
    // The file is incomplete: the connection is cut so it cannot be taken for a whole one.
    res.destroy();
    return;
  }
  let noted: () => void = () => {};
  const previous = exportBeingNoted;
  exportBeingNoted = new Promise<void>((resolve) => {
    noted = () => void previous.then(resolve);
  });
  try {
    if (!(await commitWorkbook(workbook, res))) return;
    await db
      .update(settingsTable)
      .set({ resetExportAt: new Date(), resetExportMark: mark })
      .where(and(eq(settingsTable.id, 1), isNull(settingsTable.initialResetAt)));
  } finally {
    noted();
  }
}

// ---------------------------------------------------------------- the reset

/** The code of the database error behind a failure, when there is one. */
function databaseErrorCode(err: unknown): string | null {
  let e: unknown = err;
  for (let depth = 0; e && depth < 4; depth++) {
    const o = e as { code?: unknown; cause?: unknown };
    if (typeof o.code === "string" && /^[0-9A-Z]{5}$/.test(o.code)) return o.code;
    e = o.cause;
  }
  return null;
}

/** Waited too long for another transaction, or ran into a deadlock with one. */
function isLockFailure(err: unknown): boolean {
  const code = databaseErrorCode(err);
  return code === "55P03" || code === "40P01";
}

/**
 * Everything the reset changes, in one transaction. Writers are kept out of
 * the tables for its length, so what is compared with the export is what is
 * removed.
 */
async function resetInTransaction(tx: Tx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  // The settings row first: whoever numbers a receipt takes it first as well, so the two never wait for each other in a circle.
  const [settings] = await tx.select().from(settingsTable).where(eq(settingsTable.id, 1)).for("update");
  if (!settings) throw new HttpError(409, DB_BUSY);
  if (settings.initialResetAt) throw new HttpError(409, ALREADY_DONE);
  await tx.execute(sql`
    lock table records, record_lines, record_versions, correction_requests, receipt_prints, scale_readings,
               sync_conflicts, hauling_receipts, hauling_shifts, receipt_ranges, companies, projects, products
      in exclusive mode`);

  const current = await fingerprint(tx);
  if (current.mark !== settings.resetExportMark) throw new HttpError(400, STALE_EXPORT);

  // Receipt numbers a post computer has spent stay spent: the records and the
  // operations waiting for a check that prove it are about to go.
  await tx.execute(sql`
    with used as (
      select g.device_key, count(distinct r.id)::int as n
        from records r
        join receipt_ranges g
          on (case when r.receipt_no ~ '^[0-9]{2}-[0-9]+$' then split_part(r.receipt_no, '-', 2)::int end)
             between g.from_no and g.to_no
       where r.client_key is not null
       group by g.device_key
    ), held as (
      select device_key, count(*)::int as n
        from sync_conflicts
       where kind = 'record' and status <> 'accepted'
       group by device_key
    ), latest as (
      select device_key, max(id) as id from receipt_ranges group by device_key
    )
    update receipt_ranges g
       set used_before_reset = g.used_before_reset + coalesce(u.n, 0) + coalesce(h.n, 0)
      from latest l
      left join used u on u.device_key = l.device_key
      left join held h on h.device_key = l.device_key
     where g.id = l.id and coalesce(u.n, 0) + coalesce(h.n, 0) > 0`);

  // The kept source rows of the weighbridge workbooks forget what became of them (corrections and answers
  // stay) — they are processed again. The workbooks of Daşınma are not touched: their rows, the totals of
  // their periods and what was set aside stay as they are, and only the matching of their trips is done
  // again once the mirror is empty.
  await tx.execute(sql`
    update import_rows
       set outcome = null, record_id = null, reason_code = null, reason = null, warnings = null,
           signature = null, identity_key = null, processed_at = null
     where (outcome is not null or record_id is not null)
       and session_id in (select id from import_sessions where department = 'scale')`);
  await tx.execute(sql`delete from import_period_totals where session_id in (select id from import_sessions where department = 'scale')`);

  await tx.execute(sql`delete from record_lines`);
  await tx.execute(sql`delete from record_versions`);
  await tx.execute(sql`delete from correction_requests`);
  await tx.execute(sql`delete from receipt_prints`);
  await tx.execute(sql`delete from scale_readings`);
  await tx.execute(sql`delete from sync_conflicts`);
  // The journal stays; its entries just no longer point at a record that is gone.
  await tx.execute(sql`update activity_log set record_id = null where record_id is not null`);
  await tx.execute(sql`delete from records`);

  // The mirror is emptied; the next reading fills it again with what the source lists. A reading of
  // shifts counts as complete only when it began after this moment, so the first one afterwards asks for all of them.
  await tx.execute(sql`delete from hauling_receipts`);
  await tx.execute(sql`delete from hauling_shifts`);
  await tx.execute(sql`update hauling_integration set last_success_at = null`);

  const ids = (kind: SampleKind) => current.samples.filter((s) => s.kind === kind).map((s) => s.id);
  if (ids("companies").length) await tx.delete(companiesTable).where(inArray(companiesTable.id, ids("companies")));
  if (ids("projects").length) await tx.delete(projectsTable).where(inArray(projectsTable.id, ids("projects")));
  if (ids("products").length) await tx.delete(productsTable).where(inArray(productsTable.id, ids("products")));

  // Every upload that had been processed is processed again, under no account: its records are made
  // under the uploader's and the journal gets no entry. A check made against the removed records no longer holds.
  await tx.execute(sql`
    update import_sessions
       set status = 'running', run_by_id = null, progress = 0, error = null, result = null, preview = null,
           finished_at = null, heartbeat_at = now()
     where status in ('done', 'failed', 'running') and department = 'scale'`);
  await tx.execute(sql`update import_sessions set status = 'uploaded', preview = null where status = 'validated' and department = 'scale'`);

  await tx.update(settingsTable).set({ initialResetAt: new Date() }).where(eq(settingsTable.id, 1));
}

/**
 * Carries out the one-time clean start and starts processing the kept source
 * rows again in the background. Answers the status after it.
 */
export async function runInitialReset(input: { phrase: string; restorePointConfirmed: boolean }): Promise<ResetStatus> {
  const before = await getSettings();
  if (before.initialResetAt) throw new HttpError(409, ALREADY_DONE);
  if (input.phrase.trim() !== RESET_PHRASE) throw new HttpError(400, `Təsdiq üçün «${RESET_PHRASE}» sözü yazılmalıdır.`);
  if (!input.restorePointConfirmed) throw new HttpError(400, "Bazanın bərpa nöqtəsinin aktiv olduğu təsdiqlənməlidir.");
  if (!before.resetExportMark) throw new HttpError(400, NO_EXPORT);

  const lock = await tryImportLock();
  if (!lock) throw new HttpError(409, BUSY_MESSAGE);
  try {
    await adoptLegacySessions(lock);
    if (await importRunning()) throw new HttpError(409, BUSY_MESSAGE);
    await db.transaction(resetInTransaction);
  } catch (err) {
    if (isLockFailure(err)) throw new HttpError(409, DB_BUSY);
    throw err;
  } finally {
    await lock.release();
    // The uploads marked for processing — or a run that had stopped half-way — are taken up now.
    await resumeStalledRuns().catch((err) => logger.error({ err }, "Starting the import after the initial reset failed"));
    // Daşınma: the receipts are gone, so the operations made of them go too; what workbooks and contractor reports know stays counted.
    await refreshAll().catch((err) => logger.error({ err }, "Resolving the hauling operations after the initial reset failed"));
  }
  return getInitialResetStatus();
}
