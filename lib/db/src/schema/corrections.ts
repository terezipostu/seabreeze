import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { correctionStatusEnum } from "./enums";
import { usersTable } from "./users";
import { recordsTable } from "./records";

export const correctionRequestsTable = pgTable(
  "correction_requests",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id")
      .notNull()
      .references(() => recordsTable.id, { onDelete: "cascade" }),
    field: text("field").notNull(),
    beforeValue: text("before_value"),
    afterValue: text("after_value"),
    reason: text("reason").notNull(),
    status: correctionStatusEnum("status").notNull().default("pending"),
    requestedById: integer("requested_by_id")
      .notNull()
      .references(() => usersTable.id),
    reviewedById: integer("reviewed_by_id").references(() => usersTable.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewComment: text("review_comment"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("correction_requests_record_idx").on(t.recordId),
    index("correction_requests_status_idx").on(t.status),
  ],
);
export const insertCorrectionRequestSchema = createInsertSchema(
  correctionRequestsTable,
).omit({ id: true, createdAt: true });
export type InsertCorrectionRequest = z.infer<
  typeof insertCorrectionRequestSchema
>;
export type CorrectionRequestRow = typeof correctionRequestsTable.$inferSelect;
