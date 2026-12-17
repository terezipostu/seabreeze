/**
 * The Excel file of the Mərkəzi Anbar department: the cargo of the list and
 * filter on screen with their current status, and on a second sheet the
 * Tərəzi records linked to them. Nothing but warehouse cargo is in it.
 */
import type { Response } from "express";
import type ExcelJS from "exceljs";
import type { CargoRow, RecordRow } from "@workspace/db";
import { HEAD_FILL, commitWorkbook, workbookWriter, xlsxDownloadHeaders } from "./excel";
import { OPERATION_TYPE_LABELS, STATUS_LABELS } from "./meta";
import { formatBakuDateTime } from "./time";
import {
  CARGO_DIRECTION_LABELS,
  CARGO_NO_DIRECTION_LABEL,
  CARGO_PANEL_LABEL,
  CARGO_STATUS_LABELS,
} from "./cargo-links";
import { cargoListOf, type CargoFilters, type CargoList } from "./cargo";

export const CARGO_LIST_LABELS: Record<CargoList, string> = {
  pending: "Gözləmədə olan müraciətlər",
  in_review: "Təsdiqdə olan müraciətlər",
  cancelled: "Ləğv edilmiş müraciətlər",
  panel: "Paneldə açılan yüklər",
  dispatch: "Anbar buraxılış aktları",
};
export const CARGO_ALL_LISTS_LABEL = "Bütün yüklər";
export const CARGO_NO_FILTERS = "Süzgəc tətbiq edilməyib";

/** Rows above the column headings: title, list, filters, who made the file, a blank row. */
export const CARGO_HEADER_ROWS = 5;

export const CARGO_SHEET = "Yüklər";
export const CARGO_RECORDS_SHEET = "Bağlı sənədlər";

export const CARGO_COLUMNS = [
  "Yük №",
  "İstiqamət",
  "Status",
  "Açılma tarixi",
  "Statusun tarixi",
  "Göndərən",
  "Vəzifə",
  "Şirkət",
  "Əlaqə nömrəsi",
  "Paneldə açan",
  "Qaimə səhifələri",
  "Bağlı sənədlər",
] as const;

export const CARGO_RECORD_COLUMNS = [
  "Yük №",
  "Yükün statusu",
  "Qeyd №",
  "Növ",
  "Qeydin statusu",
  "NV nömrəsi",
  "Sənəd №",
  "Qəbz №",
  "Brutto (kq)",
  "Tara (kq)",
  "Netto (kq)",
  "Sənəd çəkisi (kq)",
  "Vaxt",
] as const;

const CARGO_WIDTHS = [10, 22, 34, 18, 18, 26, 24, 28, 18, 24, 16, 16];
const RECORD_WIDTHS = [10, 34, 10, 22, 18, 14, 18, 14, 14, 14, 14, 18, 18];

const departure = (records: RecordRow[]) => records.find(r => r.status !== "cancelled" && r.direction === "out");

export function cargoStatusText(cargo: Pick<CargoRow, "origin" | "status" | "dispatchRequestId">, records: RecordRow[] = []): string {
  const list = cargoListOf(cargo);
  if (list === "dispatch") return departure(records)
    ? "Çıxış edib" : "Təsdiq edilib, çıxış gözlənir";
  return list === "panel" ? CARGO_PANEL_LABEL : CARGO_STATUS_LABELS[list];
}

export function cargoFilterTexts(filters: CargoFilters): string[] {
  const texts: string[] = [];
  if (filters.direction) texts.push(`İstiqamət: ${CARGO_DIRECTION_LABELS[filters.direction]}`);
  if (filters.dateFrom || filters.dateTo) texts.push(`Dövr: ${filters.dateFrom ?? "…"} — ${filters.dateTo ?? "…"}`);
  const digits = filters.search?.replace(/\D/g, "");
  if (digits) texts.push(`Yük №: ${digits}`);
  return texts;
}

type ExportRow = { cargo: CargoRow; pageCount: number; records: RecordRow[] };

export async function streamCargoXlsx(
  res: Response,
  header: { companyName: string; generatedBy: string; generatedAt: Date },
  fileName: string,
  filters: CargoFilters,
  rows: ExportRow[],
): Promise<void> {
  xlsxDownloadHeaders(res, fileName);
  const workbook = await workbookWriter(res);
  const texts = cargoFilterTexts(filters);
  const headerBlock = (sheet: ExcelJS.Worksheet, title: string, columns: readonly string[]) => {
    const first = sheet.addRow([`${header.companyName} — Mərkəzi Anbar · ${title}`]);
    first.font = { bold: true, size: 14 };
    sheet.addRow([`Siyahı: ${filters.list ? CARGO_LIST_LABELS[filters.list] : CARGO_ALL_LISTS_LABEL}`]);
    sheet.addRow([`Süzgəclər: ${texts.length ? texts.join("; ") : CARGO_NO_FILTERS}`]);
    sheet.addRow([`Hazırlanıb: ${formatBakuDateTime(header.generatedAt)} · ${header.generatedBy}`]);
    sheet.addRow([]);
    const head = sheet.addRow([...columns]);
    head.font = { bold: true };
    head.fill = HEAD_FILL;
    head.commit();
  };
  try {
    const cargoSheet = workbook.addWorksheet(CARGO_SHEET, { views: [{ state: "frozen", ySplit: CARGO_HEADER_ROWS + 1 }] });
    cargoSheet.columns = CARGO_WIDTHS.map((width, i) => ({ header: undefined, key: `c${i}`, width }));
    headerBlock(cargoSheet, CARGO_SHEET, CARGO_COLUMNS);
    for (const { cargo, pageCount, records } of rows) {
      const sender = cargo.sender;
      const statusAt = (cargo.dispatchRequestId ? departure(records)?.createdAt : null) ?? cargo.statusAt;
      cargoSheet
        .addRow([
          cargo.number,
          cargo.direction ? CARGO_DIRECTION_LABELS[cargo.direction] : CARGO_NO_DIRECTION_LABEL,
          cargoStatusText(cargo, records),
          formatBakuDateTime(cargo.createdAt),
          statusAt ? formatBakuDateTime(statusAt) : "",
          sender ? `${sender.firstName} ${sender.lastName}` : "",
          sender?.position ?? "",
          sender?.company ?? "",
          sender?.phone ?? "",
          cargo.openedByName ?? "",
          pageCount,
          records.length,
        ])
        .commit();
    }
    cargoSheet.commit();

    const recordSheet = workbook.addWorksheet(CARGO_RECORDS_SHEET, {
      views: [{ state: "frozen", ySplit: CARGO_HEADER_ROWS + 1 }],
    });
    recordSheet.columns = RECORD_WIDTHS.map((width, i) => ({ header: undefined, key: `c${i}`, width }));
    headerBlock(recordSheet, CARGO_RECORDS_SHEET, CARGO_RECORD_COLUMNS);
    for (const { cargo, records } of rows) {
      for (const r of records) {
        recordSheet
          .addRow([
            cargo.number,
            cargoStatusText(cargo, records),
            r.id,
            OPERATION_TYPE_LABELS[r.operationType],
            STATUS_LABELS[r.status],
            r.plateNumber,
            r.documentNo ?? "",
            r.receiptNo ?? r.originalReceiptNo ?? "",
            r.grossKg ?? "",
            r.tareKg ?? "",
            r.netKg ?? "",
            r.documentWeightKg ?? "",
            formatBakuDateTime(r.entryAt ?? r.exitAt ?? r.operationDate ?? r.createdAt),
          ])
          .commit();
      }
    }
    recordSheet.commit();
    await commitWorkbook(workbook, res);
  } catch (err) {
    res.end();
    throw err;
  }
}
