/**
 * Reading an uploaded workbook: every sheet, every non-empty row from row 1,
 * each cell as text by its position. Which row is the header is only a
 * suggestion made afterwards — the rows above it stay stored, so the choice
 * can be changed without the file.
 */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type ExcelJS from "exceljs";
import type JSZip from "jszip";
import { cellToString, parseNumberCell } from "../xlsx-cells";
import { readWhen } from "./parse";

export const HEADER_SCAN_ROWS = 40;
export const SAMPLE_ROWS = 8;
/** Unnamed columns to the right of the header that still get a place in the mapping. */
const EXTRA_COLUMNS = 10;

export type SourceRow = { rowNo: number; cells: string[] };

/** The file itself cannot be read as a workbook — the uploader's to fix, not a server fault. */
export class WorkbookError extends Error {}

function asWorkbookError(err: unknown): WorkbookError {
  return err instanceof WorkbookError ? err : new WorkbookError(err instanceof Error ? err.message : String(err));
}

export function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/** Parts the streaming reader must meet before any worksheet, in this order. */
const LEADING_PARTS = [
  "[Content_Types].xml",
  "_rels/.rels",
  "xl/workbook.xml",
  "xl/_rels/workbook.xml.rels",
  "xl/sharedStrings.xml",
  "xl/styles.xml",
];

/**
 * Each worksheet is read from its own ZIP, with the metadata first. ExcelJS'
 * ZIP iterator can otherwise lose later worksheet entries while the consumer
 * pauses to write a batch to the database. The original file is never changed.
 */
async function loadWorkbookZip(buffer: Buffer): Promise<{ zip: JSZip; worksheets: string[] }> {
  const { default: JSZip } = await import("jszip");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new WorkbookError("bu Excel iş kitabı deyil");
  }
  if (!zip.file("xl/workbook.xml")) throw new WorkbookError("bu Excel iş kitabı deyil");
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir);
  const worksheets = names
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  return { zip, worksheets };
}

/** The cells of a row by position (column A first), trailing empty cells dropped. */
function rowCells(values: ExcelJS.CellValue[]): string[] {
  const cells: string[] = [];
  for (let i = 1; i < values.length; i++) cells.push(cellToString(values[i]));
  while (cells.length && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

export type WorkbookSheet = {
  /** Position in the workbook, from 1. */
  sheetNo: number;
  name: string;
  /** Non-empty rows in file order. Must be read to the end before the next sheet is asked for. */
  rows: AsyncIterable<SourceRow>;
};

/**
 * The sheets of a workbook, one after another. Throws when the file is not a
 * workbook or when a sheet could not be read — a workbook that silently came
 * out shorter would import fewer rows without anyone noticing.
 */
export async function* readWorkbook(input: Buffer): AsyncGenerator<WorkbookSheet> {
  const { zip, worksheets } = await loadWorkbookZip(input).catch((err: unknown) => {
    throw asWorkbookError(err);
  });
  const { default: JSZip } = await import("jszip");
  const { default: Excel } = await import("exceljs");
  let sheetNo = 0;
  try {
    for (const path of worksheets) {
      const out = new JSZip();
      for (const part of [...LEADING_PARTS.filter((p) => zip.file(p)), path]) {
        out.file(part, await zip.file(part)!.async("nodebuffer"));
      }
      const buffer = await out.generateAsync({ type: "nodebuffer", compression: "STORE" });
      // Readable.from(Buffer) emits a single chunk. For a large uncompressed
      // sheet that makes the SAX reader hold millions of cell events at once.
      function* chunks() {
        for (let i = 0; i < buffer.length; i += 32768) yield buffer.subarray(i, i + 32768);
      }
      const reader = new Excel.stream.xlsx.WorkbookReader(Readable.from(chunks(), { objectMode: false }), {
        entries: "emit", sharedStrings: "cache", hyperlinks: "ignore", styles: "cache", worksheets: "emit",
      });
      const before = sheetNo;
      for await (const worksheet of reader) {
        sheetNo += 1;
        const name = (worksheet as unknown as { name?: string }).name || `Vərəq ${sheetNo}`;
        async function* rows(): AsyncGenerator<SourceRow> {
          try {
            for await (const row of worksheet) {
              const cells = rowCells(row.values as ExcelJS.CellValue[]);
              if (cells.length) yield { rowNo: row.number, cells };
            }
          } catch (err) {
            throw asWorkbookError(err);
          }
        }
        yield { sheetNo, name, rows: rows() };
      }
      if (sheetNo !== before + 1) throw new WorkbookError(`vərəq oxunmadı: ${path}`);
    }
  } catch (err) {
    throw asWorkbookError(err);
  }
  if (!sheetNo) throw new WorkbookError("faylda vərəq tapılmadı");
}

function isText(cell: string): boolean {
  return cell !== "" && parseNumberCell(cell) === "bad" && readWhen(cell) === null;
}

/**
 * The row that most looks like a header among the first rows of a sheet: the
 * one with the most text cells, when most of its cells are text. Returns its
 * row number, or the first row when none stands out.
 */
export function detectHeaderRow(firstRows: SourceRow[]): number | null {
  let best: SourceRow | null = null;
  let bestCount = 0;
  for (const r of firstRows.slice(0, HEADER_SCAN_ROWS)) {
    const filled = r.cells.filter((c) => c !== "").length;
    const texts = r.cells.filter(isText).length;
    if (texts > bestCount && texts >= Math.max(3, Math.floor(filled * 0.6))) {
      best = r;
      bestCount = texts;
    }
  }
  return (best ?? firstRows[0])?.rowNo ?? null;
}

/**
 * Column names from a header row. An empty cell becomes «Sütun N»; a name
 * that repeats gets its number, because the mapping is kept by name. `width`
 * is the widest row under the header: a few unnamed columns beyond the last
 * header cell stay reachable.
 */
export function buildHeaders(headerCells: string[], width: number): string[] {
  const count = Math.max(headerCells.length, Math.min(width, headerCells.length + EXTRA_COLUMNS));
  const seen = new Map<string, number>();
  const headers: string[] = [];
  for (let i = 0; i < count; i++) {
    const base = (headerCells[i] ?? "").trim() || `Sütun ${i + 1}`;
    let name = base;
    let n = seen.get(base) ?? 0;
    while (headers.includes(name)) {
      n += 1;
      name = `${base} (${n + 1})`;
    }
    seen.set(base, n);
    headers.push(name);
  }
  return headers;
}

/** A row as shown next to the headers: one cell per column. */
export function alignCells(cells: string[], width: number): string[] {
  const out = cells.slice(0, width);
  while (out.length < width) out.push("");
  return out;
}
