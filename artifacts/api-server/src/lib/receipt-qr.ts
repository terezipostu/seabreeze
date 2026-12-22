import { createHmac, timingSafeEqual } from "node:crypto";
import { botPublicOrigin } from "./bot-pdf-token";
import { HttpError } from "./http-error";
import type { serializeRecordById } from "./records";

type RecordData = NonNullable<Awaited<ReturnType<typeof serializeRecordById>>>;
type ReceiptCode = { id: number; copy: number; identity: Buffer; snapshot: Buffer };

function origin() {
  const url = botPublicOrigin();
  if (!url || url.length > 42) throw new HttpError(503, "Qəbzin yoxlama ünvanı sazlanmayıb");
  return url;
}

function sign(purpose: string, input: Buffer | string) {
  const key = process.env.SESSION_SECRET;
  if (!key) throw new HttpError(503, "Qəbz imzası sazlanmayıb");
  return createHmac("sha256", key).update(`receipt-v1|${origin()}|${purpose}|`).update(input).digest();
}

// Separate identity and content so a changed/cancelled receipt stays verifiable,
// but a replacement record with a reused numeric ID can never be looked up.
function identity(r: RecordData) {
  return sign("identity", JSON.stringify([r.id, r.createdAt])).subarray(0, 8);
}
function snapshot(r: RecordData) {
  return sign("snapshot", JSON.stringify([
    r.id, r.version, r.status, r.receiptNo, r.originalReceiptNo, r.operationType,
    r.direction, r.operationDate, r.entryAt, r.exitAt, r.plateNumber, r.vehicleMake,
    r.driverName, r.senderCompanyName, r.receiverCompanyName, r.projectName,
    r.grossKg, r.tareKg, r.netKg, r.documentWeightKg, r.documentNo, r.order1cNo, r.receivedBy, r.note,
    r.lines.map(l => [l.productName, l.quantity, l.unit, l.unitText, l.documentWeightKg]),
  ])).subarray(0, 12);
}

export function receiptUrl(r: RecordData, copy: 1 | 2) {
  const header = Buffer.alloc(5);
  header[0] = 0x10 + copy;
  header.writeUInt32BE(r.id, 1);
  const body = Buffer.concat([header, identity(r), snapshot(r)]);
  const token = Buffer.concat([body, sign("copy", body).subarray(0, 16)]).toString("base64url");
  return `${origin()}/api/q?t=${token}`;
}

export function parseReceiptCode(raw: unknown): ReceiptCode | null {
  if (typeof raw !== "string" || !/^[\w-]{55}$/.test(raw)) return null;
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.toString("base64url") !== raw) return null;
  const expected = sign("copy", bytes.subarray(0, 25)).subarray(0, 16);
  if (!timingSafeEqual(expected, bytes.subarray(25))) return null;
  const copy = bytes[0]! - 0x10;
  const id = bytes.readUInt32BE(1);
  if ((copy !== 1 && copy !== 2) || id < 1 || id > 2147483647) return null;
  return { id, copy, identity: bytes.subarray(5, 13), snapshot: bytes.subarray(13, 25) };
}

export function receiptStatus(code: ReceiptCode, r: RecordData) {
  if (code.id !== r.id || !timingSafeEqual(code.identity, identity(r))) return "unknown";
  if (r.status === "cancelled") return r.cancelReason === "[sb-bin]" ? "deleted" : "cancelled";
  if (!timingSafeEqual(code.snapshot, snapshot(r))) return "changed";
  return r.status === "pending_check" ? "pending" : "verified";
}
