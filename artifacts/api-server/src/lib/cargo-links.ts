import { and, eq, exists, getTableColumns, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import {
  db,
  activityLogTable,
  botRequestsTable,
  recordsTable,
  warehouseCargoTable,
  warehouseCargoRecordsTable,
  warehouseCargoHistoryTable,
  type CargoDirection,
  type CargoHistoryAction,
  type CargoRow,
  type CargoStatus,
  type User,
} from "@workspace/db";
import { selectedRows } from "./summary-query";
import { HttpError } from "./http-error";
import { logActivity } from "./activity";
import { dispatchRegistrationProblem } from "./cargo-registration";
import { approvedWarehouseActScope } from "./warehouse-acts";
import { actPlate } from "./warehouse-dispatch";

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
async function lockedNumberQuery(tx: Tx, priorLock?: SQL) {
  // Acquire the lock in a separate statement. The following read must see
  // any cargo committed while waiting for the lock.
  // When both locks are needed, PostgreSQL must acquire the invoice lock
  // first. The volatile subquery cannot be flattened into the outer SELECT.
  await tx.execute(priorLock
    ? sql`select pg_advisory_xact_lock(760033) from (select ${priorLock}) as invoice_lock`
    : sql`select pg_advisory_xact_lock(760033)`);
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

function linkWrites(recordId: number | SQL<number>, cargoId: number | SQL<number>, actor: User,
  at: Date | undefined, opened?: CargoDirection) {
  const writes = [];
  if (actor.role !== "super_admin") {
    const common = { cargoId, actorName: actor.fullName, ...(at ? { at } : {}) };
    writes.push(db.$with("link_history").as(db.insert(warehouseCargoHistoryTable).values([
      ...(opened ? [{ ...common, action: "created" as const, direction: opened }] : []),
      { ...common, action: "record_linked", recordId },
    ]).returning({ id: warehouseCargoHistoryTable.id })));
  }
  writes.push(db.$with("cargo_link").as(db.insert(warehouseCargoRecordsTable).values({
    cargoId, recordId, linkedByName: actor.role === "super_admin" ? null : actor.fullName,
    ...(at ? { linkedAt: at } : {}),
  }).returning({ id: warehouseCargoRecordsTable.id })));
  return writes;
}

/** Hold the same numbering lock as imports and the bot. The caller executes
 * the cargo, link and journal CTEs in the next statement of this transaction. */
export async function newCargoWrites(tx: Tx, recordId: number | SQL<number>, direction: CargoDirection, actor: User, at?: Date,
  registration?: { priorLock?: SQL; journal: boolean }) {
  return numberedCargoWrites(await lockedNumberQuery(tx, registration?.priorLock),
    recordId, direction, actor, at, registration?.journal);
}

/** The number comes from either the previous lock statement or the private
 * reservation function in this very statement. Keep all writes identical. */
export function numberedCargoWrites(numberQuery: SQL<number>, recordId: number | SQL<number>,
  direction: CargoDirection, actor: User, at?: Date, journal = false) {
  const opened = db.$with("opened_cargo").as(db.insert(warehouseCargoTable).values({
    number: numberQuery, direction, origin: "panel",
    openedByName: actor.role === "super_admin" ? null : actor.fullName,
    ...(at ? { createdAt: at } : {}),
  }).returning());
  const cargoId = sql<number>`(select id from opened_cargo)`;
  const rows = selectedRows(getTableColumns(warehouseCargoTable), db.select().from(opened));
  const writes = [];
  writes.push(opened, ...linkWrites(recordId, cargoId, actor, at, direction));
  if (journal && actor.role !== "super_admin") {
    const number = sql`(select number from opened_cargo)`;
    writes.push(db.$with("cargo_journal").as(db.insert(activityLogTable).values({
      actorId: actor.id, actorName: actor.fullName, actorRole: actor.role,
      action: "cargo.link", entityType: "cargo", entityId: cargoId, recordId,
      summary: sql`'Qeyd №' || ${recordId}::text || ' yükə bağlandı: Yük №' || ${number}::text || ' (yeni açıldı)'`,
      details: sql`jsonb_build_object('cargoNumber', ${number}, 'opened', true)`,
    }).returning({ id: activityLogTable.id })));
  }
  return {
    writes,
    result: rows.expression.mapWith((value): CargoLinkOutcome =>
      ({ linked: true, cargo: rows.decode(value)[0]!, opened: true })),
    opened,
  };
}

/** Run after taking the cargo lock, in a fresh statement. Two operators can
 * submit concurrently, but only one active record may consume the act. */
async function dispatchLinkProblem(tx: Tx, cargoId: number, requestId: number, recordId: number) {
  const other = tx.select({ id: recordsTable.id }).from(warehouseCargoRecordsTable)
    .innerJoin(recordsTable, eq(recordsTable.id, warehouseCargoRecordsTable.recordId))
    .where(and(eq(warehouseCargoRecordsTable.cargoId, cargoId), ne(recordsTable.id, recordId),
      ne(recordsTable.status, "cancelled")));
  const [match] = await tx.select({
    direction: recordsTable.direction, plateNumber: recordsTable.plateNumber,
    actPlate,
    occupied: exists(other).mapWith(Boolean),
  }).from(recordsTable).innerJoin(botRequestsTable, eq(botRequestsTable.id, requestId))
    .where(and(eq(recordsTable.id, recordId), ne(recordsTable.status, "cancelled"), approvedWarehouseActScope()));
  return dispatchRegistrationProblem(match);
}

/** A cancelled record keeps its link for history. Revalidate on restore in
 * case a replacement was registered, and on edits to the direction/plate. */
export async function checkLinkedDispatch(tx: Tx, recordId: number) {
  const [cargo] = await tx.select({
    id: warehouseCargoTable.id, requestId: warehouseCargoTable.dispatchRequestId,
  }).from(warehouseCargoRecordsTable)
    .innerJoin(warehouseCargoTable, eq(warehouseCargoTable.id, warehouseCargoRecordsTable.cargoId))
    .where(and(eq(warehouseCargoRecordsTable.recordId, recordId), isNotNull(warehouseCargoTable.dispatchRequestId)))
    .for("update", { of: warehouseCargoTable });
  if (cargo?.requestId == null) return;
  const problem = await dispatchLinkProblem(tx, cargo.id, cargo.requestId, recordId);
  if (problem) throw new HttpError(409, problem);
}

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
  if ("direction" in choice) {
    const batch = await newCargoWrites(tx, recordId, choice.direction, actor, options.at);
    const [row] = await tx.with(...batch.writes).select({ cargo: batch.result }).from(batch.opened);
    return row!.cargo;
  }
  const [found] = await tx
    .select()
    .from(warehouseCargoTable)
    .where(eq(warehouseCargoTable.id, choice.cargoId))
    .for("update");
  let refusal = !found
    ? { status: 404, reason: CARGO_NOT_FOUND }
    : found.status === "cancelled"
      ? { status: 409, reason: `${cargoName(found)} ləğv edilmiş müraciətdir — ona qeyd bağlanmır` }
      : null;
  if (!refusal && found?.dispatchRequestId != null) {
    const reason = await dispatchLinkProblem(tx, found.id, found.dispatchRequestId, recordId);
    if (reason) refusal = { status: 409, reason };
  }
  if (refusal) {
    if (options.lenient) return { linked: false, reason: refusal.reason };
    throw new HttpError(refusal.status, refusal.reason);
  }
  await tx.with(...linkWrites(recordId, found!.id, actor, options.at))
    .select({ id: warehouseCargoTable.id }).from(warehouseCargoTable).where(eq(warehouseCargoTable.id, found!.id));
  return { linked: true, cargo: found!, opened: false };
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
