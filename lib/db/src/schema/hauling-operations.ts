import {
  pgTable,
  serial,
  text,
  boolean,
  integer,
  numeric,
  timestamp,
  date,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { importSessionsTable, importSheetsTable, importRowsTable } from "./imports";

/**
 * Daşınma — the unified operation layer.
 *
 * A hauling operation is one unloading (or, for a contractor line that only
 * gives a count, the trips of that line) regardless of where it was learned
 * from. It refers to one or more source rows:
 *  - `live` — a receipt of the mirror (`hauling_receipts`);
 *  - `excel` — a row of a historical workbook (`hauling_history_rows`);
 *  - `contractor` — a row of a contractor report (`contractor_report_rows`).
 *
 * The source tables are never changed by this layer. The panel, the lists and
 * the reports count operations only, so the same trip known from several
 * sources is counted once. Everything here is derived: the resolver rebuilds
 * the operations of a day from its sources and the decisions made on the
 * «Yoxlama» list, and gives the same result every time it runs.
 */

export const HAULING_SOURCE_KINDS = ["live", "excel", "contractor"] as const;
export type HaulingSourceKind = (typeof HAULING_SOURCE_KINDS)[number];

/**
 * One operation row of a historical workbook, as it was read with the column
 * mapping of its sheet. The cells themselves stay in `import_rows` (file,
 * sheet, row number and original values); this is the reading of them.
 * Names are kept as written — spellings are never merged.
 */
export const haulingHistoryRowsTable = pgTable(
  "hauling_history_rows",
  {
    id: serial("id").primaryKey(),
    rowId: integer("row_id")
      .notNull()
      .references(() => importRowsTable.id, { onDelete: "cascade" }),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    sheetId: integer("sheet_id")
      .notNull()
      .references(() => importSheetsTable.id, { onDelete: "cascade" }),
    /** `x:<file fingerprint>:<sheet no>:<row no>` — the same row of the same file has the same key after a new upload. */
    sourceKey: text("source_key").notNull(),
    /** Baku calendar day of the trip. */
    day: date("day", { mode: "string" }).notNull(),
    /** The moment of the trip when the source gives a time; empty when it gives a day only. */
    unloadedAt: timestamp("unloaded_at", { withTimezone: true }),
    shiftLabel: text("shift_label"),
    projectName: text("project_name"),
    pointName: text("point_name"),
    plateNumber: text("plate_number"),
    /** Compare key only; empty when the source has no plate. */
    plateNormalized: text("plate_normalized").notNull().default(""),
    driverName: text("driver_name"),
    transportTypeName: text("transport_type_name"),
    contractorName: text("contractor_name"),
    /** Empty when the source gives no quantity — nothing is assumed. */
    quantity: numeric("quantity", { precision: 14, scale: 3, mode: "number" }),
    unitName: text("unit_name"),
    receiptNo: text("receipt_no"),
    /** Trips the row stands for; 1 unless the source has a trip-count column. */
    trips: integer("trips").notNull().default(1),
    operatorName: text("operator_name"),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("hauling_history_rows_row_uq").on(t.rowId),
    index("hauling_history_rows_session_idx").on(t.sessionId),
    index("hauling_history_rows_sheet_idx").on(t.sheetId),
    index("hauling_history_rows_day_idx").on(t.day, t.plateNormalized),
  ],
);
export type HaulingHistoryRowRow = typeof haulingHistoryRowsTable.$inferSelect;
export type InsertHaulingHistoryRow = typeof haulingHistoryRowsTable.$inferInsert;

/**
 * The operation itself. Its values are those of its primary source (a live
 * receipt before a workbook row, a workbook row before a contractor line);
 * `primaryKind` + `primaryId` name that source and identify the operation, so
 * running the resolver again keeps the same row.
 */
export const haulingOperationsTable = pgTable(
  "hauling_operations",
  {
    id: serial("id").primaryKey(),
    primaryKind: text("primary_kind").$type<HaulingSourceKind>().notNull(),
    primaryId: integer("primary_id").notNull(),
    /** Baku calendar day; every period filter and report works on it. */
    day: date("day", { mode: "string" }).notNull(),
    /** Empty when the source gives a day only. */
    unloadedAt: timestamp("unloaded_at", { withTimezone: true }),
    receiptNo: text("receipt_no"),
    plateNumber: text("plate_number"),
    plateNormalized: text("plate_normalized").notNull().default(""),
    driverName: text("driver_name"),
    isCardless: boolean("is_cardless"),
    cardNo: text("card_no"),
    projectExtId: text("project_ext_id"),
    projectName: text("project_name"),
    transportTypeExtId: text("transport_type_ext_id"),
    transportTypeName: text("transport_type_name"),
    /** Empty when the source gives none; a sum treats it as nothing, a list shows it empty. */
    quantity: numeric("quantity", { precision: 14, scale: 3, mode: "number" }),
    unitName: text("unit_name"),
    /** 1 for a single unloading; the count of a contractor line that stands for several. */
    trips: integer("trips").notNull().default(1),
    pointExtId: text("point_ext_id"),
    pointName: text("point_name"),
    /** «Haradan» of a contractor line. */
    fromPlace: text("from_place"),
    shiftExtId: text("shift_ext_id"),
    shiftNo: integer("shift_no"),
    /** The shift as a workbook writes it. */
    shiftLabel: text("shift_label"),
    operatorName: text("operator_name"),
    peredokExtId: text("peredok_ext_id"),
    peredokName: text("peredok_name"),
    printCount: integer("print_count"),
    note: text("note"),
    /** What the screens show: the names of `contractorNames`, joined. */
    contractorName: text("contractor_name"),
    /**
     * Every contractor the operation is counted for: the contractors whose
     * lines are its sources, else the contractor column of a workbook row.
     * A filter by contractor looks here, so a haul two contractors were
     * decided to share is found under either name and still counted once.
     */
    contractorNames: text("contractor_names").array().notNull().default(sql`'{}'::text[]`),
    hasLive: boolean("has_live").notNull().default(false),
    hasExcel: boolean("has_excel").notNull().default(false),
    hasContractor: boolean("has_contractor").notNull().default(false),
    /** Copied from the live receipt: a complete read of the source no longer lists it. */
    missingSince: timestamp("missing_since", { withTimezone: true }),
    /** Fingerprint of the live receipt the row was written from — tells which days a new read changed. */
    liveStamp: text("live_stamp"),
  },
  (t) => [
    uniqueIndex("hauling_operations_primary_uq").on(t.primaryKind, t.primaryId),
    index("hauling_operations_latest_idx").on(t.day.desc().nullsFirst(), t.unloadedAt.desc().nullsLast(), t.id.desc().nullsFirst()),
    index("hauling_operations_day_idx").on(t.day, t.plateNormalized),
    index("hauling_operations_at_idx").on(t.unloadedAt),
    index("hauling_operations_point_idx").on(t.pointExtId),
    index("hauling_operations_project_idx").on(t.projectExtId),
    index("hauling_operations_contractor_idx").on(t.contractorName),
  ],
);
export type HaulingOperationRow = typeof haulingOperationsTable.$inferSelect;
export type InsertHaulingOperation = typeof haulingOperationsTable.$inferInsert;

/** Which source rows an operation stands for. A contractor line that sums several trips is a source of each of them. */
export const haulingOperationSourcesTable = pgTable(
  "hauling_operation_sources",
  {
    id: serial("id").primaryKey(),
    operationId: integer("operation_id")
      .notNull()
      .references(() => haulingOperationsTable.id, { onDelete: "cascade" }),
    kind: text("kind").$type<HaulingSourceKind>().notNull(),
    sourceId: integer("source_id").notNull(),
  },
  (t) => [
    uniqueIndex("hauling_operation_sources_uq").on(t.operationId, t.kind, t.sourceId),
    index("hauling_operation_sources_source_idx").on(t.kind, t.sourceId),
  ],
);
export type HaulingOperationSourceRow = typeof haulingOperationSourcesTable.$inferSelect;

/** One side of a doubtful match: a source row, named by its stable key. */
export type HaulingMatchCandidateJson = { kind: HaulingSourceKind; id: number; key: string };

/**
 * `one_of` — the row may be one of the listed operations; `all` — a contractor
 * line that may be the sum of all the listed operations.
 */
export const HAULING_MATCH_MODES = ["one_of", "all"] as const;
export type HaulingMatchMode = (typeof HAULING_MATCH_MODES)[number];

/**
 * A source row the resolver could not place on its own: it may be an
 * operation that is already counted. It is not counted until a decision is
 * made. Rebuilt with the day; the decision is kept separately.
 */
export const haulingMatchReviewsTable = pgTable(
  "hauling_match_reviews",
  {
    id: serial("id").primaryKey(),
    sourceKind: text("source_kind").$type<HaulingSourceKind>().notNull(),
    sourceId: integer("source_id").notNull(),
    sourceKey: text("source_key").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    plateNormalized: text("plate_normalized").notNull().default(""),
    reasonCode: text("reason_code").notNull(),
    mode: text("mode").$type<HaulingMatchMode>().notNull(),
    /** The primary sources of the operations the row may repeat. */
    candidates: jsonb("candidates").$type<HaulingMatchCandidateJson[]>().notNull().default([]),
    candidatesHash: text("candidates_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("hauling_match_reviews_source_uq").on(t.sourceKind, t.sourceId),
    index("hauling_match_reviews_day_idx").on(t.day),
  ],
);
export type HaulingMatchReviewRow = typeof haulingMatchReviewsTable.$inferSelect;
export type InsertHaulingMatchReview = typeof haulingMatchReviewsTable.$inferInsert;

export const HAULING_MATCH_DECISIONS = ["same", "separate"] as const;
export type HaulingMatchDecision = (typeof HAULING_MATCH_DECISIONS)[number];

/**
 * The answer given on the «Yoxlama» list. It is keyed by what the row is (its
 * stable key) and what it was compared with (the fingerprint of the candidate
 * keys), not by database ids — so importing the same file again, or reading
 * the source again, does not ask the same question twice.
 */
export const haulingMatchDecisionsTable = pgTable(
  "hauling_match_decisions",
  {
    id: serial("id").primaryKey(),
    sourceKey: text("source_key").notNull(),
    candidatesHash: text("candidates_hash").notNull(),
    decision: text("decision").$type<HaulingMatchDecision>().notNull(),
    /** `one_of` + «same»: the key of the operation's primary source the row belongs to. */
    targetKey: text("target_key"),
    /** Empty when Super Admin decided — no trace is kept. */
    decidedById: integer("decided_by_id").references(() => usersTable.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("hauling_match_decisions_uq").on(t.sourceKey, t.candidatesHash)],
);
export type HaulingMatchDecisionRow = typeof haulingMatchDecisionsTable.$inferSelect;
