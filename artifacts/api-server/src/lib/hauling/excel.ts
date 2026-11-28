import type { Response } from "express";
import ExcelJS from "exceljs";
import type { HaulingReceiptRow } from "@workspace/db";
import { formatBakuDate, formatBakuDateTime, formatBakuTime } from "../time";
import type { HaulingOperationView, ReportColumn, ReportTable } from "./queries";

const HEADER_BLOCK_ROWS = 5;
/** What the figures were computed from — worded without naming any system. */
const DEFAULT_SOURCE = "boşaltma çekləri, tarixi Excel faylları və podratçı hesabatları";

/** `source` defaults to the unloading receipts; the contractor-report exports name the uploaded files instead. */
export type XlsxHeader = { companyName: string; title: string; periodLabel: string; generatedBy: string; source?: string };

export type Col = { header: string; width: number; numFmt?: string };

/** Sets the download headers and opens a streamed workbook on the response. */
export function openWorkbook(res: Response, fileName: string): ExcelJS.stream.xlsx.WorkbookWriter {
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  return new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
}

/** Adds a sheet with the standard five-row header block (title, period, provenance, blank, column headers). */
export function addSheet(workbook: ExcelJS.stream.xlsx.WorkbookWriter, sheetName: string, header: XlsxHeader, cols: Col[]): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(sheetName, { views: [{ state: "frozen", ySplit: HEADER_BLOCK_ROWS }] });
  sheet.columns = cols.map((c, i) => ({ header: undefined, key: `c${i}`, width: c.width, style: c.numFmt ? { numFmt: c.numFmt } : undefined }));
  const title = sheet.addRow([`${header.companyName} — Daşınma şöbəsi · ${header.title}`]);
  title.font = { bold: true, size: 14 };
  sheet.addRow([`Dövr: ${header.periodLabel}`]);
  sheet.addRow([`Hazırlanıb: ${formatBakuDateTime(new Date())} · ${header.generatedBy} · Mənbə: ${header.source ?? DEFAULT_SOURCE}`]);
  sheet.addRow([]);
  const head = sheet.addRow(cols.map((c) => c.header));
  head.font = { bold: true };
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE4ECF7" } };
  head.commit();
  return sheet;
}

function startWorkbook(res: Response, fileName: string, sheetName: string, header: XlsxHeader, cols: Col[]) {
  const workbook = openWorkbook(res, fileName);
  const sheet = addSheet(workbook, sheetName, header, cols);
  return { workbook, sheet };
}

/** What a stored unloading receipt has — the full export before the one-time reset writes exactly these. */
export const LIVE_RECEIPT_COLS: Col[] = [
  { header: "Çek №", width: 12 },
  { header: "Boşaltma tarixi", width: 14 },
  { header: "Vaxt", width: 8 },
  { header: "Maşın", width: 12 },
  { header: "Sürücü", width: 22 },
  { header: "Sürücü telefonu", width: 16 },
  { header: "Kart", width: 14 },
  { header: "Kartsız", width: 9 },
  { header: "Layihə", width: 24 },
  { header: "Daşıma növü", width: 14 },
  { header: "Miqdar", width: 10, numFmt: "0.##" },
  { header: "Vahid", width: 8 },
  { header: "Səfər №", width: 9 },
  { header: "Məntəqə", width: 16 },
  { header: "Növbə №", width: 9 },
  { header: "Operator", width: 18 },
  { header: "Peredok", width: 14 },
  { header: "Çap sayı", width: 9 },
  { header: "Son çap", width: 16 },
  { header: "Qeydə alınıb", width: 16 },
  { header: "Qeyd", width: 24 },
  { header: "Mənbədə görünmür", width: 12 },
];

/**
 * The operations export: the receipt columns in their places, then what an
 * operation of a workbook or a contractor report adds.
 */
export const RECEIPT_COLS: Col[] = [
  ...LIVE_RECEIPT_COLS,
  { header: "Reys sayı", width: 9 },
  { header: "Podratçı", width: 20 },
  { header: "Haradan", width: 18 },
  { header: "Növbə (faylda)", width: 14 },
  { header: "Mənbə", width: 26 },
];

export const SOURCE_LABELS = { live: "Boşaltma çeki", excel: "Tarixi Excel", contractor: "Podratçı hesabatı" } as const;

const yesNo = (v: boolean | null): string => (v === null ? "" : v ? "Bəli" : "Xeyr");

/** One receipt as a row of `RECEIPT_COLS`. Nothing is filled in for a value the source did not give. */
export function receiptCells(r: HaulingReceiptRow): Array<string | number> {
  return [
    r.receiptNo ?? "",
    formatBakuDate(r.unloadedAt),
    formatBakuTime(r.unloadedAt),
    r.plateNumber ?? "",
    r.driverName ?? "",
    r.driverPhone ?? "",
    r.cardNo ?? "",
    yesNo(r.isCardless),
    r.projectName ?? "",
    r.transportTypeName ?? "",
    r.quantity,
    r.unitName ?? "",
    r.tripNo ?? "",
    r.pointName ?? "",
    r.shiftNo ?? "",
    r.operatorName ?? "",
    r.peredokName ?? "",
    r.printCount ?? "",
    r.lastPrintedAt ? formatBakuDateTime(r.lastPrintedAt) : "",
    r.createdAtExt ? formatBakuDateTime(r.createdAtExt) : "",
    r.note ?? "",
    r.missingSince ? "Bəli" : "",
  ];
}

/** One operation as a row of `RECEIPT_COLS`. A value no source gave stays empty — a day without a time has no time. */
export function operationCells(o: HaulingOperationView): Array<string | number> {
  const sources = [o.hasLive ? SOURCE_LABELS.live : "", o.hasExcel ? SOURCE_LABELS.excel : "", o.hasContractor ? SOURCE_LABELS.contractor : ""].filter(Boolean);
  return [
    o.receiptNo ?? "",
    formatBakuDate(new Date(`${o.day}T00:00:00+04:00`)),
    o.unloadedAt ? formatBakuTime(o.unloadedAt) : "",
    o.plateNumber ?? "",
    o.driverName ?? "",
    o.driverPhone ?? "",
    o.cardNo ?? "",
    yesNo(o.isCardless),
    o.projectName ?? "",
    o.transportTypeName ?? "",
    o.quantity ?? "",
    o.unitName ?? "",
    o.tripNo ?? "",
    o.pointName ?? "",
    o.shiftNo ?? "",
    o.operatorName ?? "",
    o.peredokName ?? "",
    o.printCount ?? "",
    o.lastPrintedAt ? formatBakuDateTime(o.lastPrintedAt) : "",
    o.createdAtExt ? formatBakuDateTime(o.createdAtExt) : "",
    o.note ?? "",
    o.missingSince ? "Bəli" : "",
    o.trips,
    o.contractorName ?? "",
    o.fromPlace ?? "",
    o.shiftLabel ?? "",
    sources.join(", "),
  ];
}

export async function streamReceiptsXlsx(
  res: Response,
  header: XlsxHeader,
  fileName: string,
  iterate: (emit: (r: HaulingOperationView) => void) => Promise<void>,
): Promise<void> {
  const { workbook, sheet } = startWorkbook(res, fileName, "Çeklər", header, RECEIPT_COLS);
  try {
    await iterate((r) => {
      sheet.addRow(operationCells(r)).commit();
    });
    sheet.commit();
    await workbook.commit();
  } catch (err) {
    res.end();
    throw err;
  }
}

/**
 * Header of a report column. A column that exists once per unit names its
 * unit; a share does so only when the period has more than one unit.
 */
export function reportColumnHeader(c: ReportColumn, unitCount: number): string {
  if (c.unit === undefined) return c.label;
  if (c.unit === null) return unitCount > 1 ? `${c.label} (vahidsiz)` : c.label;
  return c.type === "pct" && unitCount <= 1 ? c.label : `${c.label} (${c.unit})`;
}

export async function streamReportXlsx(res: Response, header: XlsxHeader, fileName: string, table: ReportTable): Promise<void> {
  const cols: Col[] = table.columns.map((c) => ({
    header: reportColumnHeader(c, table.units.length),
    width: c.type === "text" ? 24 : c.type === "datetime" ? 18 : 12,
    numFmt: c.type === "qty" ? "0.##" : c.type === "pct" ? "0.0" : undefined,
  }));
  const { workbook, sheet } = startWorkbook(res, fileName, table.title.slice(0, 30), header, cols);
  const cell = (type: string, v: unknown): string | number => {
    if (v === null || v === undefined) return "";
    if (type === "datetime") return formatBakuDateTime(new Date(v as string));
    if (type === "date") return formatBakuDate(new Date(`${v}T00:00:00+04:00`));
    if (type === "time") return formatBakuTime(new Date(v as string));
    if (type === "int" || type === "qty" || type === "pct") return Number(v);
    return String(v);
  };
  try {
    for (const row of table.rows) sheet.addRow(table.columns.map((c) => cell(c.type, row[c.key]))).commit();
    const totals = sheet.addRow(table.columns.map((c, i) => (i === 0 ? "Cəmi" : c.key in table.totals ? cell(c.type, table.totals[c.key]) : "")));
    totals.font = { bold: true };
    totals.commit();
    sheet.commit();
    await workbook.commit();
  } catch (err) {
    res.end();
    throw err;
  }
}
