import { asc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  scaleReadingsTable,
  receiptPrintsTable,
  settingsTable,
  type RecordRow,
  type ScaleReadingRow,
  type FieldChange,
  type ReadingKind,
  type User,
} from "@workspace/db";
import { parseFrameHex, checkOfficial, type OfficialReject } from "@workspace/scale";
import { HttpError } from "./http-error";
import { READING_KIND_LABELS } from "./meta";
import { selectedRows } from "./summary-query";
import { getSettings } from "./settings";
import { bakuDateString, formatBakuDateTime } from "./time";

/**
 * Indicator readings (v2.6). A weight reaches a record only as a reading: the
 * panel sends the raw indicator frame together with the number it decoded, the
 * server decodes the frame again and stores both. Rows are only ever added.
 */

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A reading as the panel sends it. */
export type ReadingInput = {
  kind: ReadingKind;
  rawHex: string;
  weightKg: number;
  readAt: Date;
  clientKey: string;
};

/** A reading the server decoded itself and accepts. */
export type VerifiedReading = {
  kind: ReadingKind;
  kg: number;
  readAt: Date;
  rawHex: string;
  clientKey: string;
};

const REJECT_TEXT: Record<OfficialReject, string> = {
  unrecognised: "indikatorun sətri tanınmadı",
  diagnostic: "indikator vahidsiz və sabitlik işarəsiz sətir göndərir",
  overload: "indikator artıq yük göstərir",
  hold: "indikatorda saxlanmış (HOLD) dəyər göstərilir",
  unstable: "çəki sabit deyil",
  net: "indikator netto göstərir (indikatorda tara qurulub)",
  not_positive: "çəki sıfırdan böyük olmalıdır",
};

/** The panel and the server decode the same bytes, so the two numbers may differ only by float noise. */
const KG_TOLERANCE = 0.0005;

/** Decodes one raw frame the way an official weight requires; the message says why it is refused. */
export function decodeOfficialFrame(rawHex: string): { ok: true; kg: number; rawHex: string } | { ok: false; message: string } {
  const hex = rawHex.trim().toLowerCase();
  const check = checkOfficial(parseFrameHex(hex));
  if (!check.ok) return { ok: false, message: REJECT_TEXT[check.reason] };
  return { ok: true, kg: check.weightKg, rawHex: hex };
}

export function sameKg(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= KG_TOLERANCE;
}

/**
 * Checks every reading of one request, in the order sent. Throws 400 with the
 * position and the reason of the first reading that cannot be accepted.
 */
export function verifyReadings(readings: ReadingInput[]): VerifiedReading[] {
  const seen = new Set<string>();
  return readings.map((r, i) => {
    const label = `${i + 1}-ci oxunuş (${READING_KIND_LABELS[r.kind]})`;
    const decoded = decodeOfficialFrame(r.rawHex);
    if (!decoded.ok) throw new HttpError(400, `${label} qəbul edilmədi: ${decoded.message}`);
    if (!sameKg(decoded.kg, r.weightKg))
      throw new HttpError(400, `${label} qəbul edilmədi: göndərilən çəki indikatorun sətri ilə üst-üstə düşmür`);
    if (Number.isNaN(r.readAt.getTime())) throw new HttpError(400, `${label}: oxunuş vaxtı düzgün deyil`);
    const clientKey = r.clientKey.trim();
    if (!clientKey) throw new HttpError(400, `${label}: oxunuşun açarı boşdur`);
    if (seen.has(clientKey)) throw new HttpError(400, `${label} sorğuda iki dəfə göndərilib`);
    seen.add(clientKey);
    return { kind: r.kind, kg: decoded.kg, readAt: r.readAt, rawHex: decoded.rawHex, clientKey };
  });
}

export const CONNECTION_NOT_CONFIRMED =
  "İndikator bağlantısı hələ təsdiqlənməyib. Admin və ya Super Admin «İndikator bağlantısı» ekranında «Bağlantı yoxlanıldı» təsdiqini verənədək tərəzidən çəki qəbul edilmir";

/** No official weight is accepted until the panel was compared with the indicator's display at the post. */
export async function requireConfirmedConnection(settings?: { scaleConfirmedAt: Date | null }): Promise<void> {
  if (!(settings ?? await getSettings()).scaleConfirmedAt) throw new HttpError(400, CONNECTION_NOT_CONFIRMED);
}

export function storedReadingsQuery(readings: Pick<VerifiedReading, "clientKey">[]) {
  const fields = { recordId: scaleReadingsTable.recordId };
  return selectedRows(fields, db.select(fields).from(scaleReadingsTable)
    .where(inArray(scaleReadingsTable.clientKey, readings.map(r => r.clientKey.trim()))).limit(1));
}

export function assertUnusedReading(hit?: { recordId: number }) {
  if (hit)
    throw new HttpError(409, `Bu oxunuş artıq saxlanılıb (qeyd №${hit.recordId})`, {
      existingRecordId: hit.recordId,
    });
}

/** A reading that is already stored is never stored again; the answer names the record that has it. */
export async function rejectStoredReadings(readings: VerifiedReading[]): Promise<void> {
  if (readings.length) assertUnusedReading((await storedReadingsQuery(readings).run())[0]);
}

/** The name of the unique index a failed write ran into, when that is why it failed. */
export function uniqueViolation(err: unknown): string | null {
  let e: unknown = err;
  for (let depth = 0; e && depth < 4; depth++) {
    const o = e as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (o.code === "23505" && typeof o.constraint === "string") return o.constraint;
    e = o.cause;
  }
  return null;
}

/** Two requests with the same reading can pass the look-up together; the unique index stops the second. */
export function isDuplicateReadingError(err: unknown): boolean {
  return uniqueViolation(err) === "scale_readings_client_key_uq";
}

/** Runs a write that stores readings and turns a lost race on a reading key into the same 409 as the look-up. */
export async function storingReadings<T>(readings: VerifiedReading[], write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (!isDuplicateReadingError(err)) throw err;
    await rejectStoredReadings(readings);
    throw new HttpError(409, "Bu oxunuş artıq saxlanılıb");
  }
}

export async function insertReadings(
  tx: Tx,
  recordId: number,
  readings: VerifiedReading[],
  actor: User,
): Promise<ScaleReadingRow[]> {
  const rows: ScaleReadingRow[] = [];
  // One statement per reading: the ids have to follow the order the weights were taken in.
  for (const r of readings) {
    const [row] = await tx
      .insert(scaleReadingsTable)
      .values({
        recordId,
        kind: r.kind,
        kg: r.kg,
        readAt: r.readAt,
        operatorId: actor.id,
        operatorName: actor.fullName,
        rawHex: r.rawHex,
        clientKey: r.clientKey,
      })
      .returning();
    rows.push(row!);
  }
  return rows;
}

export function lastOfKind<T extends { kind: ReadingKind }>(rows: T[], kind: ReadingKind): T | null {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.kind === kind) return rows[i]!;
  return null;
}

/** Every reading of a record in the order taken. */
export async function loadReadingRows(recordId: number): Promise<ScaleReadingRow[]> {
  return db
    .select()
    .from(scaleReadingsTable)
    .where(eq(scaleReadingsTable.recordId, recordId))
    .orderBy(asc(scaleReadingsTable.id));
}

/**
 * Readings for the record card. The raw frame is for the roles that set the
 * connection up; everyone else gets null.
 */
export async function serializeReadings(
  record: Pick<RecordRow, "id" | "grossReadingId" | "tareReadingId">,
  withRaw: boolean,
) {
  return formatReadings(record, await loadReadingRows(record.id), withRaw);
}

export function formatReadings(
  record: Pick<RecordRow, "grossReadingId" | "tareReadingId">,
  rows: (Pick<ScaleReadingRow, "id" | "recordId" | "kind" | "kg" | "readAt" | "operatorName"> & { rawHex: string | null })[],
  withRaw: boolean,
) {
  const seenKinds = new Set<ReadingKind>();
  return rows.map((r) => {
    const isInitial = !seenKinds.has(r.kind);
    seenKinds.add(r.kind);
    return {
      id: r.id,
      recordId: r.recordId,
      kind: r.kind,
      weightKg: r.kg,
      readAt: r.readAt,
      operatorName: r.operatorName,
      rawHex: withRaw ? r.rawHex : null,
      isInitial,
      isFinal: r.id === record.grossReadingId || r.id === record.tareReadingId,
    };
  });
}

function fmtKg(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

/** How a reading is named in the change history: weight and the moment it was taken. */
export function describeReading(r: Pick<ScaleReadingRow, "kg" | "readAt"> | null | undefined): string | null {
  return r ? `${fmtKg(r.kg)} kq · ${formatBakuDateTime(r.readAt)}` : null;
}

export type FinalPair = { gross: ScaleReadingRow | null; tare: ScaleReadingRow | null };

export function finalPair(
  record: Pick<RecordRow, "grossReadingId" | "tareReadingId">,
  rows: ScaleReadingRow[],
): FinalPair {
  return {
    gross: rows.find((r) => r.id === record.grossReadingId) ?? null,
    tare: rows.find((r) => r.id === record.tareReadingId) ?? null,
  };
}

/** History lines for a change of the readings used in the calculation. */
export function readingChanges(before: FinalPair, after: FinalPair): FieldChange[] {
  const out: FieldChange[] = [];
  if ((before.gross?.id ?? null) !== (after.gross?.id ?? null))
    out.push({ field: "grossReading", before: describeReading(before.gross), after: describeReading(after.gross) });
  if ((before.tare?.id ?? null) !== (after.tare?.id ?? null))
    out.push({ field: "tareReading", before: describeReading(before.tare), after: describeReading(after.tare) });
  return out;
}

// ---------------------------------------------------------------- receipt number & prints

/** «YY-NNNNNN»: the Baku year the record was created in and a sequence that only ever grows. */
export function formatReceiptNo(createdAt: Date, counter: number): string {
  return `${bakuDateString(createdAt).slice(2, 4)}-${String(counter).padStart(6, "0")}`;
}

/**
 * Takes the next number inside the transaction that creates the record: the
 * row lock makes two simultaneous creations wait for each other, and a
 * creation that fails gives its number back.
 */
export async function nextReceiptNo(tx: Tx, createdAt: Date): Promise<string> {
  const [row] = await tx
    .update(settingsTable)
    .set({ receiptCounter: sql`${settingsTable.receiptCounter} + 1` })
    .where(eq(settingsTable.id, 1))
    .returning({ counter: settingsTable.receiptCounter });
  if (!row) throw new Error("settings row is missing");
  return formatReceiptNo(createdAt, row.counter);
}

export async function loadReceiptPrints(recordId: number) {
  const rows = await db
    .select()
    .from(receiptPrintsTable)
    .where(eq(receiptPrintsTable.recordId, recordId))
    .orderBy(asc(receiptPrintsTable.id));
  return rows.map((p) => ({ id: p.id, printedAt: p.printedAt, printedByName: p.printedByName }));
}
