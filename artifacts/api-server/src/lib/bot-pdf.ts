import { sharedRead } from "./shared-read";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BotDocument, BotDocumentSigner, BotRequestRow } from "@workspace/db";
import {
  CONTACT_PHONE_LABEL, DECLARATION_CONFIRM_LABEL, DECLARATION_OBLIGATION, DECLARATION_ORGANIZATION_LABEL, DOCUMENT_AREA_LABEL, DOCUMENT_ID_LABEL, DOCUMENT_PAPER_ROWS,
  DOCUMENT_RESPONSIBLE_LABEL, DOCUMENT_SUBTITLES, DOCUMENT_TITLES, PLATE_LABEL, RELEASE_ORGANIZATION_LABEL, RELEASE_PURPOSES, SIGNER_ROLES,
  formatQuantity, isReleaseLike, purposeLabel, type DocumentType,
} from "./bot-document";
import { formatBakuDateTime } from "./time";
import { findSignature, type SignatureFound } from "./signatories";

/** The files the PDF needs (a font with the Azerbaijani letters, the logo) live next to the server, not in the system. */
function assetPath(name: string): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "..", "..", "assets", name), path.resolve(here, "..", "assets", name),
    path.resolve(process.cwd(), "assets", name), path.resolve(process.cwd(), "artifacts", "api-server", "assets", name),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`PDF resursu tapılmadı: ${name}`);
  return found;
}
// Only static build assets are shared here. User signatures are looked up for
// each request and remain part of its render key. Failed reads are retryable.
const assets = new Map<string, Promise<Buffer>>();
function asset(name: string) {
  let loading = assets.get(name);
  if (!loading) {
    loading = readFile(assetPath(name)).catch(error => {
      assets.delete(name);
      throw error;
    });
    assets.set(name, loading);
  }
  return loading;
}
let processedStamp: Promise<Buffer> | undefined;

/**
 * The official stamp follows the recorded central warehouse chief approval (step 1), not the later leadership decision.
 * A cancelled request never carries the stamp. Older final-approved requests retain their historical stamp.
 * The file lives next to the server (never served over HTTP); the PNG is the supplied stamp, enlarged, sharpened and cleared of its background.
 */
export const isStamped = (request: Pick<PdfRequest, "status" | "approvals">): boolean =>
  request.status !== "cancelled" && request.approvals?.some((a) => a.role === "central" && a.step === 1 && a.status === "approved") === true
  || (request.status === "approved" && request.approvals?.some((a) => a.final === true && a.status === "approved") === true);
const STATUS_NAMES = { pending: "Gözləmədə", approved: "Təsdiqləndi", cancelled: "Ləğv edildi" } as const;

/**
 * The filled form as an A4 page set in the layout of the paper original: logo and title, number and date, the data
 * block, the purposes (release act) or the obligation (declaration), the goods table padded to the paper's line count
 * (12 / 12) and, for the release act, the signature block.
 */
export type PdfRequest = Pick<BotRequestRow, "documentNumber" | "number" | "createdAt" | "sender" | "status" | "approvals" | "decidedAt" | "decidedByName">;
/** `draft`: the form as filled but not yet sent — no request number, no status, no approval or decision of anybody. */
export type PdfOptions = { draft?: boolean; hideInternalApproval?: boolean };
/** The people named in the two signature rows of a release act, as the signature list knows them (26.11.2026). */
type Signatures = { chief: SignatureFound | null; handover: SignatureFound | null };

const cache = new Map<string, Buffer>();
const CACHE_MAX = 40;
/**
 * The same data gives the same file: a page is drawn once and reused until something on it changes (an edit of the form,
 * an approval, a decision), so a repeated opening of the link costs nothing and an edit shows up at once.
 */
export async function renderDocumentPdf(request: PdfRequest, type: DocumentType, document: BotDocument, options: PdfOptions = {}): Promise<Buffer> {
  const central = isReleaseLike(type) && request.approvals?.some(a => a.role === "central" && a.step === 1) && request.approvals?.some(a => a.role === "requester" && a.status === "approved");
  const chiefApproved = central && request.approvals?.some(a => a.role === "central" && a.step === 1 && a.status === "approved" && a.name === document.chief?.name);
  const signatures: Signatures | null = central && !options.draft && (document.chief || document.handover)
    ? { chief: chiefApproved && document.chief?.name ? await findSignature(document.chief.name) : null, handover: document.handover?.name && request.approvals?.some(a => a.role === "requester" && a.name === document.handover?.name && a.status === "approved") ? await findSignature(document.handover.name) : null } : null;
  const key = createHash("sha1").update(JSON.stringify([type, !!options.draft, !!options.hideInternalApproval, request.documentNumber, request.number, request.createdAt, request.sender, request.status, request.approvals, request.decidedAt, request.decidedByName, document, signatures && [signatures.chief, signatures.handover].map((f) => f && [f.name, f.organization, f.phone, f.image && createHash("sha1").update(f.image).digest("hex")])])).digest("hex");
  const known = cache.get(key);
  if (known) return known;
  // Join only identical renderings, after authorization and signature selection.
  return sharedRead(["bot-pdf", key], () => makeDocument(key, request, type, document, options, signatures));
}

async function makeDocument(key: string, request: PdfRequest, type: DocumentType, document: BotDocument, options: PdfOptions, signatures: Signatures | null) {
  const { default: sharp } = await import("sharp");
  // Normalize ink only at render time: retain the stored original signature and its approval gates.
  // A small expansion of the ink mask improves print legibility without changing
  // the original stored image or the signature/stamp size on the page.
  const strengthenInk = async (input: Buffer, color: [number, number, number], radius: number): Promise<Buffer> => {
    const { data, info } = await sharp(input, { limitInputPixels: 16000000 })
      .resize({ width: 900, height: 900, fit: "inside" })
      .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const mask = new Uint8Array(width * height);
    for (let p = 0; p < mask.length; p++) {
      const i = p * 4;
      const darkness = 255 - Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
      mask[p] = Math.round(data[i + 3]! * (darkness < 12 ? 0 : Math.min(1, darkness / 210)));
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let opacity = mask[p]!;
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > radius * radius || x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        opacity = Math.max(opacity, Math.round(mask[(y + dy) * width + x + dx]! * 0.68));
      }
      const i = p * 4;
      data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = opacity;
    }
    return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  };
  // Print signatures at a higher raster resolution with a dense blue ink core.
  // Preserve the source contours and antialiasing rather than redrawing the signature.
  const blueInk = async (found: SignatureFound | null): Promise<SignatureFound | null> => {
    if (!found?.image) return found;
    const { data, info } = await sharp(found.image, { limitInputPixels: 16000000 })
      .resize({ width: 1500, height: 1500, fit: "inside", kernel: "lanczos3" })
      .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const mask = new Uint8Array(width * height);
    for (let p = 0; p < mask.length; p++) {
      const i = p * 4;
      const darkness = 255 - Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
      const coverage = data[i + 3]! / 255 * (darkness < 12 ? 0 : Math.min(1, darkness / 170));
      mask[p] = Math.round(255 * Math.min(1, Math.pow(coverage, 0.72) * 1.35));
    }
    // Separable maximum filter: fast, controlled stroke expansion at print resolution.
    const radius = 6;
    const horizontal = new Uint8Array(mask.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let alpha = 0;
      for (let dx = -radius; dx <= radius; dx++) if (x + dx >= 0 && x + dx < width)
        alpha = Math.max(alpha, mask[y * width + x + dx]!);
      horizontal[y * width + x] = alpha;
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let alpha = 0;
      for (let dy = -radius; dy <= radius; dy++) if (y + dy >= 0 && y + dy < height)
        alpha = Math.max(alpha, horizontal[(y + dy) * width + x]!);
      const p = y * width + x, i = p * 4;
      data[i] = 16; data[i + 1] = 35; data[i + 2] = 120;
      data[i + 3] = Math.max(mask[p]!, Math.round(alpha * 0.93));
    }
    const image = await sharp(data, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
    return { ...found, image };
  };
  const blueSignatures = signatures ? { chief: await blueInk(signatures.chief), handover: await blueInk(signatures.handover) } : null;
  let printStamp: Buffer | undefined;
  if (!options.draft && isStamped(request)) {
    try {
      const original = await asset("stamp-central.png");
      processedStamp ??= strengthenInk(original, [27, 58, 151], 1).catch(() => {
        processedStamp = undefined;
        return original;
      });
      printStamp = await processedStamp;
    } catch { /* a missing optional stamp must not make the document unreadable */ }
  }
  const made = await drawDocumentPdf(request, type, document, options, blueSignatures, printStamp);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, made);
  return made;
}

async function drawDocumentPdf(request: PdfRequest, type: DocumentType, document: BotDocument, options: PdfOptions, signatures: Signatures | null, printStamp?: Buffer): Promise<Buffer> {
  const draft = !!options.draft;
  const release = isReleaseLike(type);
  const [regular, bold, logo, { default: PDFDocument }] = await Promise.all([
    asset("DejaVuSans.ttf"), asset("DejaVuSans-Bold.ttf"), asset("logo.png"), import("pdfkit"),
  ]);
  return new Promise<Buffer>((resolve, reject) => {
    // Skip PDFKit's file-based default and select the cached font below.
    const pdf = new PDFDocument({ size: "A4", margin: 36, font: "", info: { Title: draft ? DOCUMENT_TITLES[type] : `${DOCUMENT_TITLES[type]} №${request.documentNumber ?? request.number}` } });
    const chunks: Buffer[] = [];
    pdf.on("data", (c: Buffer) => chunks.push(c));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
    pdf.registerFont("regular", regular);
    pdf.registerFont("bold", bold);
    pdf.font("regular");
    const left = 36, width = pdf.page.width - 72, bottom = () => pdf.page.height - 50;
    const line = (y: number) => pdf.moveTo(left, y).lineTo(left + width, y).lineWidth(0.6).strokeColor("#30465f").stroke();
    const need = (height: number) => { if (pdf.y + height > bottom()) pdf.addPage(); };
    const heading = (label: string) => { pdf.font("bold").fontSize(10.5).fillColor("#0b1f3a").text(label, left, pdf.y); pdf.y += 3; };

    // Head: logo, title (and the release act's subtitle).
    pdf.image(logo, left, 36, { height: 38 });
    pdf.font("bold").fontSize(14).fillColor("#0b1f3a").text(DOCUMENT_TITLES[type], left + 110, 36, { width: width - 110, align: "center" });
    pdf.font("regular").fontSize(8.5).fillColor("#4b6078").text(DOCUMENT_SUBTITLES[type], left + 110, pdf.y + 2, { width: width - 110, align: "center" });
    pdf.y = 82;
    line(pdf.y); pdf.y += 8;

    const pair = (label: string, value: string) => {
      const y = pdf.y;
      pdf.font("regular").fontSize(9.5).fillColor("#4b6078").text(label, left, y, { width: 175 });
      const labelBottom = pdf.y;
      pdf.font("bold").fontSize(10.5).fillColor("#0b1f3a").text(value || "—", left + 180, y, { width: width - 180 });
      pdf.y = Math.max(labelBottom, pdf.y) + 5;
    };
    if (!draft) pair(release ? "Akt №" : "Bəyannamə №", request.documentNumber == null ? "—" : `№ ${request.documentNumber}`);
    pair("Tarix", formatBakuDateTime(request.createdAt));
    pdf.y += 2;
    if (release) {
      heading("1. ÜMUMİ MƏLUMATLAR");
      pair(DOCUMENT_AREA_LABEL[type], document.area);
      if (document.destination) pair("Malın göndərildiyi yer", document.destination);
      // Acts made before the form of 26.11.2026 have no typed organisation / number: the sender's are shown.
      pair(RELEASE_ORGANIZATION_LABEL, document.organization ?? request.sender.company);
      pair(DOCUMENT_RESPONSIBLE_LABEL[type], document.responsible);
      pair(CONTACT_PHONE_LABEL, document.contactPhone ?? request.sender.phone);
      pair(PLATE_LABEL, document.plate ?? "");
    } else {
      heading("1. BƏYAN EDƏN TƏRƏFİN VƏ GİRİŞİN MƏLUMATLARI");
      pair(DOCUMENT_AREA_LABEL[type], document.area);
      // Declarations made before the form of 28.11.2026 have no typed organisation / number / driver: the sender's are shown.
      pair(DECLARATION_ORGANIZATION_LABEL, document.organization ?? request.sender.company);
      pair(DOCUMENT_RESPONSIBLE_LABEL[type], document.responsible);
      pair("Əlaqə nömrəsi", document.contactPhone ?? request.sender.phone);
      pair("Sürücünün adı, soyadı", document.driverName ?? "");
      pair("Əlaqə nömrəsi", document.driverPhone ?? "");
      pair(PLATE_LABEL, document.plate ?? "");
    }
    line(pdf.y + 2); pdf.y += 10;

    if (release) {
      heading("2. ÇIXARIŞ MƏQSƏDİ");
      const half = width / 2;
      let rowY = pdf.y;
      const marks = RELEASE_PURPOSES.map((p, i) => ({ text: `${document.purposes.includes(p.id) ? "☒" : "☐"} ${i + 1}. ${purposeText(p.id, document)}` }));
      // The choices of an earlier act that the form no longer offers are listed after the eight.
      const legacy = document.purposes.filter((id) => !RELEASE_PURPOSES.some((p) => p.id === id)).map((id) => ({ text: `☒ ${purposeLabel(id, document)}` }));
      const all = [...marks, ...legacy];
      pdf.font("regular").fontSize(9.5).fillColor("#0b1f3a");
      for (let i = 0; i < all.length; i += 2) {
        const pairOf = all.slice(i, i + 2);
        const h = Math.max(...pairOf.map((m) => pdf.heightOfString(m.text, { width: half - 8 })));
        pairOf.forEach((m, c) => pdf.text(m.text, left + c * half, rowY, { width: half - 8 }));
        rowY += h + 4;
      }
      pdf.y = rowY + 4;
    }

    // Goods table, padded with empty lines to the paper's count.
    const cols = release ? [28, 215, 70, 62, width - 28 - 215 - 70 - 62] : [28, 150, 100, 62, 55, width - 28 - 150 - 100 - 62 - 55];
    const heads = release ? ["№", "Malın/Avadanlığın Adı və Markası", "Ölçü Vahidi", "Miqdarı", "Qeyd"] : ["№", "Malın / Alətin Adı və Markası", "Seriya № / Fərqli əlamət", "Ölçü Vahidi", "Miqdarı", "Qeyd"];
    const centered = release ? [0, 2, 3] : [0, 3, 4];
    const rowAt = (cells: string[], bold: boolean, minHeight: number) => {
      pdf.font(bold ? "bold" : "regular").fontSize(8.5);
      const heights = cells.map((c, i) => pdf.heightOfString(c || " ", { width: cols[i]! - 8 }));
      const h = Math.max(minHeight, ...heights.map((x) => x + 4));
      need(h);
      let x = left; const y = pdf.y;
      cells.forEach((c, i) => {
        pdf.rect(x, y, cols[i]!, h).lineWidth(0.5).strokeColor("#30465f").stroke();
        pdf.fillColor("#0b1f3a").text(c, x + 4, y + 2.5, { width: cols[i]! - 8, align: centered.includes(i) ? "center" : "left" });
        x += cols[i]!;
      });
      pdf.y = y + h;
    };
    heading(release ? "3. ÇIXARILAN MAL-MATERİALLARIN SİYAHISI" : "2. GƏTİRİLƏN MAL-MATERİAL / AVADANLIQ / ŞƏXSİ ƏŞYALARIN SİYAHISI");
    pdf.y += 1;
    rowAt(heads, true, 22);
    const total = Math.max(DOCUMENT_PAPER_ROWS[type], document.items.length);
    for (let i = 0; i < total; i++) {
      const item = document.items[i];
      // Both forms put the unit before the quantity; the declaration has the serial number / distinguishing mark in between (an older declaration has none).
      const cells = release
        ? !item ? [String(i + 1), "", "", "", ""] : [String(i + 1), item.name, item.unit, formatQuantity(item.quantity), item.note]
        : !item ? [String(i + 1), "", "", "", "", ""] : [String(i + 1), item.name, item.serial ?? "", item.unit, formatQuantity(item.quantity), item.note];
      rowAt(cells, false, 15);
    }

    // Signatures: the name is chosen on the form; the person's signature picture, contact details and the time the act was made are put in automatically.
    pdf.y += 12;
    if (release) {
      need(14 + 22 + 2 * 40 + 4);
      heading("4. TƏSDİQ VƏ İMZALAR");
      pdf.y += 1;
      const signCols = [86, 96, 96, 92, 56, width - 426];
      const signRow = (cells: string[], bold: boolean, picture?: Buffer | null) => {
        pdf.font(bold ? "bold" : "regular").fontSize(8.5);
        const h = Math.max(bold ? 22 : 40, ...cells.map((c, i) => pdf.heightOfString(c || " ", { width: signCols[i]! - 8 }) + 8));
        need(h);
        let x = left; const y = pdf.y;
        cells.forEach((c, i) => {
          pdf.rect(x, y, signCols[i]!, h).lineWidth(0.5).strokeColor("#30465f").stroke();
          pdf.fillColor("#0b1f3a").text(c, x + 4, y + (bold ? 6 : 4), { width: signCols[i]! - 8 });
          x += signCols[i]!;
        });
        if (picture) {
          try { pdf.image(picture, left + signCols.slice(0, 4).reduce((a, b) => a + b, 0) + 3, y + 3, { fit: [signCols[4]! - 6, h - 6], align: "center", valign: "center" }); }
          catch { /* a picture the PDF cannot read leaves the place empty; the name and the time are still written */ }
        }
        pdf.y = y + h;
      };
      signRow(["Məsuliyyət", "Ad və Soyad", "Təşkilatın adı", "Əlaqə №", "İmza", "Tarix/Saat"], true);
      // Acts of the earlier form named two bot numbers instead: their names (and a recorded approval) are shown the same way.
      const old = (role: "field_chief" | "storekeeper", person?: { name: string }) => {
        const approval = request.approvals?.find((a) => a.role === role);
        return { name: approval?.name ?? person?.name ?? "", phone: approval?.status === "approved" ? approval.phone : "", signed: approval?.status === "approved", at: approval?.status === "approved" && approval.decidedAt ? formatBakuDateTime(new Date(approval.decidedAt)) : "" };
      };
      type Who = { name: string; organization: string; phone: string; picture: Buffer | null; at: string; signed?: boolean };
      const madeAt = draft ? "" : formatBakuDateTime(request.createdAt);
      // A signer named on the form: the contact details left empty come from the signature list, the picture is put in the signature place.
      const named = (w: BotDocumentSigner, found: SignatureFound | null, role: "chief" | "handover"): Who => {
        const approval = request.approvals?.find(a => a.name === w.name && (role === "chief" ? a.role === "central" && a.step === 1 : a.role === "requester"));
        const at = draft ? "" : approval?.status === "approved" && approval.decidedAt ? formatBakuDateTime(new Date(approval.decidedAt)) : role === "handover" && !approval && w.name ? madeAt : "";
        return { name: w.name, organization: w.organization || found?.organization || (role === "handover" && approval ? request.sender.company : ""), phone: w.phone || approval?.phone || found?.phone || "", picture: found?.image ?? null, at };
      };
      const earlier = (role: "field_chief" | "storekeeper", person?: { name: string }): Who => ({ ...old(role, person), organization: "", picture: null });
      const rows: [string, Who][] = [
        [SIGNER_ROLES.handover, document.handover ? named(document.handover, signatures?.handover ?? null, "handover") : earlier("storekeeper", document.storekeeper)],
        [SIGNER_ROLES.chief, document.chief ? named(document.chief, signatures?.chief ?? null, "chief") : earlier("field_chief", document.fieldChief)],
      ];
      for (const [role, who] of rows) signRow([role, who.name, who.organization, who.phone, who.signed ? "Təsdiqlənib" : "", who.at], false, who.picture);
      // The official stamp stands in the approval area, right under the signature table (never over the text; the page stays A4).
      if (!draft && isStamped(request)) {
        // It overlaps the lower edge of the table a little, as a real stamp does, and shrinks rather than start a second page.
        const y = pdf.y - 22;
        const size = Math.max(70, Math.min(104, bottom() - 30 - y));
        try { if (printStamp) pdf.image(printStamp, left + width - size - 14, y, { fit: [size, size] }); }
        catch { /* a missing stamp file never breaks the document; the approval line below is still written */ }
        pdf.y = Math.max(pdf.y, y + size);
      }
    } else {
      // 3. The declarant's undertaking and the time it was confirmed electronically.
      need(70);
      heading("3. BƏYAN EDƏNİN ÖHDƏLİYİ");
      pdf.font("regular").fontSize(9.5).fillColor("#0b1f3a").text(DECLARATION_OBLIGATION, left, pdf.y, { width, align: "justify" }); pdf.y += 4;
      const accepted = document.obligationAcceptedAt ? `   (${formatBakuDateTime(new Date(document.obligationAcceptedAt))})` : "";
      pdf.font("bold").fontSize(9.5).text(`${document.obligationAcceptedAt ? "☒" : "☐"} ${DECLARATION_CONFIRM_LABEL}${accepted}`, left, pdf.y, { width });
    }
    // Final decision identity and timestamp remain in the audit record, not on the printed document.
    pdf.font("regular").fontSize(8).fillColor("#657990").text(draft ? "Göndərilməmiş məlumatlar — təsdiq və imza yoxdur" : `Müraciət №${request.number} · Status: ${!options.hideInternalApproval && request.status === "pending" && isStamped(request) ? "Baş anbardar təsdiqləyib — yekun təsdiq gözlənilir" : STATUS_NAMES[request.status]}`, left, bottom(), { width });
    pdf.end();
  });
}

/** The purpose as the paper line says it, with what was typed in its blank. */
function purposeText(id: string, document: BotDocument): string {
  if (id === "other") return `Digər: ${document.purposeOther || "____"}`;
  if (id === "return") return `Geri qaytarılır (Giriş bəyannaməsi №: ${document.returnDeclarationNo || "____"})`;
  return purposeLabel(id, document);
}
