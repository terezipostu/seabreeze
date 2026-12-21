import type { OfflineStorage, StoreTx } from "./types";

/**
 * Drafts are never operations. The sender reads only the ops store.
 * A new form gets its own key, so an operator can immediately start the
 * next truck without overwriting a slow or rejected submission.
 */
export type DraftSlot = { id: string; owner: string; userId: number };
export type LocalDraft<T> = DraftSlot & { revision: number; changedAt: number; data: T };

const shelf = (userId: number) => "scale-drafts:v1:" + userId;
const load = async <T>(tx: StoreTx, userId: number) =>
  (await tx.kvGet<LocalDraft<T>[]>(shelf(userId))) ?? [];

export function makeKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newSlot(userId: number): DraftSlot {
  return { id: makeKey(), owner: makeKey(), userId };
}

export function writeDraft<T>(db: OfflineStorage, slot: DraftSlot, data: T) {
  return db.tx(async tx => {
    const rows = await load<T>(tx, slot.userId);
    const existing = rows.find(row => row.id === slot.id);
    if ((existing && existing.owner !== slot.owner) || await tx.opGet(slot.id)) return false;
    const item: LocalDraft<T> = { ...slot, data, revision: (existing?.revision ?? 0) + 1, changedAt: Date.now() };
    tx.kvSet(shelf(slot.userId), [item, ...rows.filter(row => row.id !== slot.id)]);
    return true;
  });
}

export function listDrafts<T>(db: OfflineStorage, userId: number) {
  return db.tx(async tx => {
    const rows = await load<T>(tx, userId);
    const available: LocalDraft<T>[] = [];
    for (const row of rows) {
      // A hard reboot between the queue write and a network response must
      // never let the operator submit a queued truck a second time.
      if (row.userId === userId && !await tx.opGet(row.id)) available.push(row);
    }
    return available;
  });
}

/** Check the version visible when the user chose "restore" or "delete". */
export function claimDraft<T>(db: OfflineStorage, visible: LocalDraft<T>, owner: string | null) {
  return db.tx(async tx => {
    const rows = await load<T>(tx, visible.userId);
    const current = rows.find(row => row.id === visible.id);
    if (!current || current.owner !== visible.owner || current.revision !== visible.revision || await tx.opGet(visible.id)) return false;
    if (owner) current.owner = owner;
    tx.kvSet(shelf(visible.userId), owner ? rows : rows.filter(row => row !== current));
    return true;
  });
}

export async function removeDraft(tx: StoreTx, userId: number, id: string, owner?: string) {
  const rows = await load(tx, userId);
  const rest = rows.filter(row => row.id !== id || (owner && row.owner !== owner));
  if (rest.length !== rows.length) tx.kvSet(shelf(userId), rest);
}

export class DraftChanged extends Error {}

/** Called in the same transaction as assigning a receipt number. */
export async function checkSlot(tx: StoreTx, userId: number, slot: DraftSlot) {
  const row = (await load(tx, userId)).find(item => item.id === slot.id);
  if (slot.userId !== userId || (row && row.owner !== slot.owner) || await tx.opGet(slot.id)) throw new DraftChanged();
}
