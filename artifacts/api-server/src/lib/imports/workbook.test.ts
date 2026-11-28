import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readWorkbook } from "./workbook";

test("all sheets and rows survive a consumer that pauses between database batches", async () => {
  const wb = new ExcelJS.Workbook();
  for (const name of ["Birinci", "İkinci", "Üçüncü"]) {
    const ws = wb.addWorksheet(name);
    ws.addRow(["Tarix", "Şirkət", "Miqdar"]);
    for (let i = 1; i <= 2100; i++) ws.addRow(["03.02.2026", `${name} ${i}`, i]);
  }
  const input = Buffer.from(await wb.xlsx.writeBuffer());
  const original = Buffer.from(input);
  const results = [];
  for await (const sheet of readWorkbook(input)) {
    let rows = 0;
    let sum = 0;
    for await (const row of sheet.rows) {
      rows++;
      if (row.rowNo > 1) sum += Number(row.cells[2]);
      if (rows % 100 === 0) await new Promise((r) => setTimeout(r, 2));
    }
    results.push({ name: sheet.name, rows, sum });
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(results, ["Birinci", "İkinci", "Üçüncü"].map((name) => ({ name, rows: 2101, sum: 2206050 })));
  assert.deepEqual(input, original);
});
