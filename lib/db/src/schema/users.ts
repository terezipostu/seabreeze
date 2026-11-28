import {
  pgTable,
  serial,
  text,
  boolean,
  timestamp,
  integer,
  index,
  customType,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { roleEnum, type Role } from "./enums";

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  /**
   * Display name used by the journal, record history and exports. Since v2.6
   * it is derived from `firstName` + `lastName` whenever those are saved;
   * accounts created earlier keep the name they had (never split automatically).
   */
  fullName: text("full_name").notNull(),
  firstName: text("first_name"),
  lastName: text("last_name"),
  /** Job title shown under the name (free text). */
  position: text("position"),
  /** Contact number in E.164 form, e.g. +994501234567. */
  phone: text("phone"),
  /** Set when a profile photo exists (bytes live in `user_photos`); doubles as the cache-busting token. */
  photoUpdatedAt: timestamp("photo_updated_at", { withTimezone: true }),
  role: roleEnum("role").$type<Role>().notNull(),
  /**
   * The WhatsApp bot number (`bot_numbers.id`) behind this account. Required for the three field roles (Layihə Rəhbəri, Sahə Rəisi,
   * Sahə Anbardarı): their panel shows the requests made from exactly this number. Linked by id, never by name; one number, one account.
   */
  botNumberId: integer("bot_number_id").unique(),
  isActive: boolean("is_active").notNull().default(true),
  /**
   * UNUSED since 26.11.2026: the «yalnız baxış» switch was cancelled and nothing reads or writes this column. It stays only so that
   * Publish does not have to drop a column that holds data; a later clean-up may remove it.
   */
  readOnly: boolean("read_only").notNull().default(false),
  /**
   * «Cihaz təsdiqi» (v2.6): when on, this profile signs in only from browsers
   * approved for it (`user_devices`). Never applies to a Super Admin account,
   * whatever the column holds — the technical owner must not be locked out.
   */
  deviceApproval: boolean("device_approval").notNull().default(false),
  /**
   * Interface language the account chose (`az` or `ru`). It follows the account
   * to every device; entered data, exports, receipts and stored texts are never
   * translated by it.
   */
  language: text("language").notNull().default("az"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;

/**
 * Profile photo bytes (small, resized in the browser before upload). Kept out
 * of `users` on purpose: the session lookup reads the whole user row on every
 * request and must not drag the image along.
 */
export const userPhotosTable = pgTable("user_photos", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  mimeType: text("mime_type").notNull(),
  data: bytea("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export type UserPhoto = typeof userPhotosTable.$inferSelect;

export const sessionsTable = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    /**
     * The browser the session was opened in (the value of its signed device
     * cookie). Empty on sessions opened before v2.6; those go on working until
     * device approval is switched on for their profile, which ends them.
     */
    deviceId: text("device_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);
export type Session = typeof sessionsTable.$inferSelect;
