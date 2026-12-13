import { eq, sql } from "drizzle-orm";
import { db, botSignatoriesTable } from "@workspace/db";
import { foldName } from "./form-lists";
import { HttpError } from "./http-error";

/**
 * The people who sign the electronic acts and their signature pictures (26.11.2026). A name written in a signature row of an act
 * is found here by `foldName` (capitals, spaces and the Azerbaijani letters do not matter); the picture and the contact details
 * are drawn on the PDF automatically, so nothing is written by hand on the paper.
 */
export const SIGNATURE_MAX_BYTES = 1024 * 1024;

export type Signatory = { id: number; name: string; organization: string; phone: string; hasSignature: boolean; updatedAt: string };
export type SignatureFound = { name: string; organization: string; phone: string; image: Buffer | null };
export type SignatoryInput = { name: string; organization: string; phone: string };

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** PNG or JPEG only (what the PDF can carry); the content is judged by its first bytes, not by the file name. */
export function pictureType(bytes: Buffer): "image/png" | "image/jpeg" | null {
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

const present = (r: typeof botSignatoriesTable.$inferSelect): Signatory => ({ id: r.id, name: r.name, organization: r.organization, phone: r.phone, hasSignature: !!r.imageData, updatedAt: r.updatedAt.toISOString() });

export async function listSignatories(): Promise<Signatory[]> {
  // Only the image and PDF routes need the actual signature bytes.
  const t = botSignatoriesTable;
  const rows = await db.select({
    id: t.id, name: t.name, organization: t.organization, phone: t.phone, updatedAt: t.updatedAt,
    hasSignature: sql<boolean>`coalesce(octet_length(${t.imageData}), 0) > 0`,
  }).from(t);
  return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }))
    .sort((a, b) => a.name.localeCompare(b.name, "az"));
}

function readInput(input: Partial<SignatoryInput>): SignatoryInput {
  const name = clean(input.name, 120);
  if (!name) throw new HttpError(400, "Ad və Soyad mütləqdir");
  return { name, organization: clean(input.organization, 200), phone: clean(input.phone, 30) };
}

/** A new person (with a picture or without), or the same person again: the name decides, so nobody is listed twice. */
export async function saveSignatory(id: number | null, input: Partial<SignatoryInput>, picture: Buffer | null): Promise<Signatory> {
  const data = readInput(input);
  let mime: string | null = null;
  if (picture) {
    if (picture.length > SIGNATURE_MAX_BYTES) throw new HttpError(400, "İmza şəkli çox böyükdür (ən çoxu 1 MB)");
    mime = pictureType(picture);
    if (!mime) throw new HttpError(400, "İmza şəkli yalnız PNG və ya JPG ola bilər");
    const { default: sharp } = await import("sharp");
    // Decode and normalize the image, preserving transparency. Do not construct a PDF
    // here: PDFKit initialization can fail for reasons unrelated to the uploaded file.
    try {
      picture = await sharp(picture, { failOn: "error", limitInputPixels: 16000000 })
        .rotate().resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
        .toColourspace("srgb").ensureAlpha().png({ compressionLevel: 9, palette: false, progressive: false }).toBuffer();
      mime = "image/png";
    } catch {
      throw new HttpError(400, "İmza şəkli emal edilə bilmədi. PNG və ya JPG faylını yoxlayın.");
    }
    if (picture.length > SIGNATURE_MAX_BYTES) throw new HttpError(400, "Emal edilmiş imza şəkli 1 MB həddini keçir");
  }
  const nameKey = foldName(data.name);
  const [same] = await db.select().from(botSignatoriesTable).where(eq(botSignatoriesTable.nameKey, nameKey));
  if (same && same.id !== id && id !== null) throw new HttpError(409, "Bu adla şəxs artıq siyahıdadır");
  const target = id ?? same?.id ?? null;
  const image = picture ? { imageData: picture.toString("base64"), imageMime: mime } : {};
  if (target === null) {
    const [created] = await db.insert(botSignatoriesTable).values({ ...data, nameKey, ...image }).returning();
    return present(created!);
  }
  const [updated] = await db.update(botSignatoriesTable).set({ ...data, nameKey, ...image, updatedAt: new Date() }).where(eq(botSignatoriesTable.id, target)).returning();
  if (!updated) throw new HttpError(404, "Şəxs tapılmadı");
  return present(updated);
}

export async function removeSignatory(id: number): Promise<void> {
  const gone = await db.delete(botSignatoriesTable).where(eq(botSignatoriesTable.id, id)).returning({ id: botSignatoriesTable.id });
  if (!gone.length) throw new HttpError(404, "Şəxs tapılmadı");
}

export async function signatoryPicture(id: number): Promise<{ bytes: Buffer; mime: string } | null> {
  const [row] = await db.select({ data: botSignatoriesTable.imageData, mime: botSignatoriesTable.imageMime }).from(botSignatoriesTable).where(eq(botSignatoriesTable.id, id));
  return row?.data && row.mime ? { bytes: Buffer.from(row.data, "base64"), mime: row.mime } : null;
}

/** The person written in a signature row, with the picture when there is one; nothing when the name is not in the list. */
export async function findSignature(name: string): Promise<SignatureFound | null> {
  const key = foldName(name);
  if (!key) return null;
  const [row] = await db.select().from(botSignatoriesTable).where(eq(botSignatoriesTable.nameKey, key));
  if (!row) return null;
  return { name: row.name, organization: row.organization, phone: row.phone, image: row.imageData ? Buffer.from(row.imageData, "base64") : null };
}

/** The names offered by the form's signature rows. */
export async function signatoryNames(): Promise<string[]> {
  return (await db.select({ name: botSignatoriesTable.name }).from(botSignatoriesTable)).map((r) => r.name);
}
