import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  date,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Daşınma — «Podratçı hesabatları»: the monthly «Daşıntı» Excel sheets the
 * subcontractors (DemirYumruq, EL-85, Elelta, LuxOil/Averon, NİHAD RM,
 * Qayıdış 2020 MMC …) send to the department. These are contractor-submitted
 * trip/volume rows, *not* ADS unloadings — they never touch the `hauling_*`
 * mirror tables. Since v2.6 they are one of the three sources of the unified
 * operation layer (`hauling-operations.ts`), which matches them with the
 * receipts and the historical workbooks without changing the rows here.
 *
 * One imported workbook = one `contractor_report_files` row; every data row
 * of its selected sheets = one `contractor_report_rows` row, kept exactly as
 * written in the file (spelling variants are not merged; only the plate
 * number gets a normalised twin for filtering). Deleting the file row deletes
 * its rows (cascade) — that is how a wrongly uploaded report is removed.
 */

/** Per-sheet summary stored with the file (selected and skipped sheets alike). */
export type ContractorReportSheetJson = {
  name: string;
  /** Whether the admin imported this sheet (false = skipped on purpose). */
  selected: boolean;
  /** Whether the parser found a trip table on it at all. */
  recognized: boolean;
  rowCount: number;
  skippedRows: number;
  trips: number;
  volume: number;
  dateFrom: string | null;
  dateTo: string | null;
  categories: string[];
};

export const contractorReportFilesTable = pgTable(
  "contractor_report_files",
  {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  /** Fingerprint of the uploaded workbook; the same file is not taken twice. Empty for files imported before it was kept. */
  sha256: text("sha256"),
  /** Contractor as confirmed by the admin at import (prefilled from the file, editable). */
  contractorName: text("contractor_name").notNull(),
  uploadedById: integer("uploaded_by_id")
    .notNull()
    .references(() => usersTable.id),
  uploadedByName: text("uploaded_by_name").notNull(),
  sheets: jsonb("sheets").$type<ContractorReportSheetJson[]>().notNull().default([]),
  rowCount: integer("row_count").notNull().default(0),
  trips: integer("trips").notNull().default(0),
  volume: numeric("volume", { precision: 14, scale: 3, mode: "number" }).notNull().default(0),
  dateFrom: date("date_from", { mode: "string" }),
  dateTo: date("date_to", { mode: "string" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contractor_report_files_sha256_uq").on(t.sha256)],
);
export type ContractorReportFileRow = typeof contractorReportFilesTable.$inferSelect;

export const contractorReportRowsTable = pgTable(
  "contractor_report_rows",
  {
    id: serial("id").primaryKey(),
    fileId: integer("file_id")
      .notNull()
      .references(() => contractorReportFilesTable.id, { onDelete: "cascade" }),
    /** Calendar day of the trip(s) as written in the sheet (no time part). */
    tripDate: date("trip_date", { mode: "string" }).notNull(),
    contractorName: text("contractor_name").notNull(),
    /** «Şirkət» column as written in the file (may differ from the contractor, e.g. Averon ↔ LuxOil). */
    companyName: text("company_name"),
    project: text("project"),
    fromPlace: text("from_place"),
    toPlace: text("to_place"),
    plateNumber: text("plate_number").notNull(),
    /** Upper-case, no spaces/dashes — the only normalised value (for filters). */
    plateNormalized: text("plate_normalized").notNull(),
    trips: integer("trips").notNull(),
    /** Total m³ of the row (the sheet's «Kub» = trips × truck size). */
    volume: numeric("volume", { precision: 12, scale: 3, mode: "number" }).notNull(),
    /** Table heading above the block, e.g. KATLAVAN / QAİMƏLİ (EL-85). */
    category: text("category"),
    sheetName: text("sheet_name").notNull(),
    rowNo: integer("row_no").notNull(),
  },
  (t) => [
    index("contractor_rows_file_idx").on(t.fileId),
    index("contractor_rows_date_idx").on(t.tripDate),
    index("contractor_rows_contractor_idx").on(t.contractorName),
    index("contractor_rows_project_idx").on(t.project),
    index("contractor_rows_plate_idx").on(t.plateNormalized),
  ],
);
export type ContractorReportRowRow = typeof contractorReportRowsTable.$inferSelect;
export type InsertContractorReportRow = typeof contractorReportRowsTable.$inferInsert;
