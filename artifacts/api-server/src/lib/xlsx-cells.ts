/**
 * Dependency-free helpers for reading ExcelJS cell values, shared by the
 * weighbridge archive import and the contractor-report parser.
 */
import type ExcelJS from "exceljs";

/** Excel's day-zero (serial 0) as ExcelJS reports it. */
export const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
export const DAY_MS = 86400000;

export function cellToString(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, "0");
    const serial = (v.getTime() - EXCEL_EPOCH_MS) / DAY_MS;
    // A time typed into a date-formatted cell has no day part: Excel stores
    // 0.94 and ExcelJS hands it back as 30.12.1899 22:43 — keep only the time.
    if (serial >= 0 && serial < 1) return `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
    // A small number accidentally formatted as a date (quantity "3" shown as
    // 02.01.1900) is still the number.
    if (serial >= 1 && serial < 1000) return String(Math.round(serial * 1e6) / 1e6);
    const hasTime = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    const date = `${pad(v.getUTCDate())}.${pad(v.getUTCMonth() + 1)}.${v.getUTCFullYear()}`;
    return hasTime ? `${date} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}` : date;
  }
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v && v.text !== undefined) return String(v.text);
    if ("result" in v) return cellToString(v.result as ExcelJS.CellValue);
    if ("error" in v) return "";
    return "";
  }
  return String(v).trim();
}

/** "12 729" / "1,5" / "" → number, null (empty) or "bad" (not a number). */
export function parseNumberCell(raw: string): number | null | "bad" {
  const s = raw.replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (s === "" || s === "-" || s === "—") return null;
  const n = Number(s);
  if (Number.isNaN(n)) return "bad";
  return n;
}
