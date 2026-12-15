import { eq, sql } from "drizzle-orm";
import {
  db,
  warehouseCargoTable,
  warehouseCargoRecordsTable,
  warehouseCargoHistoryTable,
  type CargoDirection,
  type CargoHistoryAction,
  type CargoRow,
  type CargoStatus,
  type User,
} from "@workspace/db";
import { HttpError } from "./http-error";
import { logActivity } from "./activity";

/**
 * Mərkəzi Anbar (v2.6) — the link between a Tərəzi record and a cargo.
 *
 * Kept apart from the cargo lists on purpose: record creation links inside
 * its own transaction, so this file may not depend on the records module.
 *
 * A record belongs to one cargo at most. A link is only ever a row that
 * points at the record — the record is not copied, so linking changes no
 * trip count and no tonnage anywhere.
 */

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const CARGO_DIRECTION_LABELS: Record<CargoDirection, string> = {
  incoming: "Anbara gələn yük",
  outgoing: "Anbardan gedən yük",
};

export const CARGO_STATUS_LABELS: Record<CargoStatus, string> = {
  pending: "Gözləmədə olan müraciət",
  in_review: "Təsdiqdə olan müraciət",
  cancelled: "Ləğv edilmiş müraciət",
};

/** What stands in the status column for a cargo that has no request status. */
export const CARGO_PANEL_LABEL = "Paneldə açılan yük";
export const CARGO_NO_DIRECTION_LABEL = "İstiqamət seçilməyib";

export const CARGO_NOT_FOUND = "Yük tapılmadı";

export function cargoName(cargo: Pick<CargoRow, "number">): string {
  return `Yük №${cargo.number}`;
}

/** The cargo a record is to be linked to: one that exists, or a new one opened in the panel with this direction. */
export type CargoChoice = { cargoId: number } | { direction: CargoDirection };

/** Reads the choice as the API carries it; exactly one of the two must be given. */
export function readCargoChoice(
  input: { cargoId?: number | null; direction?: CargoDirection | null } | null | undefined,
): CargoChoice | null {
  if (!input) return null;
  const hasId = input.cargoId !== null && input.cargoId !== undefined;
  const hasDirection = input.direction !== null && input.direction !== undefined;
  if (hasId === hasDirection) throw new HttpError(400, "Mövcud yükü və ya yeni yükün istiqamətini seçin");
  return hasId ? { cargoId: input.cargoId! } : { direction: input.direction! };
}

/**
 * The next cargo number. One sequence for every cargo, whichever way it was
 * opened; taken inside the transaction that stores the cargo, one at a time,
 * so a cargo that is not stored uses no number.
 */
async function lockedNumberQuery(tx: Tx) {
  // Acquire the lock in a separate statement. The following read must see
  // any cargo committed while waiting for the lock.
  await tx.execute(sql`select pg_advisory_xact_lock(760033)`);
  return sql<number>`(select coalesce(max(${warehouseCargoTable.number}), 0)::int + 1 from ${warehouseCargoTable})`;
}

export async function nextCargoNumber(tx: Tx): Promise<number> {
  const number = await lockedNumberQuery(tx);
  const { rows: [next] } = await tx.execute<{ number: number }>(sql`select ${number} as number`);
  return next!.number;
}

/**
 * One line of a cargo's history. `actor` is null when the bot did it; Super
 * Admin's actions are not written (that role leaves no trace).
 */
export async function addCargoHistory(
  tx: Tx,
  cargoId: number,
  action: CargoHistoryAction,
  actor: Pick<User, "role" | "fullName"> | null,
  extra: { at?: Date; recordId?: number; direction?: CargoDirection } = {},
): Promise<void> {
  if (actor?.role === "super_admin") return;
  await tx.insert(warehouseCargoHistoryTable).values({
    cargoId,
    action,
    actorName: actor?.fullName ?? null,
    recordId: extra.recordId ?? null,
    direction: extra.direction ?? null,
    ...(extra.at ? { at: extra.at } : {}),
  });
}

export type CargoLinkOutcome =
  /** `opened` — the cargo was opened in the panel by this very link. */
  | { linked: true; cargo: CargoRow; opened: boolean }
  /** Only with `lenient`: the cargo could not take the record, and the record goes on without it. */
  | { linked: false; reason: string };

/**
 * Links a record to a cargo inside the caller's transaction.
 *
 * The cargo row is locked first, so a «Ləğv et» pressed at the same moment
 * either comes before the link (and the link is refused) or after it.
 *
 * `lenient` is for a weighing delivered after the fact (it was made at the
 * post without connection): a cargo that is gone or cancelled by then must not
 * hold the weighing back, so the outcome says why and nothing is thrown.
 */
export async function linkRecordInTx(
  tx: Tx,
  recordId: number,
  choice: CargoChoice,
  actor: User,
  options: { lenient?: boolean; at?: Date } = {},
): Promise<CargoLinkOutcome> {
  let cargo: CargoRow;
  let opened = false;
  if ("cargoId" in choice) {
    const [found] = await tx
      .select()
      .from(warehouseCargoTable)
      .where(eq(warehouseCargoTable.id, choice.cargoId))
      .for("update");
    const refusal = !found
      ? { status: 404, reason: CARGO_NOT_FOUND }
      : found.status === "cancelled"
        ? { status: 409, reason: `${cargoName(found)} ləğv edilmiş müraciətdir — ona qeyd bağlanmır` }
        : null;
    if (refusal) {
      if (options.lenient) return { linked: false, reason: refusal.reason };
      throw new HttpError(refusal.status, refusal.reason);
    }
    cargo = found!;
  } else {
    const [created] = await tx
      .insert(warehouseCargoTable)
      .values({
        number: await lockedNumberQuery(tx),
        direction: choice.direction,
        origin: "panel",
        openedByName: actor.role === "super_admin" ? null : actor.fullName,
        ...(options.at ? { createdAt: options.at } : {}),
      })
      .returning();
    cargo = created!;
    opened = true;
  }
  const writes = [];
  if (actor.role !== "super_admin") {
    const common = { cargoId: cargo.id, actorName: actor.fullName, ...(options.at ? { at: options.at } : {}) };
    const events: (typeof warehouseCargoHistoryTable.$inferInsert)[] = [];
    if (opened) events.push({ ...common, action: "created", direction: cargo.direction });
    events.push({ ...common, action: "record_linked", recordId });
    writes.push(tx.$with("link_history").as(tx.insert(warehouseCargoHistoryTable)
      .values(events).returning({ id: warehouseCargoHistoryTable.id })));
  }
  await tx.with(...writes).insert(warehouseCargoRecordsTable).values({
    cargoId: cargo.id,
    recordId,
    linkedByName: actor.role === "super_admin" ? null : actor.fullName,
    ...(options.at ? { linkedAt: options.at } : {}),
  });
  return { linked: true, cargo, opened };
}

/** The journal line of a link made (or, for a late weighing, not made). Super Admin's is not written. */
export async function logCargoLink(actor: User, recordId: number, outcome: CargoLinkOutcome): Promise<void> {
  if (outcome.linked) {
    await logActivity(actor, {
      action: "cargo.link",
      entityType: "cargo",
      entityId: outcome.cargo.id,
      recordId,
      summary: `Qeyd №${recordId} yükə bağlandı: ${cargoName(outcome.cargo)}${outcome.opened ? " (yeni açıldı)" : ""}`,
      details: { cargoNumber: outcome.cargo.number, opened: outcome.opened },
    });
    return;
  }
  await logActivity(actor, {
    action: "cargo.link_skipped",
    entityType: "record",
    entityId: recordId,
    recordId,
    summary: `Qeyd №${recordId} yükə bağlanmadı: ${outcome.reason}`,
    details: {},
  });
}
