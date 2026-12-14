/**
 * Daşınma — «Podratçı hesabatları»: preview, import, history, rows, summary.
 *
 * The flow is stateless on purpose: the admin uploads the workbook once for
 * the preview (sheets, counts, suggested contractor) and once more with the
 * chosen sheets and the confirmed contractor name for the import. Parsing the
 * largest real file takes about a second, so nothing is staged in the
 * database and a half-finished upload never leaves rows behind — the import
 * itself is one transaction.
 */
import { inPeriods, values, type Choices } from "./filter-values";
import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, inArray, like, lte, or, sql, type SQL } from "drizzle-orm";
import {
  db,
  contractorReportFilesTable,
  contractorReportRowsTable,
  settingsTable,
  type ContractorReportFileRow,
  type ContractorReportRowRow,
  type ContractorReportSheetJson,
  type InsertContractorReportRow,
  type User,
} from "@workspace/db";
import { normalizePlate } from "../catalogs";
import { isValidDateString } from "../time";
import { HaulingError } from "./sync";
import { refreshDaysIn } from "./operations/resolve";
import { parseContractorWorkbook, suggestContractorName, type ParsedSheet, type ParsedWorkbook } from "./contractor-parser";

const F = contractorReportFilesTable;
const R = contractorReportRowsTable;
const BATCH = 1000;
/** Hard cap so a runaway workbook cannot fill the database in one request. */
export const MAX_ROWS_PER_FILE = 250_000;

// ---------------------------------------------------------------- preview

export type PreviewSheet = Omit<ParsedSheet, "rows"> & {
  /** Name of a bigger sheet whose date range fully covers this one (LuxOil's one-day «Sheet1» repeats «Hesabat»). */
  overlapsWith: string | null;
};

export type ContractorReportPreview = {
  fileName: string;
  suggestedContractorName: string;
  contractorAlternatives: string[];
  sheets: PreviewSheet[];
  totals: { sheets: number; rowCount: number; trips: number; volume: number; dateFrom: string | null; dateTo: string | null };
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function overlapOf(sheet: ParsedSheet, all: ParsedSheet[]): string | null {
  if (!sheet.dateFrom || !sheet.dateTo) return null;
  const bigger = all.find(
    (o) =>
      o !== sheet && o.recognized && o.dateFrom && o.dateTo && o.rowCount > sheet.rowCount && o.dateFrom <= sheet.dateFrom! && o.dateTo >= sheet.dateTo!,
  );
  return bigger?.name ?? null;
}

export function buildPreview(fileName: string, parsed: ParsedWorkbook): ContractorReportPreview {
  const recognized = parsed.sheets.filter((s) => s.recognized);
  const name = suggestContractorName(fileName, recognized);
  const sheets: PreviewSheet[] = parsed.sheets.map(({ rows: _rows, ...rest }) => ({ ...rest, overlapsWith: overlapOf(rest as ParsedSheet, parsed.sheets) }));
  const dates = recognized.flatMap((s) => [s.dateFrom, s.dateTo]).filter((d): d is string => !!d);
  return {
    fileName,
    suggestedContractorName: name.suggested,
    contractorAlternatives: name.alternatives,
    sheets,
    totals: {
      sheets: recognized.length,
      rowCount: recognized.reduce((a, s) => a + s.rowCount, 0),
      trips: recognized.reduce((a, s) => a + s.trips, 0),
      volume: round3(recognized.reduce((a, s) => a + s.volume, 0)),
      dateFrom: dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null,
      dateTo: dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null,
    },
  };
}

export async function previewContractorReport(buffer: Buffer, fileName: string): Promise<ContractorReportPreview> {
  const parsed = await parseWorkbook(buffer);
  const preview = buildPreview(fileName, parsed);
  if (!preview.totals.sheets) throw new HaulingError(400, "Faylda daşıntı cədvəli tapılmadı: başlıqda «Tarix», «Nömrə» və «Kub» sütunları olmalıdır");
  return preview;
}

async function parseWorkbook(buffer: Buffer): Promise<ParsedWorkbook> {
  try {
    return await parseContractorWorkbook(buffer);
  } catch (err) {
    if (err instanceof HaulingError) throw err;
    throw new HaulingError(400, "Fayl oxuna bilmədi — yalnız Excel (.xlsx) faylları qəbul olunur");
  }
}

// ---------------------------------------------------------------- import

export function serializeFile(f: ContractorReportFileRow) {
  return {
    id: f.id,
    fileName: f.fileName,
    contractorName: f.contractorName,
    uploadedById: f.uploadedById,
    uploadedByName: f.uploadedByName,
    sheets: f.sheets,
    rowCount: f.rowCount,
    trips: f.trips,
    volume: f.volume,
    dateFrom: f.dateFrom,
    dateTo: f.dateTo,
    createdAt: f.createdAt,
  };
}

export type ImportInput = { buffer: Buffer; fileName: string; contractorName: string; sheets: string[]; user: User };

/** The same bytes are the same file, whatever it is called this time. */
const sameFile = (fileName: string): HaulingError =>
  new HaulingError(
    409,
    `Bu fayl artıq idxal edilib («${fileName}» adı ilə). Onun başqa vərəqlərini götürmək üçün əvvəlcə həmin faylı silin, sonra lazım olan vərəqlərin hamısını seçib yenidən idxal edin.`,
  );

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

export async function importContractorReport(input: ImportInput): Promise<ContractorReportFileRow> {
  try {
    return await importOnce(input);
  } catch (err) {
    // Two uploads of the same file at once: the second one meets the first one's fingerprint.
    if (isUniqueViolation(err)) throw sameFile(input.fileName);
    throw err;
  }
}

async function importOnce(input: ImportInput): Promise<ContractorReportFileRow> {
  const contractorName = input.contractorName.replace(/\s+/g, " ").trim();
  if (!contractorName) throw new HaulingError(400, "Podratçının adı boş ola bilməz");
  if (contractorName.length > 120) throw new HaulingError(400, "Podratçının adı çox uzundur (ən çox 120 simvol)");
  const wanted = [...new Set(input.sheets.map((s) => s.trim()).filter(Boolean))];
  if (!wanted.length) throw new HaulingError(400, "Ən azı bir vərəq seçilməlidir");

  const parsed = await parseWorkbook(input.buffer);
  const byName = new Map(parsed.sheets.map((s) => [s.name, s]));
  for (const name of wanted) {
    const s = byName.get(name);
    if (!s) throw new HaulingError(400, `Faylda «${name}» adlı vərəq yoxdur`);
    if (!s.recognized) throw new HaulingError(400, `«${name}» vərəqində daşıntı cədvəli tapılmadı`);
  }
  const selected = parsed.sheets.filter((s) => wanted.includes(s.name));
  const rows = selected.flatMap((s) => s.rows);
  if (!rows.length) throw new HaulingError(400, "Seçilmiş vərəqlərdə idxal ediləcək sətir yoxdur");
  if (rows.length > MAX_ROWS_PER_FILE) throw new HaulingError(400, `Fayl çox böyükdür: ${rows.length} sətir (ən çox ${MAX_ROWS_PER_FILE})`);
  // A file already taken in is refused before anything is written: its trips would otherwise stand twice.
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const [known] = await db.select({ fileName: F.fileName }).from(F).where(eq(F.sha256, sha256)).limit(1);
  if (known) throw sameFile(known.fileName);

  const sheetsJson: ContractorReportSheetJson[] = parsed.sheets.map((s) => ({
    name: s.name,
    selected: wanted.includes(s.name),
    recognized: s.recognized,
    rowCount: s.rowCount,
    skippedRows: s.skippedRows,
    trips: s.trips,
    volume: s.volume,
    dateFrom: s.dateFrom,
    dateTo: s.dateTo,
    categories: s.categories,
  }));
  const dates = rows.map((r) => r.tripDate);
  const dateFrom = dates.reduce((a, b) => (a < b ? a : b));
  const dateTo = dates.reduce((a, b) => (a > b ? a : b));

  return db.transaction(async (tx) => {
    const [file] = await tx
      .insert(F)
      .values({
        fileName: input.fileName,
        sha256,
        contractorName,
        uploadedById: input.user.id,
        uploadedByName: input.user.fullName,
        sheets: sheetsJson,
        rowCount: rows.length,
        trips: rows.reduce((a, r) => a + r.trips, 0),
        volume: round3(rows.reduce((a, r) => a + r.volume, 0)),
        dateFrom,
        dateTo,
      })
      .returning();
    for (let i = 0; i < rows.length; i += BATCH) {
      const values: InsertContractorReportRow[] = rows.slice(i, i + BATCH).map((r) => ({
        fileId: file!.id,
        tripDate: r.tripDate,
        contractorName,
        companyName: r.companyName,
        project: r.project,
        fromPlace: r.fromPlace,
        toPlace: r.toPlace,
        plateNumber: r.plateNumber,
        plateNormalized: normalizePlate(r.plateNumber),
        trips: r.trips,
        volume: r.volume,
        category: r.category,
        sheetName: r.sheetName,
        rowNo: r.rowNo,
      }));
      await tx.insert(R).values(values);
    }
    // In the same transaction the lines are matched with what is already counted: a trip another source knows adds nothing.
    await refreshDaysIn(tx, new Set(rows.map((r) => r.tripDate)));
    return file!;
  });
}

// ---------------------------------------------------------------- files

export async function listFiles(): Promise<ContractorReportFileRow[]> {
  return db.select().from(F).orderBy(desc(F.createdAt), desc(F.id));
}

export async function getFile(id: number): Promise<ContractorReportFileRow | null> {
  const [f] = await db.select().from(F).where(eq(F.id, id));
  return f ?? null;
}

/**
 * Removes the file and (by cascade) every row imported from it. An operation
 * the file shared with another source stays, on that source; one only this
 * file knew goes with it.
 */
export async function deleteFile(id: number): Promise<ContractorReportFileRow> {
  return db.transaction(async (tx) => {
    const days = await tx.selectDistinct({ day: R.tripDate }).from(R).where(eq(R.fileId, id));
    const [f] = await tx.delete(F).where(eq(F.id, id)).returning();
    if (!f) throw new HaulingError(404, "Fayl tapılmadı");
    await refreshDaysIn(tx, days.map((d) => d.day));
    return f;
  });
}

// ---------------------------------------------------------------- rows

export type ContractorRowFilter = {
  dateFrom?: string;
  dateTo?: string;
  dateRanges?: string;
  contractor?: Choices;
  project?: Choices;
  plate?: string;
  category?: Choices;
  fileId?: number;
  q?: string;
};

function rowsWhere(f: ContractorRowFilter): SQL | undefined {
  const conds: SQL[] = [];
  let from = isValidDateString(f.dateFrom) ? f.dateFrom : undefined;
  let to = isValidDateString(f.dateTo) ? f.dateTo : undefined;
  if (from && to && from > to) [from, to] = [to, from];
  if (from && to) conds.push(inPeriods(from, to, f.dateRanges, (a, b) => and(gte(R.tripDate, a), lte(R.tripDate, b))!));
  else if (from) conds.push(gte(R.tripDate, from));
  else if (to) conds.push(lte(R.tripDate, to));
  const contractors = values(f.contractor), projects = values(f.project), categories = values(f.category);
  if (contractors.length) conds.push(inArray(R.contractorName, contractors));
  if (projects.length) conds.push(inArray(R.project, projects));
  if (categories.length) conds.push(inArray(R.category, categories));
  if (f.fileId) conds.push(eq(R.fileId, f.fileId));
  const plate = f.plate ? normalizePlate(f.plate) : "";
  if (plate) conds.push(like(R.plateNormalized, `%${plate}%`));
  const q = f.q?.trim();
  if (q) {
    const pattern = `%${q}%`;
    conds.push(or(ilike(R.plateNumber, pattern), ilike(R.project, pattern), ilike(R.fromPlace, pattern), ilike(R.toPlace, pattern), ilike(R.companyName, pattern))!);
  }
  return conds.length ? and(...conds) : undefined;
}

export function serializeRow(r: ContractorReportRowRow) {
  return {
    id: r.id,
    fileId: r.fileId,
    tripDate: r.tripDate,
    contractorName: r.contractorName,
    companyName: r.companyName,
    project: r.project,
    fromPlace: r.fromPlace,
    toPlace: r.toPlace,
    plateNumber: r.plateNumber,
    trips: r.trips,
    volume: r.volume,
    category: r.category,
    sheetName: r.sheetName,
    rowNo: r.rowNo,
  };
}

const sumTrips = sql<number>`coalesce(sum(${R.trips}),0)::int`;
const sumVol = sql<number>`coalesce(sum(${R.volume}),0)::float`;

export async function listRows(f: ContractorRowFilter, page: number, pageSize: number) {
  const where = rowsWhere(f);
  const [agg] = await db.select({ total: count(), trips: sumTrips, volume: sumVol }).from(R).where(where);
  const items = await db
    .select()
    .from(R)
    .where(where)
    .orderBy(desc(R.tripDate), asc(R.contractorName), asc(R.sheetName), asc(R.rowNo))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: items.map(serializeRow), total: agg?.total ?? 0, page, pageSize, sumTrips: agg?.trips ?? 0, sumVolume: round3(agg?.volume ?? 0) };
}

/** Streams every filtered row in batches, oldest first (for the Excel export). */
export async function iterateRows(f: ContractorRowFilter, emit: (r: ContractorReportRowRow) => void): Promise<void> {
  const where = rowsWhere(f);
  for (let offset = 0; ; offset += BATCH) {
    const rows = await db.select().from(R).where(where).orderBy(asc(R.tripDate), asc(R.contractorName), asc(R.sheetName), asc(R.rowNo), asc(R.id)).limit(BATCH).offset(offset);
    rows.forEach(emit);
    if (rows.length < BATCH) break;
  }
}

// ---------------------------------------------------------------- summary

export type SummaryGroup = { label: string | null; rows: number; trips: number; volume: number; vehicles: number };
export type SummaryMonth = { month: string; rows: number; trips: number; volume: number };
export type ContractorSummary = {
  /** When the summary was reset (ISO); only workbooks imported after it are counted. */
  resetAt: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  rows: number;
  trips: number;
  volume: number;
  vehicles: number;
  files: number;
  byContractor: SummaryGroup[];
  byProject: SummaryGroup[];
  byMonth: SummaryMonth[];
  byContractorMonth: { contractor: string; month: string; rows: number; trips: number; volume: number }[];
};

export async function summary(f: ContractorRowFilter): Promise<ContractorSummary> {
  // «Reset» is a mark, not a deletion: rows of workbooks imported before it are left out of these figures only.
  const [mark] = await db.select({ at: settingsTable.contractorSummaryResetAt }).from(settingsTable).where(eq(settingsTable.id, 1));
  const resetAt = mark?.at ?? null;
  const rowsPart = rowsWhere(f);
  const where = resetAt
    ? and(rowsPart, sql`${R.fileId} in (select ${F.id} from ${F} where ${F.createdAt} > ${resetAt})`)
    : rowsPart;
  // Use one DB request for the five aggregates. The existing reset mark and
  // row predicates are unchanged. Only the columns required for aggregates
  // enter the shared filtered relation; no response data is cached.
  const result = await db.execute<{ data: Omit<ContractorSummary, "resetAt"> }>(sql`
    WITH filtered AS (
      SELECT ${R.tripDate}, ${R.contractorName}, ${R.project}, ${R.plateNormalized},
             ${R.trips}, ${R.volume}, ${R.fileId}
      FROM ${R} WHERE ${where ?? sql`true`}
    ), totals AS (
      SELECT count(*) AS rows, coalesce(sum(trips),0)::int AS trips,
             coalesce(sum(volume),0)::float AS volume,
             count(DISTINCT plate_normalized) AS vehicles,
             count(DISTINCT file_id) AS files,
             min(trip_date) AS "dateFrom", max(trip_date) AS "dateTo"
      FROM filtered
    ), contractors AS (
      SELECT contractor_name AS label, count(*) AS rows, coalesce(sum(trips),0)::int AS trips,
             coalesce(sum(volume),0)::float AS volume,
             count(DISTINCT plate_normalized) AS vehicles, sum(volume) AS sort_volume
      FROM filtered GROUP BY contractor_name
    ), projects AS (
      SELECT project AS label, count(*) AS rows, coalesce(sum(trips),0)::int AS trips,
             coalesce(sum(volume),0)::float AS volume,
             count(DISTINCT plate_normalized) AS vehicles, sum(volume) AS sort_volume
      FROM filtered GROUP BY project
    ), months AS (
      SELECT to_char(trip_date,'YYYY-MM') AS month, count(*) AS rows,
             coalesce(sum(trips),0)::int AS trips, coalesce(sum(volume),0)::float AS volume
      FROM filtered GROUP BY to_char(trip_date,'YYYY-MM')
    ), contractor_months AS (
      SELECT contractor_name AS contractor, to_char(trip_date,'YYYY-MM') AS month, count(*) AS rows,
             coalesce(sum(trips),0)::int AS trips, coalesce(sum(volume),0)::float AS volume
      FROM filtered GROUP BY contractor_name,to_char(trip_date,'YYYY-MM')
    ), result AS (
      SELECT to_jsonb(totals) || jsonb_build_object(
        'byContractor', coalesce((SELECT jsonb_agg(to_jsonb(g) - 'sort_volume' ORDER BY g.sort_volume DESC,g.label ASC) FROM contractors g),'[]'::jsonb),
        'byProject', coalesce((SELECT jsonb_agg(to_jsonb(g) - 'sort_volume' ORDER BY g.sort_volume DESC,g.label ASC) FROM projects g),'[]'::jsonb),
        'byMonth', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.month ASC) FROM months g),'[]'::jsonb),
        'byContractorMonth', coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.contractor ASC,g.month ASC) FROM contractor_months g),'[]'::jsonb)
      ) AS data FROM totals
    )
    SELECT data FROM result
  `);
  const data = result.rows[0]?.data;
  if (!data) throw new Error("Contractor summary aggregate did not return a row");
  const fix = <T extends { volume: number }>(g: T): T => ({ ...g, volume: round3(g.volume) });
  return {
    ...data,
    resetAt: resetAt ? resetAt.toISOString() : null,
    volume: round3(data.volume),
    byContractor: data.byContractor.map(fix),
    byProject: data.byProject.map(fix),
    byMonth: data.byMonth.map(fix),
    byContractorMonth: data.byContractorMonth.map(fix),
  };
}

// ---------------------------------------------------------------- filter options

export type FilterOptions = { contractors: string[]; projects: string[]; categories: string[] };

/** Distinct values of the imported rows for the filter drop-downs (as written in the files). */
export async function filterOptions(): Promise<FilterOptions> {
  const result = await db.execute<{ contractors: string[]; projects: string[]; categories: string[] }>(sql`
    SELECT
      ARRAY(SELECT DISTINCT ${R.contractorName} FROM ${R} ORDER BY ${R.contractorName}) AS contractors,
      ARRAY(SELECT DISTINCT ${R.project} FROM ${R} WHERE ${R.project} IS NOT NULL ORDER BY ${R.project}) AS projects,
      ARRAY(SELECT DISTINCT ${R.category} FROM ${R} WHERE ${R.category} IS NOT NULL ORDER BY ${R.category}) AS categories
  `);
  const row = result.rows[0];
  if (!row) throw new Error("Contractor filter query did not return a row");
  // Match the previous filter(Boolean), including empty strings.
  return { contractors: row.contractors.filter(Boolean), projects: row.projects.filter(Boolean), categories: row.categories.filter(Boolean) };
}

/**
 * Sets (`reset`) or clears (`restore`) the mark that the summary counts from. The moment is taken from the
 * database clock, the same one that stamps `created_at` of an imported workbook, so a file imported right after
 * counts and one imported right before does not.
 */
export async function markSummaryReset(reset: boolean): Promise<void> {
  await db.insert(settingsTable).values({ id: 1 }).onConflictDoNothing();
  await db
    .update(settingsTable)
    .set({ contractorSummaryResetAt: reset ? sql`now()` : null, updatedAt: new Date() })
    .where(eq(settingsTable.id, 1));
}
