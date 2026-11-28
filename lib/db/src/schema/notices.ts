import { pgTable, serial, text, timestamp, integer, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * «Bildirişlər» (v2.6 §10): an announcement of improvement works.
 *
 * Only the three instants are stored. Which stage a notice is in — not yet
 * published, announced, works under way, finished — is worked out from them
 * at the moment of each request, never by a timer: the server may be asleep
 * when a boundary passes. The wording shown to people lives in the panel.
 * Rows are never deleted: the list of earlier notices is kept.
 */
export const maintenanceNoticesTable = pgTable(
  "maintenance_notices",
  {
    id: serial("id").primaryKey(),
    /** When the works begin. */
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    /** When the works are planned to end. */
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** From when everybody sees the notice («dərhal» = the moment it was created). */
    publishAt: timestamp("publish_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Who created / cancelled / finished it; empty for a Super Admin (leaves no trace). */
    createdById: integer("created_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    createdByName: text("created_by_name"),
    /** «Ləğv et»: withdrawn before the works began. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByName: text("cancelled_by_name"),
    /** «İşləri bitir»: the works ended earlier than planned. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedByName: text("ended_by_name"),
  },
  (t) => [index("maintenance_notices_ends_idx").on(t.endsAt)],
);
export type MaintenanceNoticeRow = typeof maintenanceNoticesTable.$inferSelect;
