import { pgTable, serial, text, uniqueIndex } from "drizzle-orm/pg-core";

/** Suggestions only: importing a plate does not create a fleet card or trip. */
export const registrationTemplatesTable = pgTable("registration_templates", {
  id: serial("id").primaryKey(),
  kind: text("kind").notNull(),
  matchKey: text("match_key").notNull(),
  value: text("value").notNull(),
}, t => [uniqueIndex("registration_templates_kind_key_uq").on(t.kind, t.matchKey)]);
