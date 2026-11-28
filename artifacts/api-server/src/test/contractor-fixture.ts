/**
 * Four small contractor «Daşıntı» workbooks, one per layout met in the real
 * files (DemirYumruq / Qayıdış, EL-85, Elelta, LuxOil). Every expected number
 * in `contractor-reports.test.ts` is worked out from the tables below by hand.
 *
 * A — «simple» (DemirYumruq style): title block, header on row 7, dates as
 *     text «dd.mm.yyyy», a «CƏMİ» total row and a note row that must be skipped.
 *
 *     №  TARİX       ŞİRKƏT  LAYİHƏ     MAŞININ NÖMRƏSİ  REYS  KUB
 *     1  25.12.2025  Demir   Layihə A   10-AB-123        3     60
 *     2  26.12.2025  Demir   Layihə A   10-AB-123        2     40
 *     3  26.12.2025  Demir   Layihə B   90-ZZ-999        1     18.5
 *     4  02.01.2026  Demir   Layihə B   90 ZZ 999        4     74
 *        CƏMİ                                            10    192.5   ← skipped
 *        Qeyd: …                                                       ← skipped
 *     → 4 rows · 10 trips · 192.5 m³ · 25.12.2025 — 02.01.2026 · 2 skipped
 *       plates normalised: 10AB123, 90ZZ999 (2 vehicles)
 *
 * B — «side-by-side» (EL-85 style): two tables on the same header row with
 *     the category label two rows above each one; real Date cells.
 *
 *     KATLAVAN (B..G)                                 QAİMƏLİ (J..O)
 *     TARİX      ŞİRKƏT LAYİHƏ   NÖMRƏ      REYS KUB   TARİX      ŞİRKƏT LAYİHƏ   NÖMRƏ      REYS KUB
 *     01.03.2026 EL     Obyekt 1 77-KL-001  5    100   01.03.2026 EL     Obyekt 1 77-KL-003  1    15
 *     02.03.2026 EL     Obyekt 1 77-KL-002  6    120   05.03.2026 EL     Obyekt 2 77-KL-003  2    30
 *     03.03.2026 EL     Obyekt 2 77-KL-001  2    40
 *     Cəmi                                  13   260   Cəmi                                  3    45   ← both skipped
 *     → 5 rows · 16 trips · 305 m³ · 01.03 — 05.03.2026 · 2 tables · 2 skipped
 *       KATLAVAN 3 rows / 13 / 260 · QAİMƏLİ 2 rows / 3 / 45 · 3 vehicles
 *
 * C — «multi-sheet, one row = one trip» (Elelta style): month sheets, no REYS
 *     column on YANVAR / FEVRAL (→ trips = 1 per row), dates as bare Excel
 *     serial numbers, a price note that must be skipped; DEKABR is a
 *     summarised sheet with a REYS column; «Qeyd» holds no table at all.
 *
 *     YANVAR   S/S TARİX          MAŞIN      HARADAN  HARAYA  KUB
 *              1   46032 (10.01)  55-EL-111  Karxana  Obyekt  20
 *              2   46032 (10.01)  55-EL-112  Karxana  Obyekt  20
 *              3   46033 (11.01)  55-EL-111  Karxana  Obyekt  18
 *                  1 KUB – 2.80 AZN                               ← skipped
 *              → 3 rows · 3 trips · 58 m³ · 10.01 — 11.01.2026
 *     FEVRAL   1   46056 (03.02)  55-EL-111  Karxana  Obyekt  22
 *              2   46057 (04.02)  55-EL-112  Karxana  Obyekt  24
 *              → 2 rows · 2 trips · 46 m³ · 03.02 — 04.02.2026
 *     DEKABR   TARİX       MAŞIN      REYS  KUB
 *              15.12.2025  55-EL-111  30    600
 *              → 1 row · 30 trips · 600 m³
 *     Qeyd     (free text only) → not recognised
 *     → whole file: 3 recognised sheets · 6 rows · 35 trips · 704 m³ · 15.12.2025 — 04.02.2026
 *       YANVAR + FEVRAL only: 5 rows · 5 trips · 104 m³ · 2 vehicles
 *
 * D — «formula Kub» (LuxOil style): sheet «Hesabat» with Haradan / Haraya and
 *     KUB computed by a formula (=REYS*20, cached result), plus a one-day
 *     «Sheet1» repeating part of it (→ overlapsWith «Hesabat»).
 *
 *     Hesabat  TARİX       HARADAN  HARAYA  NÖMRƏ      REYS  KUB
 *              01.04.2026  Karxana  Sahə 1  10-LX-100  3     =E4*20 → 60
 *              01.04.2026  Karxana  Sahə 1  10-LX-200  2     =E5*20 → 40
 *              02.04.2026  Karxana  Sahə 2  10-LX-100  4     =E6*20 → 80
 *              03.04.2026  Karxana  Sahə 2  10-LX-300  1     =E7*20 → 20
 *              → 4 rows · 10 trips · 200 m³ · 01.04 — 03.04.2026 · 3 vehicles
 *     Sheet1   02.04.2026  Karxana  Sahə 2  10-LX-100  4     80
 *              → 1 row · 4 trips · 80 m³ · overlapsWith = Hesabat
 */
import ExcelJS from "exceljs";

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

async function toBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const FIXTURE_FILE_NAMES = {
  simple: "DemirYumruq_Daşıntı_1793632577852.xlsx",
  sideBySide: "EL-85_Daşıntı.xlsx",
  multiSheet: "Elelta_Daşıntı.xlsx",
  formula: "LuxOil_Daşıntı.xlsx",
} as const;

/** `note` changes only the skipped note row: the same four rows in a file that is not the same file. */
export async function simpleWorkbook(note = "Qeyd: bütün reyslər qaimə ilə təsdiqlənib"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Лист1");
  ws.getCell("B1").value = "DemirYumruq MMC";
  ws.getCell("B3").value = "Daşıntı hesabatı — dekabr 2025 / yanvar 2026";
  ws.getRow(7).values = ["№", "TARİX", "ŞİRKƏT", "LAYİHƏ", "MAŞININ NÖMRƏSİ", "REYS", "KUB"];
  ws.getRow(8).values = [1, "25.12.2025", "Demir", "Layihə A", "10-AB-123", 3, 60];
  ws.getRow(9).values = [2, "26.12.2025", "Demir", "Layihə A", "10-AB-123", 2, 40];
  ws.getRow(10).values = [3, "26.12.2025", "Demir", "Layihə B", "90-ZZ-999", 1, 18.5];
  ws.getRow(11).values = [4, "02.01.2026", "Demir", "Layihə B", "90 ZZ 999", 4, 74];
  ws.getRow(12).values = [null, "CƏMİ", null, null, null, 10, 192.5];
  ws.getRow(14).values = [null, note];
  return toBuffer(wb);
}

export async function sideBySideWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Daşıntı");
  ws.getCell("B1").value = "EL-85 MMC daşıntı hesabatı — mart 2026";
  ws.getCell("B3").value = "KATLAVAN";
  ws.getCell("J3").value = "QAİMƏLİ";
  const headers = ["TARİX", "ŞİRKƏT", "LAYİHƏ", "NÖMRƏ", "REYS", "KUB"];
  const put = (rowNo: number, startCol: number, cells: unknown[]) => {
    const row = ws.getRow(rowNo);
    cells.forEach((v, i) => {
      row.getCell(startCol + i).value = v as ExcelJS.CellValue;
    });
  };
  put(4, 2, headers);
  put(4, 10, headers);
  put(5, 2, [utc(2026, 3, 1), "EL", "Obyekt 1", "77-KL-001", 5, 100]);
  put(6, 2, [utc(2026, 3, 2), "EL", "Obyekt 1", "77-KL-002", 6, 120]);
  put(7, 2, [utc(2026, 3, 3), "EL", "Obyekt 2", "77-KL-001", 2, 40]);
  put(5, 10, [utc(2026, 3, 1), "EL", "Obyekt 1", "77-KL-003", 1, 15]);
  put(6, 10, [utc(2026, 3, 5), "EL", "Obyekt 2", "77-KL-003", 2, 30]);
  put(8, 2, ["Cəmi", null, null, null, 13, 260]);
  put(8, 10, ["Cəmi", null, null, null, 3, 45]);
  return toBuffer(wb);
}

export async function multiSheetWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const perTrip = (name: string, rows: [number, string, number][]) => {
    const ws = wb.addWorksheet(name);
    ws.getRow(1).values = [`Elelta — ${name} 2026`];
    ws.getRow(2).values = ["S/S", "TARİX", "MAŞIN", "HARADAN", "HARAYA", "KUB"];
    rows.forEach(([serial, plate, kub], i) => {
      ws.getRow(3 + i).values = [i + 1, serial, plate, "Karxana", "Obyekt", kub];
    });
    ws.getRow(3 + rows.length + 1).values = [null, "1 KUB – 2.80 AZN"];
  };
  perTrip("YANVAR", [
    [46032, "55-EL-111", 20],
    [46032, "55-EL-112", 20],
    [46033, "55-EL-111", 18],
  ]);
  perTrip("FEVRAL", [
    [46056, "55-EL-111", 22],
    [46057, "55-EL-112", 24],
  ]);
  const dek = wb.addWorksheet("DEKABR");
  dek.getRow(1).values = ["TARİX", "MAŞIN", "REYS", "KUB"];
  dek.getRow(2).values = [utc(2025, 12, 15), "55-EL-111", 30, 600];
  const note = wb.addWorksheet("Qeyd");
  note.getRow(1).values = ["Qiymətlər müqaviləyə əsasən"];
  note.getRow(2).values = ["1 KUB – 2.80 AZN"];
  return toBuffer(wb);
}

export async function formulaWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Hesabat");
  ws.getRow(1).values = ["LuxOil — daşıntı hesabatı, aprel 2026"];
  ws.getRow(3).values = ["TARİX", "HARADAN", "HARAYA", "NÖMRƏ", "REYS", "KUB"];
  const data: [Date, string, string, number][] = [
    [utc(2026, 4, 1), "Sahə 1", "10-LX-100", 3],
    [utc(2026, 4, 1), "Sahə 1", "10-LX-200", 2],
    [utc(2026, 4, 2), "Sahə 2", "10-LX-100", 4],
    [utc(2026, 4, 3), "Sahə 2", "10-LX-300", 1],
  ];
  data.forEach(([date, to, plate, trips], i) => {
    const n = 4 + i;
    ws.getRow(n).values = [date, "Karxana", to, plate, trips];
    ws.getCell(`F${n}`).value = { formula: `E${n}*20`, result: trips * 20 };
  });
  const extra = wb.addWorksheet("Sheet1");
  extra.getRow(1).values = ["TARİX", "HARADAN", "HARAYA", "NÖMRƏ", "REYS", "KUB"];
  extra.getRow(2).values = [utc(2026, 4, 2), "Karxana", "Sahə 2", "10-LX-100", 4, 80];
  return toBuffer(wb);
}
