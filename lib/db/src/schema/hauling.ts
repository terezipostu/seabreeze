import {
  pgTable,
  pgEnum,
  serial,
  text,
  boolean,
  integer,
  numeric,
  timestamp,
  date,
  jsonb,
  index,
} from "drizzle-orm/pg-core";

/**
 * Daşınma (hauling) department — a read-only mirror of the unloading data of
 * the external source (ADS API v1: receipts, shifts and five catalogs). Every
 * row is identified by the source id (`extId`, numbers and numeric strings
 * brought to one text form) so a repeated read updates instead of duplicating.
 * Reports are computed from these tables only, never from the source directly.
 *
 * Schema changes here are additive: columns the current contract no longer
 * fills (and the whole `hauling_cards` table) stay in the database and are
 * marked «retired» below.
 */

export const HAULING_SYNC_STATUSES = ["never", "running", "ok", "error"] as const;
export type HaulingSyncStatus = (typeof HAULING_SYNC_STATUSES)[number];
export const haulingSyncStatusEnum = pgEnum("hauling_sync_status", HAULING_SYNC_STATUSES);

/** «manual» is retired (no manual start any more); «open» — somebody opened the department. */
export const HAULING_SYNC_TRIGGERS = ["manual", "interval", "open"] as const;
export type HaulingSyncTrigger = (typeof HAULING_SYNC_TRIGGERS)[number];
export const haulingSyncTriggerEnum = pgEnum("hauling_sync_trigger", HAULING_SYNC_TRIGGERS);

export const HAULING_SHIFT_STATUSES = ["open", "closed"] as const;
export type HaulingShiftStatus = (typeof HAULING_SHIFT_STATUSES)[number];
export const haulingShiftStatusEnum = pgEnum("hauling_shift_status", HAULING_SHIFT_STATUSES);

const synced = {
  /** Last read that contained the row. Server-side bookkeeping — never shown on a screen or in an export. */
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * Set when a complete read of the resource no longer lists the row, cleared
   * when the row shows up again. Such rows are kept and marked, never deleted.
   */
  missingSince: timestamp("missing_since", { withTimezone: true }),
};

/**
 * Catalog status as the source words it (`status`) and what it means when the
 * wording is recognised (`isActive`; null — not recognised, nothing is assumed).
 */
const sourceStatus = {
  status: text("status"),
  isActive: boolean("is_active"),
};

/** One line of a shift's own totals: quantities are kept per unit, never added across units. */
export type HaulingUnitQuantity = { unit: string | null; quantity: number };

// ---------------------------------------------------------------- soraqçalar

/** Boşaltma məntəqələri */
export const haulingPointsTable = pgTable("hauling_points", {
  id: serial("id").primaryKey(),
  extId: text("ext_id").notNull().unique(),
  name: text("name"),
  phone: text("phone"),
  address: text("address"),
  ...sourceStatus,
  ...synced,
});
export type HaulingPointRow = typeof haulingPointsTable.$inferSelect;

/** Ölçü vahidləri */
export const haulingUnitsTable = pgTable("hauling_units", {
  id: serial("id").primaryKey(),
  extId: text("ext_id").notNull().unique(),
  name: text("name"),
  ...sourceStatus,
  ...synced,
});
export type HaulingUnitRow = typeof haulingUnitsTable.$inferSelect;

/** Daşıma növləri (Torpaq, Zibil …) */
export const haulingTransportTypesTable = pgTable("hauling_transport_types", {
  id: serial("id").primaryKey(),
  extId: text("ext_id").notNull().unique(),
  name: text("name"),
  unitExtId: text("unit_ext_id"),
  unitName: text("unit_name"),
  /** Source ids of the points this type is allowed at. */
  pointExtIds: jsonb("point_ext_ids").$type<string[]>().notNull().default([]),
  /** The source's own «all points» flag (null on rows stored before it was read). */
  allPoints: boolean("all_points"),
  ...sourceStatus,
  ...synced,
});
export type HaulingTransportTypeRow = typeof haulingTransportTypesTable.$inferSelect;

/** Peredoklar — the source's axle types (trailer kind with its standard load, e.g. Tək 18 / Qoşa 25) */
export const haulingPeredoksTable = pgTable("hauling_peredoks", {
  id: serial("id").primaryKey(),
  extId: text("ext_id").notNull().unique(),
  name: text("name"),
  standardQuantity: numeric("standard_quantity", { precision: 12, scale: 3, mode: "number" }),
  ...sourceStatus,
  ...synced,
});
export type HaulingPeredokRow = typeof haulingPeredoksTable.$inferSelect;

/** Layihələr */
export const haulingProjectsTable = pgTable("hauling_projects", {
  id: serial("id").primaryKey(),
  extId: text("ext_id").notNull().unique(),
  name: text("name"),
  transportTypeExtId: text("transport_type_ext_id"),
  /** Retired: the source sends only the type id; the name is looked up in `hauling_transport_types`. */
  transportTypeName: text("transport_type_name"),
  ...sourceStatus,
  ...synced,
});
export type HaulingProjectRow = typeof haulingProjectsTable.$inferSelect;

/**
 * Retired: the card catalog is not read any more (the «Kartlar» screen is gone;
 * plate, driver and axle type come from each receipt). The table stays so the
 * schema change is additive; nothing reads or writes it.
 */
export const haulingCardsTable = pgTable(
  "hauling_cards",
  {
    id: serial("id").primaryKey(),
    extId: text("ext_id").notNull().unique(),
    cardNo: text("card_no").notNull(),
    plateNumber: text("plate_number").notNull(),
    driverName: text("driver_name"),
    phone: text("phone"),
    peredokExtId: text("peredok_ext_id"),
    peredokName: text("peredok_name"),
    loadVolume: numeric("load_volume", { precision: 12, scale: 3, mode: "number" }),
    loadVolumeNote: text("load_volume_note"),
    isActive: boolean("is_active").notNull().default(true),
    updatedAtExt: timestamp("updated_at_ext", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hauling_cards_plate_idx").on(t.plateNumber), index("hauling_cards_no_idx").on(t.cardNo)],
);
export type HaulingCardRow = typeof haulingCardsTable.$inferSelect;

// ---------------------------------------------------------------- əməliyyatlar

/** Növbələr — one cash/operator shift at an unloading point */
export const haulingShiftsTable = pgTable(
  "hauling_shifts",
  {
    id: serial("id").primaryKey(),
    extId: text("ext_id").notNull().unique(),
    shiftNo: integer("shift_no"),
    /** The source's own day of the shift (YYYY-MM-DD) — what its `from` / `to` filter works on. */
    shiftDate: date("shift_date", { mode: "string" }),
    title: text("title"),
    pointExtId: text("point_ext_id"),
    pointName: text("point_name"),
    operatorName: text("operator_name"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Status as the source words it; `status` is what it means (by the wording, else by the end time). */
    statusText: text("status_text"),
    status: haulingShiftStatusEnum("status").notNull().default("open"),
    /** The shift's own receipt count from the source. Shown on the shift only — trips are counted from receipts. */
    unloadCount: integer("unload_count"),
    /** The shift's own totals from the source, one line per unit. */
    totals: jsonb("totals").$type<HaulingUnitQuantity[]>().notNull().default([]),
    /** Retired: a single quantity cannot hold several units; see `totals`. */
    quantity: numeric("quantity", { precision: 14, scale: 3, mode: "number" }).notNull().default(0),
    ...synced,
  },
  (t) => [
    index("hauling_shifts_started_idx").on(t.startedAt),
    index("hauling_shifts_point_idx").on(t.pointExtId),
    index("hauling_shifts_date_idx").on(t.shiftDate),
  ],
);
export type HaulingShiftRow = typeof haulingShiftsTable.$inferSelect;

/** Çeklər — one unloading (a trip) registered at a point */
export const haulingReceiptsTable = pgTable(
  "hauling_receipts",
  {
    id: serial("id").primaryKey(),
    extId: text("ext_id").notNull().unique(),
    /** Receipt number, trip number, print count and the two times are separate facts of the source. */
    receiptNo: text("receipt_no"),
    /**
     * When the unloading actually happened (`unloadedAt`). Every date filter and
     * report works on this. The database column keeps its earlier name.
     */
    unloadedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    /** When the receipt row was created in the source (`createdAt`). */
    createdAtExt: timestamp("created_at_ext", { withTimezone: true }),
    plateNumber: text("plate_number"),
    driverName: text("driver_name"),
    driverPhone: text("driver_phone"),
    /** The source's own «cardless» flag (null on rows stored before it was read). */
    isCardless: boolean("is_cardless"),
    cardNo: text("card_no"),
    cardExtId: text("card_ext_id"),
    cardlessCardExtId: text("cardless_card_ext_id"),
    projectExtId: text("project_ext_id"),
    projectName: text("project_name"),
    transportTypeExtId: text("transport_type_ext_id"),
    transportTypeName: text("transport_type_name"),
    quantity: numeric("quantity", { precision: 14, scale: 3, mode: "number" }).notNull().default(0),
    unitName: text("unit_name"),
    /** Running trip number of this truck as the source prints it. */
    tripNo: integer("trip_no"),
    pointExtId: text("point_ext_id"),
    pointName: text("point_name"),
    shiftExtId: text("shift_ext_id"),
    shiftNo: integer("shift_no"),
    operatorName: text("operator_name"),
    /** Axle type («peredok») of the truck on this receipt: id and name. */
    peredokExtId: text("peredok_ext_id"),
    peredokName: text("peredok_name"),
    printCount: integer("print_count"),
    lastPrintedAt: timestamp("last_printed_at", { withTimezone: true }),
    note: text("note"),
    ...synced,
  },
  (t) => [
    index("hauling_receipts_issued_idx").on(t.unloadedAt),
    index("hauling_receipts_plate_idx").on(t.plateNumber),
    index("hauling_receipts_point_idx").on(t.pointExtId),
    index("hauling_receipts_project_idx").on(t.projectExtId),
    index("hauling_receipts_no_idx").on(t.receiptNo),
  ],
);
export type HaulingReceiptRow = typeof haulingReceiptsTable.$inferSelect;

// ---------------------------------------------------------------- oxunuş vəziyyəti

/** The seven resources read from the source, in reading order. */
export const HAULING_RESOURCES = ["points", "units", "transportTypes", "peredoks", "projects", "shifts", "receipts"] as const;
export type HaulingResource = (typeof HAULING_RESOURCES)[number];

/** What one run did with one resource. `error` never contains the key or the address. */
export type HaulingResourceResult = {
  ok: boolean;
  /** Requests sent for the resource (pages for shifts). */
  requests: number;
  /** Rows stored (inserted or updated). */
  rows: number;
  /** Rows of the answer that could not be used (no id, no time …). */
  rejected: number;
  /** Rows newly marked as no longer listed by the source. */
  missing: number;
  error: string | null;
};

/** Per-resource memory between runs (ISO times). */
export type HaulingResourceState = {
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
};

/**
 * Single-row (id = 1) state of the reading. The key and the address are *not*
 * stored here: they live only in the `DASINMA_API_KEY` and
 * `DASINMA_API_BASE_URL` server parameters. `lastSyncAt` is the start of the
 * latest attempt and, together with `lastStatus`, the lock that keeps two runs
 * from overlapping. The times are for the server log and the run history only.
 */
export const haulingIntegrationTable = pgTable("hauling_integration", {
  id: integer("id").primaryKey().default(1),
  /** Retired: the address comes from `DASINMA_API_BASE_URL`. */
  baseUrl: text("base_url").notNull().default(""),
  /** Retired: the interval is fixed in the server code. */
  syncIntervalMinutes: integer("sync_interval_minutes").notNull().default(5),
  /** Retired. */
  autoSync: boolean("auto_sync").notNull().default(true),
  /** Retired. */
  initialDays: integer("initial_days").notNull().default(90),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  /** Start of the latest run in which all seven resources were read completely. */
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastStatus: haulingSyncStatusEnum("last_status").notNull().default("never"),
  lastError: text("last_error"),
  lastCounts: jsonb("last_counts").$type<Record<string, number>>().notNull().default({}),
  /** Each resource's own latest attempt and success. */
  resources: jsonb("resources").$type<Partial<Record<HaulingResource, HaulingResourceState>>>().notNull().default({}),
  /** Failed runs since the last successful one; reset to 0 by every «ok» run. */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  /** When the «hauling.sync.degraded» journal entry was written for the current failure streak (null once a run succeeds). */
  degradedAt: timestamp("degraded_at", { withTimezone: true }),
  /** Retired. */
  updatedAt: timestamp("updated_at", { withTimezone: true }),
});
export type HaulingIntegrationRow = typeof haulingIntegrationTable.$inferSelect;

/** Oxunuş tarixçəsi — one row per attempt (server-side history, not a screen) */
export const haulingSyncRunsTable = pgTable(
  "hauling_sync_runs",
  {
    id: serial("id").primaryKey(),
    trigger: haulingSyncTriggerEnum("trigger").notNull(),
    status: haulingSyncStatusEnum("status").notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    counts: jsonb("counts").$type<Record<string, number>>().notNull().default({}),
    /** Result per resource: each one succeeds or fails on its own. */
    resources: jsonb("resources").$type<Partial<Record<HaulingResource, HaulingResourceResult>>>().notNull().default({}),
    error: text("error"),
    /** Retired (runs are no longer started by a person). */
    startedByName: text("started_by_name"),
  },
  (t) => [index("hauling_sync_runs_started_idx").on(t.startedAt)],
);
export type HaulingSyncRunRow = typeof haulingSyncRunsTable.$inferSelect;
