import { receiptOperator, ticketMass } from "@workspace/scale";
import type { SettingsRow } from "@workspace/db";
import type { serializeRecordById } from "./records";
import { asset } from "./pdf-assets";
import { receiptUrl } from "./receipt-qr";
import { qrRuns } from "./qr-matrix";
import { DIRECTION_LABELS, OPERATION_TYPE_LABELS, STATUS_LABELS, UNIT_LABELS } from "./meta";
import { formatBakuDate, formatBakuDateTime } from "./time";

type RecordData = NonNullable<Awaited<ReturnType<typeof serializeRecordById>>>;
type Cell = { text?: string | null; x: number; width: number; bold?: boolean; muted?: boolean; right?: boolean };
type Row = { cells: Cell[]; shade: boolean; group: number; keepNext?: boolean };
const ink = "#102943", blue = "#10538C", muted = "#49667B";
const formatter = new Intl.NumberFormat("az-AZ", { maximumFractionDigits: 6 });
const quantity = (value: number | null) => value == null ? "—" : formatter.format(value);

/** Like the print screen, official paper captions stay in Azerbaijani.
 * Each A4 sheet contains two copies. Long records continue in both halves
 * of the next sheet without losing a product or silently clipping a note. */
export async function renderRecordPdf(r: RecordData, settings: Pick<SettingsRow, "companyName" | "checkpointName" | "receiptFooter">): Promise<Buffer> {
  const [regular, bold, logo, { default: PDFDocument }] = await Promise.all([
    asset("DejaVuSans.ttf"), asset("DejaVuSans-Bold.ttf"), asset("logo.png"), import("pdfkit"),
  ]);
  const title = `Tərəzi şöbəsi · Qeyd № ${r.id}`;
  const pdf = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false, font: "", info: { Title: title } });
  const chunks: Buffer[] = [];
  const ready = new Promise<Buffer>((resolve, reject) => {
    pdf.on("data", (data: Buffer) => chunks.push(data));
    pdf.on("error", reject);
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
  });
  pdf.registerFont("normal", regular).registerFont("strong", bold);
  const font = (size: number, strong = false) => pdf.font(strong ? "strong" : "normal").fontSize(size);
  const text = (value: string, x: number, y: number, size: number, strong = false, color = ink, right = false) => {
    font(size, strong).fillColor(color);
    pdf.text(value, x - (right ? pdf.widthOfString(value) : 0), y, { lineBreak: false });
  };
  function wrap(cell: Cell) {
    font(8.5, cell.bold);
    const lines: string[] = [];
    let line = "";
    for (const word of (cell.text?.trim() || "—").split(/\s+/u)) {
      const joined = line ? line + " " + word : word;
      if (pdf.widthOfString(joined) <= cell.width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const ch of word) {
        if (line && pdf.widthOfString(line + ch) > cell.width) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
    }
    return [...lines, line];
  }
  const rows: Row[] = [];
  let group = 0;
  function add(cells: Cell[], shade = false, keepNext = false) {
    const values = cells.map(wrap);
    group++;
    const length = Math.max(...values.map(v => v.length));
    for (let i = 0; i < length; i++) {
      rows.push({ group, shade, keepNext: keepNext && i === length - 1,
        cells: cells.map((cell, c) => ({ ...cell, text: values[c]?.[i] ?? "" })) });
    }
  }
  const labels = (a: string, b: Cell["text"], c: string, d: Cell["text"]) => add([
    { text: a, width: 87, x: 30, muted: true }, { text: b, width: 166, x: 121, bold: true },
    { text: c, width: 95, x: 303, muted: true }, { text: d, width: 162, x: 403, bold: true },
  ]);
  const notes = (a: string, b: string) => add([
    { text: a, width: 87, x: 30, muted: true }, { text: b, width: 444, x: 121 },
  ]);
  const archive = r.origin === "historical_excel";
  const date = r.entryAt || r.exitAt ? formatBakuDateTime(r.entryAt ?? r.exitAt)
    : r.operationDate ? formatBakuDate(r.operationDate) : formatBakuDateTime(r.createdAt);
  const mass = ticketMass(r, r.lines);
  const receipt = archive ? r.originalReceiptNo || r.receiptNo : r.receiptNo;
  const kg = (value: number | null) => value == null ? "—" : quantity(value) + " kq";
  labels("Əməliyyat", OPERATION_TYPE_LABELS[r.operationType], "İstiqamət", r.direction ? DIRECTION_LABELS[r.direction] : null);
  labels("Giriş", formatBakuDateTime(r.entryAt), "Çıxış", formatBakuDateTime(r.exitAt));
  labels("Maşın nömrəsi", r.plateNumber, "Marka", r.vehicleMake);
  labels("Sürücü", r.driverName, "Operator", receiptOperator(r));
  labels("Göndərən", r.senderCompanyName, "Qəbul edən", r.receiverCompanyName);
  labels("Layihə", [r.projectName, ...(r.extraProjects ?? []).map(p => p.name)].filter(Boolean).join(" · ") || null, "Sənəd №", r.documentNo);
  labels("Qəbz №", receipt, "1C №", r.order1cNo);
  if (r.receivedBy) notes("Təhvil alan", r.receivedBy);
  if (r.status === "cancelled") {
    labels("Ləğv vaxtı", formatBakuDateTime(r.cancelledAt), "Ləğv edən", r.cancelledByName);
    if (r.cancelReason) notes("Ləğv səbəbi", r.cancelReason);
  }
  if (r.operationType === "scale" || r.grossKg != null || r.tareKg != null || mass.netKg != null) {
    add([r.grossKg, r.tareKg, mass.netKg].map((value, i) => ({
      text: ["Brutto", "Tara", "Netto"][i] + "    " + kg(value), x: 30 + i * 183, width: 169, bold: true,
    })), true);
  }
  if (mass.documentKg != null) notes(r.documentWeightKg == null ? "Miqdardan çəki" : "Sənəd üzrə çəki", kg(mass.documentKg));
  const goods = (n: string, name: string, qty: string, unit: string | undefined, weight: string, heading = false) => add([
    { text: n, width: 29, x: 30, muted: true },
    { text: name, width: 246, x: 64, bold: heading },
    { text: qty, width: 74, x: 389, bold: heading, right: true },
    { text: unit, width: 60, x: 399, bold: heading },
    { text: weight, width: 100, x: 565, bold: heading, right: true },
  ], heading, heading);
  if (r.lines.length) {
    goods("№", "Malın adı", "Miqdar", "Vahid", "Sənəd üzrə kq", true);
    r.lines.forEach((line, i) => goods(String(i + 1), line.productName, quantity(line.quantity),
      line.unitText || (line.unit && UNIT_LABELS[line.unit]) || undefined, quantity(line.documentWeightKg)));
  }
  if (r.note) notes("Qeyd", r.note);
  if (settings.receiptFooter.trim()) add([{ text: settings.receiptFooter, x: 30, width: 535, muted: true }]);

  const pages: Row[][] = [];
  const capacity = 18;
  const codes = ([1, 2] as const).map(copy => qrRuns(receiptUrl(r, copy)));
  for (let i = 0; i < rows.length; ) {
    let j = Math.min(i + capacity, rows.length);
    if (j < rows.length) {
      while (j > i && (rows[j - 1]!.group === rows[j]!.group || rows[j - 1]!.keepNext)) j--;
      if (j === i) j = i + capacity;
    }
    pages.push(rows.slice(i, j));
    i = j;
  }
  for (const [index, page] of pages.entries()) {
    pdf.addPage();
    const half = pdf.page.height / 2;
    pdf.moveTo(20, half).lineTo(575, half).lineWidth(0.6).dash(4, { space: 4 }).stroke("#8197A8").undash();
    for (const copy of [0, 1]) {
      const top = copy * half;
      // 49 modules including a clear border, centred between the signatures.
      pdf.save().translate(261, top + 338).scale(1.5);
      pdf.rect(0, 0, 49, 49).fill("#fff");
      for (const [x, y, width] of codes[copy]!) pdf.rect(x, y, width, 1);
      pdf.fill("#000").restore();
      pdf.image(logo, 26, top + 18, { width: 100 });
      text(title, 569, top + 16, 14, true, ink, true);
      const heading = [settings.companyName, settings.checkpointName].filter(Boolean).join("  ·  ");
      font(8.5).fillColor(muted).text(heading, 138, top + 37, { align: "right", width: 431, height: 13, ellipsis: true });
      pdf.rect(24, top + 56, 547, 21).fill(r.status === "cancelled" ? "#8D2525" : blue);
      text(date, 30, top + 60, 9.3, true, "#FFFFFF");
      text(STATUS_LABELS[r.status] + (archive ? "   ·   Excel" : ""), 565, top + 60, 9.3, true, "#FFFFFF", true);
      for (const [i, row] of page.entries()) {
        const y = top + 83 + 14 * i;
        if (row.shade) pdf.rect(24, y, 547, 14).fill("#E6F0FA");
        if (row.group !== page[i + 1]?.group) pdf.moveTo(24, y + 14).lineTo(571, y + 14).lineWidth(0.4).stroke("#D4DFEA");
        for (const c of row.cells) {
          if (c.text) text(c.text, c.x, y + 1.5, 8.5, c.bold, c.muted ? muted : ink, c.right);
        }
      }
      if (index + 1 === pages.length && r.status !== "cancelled") {
        for (const [i, signature] of ["Operatorun imzası", "Sürücünün imzası"].entries()) {
          const x = i === 0 ? 25 : 336;
          pdf.moveTo(x, top + 369).lineTo(x + 234, top + 369).lineWidth(0.6).stroke(muted);
          text(signature, x, top + 372, 8, false, muted);
        }
      }
      text(`Bakı vaxtı   ·   Nüsxə ${copy + 1}/2`, 25, top + 391, 8, false, muted);
      text(`Qeyd № ${r.id}   ·   ${index + 1}/${pages.length}`, 569, top + 391, 8, false, muted, true);
    }
  }
  pdf.end();
  return ready;
}
