/**
 * What the operations kept on this computer look like as trips, so the
 * receipt, the «on site» list and the waiting list can be shown without the
 * server.
 *
 * A record made here is written out the way the server will store it: the
 * plate normalised, names cleaned of stray spaces, and a company, project,
 * product or driver that is already in the lists spelled as the list spells
 * it. A name that is not in the lists stays exactly as typed — spellings are
 * never merged.
 */
import type { RecordLine, TripRecord } from "@workspace/api-client-react";
import { weightsAfter } from "../exit-rule";
import type { OfflineOp, OpState } from "./types";

export type Named = { id: number; name: string };
export type Catalogs = {
  companies?: readonly Named[];
  projects?: readonly Named[];
  products?: readonly Named[];
  drivers?: readonly { id: number; fullName: string }[];
};

/** The same normalisation the server applies to a plate number. */
export function normalizePlate(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/[^A-Z0-9ƏÖÜĞIİŞÇ]/g, "")
    .replace(/İ/g, "I");
}

export function cleanName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = raw.replace(/\s+/g, " ").trim();
  return s.length ? s : null;
}

type CatalogName = Named | { id: number; fullName: string };
const nameOf = (row: CatalogName): string => "name" in row ? row.name : row.fullName;

function resolve(id: number | null | undefined, name: string | null | undefined, list: readonly CatalogName[] | undefined): { id: number | null; name: string | null } {
  if (id) {
    const row = list?.find((x) => x.id === id);
    if (row) return { id: row.id, name: nameOf(row) };
  }
  const n = cleanName(name);
  if (!n) return { id: null, name: null };
  const key = n.toLowerCase();
  const existing = list?.find((x) => nameOf(x).toLowerCase() === key);
  return existing ? { id: existing.id, name: nameOf(existing) } : { id: null, name: n };
}

const numOrNull = (v: number | null | undefined) => (v === undefined || v === null || Number.isNaN(v) ? null : v);

/** A record operation as the trip record it becomes. Its id is negative: it has none on the server yet. */
export function localRecord(op: OfflineOp, catalogs: Catalogs): TripRecord {
  const input = op.record;
  if (op.kind !== "record" || !input) throw new Error("not a record operation");
  // Search the existing driver catalog instead of copying every driver for every local record.
  const driver = resolve(input.driverId, input.driverName, catalogs.drivers);
  const sender = resolve(input.senderCompanyId, input.senderCompanyName, catalogs.companies);
  const receiver = resolve(input.receiverCompanyId, input.receiverCompanyName, catalogs.companies);
  const project = resolve(input.projectId, input.projectName, catalogs.projects);
  const lines: RecordLine[] = (input.lines ?? []).map((l, i) => {
    const product = resolve(l.productId, l.productName, catalogs.products);
    return {
      id: -(i + 1),
      productId: product.id,
      productName: product.name ?? "",
      quantity: numOrNull(l.quantity),
      unit: l.unit ?? "kg",
      unitText: null,
      documentWeightKg: null,
      sortOrder: i,
    };
  });
  const w = weightsAfter({ grossKg: null, tareKg: null }, input.readings ?? []);
  const exitAt = input.exitAt ?? null;
  return {
    id: -op.seq,
    operationType: "scale",
    origin: "panel",
    operationDate: null,
    originalReceiptNo: null,
    direction: input.direction ?? "in",
    status: "active",
    entryAt: input.entryAt ?? null,
    exitAt,
    plateNumber: normalizePlate(input.plateNumber),
    vehicleId: null,
    vehicleMake: cleanName(input.vehicleMake),
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: null,
    senderCompanyId: sender.id,
    senderCompanyName: sender.name,
    receiverCompanyId: receiver.id,
    receiverCompanyName: receiver.name,
    projectId: project.id,
    projectName: project.name,
    documentNo: cleanName(input.documentNo),
    order1cNo: null,
    receiptNo: op.receiptNo ?? null,
    tareKg: w.tare,
    grossKg: w.gross,
    netKg: w.net,
    grossReadingId: null,
    tareReadingId: null,
    documentWeightKg: null,
    weightSource: "scale",
    receivedBy: cleanName(input.receivedBy),
    note: cleanName(input.note),
    cancelReason: null,
    cancelledAt: null,
    cancelledByName: null,
    version: 1,
    createdById: op.userId,
    createdByName: op.userName,
    createdAt: op.occurredAt,
    updatedAt: op.occurredAt,
    importSessionId: null,
    isOnSite: !exitAt,
    pendingRequestCount: 0,
    clientKey: op.clientKey,
    receivedAt: null,
    lines,
  };
}

/** The record after an exit operation: the exit time, the weights read on the way out, the note. */
export function withExit(record: TripRecord, exitOp: OfflineOp): TripRecord {
  const exit = exitOp.exit;
  if (exitOp.kind !== "exit" || !exit) throw new Error("not an exit operation");
  const w = weightsAfter(record, exit.readings ?? []);
  const note = exit.note !== undefined && exit.note !== null ? cleanName(exit.note) : record.note;
  return { ...record, exitAt: exit.exitAt, grossKg: w.gross, tareKg: w.tare, netKg: w.net, note, isOnSite: false, updatedAt: exitOp.occurredAt };
}

export type LocalPrint = { id: number; printedAt: string; printedByName: string };

export type LocalTrip = {
  /** The operation the trip is opened by: the record made here, or the first thing done here to a saved record. */
  key: string;
  record: TripRecord;
  /** The record operation, when the record was made on this computer. */
  recordOp: OfflineOp | null;
  /** The exit kept here (one that Admin closed does not count). */
  exitOp: OfflineOp | null;
  prints: LocalPrint[];
  ops: OfflineOp[];
  /** pending → something is not sent yet; closed → closed by the earlier Admin check; applied → all of it is saved. */
  state: OpState;
  /** The record on the server, once it is known. */
  serverRecordId: number | null;
};

function overall(ops: readonly OfflineOp[]): OpState {
  for (const state of ["pending", "closed"] as const) if (ops.some((o) => o.state === state)) return state;
  return "applied";
}

/** Every trip that has something kept on this computer, oldest first. */
export function buildTrips(ops: readonly OfflineOp[], catalogs: Catalogs): LocalTrip[] {
  const sorted = [...ops].sort((a, b) => a.seq - b.seq);
  const groups = new Map<string, OfflineOp[]>();
  for (const op of sorted) {
    const key = op.kind === "record" ? `key:${op.clientKey}` : op.recordClientKey ? `key:${op.recordClientKey}` : `id:${op.recordId}`;
    // These arrays belong to this invocation. Appending avoids copying the
    // entire group on every operation; input arrays/operations are never mutated.
    const group = groups.get(key);
    if (group) group.push(op);
    else groups.set(key, [op]);
  }
  const trips: LocalTrip[] = [];
  for (const group of groups.values()) {
    const recordOp = group.find((o) => o.kind === "record") ?? null;
    const base = recordOp ? localRecord(recordOp, catalogs) : group.find((o) => o.about)?.about;
    // The record a kept exit is about is gone from this computer: there is nothing to show it with.
    if (!base) continue;
    const exitOp = group.find((o) => o.kind === "exit" && o.state !== "closed") ?? null;
    trips.push({
      key: (recordOp ?? group[0]!).clientKey,
      record: exitOp ? withExit(base, exitOp) : base,
      recordOp,
      exitOp,
      prints: group.filter((o) => o.kind === "print" && o.state !== "closed").map((o) => ({ id: -o.seq, printedAt: o.occurredAt, printedByName: o.userName })),
      ops: group,
      state: overall(group),
      serverRecordId: recordOp ? recordOp.serverRecordId ?? null : base.id,
    });
  }
  return trips;
}

export function findTrip(trips: readonly LocalTrip[], clientKey: string): LocalTrip | null {
  return trips.find((t) => t.key === clientKey) ?? trips.find((t) => t.ops.some((o) => o.clientKey === clientKey)) ?? null;
}

export type OnSiteRow = { record: TripRecord; local: LocalTrip | null };

/**
 * The «on site» list: what the server last said, without the trucks whose
 * exit is kept here, plus the trucks whose record was made here and has not
 * shown up in the server's list yet. A record is never listed twice.
 */
export function mergeOnSite(server: readonly TripRecord[] | undefined, serverAt: number, trips: readonly LocalTrip[]): OnSiteRow[] {
  const list = server ?? [];
  const byId = new Map<number, LocalTrip>();
  const byKey = new Map<string, LocalTrip>();
  for (const t of trips) {
    if (t.recordOp) byKey.set(t.recordOp.clientKey, t);
    else byId.set(t.record.id, t);
    if (t.serverRecordId != null && t.serverRecordId > 0) byId.set(t.serverRecordId, t);
  }
  const rows: OnSiteRow[] = [];
  const listedKeys = new Set<string>();
  for (const record of list) {
    if (record.clientKey) listedKeys.add(record.clientKey);
    const local = byId.get(record.id) ?? (record.clientKey ? byKey.get(record.clientKey) : undefined) ?? null;
    if (local?.exitOp) continue;
    rows.push({ record, local });
  }
  for (const t of trips) {
    const op = t.recordOp;
    if (!op || t.exitOp || t.record.exitAt || listedKeys.has(op.clientKey)) continue;
    if (op.state === "closed") continue;
    // Saved on the server: it belongs in the server's list. Until a list newer than the saving arrives, it is shown from here.
    if (op.state === "applied" && serverAt >= new Date(op.settledAt ?? op.occurredAt).getTime()) continue;
    rows.push({ record: t.record, local: t });
  }
  return rows;
}
