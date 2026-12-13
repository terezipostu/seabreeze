/**
 * Parser for the contractors' monthly «Daşıntı» workbooks (Daşınma — Podratçı
 * hesabatları). The files come from six different companies and no two look
 * alike, so nothing here is keyed on fixed cell positions:
 *
 *  - the header row is found by keywords (Tarix / Şirkət / Layihə / Nömrə /
 *    Reys / Kub, Haradan / Haraya) anywhere in the first rows — it sits in row
 *    1, 3, 4, 6 or 7 in the real files, with any number of empty columns on
 *    the left, upper/lower case, trailing spaces («REYS »);
 *  - one sheet may hold several tables side by side (EL-85: «KATLAVAN» and
 *    «QAİMƏLİ»); the header row is split into runs of adjacent cells and each
 *    run with a date, a plate and a volume column is one table. A short text
 *    label right above a table (no digits) is its category;
 *  - dates arrive as real Date cells, as text «25.12.2025» or as bare Excel
 *    serials; «Kub» is often a formula → the cached result is used; numbers
 *    may be text with thousands spaces («12 729»);
 *  - total rows («Cəmi»), notes, chat lines and anything without a date are
 *    skipped and counted, never imported; cells to the right of a table (the
 *    Elelta price notes) are ignored;
 *  - a table without a REYS column lists one trip per row → trips = 1.
 *
 * Everything is read with the streaming reader, so a 90 000-row workbook
 * costs about a second and stays well under 200 MB.
 */
import { Readable } from "node:stream";
import type ExcelJS from "exceljs";
import { DAY_MS, EXCEL_EPOCH_MS, cellToString, parseNumberCell } from "../xlsx-cells";

export type ColumnKey = "date" | "company" | "project" | "from" | "to" | "plate" | "trips" | "volume" | "seq";

export type ParsedTripRow = {
  sheetName: string;
  rowNo: number;
  /** yyyy-mm-dd */
  tripDate: string;
  companyName: string | null;
  project: string | null;
  fromPlace: string | null;
  toPlace: string | null;
  plateNumber: string;
  trips: number;
  volume: number;
  category: string | null;
};

export type SkippedRow = { rowNo: number; text: string };

export type ParsedSheet = {
  name: string;
  /** At least one trip table was found. */
  recognized: boolean;
  /** Column keys found in the first table (for the admin's preview). */
  columns: ColumnKey[];
  hasTripsColumn: boolean;
  tableCount: number;
  rows: ParsedTripRow[];
  rowCount: number;
  skippedRows: number;
  /** Up to three skipped non-empty rows, to show what was left out. */
  skippedSamples: SkippedRow[];
  trips: number;
  volume: number;
  dateFrom: string | null;
  dateTo: string | null;
  categories: string[];
  /** «Şirkət» values with their row counts, most frequent first. */
  companyNames: { name: string; rows: number }[];
};

export type ParsedWorkbook = { sheets: ParsedSheet[] };

// ---------------------------------------------------------------- header keywords

export function normHeader(h: string): string {
  return h
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLowerCase()
    .replace(/№/g, " no ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Header → column key. Order matters: «Maşının nömrəsi» must not be read as a
 * plain number column and «Reys sayı» must stay a trips column.
 */
const HEADER_KEYS: [RegExp, ColumnKey][] = [
  [/^(tar[ıi]x|tarih|date)$/, "date"],
  [/^haradan/, "from"],
  [/^haraya/, "to"],
  [/^[sş][ıi]rk[əe]t|^company|^f[ıi]rma|^podrat/, "company"],
  [/^la[hy][ıi][hy][əe]?|^layih|^obyekt|^project/, "project"],
  [/n[öo]mr|ma[sş][ıi]n|^plate|^avto|^texnika/, "plate"],
  [/^reys|^s[əe]f[əe]r|^tr[ıi]p/, "trips"],
  [/^kub|^k[əe]mi|m³|m3|h[əe]cm|^volume/, "volume"],
  [/^no$|^s s$|^s[ıi]ra/, "seq"],
];

export function headerKey(raw: string): ColumnKey | null {
  const n = normHeader(raw);
  if (!n) return null;
  const hit = HEADER_KEYS.find(([re]) => re.test(n));
  return hit ? hit[1] : null;
}

// ---------------------------------------------------------------- cell helpers

type Cell = ExcelJS.CellValue;

function isEmpty(v: Cell): boolean {
  return v === null || v === undefined || v === "" || (typeof v === "string" && v.trim() === "");
}

/** Formula cells → their cached result; everything else unchanged. */
function unwrap(v: Cell): Cell {
  if (v && typeof v === "object" && !(v instanceof Date) && "formula" in v) return (v as ExcelJS.CellFormulaValue).result as Cell;
  if (v && typeof v === "object" && !(v instanceof Date) && "sharedFormula" in v) return (v as ExcelJS.CellSharedFormulaValue).result as Cell;
  return v;
}

function text(v: Cell): string {
  return cellToString(unwrap(v)).trim();
}

const pad = (n: number) => String(n).padStart(2, "0");
function ymdUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Date cell → yyyy-mm-dd, or null when the cell is not a day. */
export function cellDate(v: Cell): string | null {
  const u = unwrap(v);
  if (u instanceof Date) {
    const y = u.getUTCFullYear();
    return y >= 2000 && y <= 2100 ? ymdUtc(u) : null;
  }
  if (typeof u === "number") {
    // bare Excel serial: 2000-01-01 (36526) … 2100 (73415)
    if (u >= 36526 && u < 73500 && Number.isInteger(Math.round(u))) return ymdUtc(new Date(EXCEL_EPOCH_MS + Math.round(u) * DAY_MS));
    return null;
  }
  const s = text(u);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:\s|$)/);
  if (m) {
    const d = +m[1]!;
    const mo = +m[2]!;
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? ymdUtc(dt) : null;
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s|T|$)/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

/** Numeric cell → number, or null when empty / not a number. */
export function cellNumber(v: Cell): number | null {
  const u = unwrap(v);
  if (typeof u === "number") return Number.isFinite(u) ? u : null;
  if (typeof u === "boolean" || u instanceof Date) return null;
  const s = text(u);
  if (!s) return null;
  // «12 931 m³», «648 reys» — unit words after the number are tolerated
  const n = parseNumberCell(s.replace(/[^\d.,\-\s\u00a0]+$/u, "").trim());
  return typeof n === "number" ? n : null;
}

function cleanText(v: Cell): string | null {
  const s = text(v).replace(/\s+/g, " ").trim();
  return s ? s : null;
}

// ---------------------------------------------------------------- table detection

type Table = {
  headerRow: number;
  /** 1-based column index per key. */
  cols: Partial<Record<ColumnKey, number>>;
  keys: ColumnKey[];
  c0: number;
  c1: number;
  category: string | null;
};

type RawRow = { number: number; values: Cell[] };

/**
 * Splits a row into runs of adjacent non-empty cells and returns every run
 * that has a date, a plate and a volume header (= one trip table). Unknown
 * headers inside a run are tolerated; a run without the three keys is not a
 * table (so the EL-85 «KATLAVAN» label row, repeated over six cells, is not).
 */
function tablesInRow(row: RawRow): Omit<Table, "category">[] {
  const out: Omit<Table, "category">[] = [];
  const width = row.values.length - 1;
  let c = 1;
  while (c <= width) {
    if (isEmpty(row.values[c])) {
      c++;
      continue;
    }
    const start = c;
    const cols: Partial<Record<ColumnKey, number>> = {};
    const keys: ColumnKey[] = [];
    while (c <= width && !isEmpty(row.values[c])) {
      const key = headerKey(text(row.values[c]));
      if (key && cols[key] === undefined) {
        cols[key] = c;
        keys.push(key);
      }
      c++;
    }
    if (cols.date !== undefined && cols.plate !== undefined && cols.volume !== undefined) {
      out.push({ headerRow: row.number, cols, keys, c0: start, c1: c - 1 });
    }
  }
  return out;
}

/**
 * The category of a table is a short label (≤ 40 chars, no digits, not a
 * header word, not a date) in one of the three rows right above its header,
 * inside its column span — «KATLAVAN» / «QAİMƏLİ» in the EL-85 file. A report
 * title such as «28.10.2026-cı il üzrə … hesabatı:» has digits and is ignored,
 * and so is any «key: value» line («Dövr: bütün dövr» in our own exports).
 */
function categoryAbove(rows: RawRow[], idx: number, t: Omit<Table, "category">): string | null {
  for (let i = idx - 1; i >= 0 && i >= idx - 3; i--) {
    const r = rows[i]!;
    if (t.headerRow - r.number > 3) break;
    for (let c = t.c0; c <= t.c1; c++) {
      const v = r.values[c];
      if (isEmpty(v) || v instanceof Date) continue;
      const s = cleanText(v);
      if (!s || s.length > 40 || /\d|:/.test(s) || headerKey(s) || cellDate(s)) continue;
      return s;
    }
  }
  return null;
}

// ---------------------------------------------------------------- sheet parsing

function emptySheet(name: string): ParsedSheet {
  return {
    name,
    recognized: false,
    columns: [],
    hasTripsColumn: false,
    tableCount: 0,
    rows: [],
    rowCount: 0,
    skippedRows: 0,
    skippedSamples: [],
    trips: 0,
    volume: 0,
    dateFrom: null,
    dateTo: null,
    categories: [],
    companyNames: [],
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function parseSheetRows(name: string, rows: RawRow[]): ParsedSheet {
  const sheet = emptySheet(name);
  // Header rows and the tables on them, in sheet order.
  const headerRows: { idx: number; tables: Table[] }[] = [];
  rows.forEach((r, idx) => {
    const found = tablesInRow(r);
    if (found.length) headerRows.push({ idx, tables: found.map((t) => ({ ...t, category: categoryAbove(rows, idx, t) })) });
  });
  if (!headerRows.length) return sheet;

  sheet.recognized = true;
  sheet.tableCount = headerRows.reduce((a, h) => a + h.tables.length, 0);
  sheet.columns = headerRows[0]!.tables[0]!.keys;
  sheet.hasTripsColumn = headerRows.some((h) => h.tables.some((t) => t.cols.trips !== undefined));

  const companies = new Map<string, number>();
  const categories = new Set<string>();
  let trips = 0;
  let volume = 0;
  let dateFrom: string | null = null;
  let dateTo: string | null = null;

  const skip = (r: RawRow, c0: number, c1: number) => {
    sheet.skippedRows++;
    if (sheet.skippedSamples.length < 3) {
      const parts: string[] = [];
      for (let c = c0; c <= c1; c++) {
        const s = text(r.values[c]);
        if (s) parts.push(s);
      }
      sheet.skippedSamples.push({ rowNo: r.number, text: parts.join(" · ").slice(0, 80) });
    }
  };

  headerRows.forEach((h, hi) => {
    const end = hi + 1 < headerRows.length ? headerRows[hi + 1]!.idx : rows.length;
    for (let i = h.idx + 1; i < end; i++) {
      const r = rows[i]!;
      for (const t of h.tables) {
        const cell = (key: ColumnKey): Cell => (t.cols[key] === undefined ? null : r.values[t.cols[key]!]);
        let blank = true;
        for (let c = t.c0; c <= t.c1; c++) {
          if (!isEmpty(unwrap(r.values[c]))) {
            blank = false;
            break;
          }
        }
        if (blank) continue;
        const tripDate = cellDate(cell("date"));
        const plate = cleanText(cell("plate"));
        const vol = cellNumber(cell("volume"));
        if (!tripDate || (!plate && vol === null)) {
          skip(r, t.c0, t.c1);
          continue;
        }
        let n = t.cols.trips === undefined ? 1 : cellNumber(cell("trips"));
        if (n === null) n = 0;
        const row: ParsedTripRow = {
          sheetName: name,
          rowNo: r.number,
          tripDate,
          companyName: cleanText(cell("company")),
          project: cleanText(cell("project")),
          fromPlace: cleanText(cell("from")),
          toPlace: cleanText(cell("to")),
          plateNumber: plate ?? "",
          trips: Math.round(n),
          volume: round3(vol ?? 0),
          category: t.category,
        };
        sheet.rows.push(row);
        trips += row.trips;
        volume += row.volume;
        if (!dateFrom || tripDate < dateFrom) dateFrom = tripDate;
        if (!dateTo || tripDate > dateTo) dateTo = tripDate;
        if (row.companyName) companies.set(row.companyName, (companies.get(row.companyName) ?? 0) + 1);
        if (row.category) categories.add(row.category);
      }
    }
  });

  sheet.rowCount = sheet.rows.length;
  sheet.trips = trips;
  sheet.volume = round3(volume);
  sheet.dateFrom = dateFrom;
  sheet.dateTo = dateTo;
  sheet.categories = [...categories];
  sheet.companyNames = [...companies.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => ({ name: n, rows: c }));
  return sheet;
}

// ---------------------------------------------------------------- workbook

/** Parts the streaming reader must meet before any worksheet, in this order. */
const LEADING_PARTS = ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"];

/**
 * Re-packs the workbook so that workbook.xml, the relationships, shared
 * strings and styles precede the worksheets. ExcelJS' streaming reader
 * depends on that order: when workbook.xml comes last (files written by
 * ExcelJS itself, possibly by other tools) it fails intermittently with
 * «Cannot read properties of undefined (reading 'sheets')» or loses the sheet
 * names, and worksheets met before the shared strings are spooled through
 * temp files. Excel's own files already have this order, so the repack only
 * costs a copy (stored, not recompressed). Also returns how many worksheet
 * parts the file holds so the parsed sheets can be checked against it.
 */
async function normalizeWorkbookZip(buffer: Buffer): Promise<{ buffer: Buffer; worksheetCount: number }> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buffer);
  if (!zip.file("xl/workbook.xml")) throw new Error("xl/workbook.xml yoxdur — bu Excel iş kitabı deyil");
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir);
  const worksheets = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const rest = names.filter((n) => !LEADING_PARTS.includes(n) && !worksheets.includes(n));
  const out = new JSZip();
  for (const n of [...LEADING_PARTS.filter((p) => zip.file(p)), ...worksheets, ...rest]) {
    out.file(n, await zip.file(n)!.async("nodebuffer"));
  }
  return { buffer: await out.generateAsync({ type: "nodebuffer", compression: "STORE" }), worksheetCount: worksheets.length };
}

export async function parseContractorWorkbook(input: Buffer): Promise<ParsedWorkbook> {
  const { buffer, worksheetCount } = await normalizeWorkbookZip(input);
  const { default: Excel } = await import("exceljs");
  const reader = new Excel.stream.xlsx.WorkbookReader(Readable.from(buffer), {
    entries: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "cache",
    worksheets: "emit",
  });
  const sheets: ParsedSheet[] = [];
  let index = 0;
  for await (const worksheet of reader) {
    index++;
    const name = (worksheet as unknown as { name?: string }).name || `Vərəq ${index}`;
    const rows: RawRow[] = [];
    for await (const row of worksheet) {
      rows.push({ number: row.number, values: (row.values as Cell[]).slice() });
    }
    sheets.push(parseSheetRows(name, rows));
  }
  if (!sheets.length) throw new Error("Faylda vərəq tapılmadı");
  // The reader must have delivered every worksheet part of the file — a
  // silently shorter workbook would import fewer rows without anyone noticing.
  if (sheets.length !== worksheetCount) throw new Error(`Fayl tam oxuna bilmədi: ${worksheetCount} vərəqdən ${sheets.length} oxundu`);
  return { sheets };
}

// ---------------------------------------------------------------- contractor name

const GENERIC_FILE_NAMES = /^(book|kitab|sheet|report|hesabat|hesabatlar|new|yeni|copy|surət|list|cədvəl|cedvel|data|export|excel|workbook)?[\s_-]*\d*$/i;

/**
 * The contractor is prefilled from the file name («LuxOil_Daşıntı.xlsx» →
 * «LuxOil»), because that is how the department names the reports; when the
 * name carries nothing useful («Hesabat.xlsx») the most frequent «Şirkət»
 * value of the selected sheets is used. All company values are returned as
 * alternatives — the admin always has the last word.
 */
export function suggestContractorName(fileName: string, sheets: ParsedSheet[]): { suggested: string; alternatives: string[] } {
  const companies = new Map<string, number>();
  for (const s of sheets) for (const c of s.companyNames) companies.set(c.name, (companies.get(c.name) ?? 0) + c.rows);
  const alternatives = [...companies.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);

  let base = fileName.replace(/\.[^.]+$/, "");
  base = base.replace(/[\s_-]*\d{10,}$/, ""); // upload stamps
  base = base.replace(/_/g, " ");
  base = base.replace(/\s*[-–—(]?\s*(da[sş][ıi]nt[ıi]|da[sş][ıi]ma|hesabat|report|otchet|отч[её]т).*$/iu, "");
  base = base.replace(/\s+/g, " ").trim().replace(/[\s\-–—,.;:]+$/, "");
  const fromFile = base.length >= 2 && !GENERIC_FILE_NAMES.test(base) ? base : null;

  const suggested = fromFile ?? alternatives[0] ?? "";
  return { suggested, alternatives: alternatives.filter((a) => a !== suggested) };
}
