import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  botRequestsTable as b, db, warehouseCargoTable as c,
  type BotRequestRow, type BotDocument,
} from "@workspace/db";
import type { Tx } from "./cargo-links";
import { normalizePlate } from "./text";
import { approvedWarehouseActScope, warehouseNumbering } from "./warehouse-acts";

/** The approval transaction opens the load, never a weighbridge record.
 * The same statement repairs missing historical links at startup. Numbering
 * shares the panel/import lock and uses a fresh snapshot after acquiring it. */
export async function openDispatches(tx: Tx, decision?: BotRequestRow) {
  if (decision && (decision.kind !== "exit" || decision.status !== "approved" ||
    decision.approvalStage !== "final" || !["leadership_act", "release_act"].includes(decision.requestType))) return;
  await tx.execute(sql`select pg_advisory_xact_lock(760033)`);
  const eligible = and(approvedWarehouseActScope(), decision ? eq(b.id, decision.id) : undefined);
  await tx.execute(sql`
    with opened as (
      insert into warehouse_cargo (number, origin, direction, dispatch_request_id, created_at, status_at, sender)
      select (select coalesce(max(number), 0) from warehouse_cargo)
               + row_number() over (order by coalesce(decided_at, created_at), id),
             'bot', 'outgoing', id, coalesce(decided_at, created_at), coalesce(decided_at, created_at), sender
      from bot_requests
      where ${eligible}
        and not exists (select 1 from warehouse_cargo wc where wc.dispatch_request_id = bot_requests.id)
      on conflict (dispatch_request_id) do nothing
      returning id, created_at
    )
    insert into warehouse_cargo_history (cargo_id, action, at, direction)
    select id, 'created', created_at, 'outgoing' from opened
  `);
}

// Use a single active link across roles. Operator record visibility must not
// make an already dispatched load appear available for a second departure.
export const hasDeparture = sql<boolean>`exists (
  select 1 from warehouse_cargo_records l join records r on r.id = l.record_id
  where l.cargo_id = warehouse_cargo.id and r.status <> 'cancelled' and r.direction = 'out'
)`;

export function waitingDispatchId() {
  return sql<number | null>`(select warehouse_cargo.id from warehouse_cargo
    where dispatch_request_id = bot_requests.id and not ${hasDeparture})`;
}

export const actPlate = sql<string | null>`coalesce(nullif(btrim(${b.document}->>'plate'), ''), nullif(btrim(${b.plate}), ''))`;
export const actItems = sql<BotDocument["items"] | null>`${b.document}->'items'`;

function productNames(items: BotDocument["items"] | null) {
  return Array.isArray(items) ? [...new Set(items.map(x => x.name?.trim()).filter(Boolean))] : [];
}

export function dispatchInfo(requestNumber: number, plateNumber: string | null, items: BotDocument["items"] | null, departed: boolean) {
  return { requestNumber, plateNumber, products: productNames(items), status: departed ? "departed" as const : "waiting" as const };
}

// Leadership's warehouse list has one merged, renumbered register for
// both kinds of act. Reuse its numbers on the overview and cargo card.
export function dispatchNumbers(merged: boolean | SQL) {
  const numbering = warehouseNumbering();
  return {
    numbering,
    on: and(eq(numbering.requestId, b.id), typeof merged === "boolean" ? (merged ? undefined : sql`false`) : merged),
    number: sql<number>`coalesce(${numbering.viewNumber}, ${b.number})`,
  };
}

export async function dispatchesFor(ids: number[], merged = false) {
  const result = new Map<number, ReturnType<typeof dispatchInfo>>();
  if (!ids.length) return result;
  const series = dispatchNumbers(merged);
  const rows = await db.select({
    cargoId: c.id, requestNumber: series.number, plate: actPlate, items: actItems, departed: hasDeparture,
  }).from(c).innerJoin(b, eq(b.id, c.dispatchRequestId)).leftJoin(series.numbering, series.on).where(inArray(c.id, ids));
  for (const r of rows) result.set(r.cargoId, dispatchInfo(r.requestNumber, r.plate, r.items, r.departed));
  return result;
}

/** Direct entry by cargo ID, or choices for one plate. Matching a plate
 * never authorizes a link by itself, even if only one option is returned. */
export async function waitingDispatches(input: { cargoId: number } | { plate: string }) {
  const match = "cargoId" in input ? eq(c.id, input.cargoId)
    : sql`replace(regexp_replace(upper(${actPlate}), '[^A-Z0-9ƏÖÜĞİŞÇ]', '', 'g'), 'İ', 'I') = ${normalizePlate(input.plate)}`;
  const rows = await db.select({ cargoId: c.id, requestNumber: b.number, documentNumber: b.documentNumber,
    plateNumber: actPlate, items: actItems }).from(c).innerJoin(b, eq(b.id, c.dispatchRequestId))
    .where(and(match, approvedWarehouseActScope(), sql`not ${hasDeparture}`))
    .orderBy(desc(c.createdAt), desc(c.id)).limit(50);
  return rows.map(({ items, ...row }) => ({
    ...row, products: productNames(items),
  }));
}
