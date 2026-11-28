import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  doublePrecision,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const DEVICE_STATUSES = ["pending", "approved", "blocked"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

/** How a device came to be approved: the first sign-in after the switch was turned on, or a decision on a request. */
export const DEVICE_APPROVAL_SOURCES = ["first_login", "admin"] as const;
export type DeviceApprovalSource = (typeof DEVICE_APPROVAL_SOURCES)[number];

export const DEVICE_KINDS = ["desktop", "mobile", "tablet"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/**
 * A browser known to a profile that has «Cihaz təsdiqi» switched on (v2.6 §9).
 *
 * One row per profile and browser. `pending` is a sign-in request waiting for
 * a decision, `approved` may open sessions, `blocked` is refused for good
 * (until the block is lifted, which removes the row so the next attempt comes
 * as a new request). A repeated attempt from the same browser never adds a
 * row — it only refreshes what was last seen.
 *
 * Rows exist only while the switch is on: turning it on or off clears the
 * profile's list.
 */
export const userDevicesTable = pgTable(
  "user_devices",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    /**
     * The browser's identity: the value of its signed, script-unreadable
     * cookie. It is a credential — it never leaves the server; screens and the
     * journal show the short code derived from it.
     */
    deviceId: text("device_id").notNull(),
    status: text("status").$type<DeviceStatus>().notNull(),

    // ---- what the last attempt from this browser looked like
    /** Address the request came from, as reported by the hosting proxy. */
    ip: text("ip"),
    /** ISO 3166-1 alpha-2 code looked up from `ip` in the offline database; empty when not found. */
    geoCountry: text("geo_country"),
    geoCity: text("geo_city"),
    userAgent: text("user_agent"),
    deviceKind: text("device_kind").$type<DeviceKind>(),
    deviceModel: text("device_model"),
    osName: text("os_name"),
    osVersion: text("os_version"),
    browserName: text("browser_name"),
    browserVersion: text("browser_version"),

    // ---- coordinates, only when the person chose «Məkanı paylaş»
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    /** Radius of the reported position, metres. */
    accuracyM: doublePrecision("accuracy_m"),
    locationSharedAt: timestamp("location_shared_at", { withTimezone: true }),

    // ---- timeline
    /** The first attempt of this request (for a device bound by the first sign-in: that sign-in). */
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    /** The latest attempt while waiting or blocked. */
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    attemptCount: integer("attempt_count").notNull().default(1),
    /** The latest successful sign-in from this browser. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),

    // ---- decision
    approvedVia: text("approved_via").$type<DeviceApprovalSource>(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Empty for a decision of a Super Admin (leaves no trace) and for a first sign-in. */
    decidedById: integer("decided_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    decidedByName: text("decided_by_name"),
  },
  (t) => [
    uniqueIndex("user_devices_user_device_idx").on(t.userId, t.deviceId),
    index("user_devices_status_idx").on(t.status),
  ],
);
export type UserDeviceRow = typeof userDevicesTable.$inferSelect;
