/**
 * Test helpers for the streamed Excel files: run one of the `stream*Xlsx`
 * functions against an in-memory "response", then read the result back with
 * ExcelJS so headers, rows and cell values can be asserted.
 */
import { PassThrough } from "node:stream";
import type { Response } from "express";
import ExcelJS from "exceljs";

export async function captureXlsx(run: (res: Response) => Promise<void>): Promise<ExcelJS.Workbook> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  const ended = new Promise<void>((resolve, reject) => {
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  const res = Object.assign(stream, { setHeader: () => res }) as unknown as Response;
  await run(res);
  await ended;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(chunks) as never);
  return wb;
}

/** Cell values of row `n` (1-based) without ExcelJS' leading empty slot; empty cells come back as holes. */
export const rowValues = (ws: ExcelJS.Worksheet, n: number): unknown[] => (ws.getRow(n).values as unknown[]).slice(1);

/**
 * Row `n` as exactly `width` values with `null` for empty cells — ExcelJS
 * returns a sparse array for empty cells, which does not compare equal to an
 * array containing `null`/`undefined`.
 */
export function rowCells(ws: ExcelJS.Worksheet, n: number, width: number): unknown[] {
  const values = ws.getRow(n).values as unknown[];
  return Array.from({ length: width }, (_, i) => (values[i + 1] === undefined || values[i + 1] === "" ? null : values[i + 1]));
}
