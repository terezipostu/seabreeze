/**
 * Sending what is kept on this computer.
 *
 * Two ways, one rule each:
 *
 * - `sendNow` — the operator has just pressed «Yadda saxla» and nothing else is
 *   waiting. The server is asked to answer a broken rule with the error
 *   (`reject`): the operation is removed again and the form shows what is
 *   wrong, exactly as it did before there was an offline mode. No answer at
 *   all means the operation simply stays kept.
 * - `syncPass` — everything that waits, oldest first. The operator is no
 *   longer at the form, so a broken rule must not be lost: the server keeps
 *   such an operation as «yoxlama gözləyir» for Admin (`store`).
 *
 * An operation is never dropped because of a missing answer, and it is never
 * delivered in anybody's name but the user's who made it: every operation goes
 * out with that user's id, and the server refuses it when the session belongs
 * to somebody else (`account`). That can happen without anybody doing anything
 * wrong — the tabs of one browser share the session, so while this tab still
 * shows one operator, another tab may have signed the next one in.
 */
import type { OfflineOperation, OfflineOperationResult, RecordDetail } from "@workspace/api-client-react";
import { dropRefused, listOps, noteRefusal, recordResult } from "./queue";
import type { OfflineOp, OfflineStorage } from "./types";

export type SendOutcome =
  | { kind: "result"; result: OfflineOperationResult & { detail?: RecordDetail } }
  /** No answer: no internet, the server is down, or it took too long. */
  | { kind: "network" }
  /** The session is over: the user has to sign in again. */
  | { kind: "auth" }
  /** The session belongs to another account than the one that made the operation; nothing was taken. */
  | { kind: "account" }
  /** The server answered with an error of its own. */
  | { kind: "refused"; status: number; message: string; data?: unknown };

export type Sender = (wire: OfflineOperation) => Promise<SendOutcome>;

export type SyncDeps = {
  deviceKey: string;
  send: Sender;
  now: () => Date;
  /** Asked before every operation of a pass: true — this tab no longer knows who is signed in, so nothing more is sent. */
  halted?: () => boolean;
  /** A queued entry was accepted. Immediate saves are acknowledged by the form. */
  appliedEntry?: (entry: OfflineOp, recordId: number) => void;
};

export function toWire(op: OfflineOp, deviceKey: string, onConflict: "reject" | "store"): OfflineOperation {
  const base = { clientKey: op.clientKey, deviceKey, userId: op.userId, kind: op.kind, occurredAt: op.occurredAt, onConflict } as const;
  if (op.kind === "record") return { ...base, receiptNo: op.receiptNo, record: op.record };
  const target = op.recordId != null ? { recordId: op.recordId } : { recordClientKey: op.recordClientKey };
  return op.kind === "exit" ? { ...base, ...target, exit: op.exit } : { ...base, ...target };
}

/** An error that says «not now» rather than «no»: the operation is tried again later. */
const transient = (status: number) => status >= 500 || status === 408 || status === 425 || status === 429;

/**
 * Whether an operation may be sent on its own right away. Order matters (an
 * exit after its record), so nothing this user made earlier may still be
 * waiting; and an operation about a record made on this computer goes alone
 * only when that record is already saved on the server.
 */
export function canSendNow(ops: readonly OfflineOp[], op: OfflineOp): boolean {
  if (ops.some((o) => o.userId === op.userId && o.state === "pending" && o.seq < op.seq)) return false;
  if (op.recordClientKey) return ops.find((o) => o.clientKey === op.recordClientKey)?.state === "applied";
  return true;
}

export type NowResult =
  | { outcome: "applied" | "closed"; op: OfflineOp; detail?: RecordDetail }
  /** Stays on this computer; `why` says what was in the way. */
  | { outcome: "kept"; why: "offline" | "auth" | "account" | "server" }
  /** The server refused it and nothing was stored anywhere. */
  | { outcome: "rejected"; status: number; message: string; data?: unknown };

export async function sendNow(s: OfflineStorage, d: SyncDeps, op: OfflineOp): Promise<NowResult> {
  const out = await d.send(toWire(op, d.deviceKey, "reject"));
  if (out.kind === "network") return { outcome: "kept", why: "offline" };
  if (out.kind === "auth") return { outcome: "kept", why: "auth" };
  // Refused because of who is signed in, not because of what it says: it waits for its own user.
  if (out.kind === "account") return { outcome: "kept", why: "account" };
  if (out.kind === "refused") {
    if (transient(out.status)) return { outcome: "kept", why: "server" };
    await dropRefused(s, op.clientKey);
    return { outcome: "rejected", status: out.status, message: out.message, data: out.data };
  }
  const next = await recordResult(s, op.clientKey, out.result, d.now());
  return next?.state === "pending" ? { outcome: "kept", why: "server" } : { outcome: next?.state === "closed" ? "closed" : "applied", op: next ?? op, ...(out.result.detail && { detail: out.result.detail }) };
}

export type PassResult = {
  /** Operations the server answered for in this pass. */
  answered: number;
  /** What ended the pass early; `null` when everything that could be sent was sent. */
  stopped: "offline" | "auth" | "account" | "server" | null;
};

/**
 * One pass over the operations of `userId`, in the order they were made.
 * What the server refuses stays here with its reason and is tried again on the
 * next pass; the rest of the queue goes on.
 */
export async function syncPass(s: OfflineStorage, d: SyncDeps & { userId: number }): Promise<PassResult> {
  const all = await listOps(s);
  const stateOf = new Map(all.map((o) => [o.clientKey, o.state]));
  let answered = 0;
  for (const op of all) {
    if (op.userId !== d.userId) continue;
    if (op.state !== "pending") continue;
    // What depends on a record that has not reached the server yet waits with it
    // (the record was refused for now, or belongs to a user who is not signed in).
    if (op.recordClientKey && stateOf.get(op.recordClientKey) === "pending") continue;
    if (d.halted?.()) return { answered, stopped: "account" };
    const out = await d.send(toWire(op, d.deviceKey, "store"));
    if (out.kind === "network") return { answered, stopped: "offline" };
    if (out.kind === "auth") return { answered, stopped: "auth" };
    if (out.kind === "account") return { answered, stopped: "account" };
    if (out.kind === "refused") {
      if (transient(out.status)) return { answered, stopped: "server" };
      await noteRefusal(s, op.clientKey, out.message);
      continue;
    }
    const next = await recordResult(s, op.clientKey, out.result, d.now());
    if (next) stateOf.set(op.clientKey, next.state);
    if (next?.kind === "record" && next.state === "applied" && next.serverRecordId != null && !d.halted?.()) {
      d.appliedEntry?.(next, next.serverRecordId);
    }
    answered++;
  }
  return { answered, stopped: null };
}
