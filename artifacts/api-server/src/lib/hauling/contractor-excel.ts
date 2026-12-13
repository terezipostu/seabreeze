import type { Response } from "express";
import type { ContractorReportRowRow } from "@workspace/db";
import { formatBakuDate } from "../time";
import { addSheet, openWorkbook, type Col, type XlsxHeader } from "./excel";
import type { ContractorSummary } from "./contractor-reports";

const SOURCE = "podratçı hesabatları (Excel idxalı)";

const ROW_COLS: Col[] = [
  { header: "Tarix", width: 12 },
  { header: "Podratçı", width: 18 },
  { header: "Şirkət (fayldakı)", width: 16 },
  { header: "Layihə", width: 26 },
  { header: "Haradan", width: 26 },
  { header: "Haraya", width: 22 },
  { header: "Maşın", width: 12 },
  { header: "Reys", width: 8, numFmt: "0" },
  { header: "Həcm (m³)", width: 11, numFmt: "0.###" },
  { header: "Kateqoriya", width: 12 },
  { header: "Vərəq", width: 12 },
  { header: "Sətir", width: 7 },
  { header: "Fayl №", width: 8 },
];

const day = (d: string) => formatBakuDate(new Date(`${d}T00:00:00+04:00`));

export async function streamContractorRowsXlsx(
  res: Response,
  header: XlsxHeader,
  fileName: string,
  iterate: (emit: (r: ContractorReportRowRow) => void) => Promise<void>,
): Promise<void> {
  const workbook = await openWorkbook(res, fileName);
  const sheet = addSheet(workbook, "Sətirlər", { ...header, source: SOURCE }, ROW_COLS);
  let trips = 0;
  let volume = 0;
  try {
    await iterate((r) => {
      trips += r.trips;
      volume += r.volume;
      sheet
        .addRow([
          day(r.tripDate),
          r.contractorName,
          r.companyName ?? "",
          r.project ?? "",
          r.fromPlace ?? "",
          r.toPlace ?? "",
          r.plateNumber,
          r.trips,
          r.volume,
          r.category ?? "",
          r.sheetName,
          r.rowNo,
          r.fileId,
        ])
        .commit();
    });
    const totals = sheet.addRow(["Cəmi", "", "", "", "", "", "", trips, Math.round(volume * 1000) / 1000, "", "", "", ""]);
    totals.font = { bold: true };
    totals.commit();
    sheet.commit();
    await workbook.commit();
  } catch (err) {
    res.end();
    throw err;
  }
}

const GROUP_COLS = (label: string): Col[] => [
  { header: label, width: 30 },
  { header: "Sətir", width: 9, numFmt: "0" },
  { header: "Reys", width: 10, numFmt: "0" },
  { header: "Həcm (m³)", width: 13, numFmt: "0.###" },
  { header: "Maşın sayı", width: 11, numFmt: "0" },
];

const monthLabel = (m: string) => {
  const [y, mo] = m.split("-");
  return `${mo}.${y}`;
};

/** Three sheets: by contractor, by project, by month (+ contractor × month pivot on the last one). */
export async function streamContractorSummaryXlsx(res: Response, header: XlsxHeader, fileName: string, s: ContractorSummary): Promise<void> {
  const workbook = await openWorkbook(res, fileName);
  const h = { ...header, source: SOURCE };
  const totals = (sheet: ReturnType<typeof addSheet>, cells: unknown[]) => {
    const row = sheet.addRow(cells as never);
    row.font = { bold: true };
    row.commit();
  };
  try {
    const byContractor = addSheet(workbook, "Podratçılar", h, GROUP_COLS("Podratçı"));
    for (const g of s.byContractor) byContractor.addRow([g.label ?? "—", g.rows, g.trips, g.volume, g.vehicles]).commit();
    totals(byContractor, ["Cəmi", s.rows, s.trips, s.volume, s.vehicles]);
    byContractor.commit();

    const byProject = addSheet(workbook, "Layihələr", h, GROUP_COLS("Layihə"));
    for (const g of s.byProject) byProject.addRow([g.label ?? "— (layihə göstərilməyib)", g.rows, g.trips, g.volume, g.vehicles]).commit();
    totals(byProject, ["Cəmi", s.rows, s.trips, s.volume, s.vehicles]);
    byProject.commit();

    const months = s.byMonth.map((m) => m.month);
    const pivotCols: Col[] = [{ header: "Podratçı", width: 22 }, ...months.flatMap((m) => [{ header: `${monthLabel(m)} reys`, width: 11, numFmt: "0" }, { header: `${monthLabel(m)} m³`, width: 12, numFmt: "0.###" }]), { header: "Cəmi reys", width: 11, numFmt: "0" }, { header: "Cəmi m³", width: 13, numFmt: "0.###" }];
    const pivot = addSheet(workbook, "Aylar", h, pivotCols);
    const cell = new Map(s.byContractorMonth.map((c) => [`${c.contractor}\u0000${c.month}`, c]));
    for (const g of s.byContractor) {
      const name = g.label ?? "—";
      const cells: unknown[] = [name];
      for (const m of months) {
        const c = cell.get(`${name}\u0000${m}`);
        cells.push(c?.trips ?? 0, c?.volume ?? 0);
      }
      cells.push(g.trips, g.volume);
      pivot.addRow(cells as never).commit();
    }
    totals(pivot, ["Cəmi", ...months.flatMap((m) => { const b = s.byMonth.find((x) => x.month === m); return [b?.trips ?? 0, b?.volume ?? 0]; }), s.trips, s.volume]);
    pivot.commit();
    await workbook.commit();
  } catch (err) {
    res.end();
    throw err;
  }
}
