import { pgTable, serial, text, integer, timestamp, jsonb, index, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { recordsTable } from "./records";
import { botRequestsTable, type BotSender } from "./bot";

/**
 * Mərkəzi Anbar (v2.6). A cargo — «yük» — is one row that both the Tərəzi and
 * the Mərkəzi Anbar departments read: the same number, the same invoice pages,
 * the same linked weighbridge records and the same current status. Nothing is
 * copied between the departments.
 *
 * Text discriminators, as in the bot tables: a later kind needs no enum change.
 */
export type CargoDirection = "incoming" | "outgoing";
/** `bot` — opened by an invoice or a finally approved warehouse act; `panel` — opened in Tərəzi when a record was linked. */
export type CargoOrigin = "bot" | "panel";
/** The request status of a cargo that came from the bot. A cargo opened in the panel has none. */
export type CargoStatus = "pending" | "in_review" | "cancelled";
export type CargoHistoryAction =
  | "created"
  | "page_added"
  | "direction_set"
  | "review"
  | "cancel"
  | "record_linked"
  | "record_unlinked";

export const warehouseCargoTable = pgTable("warehouse_cargo", {
  id: serial("id").primaryKey(),
  /** The number both departments show; given once, in order, and never reused. */
  number: integer("number").notNull().unique(),
  /** One finally approved staff exit act opens exactly one outgoing cargo. */
  dispatchRequestId: integer("dispatch_request_id").references((): AnyPgColumn => botRequestsTable.id),
  /** Empty only while a cargo from the bot waits for the manager's choice. */
  direction: text("direction").$type<CargoDirection>(),
  origin: text("origin").$type<CargoOrigin>().notNull(),
  status: text("status").$type<CargoStatus>(),
  /** When the current status was set (a cargo from the bot only). */
  statusAt: timestamp("status_at", { withTimezone: true }),
  /** Who sent the invoice, as registered at that moment (a cargo from the bot only). */
  sender: jsonb("sender").$type<BotSender>(),
  /** Who opened a panel cargo; empty for the bot and for Super Admin. */
  openedByName: text("opened_by_name"),
  /** When the last invoice page arrived; later pages join the cargo only for a while after it. */
  lastPageAt: timestamp("last_page_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("warehouse_cargo_dispatch_request_uq").on(t.dispatchRequestId),
  index("warehouse_cargo_date_number_idx").on(t.createdAt, t.number),
  index("warehouse_cargo_status_date_idx").on(t.status, t.createdAt),
  index("warehouse_cargo_origin_date_idx").on(t.origin, t.createdAt),
]);

/** A weighbridge record belongs to one cargo at most; the record itself is never copied. */
export const warehouseCargoRecordsTable = pgTable("warehouse_cargo_records", {
  id: serial("id").primaryKey(),
  cargoId: integer("cargo_id").notNull().references(() => warehouseCargoTable.id, { onDelete: "cascade" }),
  recordId: integer("record_id").notNull().references(() => recordsTable.id, { onDelete: "cascade" }),
  linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().defaultNow(),
  /** Empty for Super Admin. */
  linkedByName: text("linked_by_name"),
}, (t) => [
  uniqueIndex("warehouse_cargo_records_record_uq").on(t.recordId),
  index("warehouse_cargo_records_cargo_idx").on(t.cargoId),
]);

/** What happened to a cargo, oldest first. Super Admin's actions are not written here. */
export const warehouseCargoHistoryTable = pgTable("warehouse_cargo_history", {
  id: serial("id").primaryKey(),
  cargoId: integer("cargo_id").notNull().references(() => warehouseCargoTable.id, { onDelete: "cascade" }),
  action: text("action").$type<CargoHistoryAction>().notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  /** Empty when the bot did it. */
  actorName: text("actor_name"),
  /** The record a link line is about; kept as a number so the line outlives the record. */
  recordId: integer("record_id"),
  direction: text("direction").$type<CargoDirection>(),
}, (t) => [index("warehouse_cargo_history_cargo_idx").on(t.cargoId, t.id)]);

export type CargoRow = typeof warehouseCargoTable.$inferSelect;
export type CargoRecordRow = typeof warehouseCargoRecordsTable.$inferSelect;
export type CargoHistoryRow = typeof warehouseCargoHistoryTable.$inferSelect;
