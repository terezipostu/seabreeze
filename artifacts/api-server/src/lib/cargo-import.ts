/**
 * Excel import of the Mərkəzi Anbar department (the «Anbar müdiri» role, `warehouse.import`). Only warehouse cargo
 * is read and written here: nothing of Tərəzi's records, catalogs or users can be changed through this file.
 *
 * The file is read by its column HEADINGS, not by position, so the exported file («Yüklər» sheet) can be imported
 * again and the template can be re-ordered. A row becomes a cargo opened in the panel («Paneldə açılan yük», no request
 * status) with the importer's name; the number is always given by the system. Problem rows are reported with the
 * reason and skipped; the good rows are stored in ONE transaction (all or nothing for the stored part).
 */
import type ExcelJS from "exceljs";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db, warehouseCargoTable, warehouseCargoRecordsTable, recordsTable, type BotSender, type CargoDirection, type User,
} from "@workspace/db";
import { HttpError } from "./http-error";
import { cellToString } from "./xlsx-cells";
import { parseBakuDateTime, formatBakuDateTime } from "./time";
import { HEAD_FILL, xlsxDownloadHeaders } from "./excel";
import { CARGO_DIRECTION_LABELS, addCargoHistory, nextCargoNumber } from "./cargo-links";
import type { Response } from "express";

export const CARGO_IMPORT_MAX_ROWS = 5000;
export const CARGO_IMPORT_SHEET = "Yüklər";

type Field = "number" | "direction" | "openedAt" | "sender" | "position" | "company" | "phone" | "records";
/** Heading → field. The first nine headings are the ones of the export, so an exported file reads back. */
const HEADINGS: Record<string, Field> = {
  "yük №": "number", "yük no": "number", "yük nömrəsi": "number",
  "istiqamət": "direction",
  "açılma tarixi": "openedAt", "tarix": "openedAt", "tarix və saat": "openedAt",
  "göndərən": "sender", "ad soyad": "sender",
  "vəzifə": "position",
  "şirkət": "company",
  "əlaqə nömrəsi": "phone", "telefon": "phone",
  "bağlı qeyd №": "records", "bağlı qeydlər": "records", "bağlı qeyd nömrələri": "records",
};
export const CARGO_IMPORT_TEMPLATE_COLUMNS = [
  "Yük №", "İstiqamət", "Açılma tarixi", "Göndərən", "Vəzifə", "Şirkət", "Əlaqə nömrəsi", "Bağlı qeyd №",
] as const;
const REQUIRED: Field[] = ["direction", "openedAt"];
const FIELD_NAMES: Record<Field, string> = {
  number: "Yük №", direction: "İstiqamət", openedAt: "Açılma tarixi", sender: "Göndərən", position: "Vəzifə",
  company: "Şirkət", phone: "Əlaqə nömrəsi", records: "Bağlı qeyd №",
};
const norm = (s: string) => s.toLocaleLowerCase("az").replace(/\s+/g, " ").trim();

const DIRECTIONS: Record<string, CargoDirection> = {
  [norm(CARGO_DIRECTION_LABELS.incoming)]: "incoming", [norm(CARGO_DIRECTION_LABELS.outgoing)]: "outgoing",
  "gələn": "incoming", "daxil olan": "incoming", "anbara gələn": "incoming", "giriş": "incoming", "incoming": "incoming",
  "gedən": "outgoing", "çıxan": "outgoing", "anbardan gedən": "outgoing", "çıxış": "outgoing", "outgoing": "outgoing",
};

export type ImportRowStatus = "accepted" | "duplicate" | "error";
export type CargoImportResult = {
  mode: "check" | "import";
  totalRows: number;
  accepted: number;
  duplicates: number;
  errors: number;
  /** What each heading of the file was read as (`null`: not used). */
  columns: { header: string; field: string | null }[];
  rows: { row: number; status: ImportRowStatus; reason: string | null; number: number | null }[];
  /** Only for `mode = import`: the numbers given to the stored cargo. */
  numbers: number[];
};

type Parsed = {
  row: number; number: number | null; direction: CargoDirection; openedAt: Date; sender: BotSender | null; recordIds: number[];
};

function cellText(row: ExcelJS.Row, col: number | undefined): string {
  return col ? cellToString(row.getCell(col).value).trim() : "";
}
function validDate(raw: string): Date | null {
  const date = parseBakuDateTime(raw);
  if (!date) return null;
  // «31.02.2026» must not roll over into March.
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(raw.trim());
  if (m) {
    const shown = formatBakuDateTime(date);
    if (Number(shown.slice(0, 2)) !== Number(m[1]) || Number(shown.slice(3, 5)) !== Number(m[2])) return null;
  }
  return date;
}

/** Template: the headings, one example row and the rules, in the same column order the import reads. */
export async function streamCargoImportTemplate(res: Response, fileName: string): Promise<void> {
  const { default: Excel } = await import("exceljs");
  const workbook = new Excel.Workbook();
  const sheet = workbook.addWorksheet(CARGO_IMPORT_SHEET, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [10, 24, 20, 26, 22, 26, 18, 22].map((width) => ({ width }));
  const head = sheet.addRow([...CARGO_IMPORT_TEMPLATE_COLUMNS]);
  head.font = { bold: true };
  head.fill = HEAD_FILL;
  sheet.addRow(["", CARGO_DIRECTION_LABELS.incoming, "16.03.2026 09:00", "Əli Əliyev", "Anbardar", "Nümunə MMC", "+994501234567", "12, 15"]);
  const rules = workbook.addWorksheet("Qaydalar");
  rules.columns = [{ width: 110 }];
  for (const line of [
    "Mütləq sütunlar: «İstiqamət» və «Açılma tarixi». Qalanları boş qala bilər.",
    `«İstiqamət»: «${CARGO_DIRECTION_LABELS.incoming}» və ya «${CARGO_DIRECTION_LABELS.outgoing}».`,
    "«Açılma tarixi»: gün.ay.il saat:dəqiqə (məsələn 16.03.2026 09:00) və ya Excel tarixi; gələcək tarix qəbul edilmir.",
    "«Yük №»: boş buraxın — nömrə sistemdə avtomatik verilir. Mövcud nömrə yazılsa sətir təkrar sayılır və keçilir.",
    "«Göndərən» yazılıbsa ad və soyad olmalıdır; «Əlaqə nömrəsi» +994… formasında olmalıdır.",
    "«Bağlı qeyd №»: Tərəzi qeydlərinin nömrələri (vergüllə). Qeyd mövcud olmalı və başqa yükə bağlı olmamalıdır.",
    "Eyni istiqamət, tarix və göndərənlə yük artıq varsa sətir təkrar sayılır — faylı ikinci dəfə yükləmək yük əlavə etmir.",
    `Bir faylda ən çoxu ${CARGO_IMPORT_MAX_ROWS} sətir.`,
  ]) rules.addRow([line]);
  xlsxDownloadHeaders(res, fileName);
  await workbook.xlsx.write(res);
  res.end();
}

async function readRows(buffer: Buffer) {
  const { default: Excel } = await import("exceljs");
  const workbook = new Excel.Workbook();
  try { await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer); }
  catch { throw new HttpError(400, "Fayl oxunmadı. Düzgün .xlsx faylı seçin"); }
  const sheet = workbook.getWorksheet(CARGO_IMPORT_SHEET) ?? workbook.worksheets[0];
  if (!sheet) throw new HttpError(400, "Faylda vərəq yoxdur");
  // The heading row is the first one (within the top 15) that names the two mandatory columns.
  let headingRow = 0;
  const columns = new Map<Field, number>();
  const seen: { header: string; field: Field | null }[] = [];
  for (let r = 1; r <= Math.min(15, sheet.rowCount) && !headingRow; r += 1) {
    const found = new Map<Field, number>();
    const cells: { header: string; field: Field | null }[] = [];
    sheet.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const header = cellToString(cell.value).trim();
      const field = HEADINGS[norm(header)] ?? null;
      cells.push({ header, field: field && !found.has(field) ? field : null });
      if (field && !found.has(field)) found.set(field, col);
    });
    if (REQUIRED.every((f) => found.has(f))) {
      headingRow = r;
      found.forEach((col, f) => columns.set(f, col));
      seen.push(...cells);
    }
  }
  if (!headingRow) throw new HttpError(400, `Başlıq sətri tapılmadı: faylda «${FIELD_NAMES.direction}» və «${FIELD_NAMES.openedAt}» sütunları olmalıdır (şablonu yükləyin)`);
  return { sheet, headingRow, columns, seen };
}

/** Reads and judges every row; stores the good ones only in `import` mode. */
export async function importCargoXlsx(buffer: Buffer, mode: "check" | "import", actor: User, now = new Date()): Promise<CargoImportResult> {
  const { sheet, headingRow, columns, seen } = await readRows(buffer);
  const verdicts: CargoImportResult["rows"] = [];
  const good: Parsed[] = [];
  const bad = (row: number, reason: string, status: ImportRowStatus = "error", number: number | null = null) => verdicts.push({ row, status, reason, number });
  const inFile = new Set<string>();
  const filePlates = new Map<number, number>();
  let total = 0;

  for (let r = headingRow + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const text = (f: Field) => cellText(row, columns.get(f));
    if (!(Object.keys(FIELD_NAMES) as Field[]).some((f) => text(f))) continue; // an empty row
    total += 1;
    if (total > CARGO_IMPORT_MAX_ROWS) throw new HttpError(400, `Faylda ən çoxu ${CARGO_IMPORT_MAX_ROWS} sətir ola bilər`);

    const problems: string[] = [];
    const direction = DIRECTIONS[norm(text("direction"))];
    if (!text("direction")) problems.push("«İstiqamət» boşdur");
    else if (!direction) problems.push(`«İstiqamət» tanınmadı («${text("direction")}»)`);
    let openedAt: Date | null = null;
    if (!text("openedAt")) problems.push("«Açılma tarixi» boşdur");
    else {
      openedAt = validDate(text("openedAt"));
      if (!openedAt) problems.push(`«Açılma tarixi» düzgün deyil («${text("openedAt")}»)`);
      else if (openedAt.getTime() > now.getTime() + 60_000) problems.push("«Açılma tarixi» gələcəkdədir");
      else if (openedAt.getUTCFullYear() < 2020) problems.push("«Açılma tarixi» çox köhnədir");
    }
    let number: number | null = null;
    if (text("number")) {
      if (!/^\d{1,9}$/.test(text("number"))) problems.push(`«Yük №» rəqəm olmalıdır («${text("number")}»)`);
      else number = Number(text("number"));
    }
    let sender: BotSender | null = null;
    const name = text("sender").replace(/\s+/g, " ");
    if (name || text("position") || text("company") || text("phone")) {
      const [first, ...rest] = name.split(" ");
      if (!first || !rest.length) problems.push("«Göndərən» yazılıbsa ad və soyad olmalıdır");
      let phone = "";
      if (text("phone")) {
        const digits = text("phone").replace(/[\s()-]/g, "");
        if (!/^\+?[1-9]\d{7,14}$/.test(digits)) problems.push(`«Əlaqə nömrəsi» düzgün deyil («${text("phone")}»)`);
        else phone = digits.startsWith("+") ? digits : `+${digits}`;
      }
      if (first && rest.length) sender = { phone, firstName: first, lastName: rest.join(" "), position: text("position"), company: text("company") };
    }
    const recordIds: number[] = [];
    if (text("records")) {
      for (const part of text("records").split(/[,;\s]+/).filter(Boolean)) {
        if (!/^\d{1,9}$/.test(part)) { problems.push(`«Bağlı qeyd №» düzgün deyil («${part}»)`); break; }
        if (!recordIds.includes(Number(part))) recordIds.push(Number(part));
      }
    }
    if (problems.length || !direction || !openedAt) { bad(r, problems.join("; ")); continue; }
    const key = [direction, openedAt.getTime(), sender?.phone ?? "", sender ? `${sender.firstName} ${sender.lastName}`.toLocaleLowerCase("az") : ""].join("|");
    if (number === null && inFile.has(key)) { bad(r, "Faylda eyni sətir artıq var", "duplicate"); continue; }
    const doubled = recordIds.find((id) => filePlates.has(id));
    if (doubled !== undefined) { bad(r, `Qeyd №${doubled} faylın ${filePlates.get(doubled)}-ci sətrində artıq bağlanır`); continue; }
    if (number === null) inFile.add(key);
    for (const id of recordIds) filePlates.set(id, r);
    good.push({ row: r, number, direction, openedAt, sender, recordIds });
  }

  // Against what is stored: a number that exists, the same cargo again, records that are missing or taken.
  const numbers = good.flatMap((g) => (g.number === null ? [] : [g.number]));
  const existingNumbers = new Set(numbers.length
    ? (await db.select({ n: warehouseCargoTable.number }).from(warehouseCargoTable).where(inArray(warehouseCargoTable.number, numbers))).map((x) => x.n) : []);
  const wanted = [...new Set(good.flatMap((g) => g.recordIds))];
  const records = new Map(wanted.length
    ? (await db.select({ id: recordsTable.id, status: recordsTable.status }).from(recordsTable).where(inArray(recordsTable.id, wanted))).map((x) => [x.id, x.status])
    : []);
  const taken = new Map(wanted.length
    ? (await db.select({ recordId: warehouseCargoRecordsTable.recordId, number: warehouseCargoTable.number }).from(warehouseCargoRecordsTable)
      .innerJoin(warehouseCargoTable, eq(warehouseCargoTable.id, warehouseCargoRecordsTable.cargoId)).where(inArray(warehouseCargoRecordsTable.recordId, wanted))).map((x) => [x.recordId, x.number])
    : []);
  const dayFrom = good.length ? new Date(Math.min(...good.map((g) => g.openedAt.getTime()))) : null;
  const dayTo = good.length ? new Date(Math.max(...good.map((g) => g.openedAt.getTime()))) : null;
  const stored = dayFrom && dayTo
    ? await db.select({ direction: warehouseCargoTable.direction, createdAt: warehouseCargoTable.createdAt, sender: warehouseCargoTable.sender })
      .from(warehouseCargoTable).where(and(sql`${warehouseCargoTable.createdAt} between ${dayFrom} and ${dayTo}`, eq(warehouseCargoTable.origin, "panel")))
    : [];
  const storedKeys = new Set(stored.map((s) => [s.direction, s.createdAt.getTime(), s.sender?.phone ?? "", s.sender ? `${s.sender.firstName} ${s.sender.lastName}`.toLocaleLowerCase("az") : ""].join("|")));

  const accepted: Parsed[] = [];
  for (const g of good) {
    if (g.number !== null) {
      if (existingNumbers.has(g.number)) bad(g.row, `Yük №${g.number} artıq mövcuddur`, "duplicate", g.number);
      else bad(g.row, `Yük №${g.number} sistemdə yoxdur: yeni yükün nömrəsi avtomatik verilir — «Yük №» xanasını boş buraxın`);
      continue;
    }
    const key = [g.direction, g.openedAt.getTime(), g.sender?.phone ?? "", g.sender ? `${g.sender.firstName} ${g.sender.lastName}`.toLocaleLowerCase("az") : ""].join("|");
    if (storedKeys.has(key)) { bad(g.row, "Eyni istiqamət, tarix və göndərənlə yük artıq mövcuddur", "duplicate"); continue; }
    const missing = g.recordIds.find((id) => !records.has(id));
    if (missing !== undefined) { bad(g.row, `Qeyd №${missing} tapılmadı`); continue; }
    const cancelled = g.recordIds.find((id) => records.get(id) === "cancelled");
    if (cancelled !== undefined) { bad(g.row, `Qeyd №${cancelled} ləğv edilib — yükə bağlanmır`); continue; }
    const used = g.recordIds.find((id) => taken.has(id));
    if (used !== undefined) { bad(g.row, `Qeyd №${used} artıq Yük №${taken.get(used)}-ə bağlıdır`); continue; }
    accepted.push(g);
  }

  const created: { row: number; number: number }[] = [];
  if (mode === "import" && accepted.length) {
    await db.transaction(async (tx) => {
      for (const g of accepted) {
        const [cargo] = await tx.insert(warehouseCargoTable).values({
          number: await nextCargoNumber(tx), direction: g.direction, origin: "panel", sender: g.sender,
          openedByName: actor.role === "super_admin" ? null : actor.fullName, createdAt: g.openedAt,
        }).returning();
        await addCargoHistory(tx, cargo!.id, "created", actor, { at: g.openedAt, direction: g.direction });
        for (const recordId of g.recordIds) {
          await tx.insert(warehouseCargoRecordsTable).values({
            cargoId: cargo!.id, recordId, linkedByName: actor.role === "super_admin" ? null : actor.fullName,
          });
          await addCargoHistory(tx, cargo!.id, "record_linked", actor, { recordId });
        }
        created.push({ row: g.row, number: cargo!.number });
      }
    });
  }
  for (const g of accepted) verdicts.push({ row: g.row, status: "accepted", reason: null, number: created.find((c) => c.row === g.row)?.number ?? null });
  verdicts.sort((a, b) => a.row - b.row);
  const count = (s: ImportRowStatus) => verdicts.filter((v) => v.status === s).length;
  return {
    mode, totalRows: total, accepted: count("accepted"), duplicates: count("duplicate"), errors: count("error"),
    columns: seen.map((c) => ({ header: c.header, field: c.field ? FIELD_NAMES[c.field] : null })),
    // The list of rows shows every problem and at most 200 accepted ones.
    rows: [...verdicts.filter((v) => v.status !== "accepted"), ...verdicts.filter((v) => v.status === "accepted").slice(0, 200)].sort((a, b) => a.row - b.row),
    numbers: created.map((c) => c.number),
  };
}
