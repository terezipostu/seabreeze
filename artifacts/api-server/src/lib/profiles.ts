/**
 * User profile rules (v2.6 §2–3): first name, last name, job title, contact
 * number and a small photo.
 *
 * - `fullName` stays the display name used by the journal, record history and
 *   exports. It is rewritten as "first last" whenever the two parts are saved;
 *   an account that never got them keeps the name it had (no automatic split).
 * - The contact number is stored in E.164 form so the panel can build a
 *   WhatsApp chat link and a `tel:` link from the same value.
 * - The photo is resized in the browser; here it is only size-limited and
 *   type-checked by its leading bytes (the declared type is not trusted).
 */
import { eq } from "drizzle-orm";
import { db, usersTable, userPhotosTable, type User, type UserPhoto } from "@workspace/db";
import { HttpError } from "./records";
import { photoVersion } from "./auth";

export const PHOTO_MAX_BYTES = 256 * 1024;

export const PHONE_ERROR = "Əlaqə nömrəsi beynəlxalq formatda olmalıdır, məsələn +994 50 123 45 67";
export const NAME_ERROR = "Ad və soyad birlikdə doldurulmalıdır";
export const PHOTO_TYPE_ERROR = "Şəkil JPEG, PNG və ya WebP formatında olmalıdır";
export const PHOTO_SIZE_ERROR = "Şəkil çox böyükdür (ən çoxu 256 KB)";

/** Trims and collapses inner whitespace; an empty result is `null`. */
export function cleanText(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/** The display name stored in `fullName`. */
export function displayName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`;
}

/**
 * Returns the E.164 form of a contact number (`+` and 8–15 digits), `null`
 * for an empty value, or throws a 400.
 *
 * Accepted spellings: separators (space, dash, dot, brackets), a leading `00`
 * instead of `+`, and the two local Azerbaijani habits — the national form
 * `050 123 45 67` and `994…` without the plus. Any other number must carry its
 * country code. Numbers under +994 must have exactly nine national digits.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (raw === "") return null;
  if (!/^\+?[\d\s().-]+$/.test(raw)) throw new HttpError(400, PHONE_ERROR, { field: "phone" });
  let digits = raw.replace(/\D/g, "");
  let international = raw.startsWith("+");
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  if (!international) {
    if (/^0\d{9}$/.test(digits)) digits = `994${digits.slice(1)}`;
    else if (!/^994\d{9}$/.test(digits)) throw new HttpError(400, PHONE_ERROR, { field: "phone" });
  }
  // "+994 (050) …" — the trunk zero written after the country code
  if (/^9940\d{9}$/.test(digits)) digits = `994${digits.slice(4)}`;
  const ok = /^[1-9]\d{7,14}$/.test(digits) && (!digits.startsWith("994") || digits.length === 12);
  if (!ok) throw new HttpError(400, PHONE_ERROR, { field: "phone" });
  return `+${digits}`;
}

export type ProfileInput = {
  firstName?: string;
  lastName?: string;
  position?: string | null;
  phone?: string | null;
};

type ProfileColumns = Pick<User, "fullName" | "firstName" | "lastName" | "position" | "phone">;

/**
 * Checks the profile part of a create / update body against the stored row
 * (`null` for a new account) and returns the columns to write and the names
 * of the things that really change (for the journal summary). Absent keys are
 * left untouched; `null` or an empty string clears the job title or the number.
 */
export function resolveProfileChanges(
  current: ProfileColumns | null,
  input: ProfileInput,
): { set: Partial<ProfileColumns>; changed: string[] } {
  const set: Partial<ProfileColumns> = {};
  const changed: string[] = [];

  if (input.firstName !== undefined || input.lastName !== undefined || !current) {
    const firstName = input.firstName !== undefined ? cleanText(input.firstName) : (current?.firstName ?? null);
    const lastName = input.lastName !== undefined ? cleanText(input.lastName) : (current?.lastName ?? null);
    if (!firstName || !lastName) throw new HttpError(400, NAME_ERROR, { field: "name" });
    if (firstName !== current?.firstName || lastName !== current?.lastName) {
      set.firstName = firstName;
      set.lastName = lastName;
      set.fullName = displayName(firstName, lastName);
      changed.push("ad və soyad");
    }
  }
  if (input.position !== undefined) {
    const position = cleanText(input.position);
    if (position !== (current?.position ?? null)) {
      set.position = position;
      changed.push("vəzifə");
    }
  }
  if (input.phone !== undefined) {
    const phone = normalizePhone(input.phone);
    if (phone !== (current?.phone ?? null)) {
      set.phone = phone;
      changed.push("əlaqə nömrəsi");
    }
  }
  return { set, changed };
}

/** What any signed-in colleague may read about a user — no login name, no activity dates. */
export function serializeProfile(u: User, deviceVerified: boolean) {
  return {
    id: u.id,
    fullName: u.fullName,
    firstName: u.firstName,
    lastName: u.lastName,
    position: u.position,
    phone: u.phone,
    photoVersion: photoVersion(u),
    role: u.role,
    deviceVerified,
  };
}

// ---------------------------------------------------------------- photo

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";
export type DecodedPhoto = { mimeType: PhotoMime; data: Buffer };

function sniffImage(data: Buffer): PhotoMime | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length >= 12 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Decodes the uploaded data URL; throws a 400 for anything that is not a small JPEG, PNG or WebP. */
export function decodePhotoDataUrl(dataUrl: string): DecodedPhoto {
  const comma = dataUrl.indexOf(",");
  const header = comma > 0 ? dataUrl.slice(0, comma) : "";
  if (!/^data:image\/(jpeg|png|webp);base64$/.test(header)) throw new HttpError(400, PHOTO_TYPE_ERROR, { field: "photo" });
  const body = dataUrl.slice(comma + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw new HttpError(400, PHOTO_TYPE_ERROR, { field: "photo" });
  const data = Buffer.from(body, "base64");
  if (data.length > PHOTO_MAX_BYTES) throw new HttpError(400, PHOTO_SIZE_ERROR, { field: "photo" });
  const mimeType = sniffImage(data);
  if (!mimeType) throw new HttpError(400, PHOTO_TYPE_ERROR, { field: "photo" });
  return { mimeType, data };
}

export async function loadUserPhoto(userId: number): Promise<UserPhoto | null> {
  const [row] = await db.select().from(userPhotosTable).where(eq(userPhotosTable.userId, userId));
  return row ?? null;
}

/** Stores (or replaces) the photo and stamps the user row with a new version token. */
export async function saveUserPhoto(userId: number, photo: DecodedPhoto): Promise<User> {
  return db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(userPhotosTable)
      .values({ userId, mimeType: photo.mimeType, data: photo.data, updatedAt: now })
      .onConflictDoUpdate({
        target: userPhotosTable.userId,
        set: { mimeType: photo.mimeType, data: photo.data, updatedAt: now },
      });
    const [user] = await tx.update(usersTable).set({ photoUpdatedAt: now }).where(eq(usersTable.id, userId)).returning();
    if (!user) throw new HttpError(404, "İstifadəçi tapılmadı");
    return user;
  });
}

export async function removeUserPhoto(userId: number): Promise<User> {
  return db.transaction(async (tx) => {
    await tx.delete(userPhotosTable).where(eq(userPhotosTable.userId, userId));
    const [user] = await tx.update(usersTable).set({ photoUpdatedAt: null }).where(eq(usersTable.id, userId)).returning();
    if (!user) throw new HttpError(404, "İstifadəçi tapılmadı");
    return user;
  });
}
