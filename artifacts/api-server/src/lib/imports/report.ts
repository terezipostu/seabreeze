/**
 * The report of an import as a workbook: a summary, every source sheet taken
 * into the import with what became of each of its rows, and the period totals
 * kept from it.
 */
import type { Response } from "express";
import ExcelJS from "exceljs";
import { and, asc, eq, gt, or } from "drizzle-orm";
import {
  db,
  importRowsTable,
  type ImportRowOutcome,
  type ImportSessionRow,
  type ImportSheetKind,
  type ImportSheetRow,
  type ImportStatus,
  type OperationType,
} from "@workspace/db";
import { OPERATION_TYPE_LABELS } from "../meta";
import { formatBakuDateTime } from "../time";
import { alignCells } from "./workbook";
import { listPeriodTotals, loadOperationIds, loadSheets, serializeSession } from "./sessions";

const PAGE = 5000;

export const OUTCOME_LABELS: Record<ImportRowOutcome, string> = {
  record: "Qeyd yarandı",
  error: "Xətalı sətir",
  review: "Yoxlama gözləyir",
  duplicate: "Təkrar — əlavə edilmədi",
  total: "Cəm sətri",
  note: "Qeyd sətri",
};
/** Daşınma: a row becomes an operation of the department, not a record of the weighbridge. */
const HAULING_OUTCOME_LABELS: Record<ImportRowOutcome, string> = {
  ...OUTCOME_LABELS,
  record: "Əməliyyat yarandı",
  duplicate: "Artıq sayılıb — əlavə edilmədi",
};
const PENDING_LABEL = "Emal edilməyib";

const STATUS_LABELS: Record<ImportStatus, string> = {
  uploaded: "Yüklənib",
  validated: "Yoxlanılıb",
  running: "Emal olunur",
  done: "Emal edilib",
  failed: "Emal dayanıb",
};

const KIND_LABELS: Record<ImportSheetKind, string> = {
  detail: "Əməliyyat sətirləri",
  period_totals: "Dövr cəmləri",
};

const HEAD_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE4ECF7" } };

/** Types with the same count are listed in the order the panel lists the types everywhere else. */
const TYPE_ORDER = Object.keys(OPERATION_TYPE_LABELS);

/** A worksheet name Excel accepts: no reserved characters, at most 31 characters, not used twice. */
function worksheetName(sheet: Pick<ImportSheetRow, "sheetNo" | "name">, used: Set<string>): string {
  const base = `${sheet.sheetNo}. ${(sheet.name ?? "Vərəq").replace(/[\\/?*[\]:]/g, " ")}`.replace(/\s+/g, " ").trim();
  let name = base.slice(0, 31).trim();
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    const tail = ` (${n})`;
    name = `${base.slice(0, 31 - tail.length).trim()}${tail}`;
  }
  used.add(name.toLowerCase());
  return name;
}

function day(d: string | null): string {
  return d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : "";
}

function headRow(sheet: ExcelJS.Worksheet, cells: string[]): void {
  const row = sheet.addRow(cells);
  row.font = { bold: true };
  row.fill = HEAD_FILL;
  row.commit();
}

export async function streamImportReport(res: Response, session: ImportSessionRow): Promise<void> {
  const info = await serializeSession(session);
  const hauling = session.department === "hauling";
  const OUTCOME = hauling ? HAULING_OUTCOME_LABELS : OUTCOME_LABELS;
  const sheets = await loadSheets(session.id);
  const periodTotals = await listPeriodTotals(session.id);

  const fileName = `idxal-hesabat-${session.id}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true, useSharedStrings: false });
  const used = new Set<string>(["xülasə", "dövr cəmləri"]);
  const names = new Map<number, string>();
  for (const s of sheets) names.set(s.id, worksheetName(s, used));

  // ---- summary
  const summary = workbook.addWorksheet("Xülasə");
  summary.columns = [{ width: 44 }, ...Array.from({ length: 10 }, () => ({ width: 18 }))];
  const title = summary.addRow([hauling ? "Daşınma — tarixi Excel idxalının hesabatı" : "İdxal hesabatı"]);
  title.font = { bold: true, size: 14 };
  title.commit();
  summary.addRow(["Fayl", info.fileName]).commit();
  summary.addRow(["Yüklənib", `${formatBakuDateTime(info.createdAt)} · ${info.uploadedByName}`]).commit();
  summary.addRow(["Vəziyyət", STATUS_LABELS[info.status]]).commit();
  if (info.error) summary.addRow(["Dayanma səbəbi", info.error]).commit();
  summary.addRow(["Orijinal fayl saxlanılıb", info.hasFile ? "Bəli" : "Xeyr"]).commit();
  summary.addRow(["Hesabat hazırlanıb", formatBakuDateTime(new Date())]).commit();
  summary.addRow([]).commit();

  headRow(summary, [
    "Vərəq",
    "İdxala daxil edilib",
    "Vərəqin növü",
    "Başlıq sətri",
    "Sətir",
    OUTCOME.record,
    OUTCOME.error,
    OUTCOME.review,
    OUTCOME.duplicate,
    OUTCOME.total,
    OUTCOME.note,
    PENDING_LABEL,
  ]);
  for (const s of info.sheets) {
    const c = s.counts;
    summary
      .addRow([
        s.name ?? `${s.sheetNo}-ci vərəq`,
        s.selected ? "Bəli" : "Xeyr",
        KIND_LABELS[s.kind],
        s.headerRowNo,
        c.rows,
        c.records,
        c.errors,
        c.review,
        c.duplicates,
        c.totals,
        c.notes,
        c.pending,
      ])
      .commit();
  }
  const t = info.counts;
  const totalRow = summary.addRow([
    "İdxala daxil edilən vərəqlər üzrə",
    "",
    "",
    "",
    t.rows,
    t.records,
    t.errors,
    t.review,
    t.duplicates,
    t.totals,
    t.notes,
    t.pending,
  ]);
  totalRow.font = { bold: true };
  totalRow.commit();
  summary.addRow([]).commit();

  const byType = new Map<string, number>();
  for (const s of info.sheets) for (const [type, n] of Object.entries(s.byType)) byType.set(type, (byType.get(type) ?? 0) + n);
  if (byType.size) {
    headRow(summary, ["Yaranan qeydlər — əməliyyat növü üzrə", "Say"]);
    for (const [type, n] of [...byType.entries()].sort((a, b) => b[1] - a[1] || TYPE_ORDER.indexOf(a[0]) - TYPE_ORDER.indexOf(b[0])))
      summary.addRow([OPERATION_TYPE_LABELS[type as OperationType] ?? type, n]).commit();
    summary.addRow([]).commit();
  }
  if (info.reasons.length) {
    headRow(summary, [hauling ? "Əməliyyat yaranmayan sətirlər — səbəb üzrə" : "Qeyd yaranmayan sətirlər — səbəb üzrə", "Nəticə", "Sətir sayı"]);
    for (const r of info.reasons) summary.addRow([r.label, OUTCOME[r.outcome], r.count]).commit();
    summary.addRow([]).commit();
  }
  summary.addRow(["Saxlanılan dövr cəmləri", periodTotals.length]).commit();
  summary.commit();

  // ---- every sheet taken into the import, row by row
  const LEAD = hauling
    ? ["Sətir №", "Nəticə", "Səbəb", "Xəbərdarlıqlar", "Yaranan əməliyyat №", "Sayıldığı əməliyyat №", "Düzəlişlər"]
    : ["Sətir №", "Nəticə", "Səbəb", "Xəbərdarlıqlar", "Yaranan qeyd №", "Uyğun gələn qeyd №", "Düzəlişlər"];
  for (const s of sheets) {
    if (!s.selected) continue;
    const ws = workbook.addWorksheet(names.get(s.id)!, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { width: 9 },
      { width: 24 },
      { width: 46 },
      { width: 40 },
      { width: 12 },
      { width: 12 },
      { width: 36 },
      ...s.headers.map(() => ({ width: 18 })),
    ];
    headRow(ws, [...LEAD, ...s.headers]);
    let after = { rowNo: s.headerRowNo, id: 2147483647 };
    for (;;) {
      const page = await db
        .select()
        .from(importRowsTable)
        .where(
          and(
            eq(importRowsTable.sheetId, s.id),
            or(
              gt(importRowsTable.rowNo, after.rowNo),
              and(eq(importRowsTable.rowNo, after.rowNo), gt(importRowsTable.id, after.id)),
            ),
          ),
        )
        .orderBy(asc(importRowsTable.rowNo), asc(importRowsTable.id))
        .limit(PAGE);
      if (!page.length) break;
      // Daşınma: the number beside a row is the operation it is counted in (its own, or the one it repeats).
      const operations = hauling ? await loadOperationIds(page.map((r) => r.id)) : null;
      for (const r of page) {
        const made = operations ? (operations.get(r.id) ?? null) : r.recordId;
        const fixes = Object.entries(r.fixes ?? {})
          .map(([pos, value]) => `${s.headers[Number(pos)] ?? `Sütun ${Number(pos) + 1}`}: «${value}»`)
          .join("; ");
        ws.addRow([
          r.rowNo,
          r.outcome ? OUTCOME[r.outcome] : PENDING_LABEL,
          r.reason ?? "",
          (r.warnings ?? []).map((w) => w.message).join("; "),
          r.outcome === "record" ? made : null,
          r.outcome === "duplicate" || r.outcome === "review" ? made : null,
          fixes,
          ...alignCells(r.cells, s.headers.length),
        ]).commit();
      }
      const last = page[page.length - 1]!;
      after = { rowNo: last.rowNo, id: last.id };
      if (page.length < PAGE) break;
    }
    ws.commit();
  }

  // ---- period totals
  const totals = workbook.addWorksheet("Dövr cəmləri", { views: [{ state: "frozen", ySplit: 1 }] });
  totals.columns = [{ width: 26 }, { width: 9 }, { width: 26 }, { width: 14 }, { width: 14 }, { width: 30 }, { width: 16 }, { width: 14 }];
  headRow(totals, ["Vərəq", "Sətir №", "Dövr", "Başlanğıc", "Son", "Nəyin cəmi", "Cəm", "Vahid"]);
  for (const p of periodTotals) {
    totals.addRow([p.sheetName ?? "", p.rowNo, p.periodLabel, day(p.periodFrom), day(p.periodTo), p.label ?? "", p.value, p.unitText ?? ""]).commit();
  }
  totals.commit();
  await workbook.commit();
}
