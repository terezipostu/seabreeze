/**
 * Work done at the weighbridge computer while the server cannot be reached.
 *
 * Every weighbridge record, exit and receipt print made on this computer is
 * first written here as an «operation» — with a key of its own and, for a new
 * record, a receipt number out of the block the server set aside for this
 * browser — and only then sent. The server applies an operation once, however
 * often it arrives, so a lost answer, a reload or two tabs never make a second
 * trip or a second receipt.
 */
import type { RecordExit, RecordInput, TripRecord } from "@workspace/api-client-react";

export type OpKind = "record" | "exit" | "print";

/**
 * - `pending`  — kept on this computer, not confirmed by the server yet
 * - `applied`  — saved on the server
 * - `closed`   — closed without applying by the earlier Admin check stage (no longer made; only old records show it)
 *
 * There is no Admin check any more: an operation the server refuses stays `pending` with the reason in `lastError`
 * and is sent again by itself. Operations stored as `conflict` by an older version are read as `pending`.
 */
export type OpState = "pending" | "applied" | "closed";

export type OpUser = { id: number; fullName: string };

export type OfflineOp = {
  clientKey: string;
  kind: OpKind;
  /** Order of creation on this computer; operations are sent in this order. */
  seq: number;
  /** Who did it. Only this user's session sends it. */
  userId: number;
  userName: string;
  /** When it was done at the post (ISO). */
  occurredAt: string;
  state: OpState;

  /** kind=record — the receipt number taken from this browser's block. */
  receiptNo?: string;
  record?: RecordInput;

  /** kind=exit/print — the saved record it is about… */
  recordId?: number;
  /** …or the record made on this computer that has no id yet. */
  recordClientKey?: string;
  exit?: RecordExit;
  /** kind=exit/print of a saved record — the record as it was on screen, so the receipt can be shown without the server. */
  about?: TripRecord;

  /** The record on the server once the operation is applied. */
  serverRecordId?: number | null;
  /** Why it waits for a check, in the server's words. */
  reason?: string | null;
  /** Admin's note when it was closed. */
  note?: string | null;
  /** Why the last attempt to send was refused without the operation being taken (e.g. no permission any more). */
  lastError?: string | null;
  /** When it became applied or closed (ISO) — such operations are cleared after a while. */
  settledAt?: string | null;
};

/** One transaction over the two stores. Only its own reads may be awaited inside. */
export interface StoreTx {
  kvGet<T>(key: string): Promise<T | undefined>;
  kvSet(key: string, value: unknown): void;
  kvDelete(key: string): void;
  opGet(clientKey: string): Promise<OfflineOp | undefined>;
  opAll(): Promise<OfflineOp[]>;
  opPut(op: OfflineOp): void;
  opDelete(clientKey: string): void;
}

export interface OfflineStorage {
  /** Runs `fn` as one read-write transaction: everything it wrote is kept together, or nothing is. */
  tx<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T>;
}
