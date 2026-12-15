import { ticketMass } from "@workspace/scale";
import type { Response } from "express";
import type ExcelJS from "exceljs";
import type { RecordRow, RecordLineRow } from "@workspace/db";
import {
  EXPORT_COLUMNS,
  OPERATION_TYPE_LABELS,
  DIRECTION_LABELS,
  UNIT_LABELS,
} from "./meta";
import { formatBakuDate, formatBakuTime, formatBakuDateTime } from "./time";

export type ExportHeader = {
  companyName: string;
  checkpointName: string;
  periodLabel: string;
  generatedBy: string;
};

// Load the spreadsheet engine on the first import or export. The module
// loader shares initialization across concurrent downloads.
export async function workbookWriter(res: Response) {
  const { default: Excel } = await import("exceljs");
  return new Excel.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
}

const HEADER_BLOCK_ROWS = 5;

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Column widths of the 22-column template, in the order of `EXPORT_COLUMNS`. */
export const EXPORT_COLUMN_WIDTHS = [12, 10, 10, 20, 10, 12, 14, 22, 26, 26, 22, 14, 14, 28, 10, 8, 10, 10, 10, 14, 18, 30];

export const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE4ECF7" } };

export type ExportCell = string | number | null;

/** Announces an .xlsx download under the given file name. */
export function xlsxDownloadHeaders(res: Response, fileName: string): void {
  res.setHeader("Content-Type", XLSX_MIME);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
}

/**
 * Finishes a workbook that is streamed into a response. Answers whether the
 * whole file went out: the writer only settles when the stream finishes, and
 * a client that went away never lets it — so the end of the connection is
 * watched as well.
 */
export async function commitWorkbook(workbook: ExcelJS.stream.xlsx.WorkbookWriter, res: Response): Promise<boolean> {
  if (res.destroyed && !res.writableFinished) return false;
  let onClose: () => void = () => {};
  const closed = new Promise<boolean>((resolve) => {
    onClose = () => resolve(res.writableFinished);
    res.once("close", onClose);
  });
  const committed = workbook.commit().then(
    () => true,
    () => false,
  );
  try {
    return await Promise.race([committed, closed]);
  } finally {
    res.off("close", onClose);
  }
}

/**
 * A record as rows of the 22-column template: one row per cargo line (a
 * record without lines still gives one row).
 */
export function recordTemplateRows(r: RecordRow, lines: RecordLineRow[]): ExportCell[][] {
  const base: ExportCell[] = [
    formatBakuDate(r.entryAt ?? r.exitAt ?? r.operationDate ?? r.createdAt),
    formatBakuTime(r.entryAt),
    formatBakuTime(r.exitAt),
    OPERATION_TYPE_LABELS[r.operationType],
    // A historical row whose source names no direction keeps the cell empty.
    r.direction ? DIRECTION_LABELS[r.direction] : "",
    r.plateNumber,
    r.vehicleMake ?? "",
    r.driverName ?? "",
    r.senderCompanyName ?? "",
    r.receiverCompanyName ?? "",
    r.projectName ?? "",
    r.documentNo ?? "",
    // A historical row never has a number of the panel's sequence; its own number is the one the source wrote.
    r.receiptNo ?? r.originalReceiptNo ?? "",
  ];
  // The weights belong to the whole record, not to each cargo line: they stand on the first row only, so that a
  // column total in Excel equals the report (a second line would otherwise count the same weighing again).
  const { netKg, documentKg } = ticketMass(r, lines);
  // Never emit both a header and a partial line allocation in the same column.
  const byLine = lines.length > 0 && documentKg != null &&
    lines.every(l => l.documentWeightKg != null && Number.isFinite(l.documentWeightKg) && l.documentWeightKg >= 0) &&
    Math.abs(lines.reduce((sum, l) => sum + l.documentWeightKg!, 0) - documentKg) < 0.0005;
  const tail = (line: RecordLineRow | null, first: boolean): ExportCell[] => [
    line?.productName ?? "",
    line?.quantity ?? null,
    // the unit of a historical row as its source writes it
    line?.unitText ?? (line?.unit ? UNIT_LABELS[line.unit] : ""),
    first ? r.tareKg : null,
    first ? r.grossKg : null,
    first ? (netKg ?? r.netKg) : null,
    byLine ? line!.documentWeightKg : first ? documentKg : null,
    r.receivedBy ?? "",
    r.status === "cancelled"
      ? `LƏĞV EDİLİB${r.cancelReason ? ` (${r.cancelReason})` : ""}${r.note ? ` · ${r.note}` : ""}`
      : (r.note ?? ""),
  ];
  if (lines.length === 0) return [[...base, ...tail(null, true)]];
  return lines.map((line, i) => [...base, ...tail(line, i === 0)]);
}

/**
 * Streams records as an .xlsx file using the 22-column template:
 * a header block (company, checkpoint, period, generated at) and then the table.
 * One row per cargo line (records without lines still produce one row).
 */
export async function streamRecordsXlsx(
  res: Response,
  header: ExportHeader,
  fileName: string,
  iterate: (
    emit: (record: RecordRow, lines: RecordLineRow[]) => void,
  ) => Promise<void>,
): Promise<void> {
  xlsxDownloadHeaders(res, fileName);

  const workbook = await workbookWriter(res);
  const sheet = workbook.addWorksheet("Qeydlər", {
    views: [{ state: "frozen", ySplit: HEADER_BLOCK_ROWS }],
  });
  sheet.columns = EXPORT_COLUMNS.map((_headerText, i) => ({
    header: undefined,
    key: `c${i}`,
    width: EXPORT_COLUMN_WIDTHS[i] ?? 14,
  }));

  const title = sheet.addRow([`${header.companyName} — ${header.checkpointName}`]);
  title.font = { bold: true, size: 14 };
  sheet.addRow([`Dövr: ${header.periodLabel}`]);
  sheet.addRow([`Hazırlanıb: ${formatBakuDateTime(new Date())} · ${header.generatedBy}`]);
  sheet.addRow([]);
  const head = sheet.addRow(EXPORT_COLUMNS);
  head.font = { bold: true };
  head.fill = HEAD_FILL;
  head.commit();

  await iterate((r, lines) => {
    for (const cells of recordTemplateRows(r, lines)) sheet.addRow(cells).commit();
  });

  sheet.commit();
  await commitWorkbook(workbook, res);
}
