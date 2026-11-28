import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { recordsTable } from "./records";

/**
 * Receipt numbers set aside for one browser of the weighbridge post, so a
 * receipt can be numbered while there is no connection. A block is cut from
 * the same sequence the server numbers from (`settings.receipt_counter`), so
 * no number is ever given twice. Rows are only ever added.
 */
export const receiptRangesTable = pgTable(
  "receipt_ranges",
  {
    id: serial("id").primaryKey(),
    /** Made by the browser once and kept in its local store. */
    deviceKey: text("device_key").notNull(),
    fromNo: integer("from_no").notNull(),
    toNo: integer("to_no").notNull(),
    /** The key the browser gave the request; asking again with it answers this block instead of a new one. */
    requestKey: text("request_key"),
    issuedToId: integer("issued_to_id").references(() => usersTable.id),
    issuedToName: text("issued_to_name"),
    /**
     * Numbers of this browser that were taken by records (or by operations
     * waiting for a check) the one-time reset removed. They stay counted as
     * used: the browser has spent them and must not be refused a new block.
     */
    usedBeforeReset: integer("used_before_reset").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("receipt_ranges_device_idx").on(t.deviceKey),
    uniqueIndex("receipt_ranges_request_idx").on(t.deviceKey, t.requestKey),
  ],
);
export type ReceiptRangeRow = typeof receiptRangesTable.$inferSelect;

export const SYNC_OP_KINDS = ["record", "exit", "print"] as const;
export type SyncOpKind = (typeof SYNC_OP_KINDS)[number];

export const SYNC_CONFLICT_STATUSES = ["pending_check", "accepted", "closed"] as const;
export type SyncConflictStatus = (typeof SYNC_CONFLICT_STATUSES)[number];

/**
 * Something done at the post without connection that the server could not
 * apply when it arrived. It is kept exactly as it was sent until Admin
 * decides: nothing is dropped and nothing already saved is overwritten.
 */
export const syncConflictsTable = pgTable(
  "sync_conflicts",
  {
    id: serial("id").primaryKey(),
    /** The key the browser gave the operation; sending it again finds this row. */
    clientKey: text("client_key").notNull(),
    kind: text("kind").$type<SyncOpKind>().notNull(),
    status: text("status").$type<SyncConflictStatus>().notNull().default("pending_check"),
    deviceKey: text("device_key").notNull(),
    userId: integer("user_id").references(() => usersTable.id),
    userName: text("user_name").notNull(),
    /** The saved record the operation is about, or the record made when it was accepted. */
    recordId: integer("record_id").references(() => recordsTable.id, { onDelete: "set null" }),
    /** For an exit or a print of a record that was itself made without connection: that record's key. */
    recordClientKey: text("record_client_key"),
    receiptNo: text("receipt_no"),
    plateNumber: text("plate_number"),
    /** When it was done at the post. */
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    /** Why it could not be applied — the server's own message. */
    reason: text("reason").notNull(),
    /** The operation as the browser sent it. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedById: integer("resolved_by_id").references(() => usersTable.id),
    resolvedByName: text("resolved_by_name"),
    resolutionNote: text("resolution_note"),
  },
  (t) => [
    uniqueIndex("sync_conflicts_client_key_uq").on(t.clientKey),
    index("sync_conflicts_status_idx").on(t.status),
    index("sync_conflicts_parent_idx").on(t.recordClientKey),
    index("sync_conflicts_record_idx").on(t.recordId),
  ],
);
export type SyncConflictRow = typeof syncConflictsTable.$inferSelect;
