/**
 * The operations kept on this computer. Every function here is one
 * transaction, so two tabs — or a reload in the middle — never leave half of
 * a change behind (a number taken without its record, a record without its
 * number).
 */
import { checkSlot, removeDraft, type DraftSlot } from "./scale-drafts";
import type { OfflineOperationResult, RecordExit, RecordInput, TripRecord } from "@workspace/api-client-react";
import { addRange, counterOf, emptyPool, formatReceiptNo, giveBack, poolLeft, takeNumber, type Pool } from "./pool";
import type { OfflineOp, OfflineStorage, OpUser, StoreTx } from "./types";

const K_DEVICE = "deviceKey";
const K_POOL = "pool";
const K_RANGE_REQUEST = "rangeRequest";
const K_SEQ = "seq";

/** Applied operations stay this long, so a receipt opened from this computer still finds its record. */
export const KEEP_APPLIED_MS = 24 * 3_600_000;
/** Closed ones stay longer: the operator has to be able to see that Admin closed it, and why. */
export const KEEP_CLOSED_MS = 7 * 24 * 3_600_000;

export type KeyMaker = () => string;

/** The record an exit or a print is about: saved on the server, or made on this computer. */
export type Target = { recordId: number; about: TripRecord } | { recordClientKey: string };

/** The key this browser is known by on the server; made once and kept. */
export async function ensureDeviceKey(tx: StoreTx, makeKey: KeyMaker): Promise<string> {
  const have = await tx.kvGet<string>(K_DEVICE);
  if (have) return have;
  const key = makeKey();
  tx.kvSet(K_DEVICE, key);
  return key;
}

export function getDeviceKey(s: OfflineStorage, makeKey: KeyMaker): Promise<string> {
  return s.tx(tx => ensureDeviceKey(tx, makeKey));
}

async function readNumbers(tx: StoreTx) {
  return poolLeft((await tx.kvGet<Pool>(K_POOL)) ?? emptyPool());
}

export function numbersLeft(s: OfflineStorage): Promise<number> {
  return s.tx(readNumbers);
}

/**
 * The key the next request for a block of numbers goes out with. It is kept
 * until the answer to that request is stored (`storeRange`), so a request
 * whose answer never arrived — the line dropped, the page was closed — is
 * asked again with the same key and the server answers the same block.
 */
export function rangeRequestKey(s: OfflineStorage, makeKey: KeyMaker): Promise<string> {
  return s.tx(async (tx) => {
    const have = await tx.kvGet<string>(K_RANGE_REQUEST);
    if (have) return have;
    const key = makeKey();
    tx.kvSet(K_RANGE_REQUEST, key);
    return key;
  });
}

/**
 * Adds a block the server gave; answers how many numbers are left now. With
 * `requestKey` — the key the request went out with — the block is taken only
 * while that request is still the open one: its answer arriving a second time
 * (another tab asked with the same key) adds nothing.
 */
export function storeRange(s: OfflineStorage, range: { from: number; to: number }, requestKey?: string): Promise<number> {
  return s.tx(async (tx) => {
    const before = (await tx.kvGet<Pool>(K_POOL)) ?? emptyPool();
    if (requestKey !== undefined) {
      if ((await tx.kvGet<string>(K_RANGE_REQUEST)) !== requestKey) return poolLeft(before);
      tx.kvDelete(K_RANGE_REQUEST);
    }
    const pool = addRange(before, range);
    tx.kvSet(K_POOL, pool);
    return poolLeft(pool);
  });
}

async function nextSeq(tx: StoreTx): Promise<number> {
  const seq = ((await tx.kvGet<number>(K_SEQ)) ?? 0) + 1;
  tx.kvSet(K_SEQ, seq);
  return seq;
}

function sameTarget(op: OfflineOp, target: Target): boolean {
  return "recordId" in target ? op.recordId === target.recordId : op.recordClientKey === target.recordClientKey;
}

function targetFields(target: Target): Pick<OfflineOp, "recordId" | "recordClientKey" | "about"> {
  return "recordId" in target ? { recordId: target.recordId, about: target.about } : { recordClientKey: target.recordClientKey };
}

/** A new weighbridge record with its receipt number. `null` — this browser has no number left to give. */
export function addRecordOp(
  s: OfflineStorage,
  a: { user: OpUser; record: RecordInput; at: Date; makeKey: KeyMaker; draft?: DraftSlot },
): Promise<OfflineOp | null> {
  return s.tx(async (tx) => {
    if (a.draft) await checkSlot(tx, a.user.id, a.draft);
    const taken = takeNumber((await tx.kvGet<Pool>(K_POOL)) ?? emptyPool());
    if (!taken) return null;
    const op: OfflineOp = {
      clientKey: a.draft?.id ?? a.makeKey(),
      kind: "record",
      seq: await nextSeq(tx),
      userId: a.user.id,
      userName: a.user.fullName,
      occurredAt: a.at.toISOString(),
      state: "pending",
      receiptNo: formatReceiptNo(taken.counter, a.at),
      record: a.record,
    };
    tx.kvSet(K_POOL, taken.pool);
    tx.opPut(op);
    return op;
  });
}

/** The exit of a truck that is on site. `"already"` — an exit of that trip is kept here already. */
export function addExitOp(
  s: OfflineStorage,
  a: { user: OpUser; target: Target; exit: RecordExit; at: Date; makeKey: KeyMaker },
): Promise<OfflineOp | "already"> {
  return s.tx(async (tx) => {
    const all = await tx.opAll();
    if (all.some((o) => o.kind === "exit" && o.state !== "closed" && sameTarget(o, a.target))) return "already";
    const op: OfflineOp = {
      clientKey: a.makeKey(),
      kind: "exit",
      seq: await nextSeq(tx),
      userId: a.user.id,
      userName: a.user.fullName,
      occurredAt: a.at.toISOString(),
      state: "pending",
      exit: a.exit,
      ...targetFields(a.target),
    };
    tx.opPut(op);
    return op;
  });
}

/** A receipt sent to the printer. */
export function addPrintOp(s: OfflineStorage, a: { user: OpUser; target: Target; at: Date; makeKey: KeyMaker }): Promise<OfflineOp> {
  return s.tx(async (tx) => {
    const op: OfflineOp = {
      clientKey: a.makeKey(),
      kind: "print",
      seq: await nextSeq(tx),
      userId: a.user.id,
      userName: a.user.fullName,
      occurredAt: a.at.toISOString(),
      state: "pending",
      ...targetFields(a.target),
    };
    tx.opPut(op);
    return op;
  });
}

// Legacy conflicts go through the same idempotent retry as pending records.
function currentState(op: OfflineOp): OfflineOp {
  return (op.state as string) === "conflict" ? { ...op, state: "pending" } : op;
}

async function readOps(tx: StoreTx) {
  return (await tx.opAll()).map(currentState).sort((a, b) => a.seq - b.seq);
}

export function listOps(s: OfflineStorage): Promise<OfflineOp[]> {
  return s.tx(readOps);
}

export function getOp(s: OfflineStorage, clientKey: string) {
  return s.tx(async tx => {
    const op = await tx.opGet(clientKey);
    return op && currentState(op);
  });
}

/** The displayed queue and remaining receipt numbers must come from one snapshot. */
export async function readQueue(tx: StoreTx) {
  const [ops, numbers] = await Promise.all([readOps(tx), readNumbers(tx)]);
  return { ops, numbers };
}

/**
 * Removes an operation the server refused outright while the operator was
 * still at the form: nothing of it exists on the server, so its receipt number
 * goes back to be used by the next record.
 */
export function dropRefused(s: OfflineStorage, clientKey: string): Promise<void> {
  return s.tx(async (tx) => {
    const op = await tx.opGet(clientKey);
    if (!op || op.state !== "pending") return;
    const counter = op.kind === "record" && op.receiptNo ? counterOf(op.receiptNo) : null;
    if (counter != null) tx.kvSet(K_POOL, giveBack((await tx.kvGet<Pool>(K_POOL)) ?? emptyPool(), counter));
    tx.opDelete(clientKey);
  });
}

/** Writes down what the server answered about an operation. */
export function recordResult(s: OfflineStorage, clientKey: string, r: OfflineOperationResult, now: Date): Promise<OfflineOp | null> {
  return s.tx(async (tx) => {
    const op = await tx.opGet(clientKey);
    if (!op) return null;
    const next: OfflineOp = { ...op, lastError: null };
    if (r.state === "applied") {
      if (op.kind === "record") await removeDraft(tx, op.userId, clientKey);
      next.state = "applied";
      next.serverRecordId = r.recordId;
      next.reason = null;
      next.settledAt = op.state === "applied" && op.settledAt ? op.settledAt : now.toISOString();
    } else if (r.state === "conflict") {
      // The server no longer keeps anything for a check; it stays here and is sent again.
      next.state = "pending";
      next.lastError = r.reason;
      next.settledAt = null;
    } else {
      next.state = "closed";
      next.reason = r.reason;
      next.note = r.note;
      next.settledAt = op.state === "closed" && op.settledAt ? op.settledAt : now.toISOString();
    }
    tx.opPut(next);
    return next;
  });
}

/** The server would not take the operation now and gave a reason; it stays here and is tried again. */
export function noteRefusal(s: OfflineStorage, clientKey: string, message: string): Promise<void> {
  return s.tx(async (tx) => {
    const op = await tx.opGet(clientKey);
    if (op && op.lastError !== message) tx.opPut({ ...op, lastError: message });
  });
}

const settled = (o: OfflineOp) => o.state === "applied" || o.state === "closed";

/**
 * Clears what no longer needs this computer: a record and everything done to
 * it go together, once all of it is settled and old enough. Nothing that still
 * waits — to be sent or for Admin's check — is ever removed here.
 */
export function prune(s: OfflineStorage, now: Date): Promise<number> {
  return s.tx(async (tx) => {
    const all = await tx.opAll();
    const groups = new Map<string, OfflineOp[]>();
    for (const op of all) {
      const key = op.kind === "record" ? op.clientKey : op.recordClientKey ?? `id:${op.recordId}`;
      groups.set(key, [...(groups.get(key) ?? []), op]);
    }
    let removed = 0;
    for (const group of groups.values()) {
      if (!group.every(settled)) continue;
      const keep = group.some((o) => o.state === "closed") ? KEEP_CLOSED_MS : KEEP_APPLIED_MS;
      const newest = Math.max(...group.map((o) => new Date(o.settledAt ?? o.occurredAt).getTime()));
      if (now.getTime() - newest < keep) continue;
      for (const op of group) tx.opDelete(op.clientKey);
      removed += group.length;
    }
    return removed;
  });
}
