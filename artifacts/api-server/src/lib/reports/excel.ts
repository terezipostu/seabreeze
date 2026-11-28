/**
 * A weighbridge report as an Excel file: the table of the screen — the same
 * columns, rows and totals — under a header that says what was asked for,
 * with the report's notes below it.
 */
import type { Response } from "express";
import ExcelJS from "exceljs";
import { HEAD_FILL, commitWorkbook, xlsxDownloadHeaders } from "../excel";
import { formatBakuDateTime } from "../time";
import { dayText, periodText, type ReportCell, type ReportColumn, type ReportRow, type ScaleReportExport } from "./scale";

export type ReportFileHeader = { companyName: string; checkpointName: string; generatedBy: string; generatedAt: Date };

/** Rows above the column headings: title, period, filters, who made the file, a blank row. */
export const REPORT_HEADER_ROWS = 5;
export const REPORT_TOTAL_LABEL = "Cəmi";
export const REPORT_NO_FILTERS = "Süzgəc tətbiq edilməyib";
export const REPORT_UNIT_TOTALS_LABEL = "Vahidlər üzrə miqdar";

const WIDTHS: Record<ReportColumn["type"], number> = { text: 30, int: 12, kg: 22, qty: 14, date: 14, datetime: 18 };
const FORMATS: Partial<Record<ReportColumn["type"], string>> = { int: "#,##0", kg: "#,##0.###", qty: "#,##0.###" };

/** A value as its cell holds it: a number stays a number, a day is written out, nothing stays empty. */
export function reportCellValue(type: ReportColumn["type"], value: ReportCell | undefined): string | number {
  if (value === null || value === undefined || value === "") return "";
  if (type === "int" || type === "kg" || type === "qty") return Number(value);
  if (type === "date") return dayText(String(value));
  if (type === "datetime") return formatBakuDateTime(new Date(String(value)));
  return String(value);
}

export async function streamScaleReportXlsx(res: Response, header: ReportFileHeader, fileName: string, { report, filters, eachRow }: ScaleReportExport): Promise<void> {
  xlsxDownloadHeaders(res, fileName);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  const sheet = workbook.addWorksheet(report.title.slice(0, 31), { views: [{ state: "frozen", ySplit: REPORT_HEADER_ROWS + 1 }] });
  sheet.columns = report.columns.map((c, i) => ({
    header: undefined,
    key: `c${i}`,
    width: WIDTHS[c.type],
    style: FORMATS[c.type] ? { numFmt: FORMATS[c.type] } : undefined,
  }));

  const title = sheet.addRow([`${header.companyName} — ${header.checkpointName} · ${report.title}`]);
  title.font = { bold: true, size: 14 };
  sheet.addRow([`Dövr: ${periodText(report.dateFrom, report.dateTo)}`]);
  sheet.addRow([`Süzgəclər: ${filters.length ? filters.join("; ") : REPORT_NO_FILTERS}`]);
  sheet.addRow([`Hazırlanıb: ${formatBakuDateTime(header.generatedAt)} · ${header.generatedBy}`]);
  sheet.addRow([]);
  const head = sheet.addRow(report.columns.map((c) => c.label));
  head.font = { bold: true };
  head.fill = HEAD_FILL;
  head.commit();

  const cellsOf = (values: Record<string, ReportCell>): Array<string | number> => report.columns.map((c) => reportCellValue(c.type, values[c.key]));
  try {
    await eachRow((row: ReportRow) => {
      sheet.addRow(cellsOf(row.cells)).commit();
    });
    if (Object.keys(report.totals).length) {
      const totals = sheet.addRow(report.columns.map((c, i) => (i === 0 ? REPORT_TOTAL_LABEL : reportCellValue(c.type, report.totals[c.key]))));
      totals.font = { bold: true };
      totals.commit();
    }
    if (report.unitTotals.length) {
      sheet.addRow([]).commit();
      const label = sheet.addRow([REPORT_UNIT_TOTALS_LABEL]);
      label.font = { bold: true };
      label.commit();
      for (const u of report.unitTotals) sheet.addRow([u.unit, u.quantity]).commit();
    }
    if (report.notes.length) {
      sheet.addRow([]).commit();
      for (const note of report.notes) sheet.addRow([note]).commit();
    }
    sheet.commit();
    await commitWorkbook(workbook, res);
  } catch (err) {
    res.end();
    throw err;
  }
}
