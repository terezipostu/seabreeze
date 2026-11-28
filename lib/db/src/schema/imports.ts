import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  doublePrecision,
  date,
  jsonb,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { importStatusEnum, operationTypeEnum } from "./enums";
import { usersTable, bytea } from "./users";
import { recordsTable } from "./records";

// ---------------------------------------------------------------- JSON shapes

/** Kept for sessions imported before v2.6; nothing writes it any more. */
export type ImportIssueJson = {
  rowNo: number;
  kind:
    | "duplicate_document"
    | "netto_mismatch"
    | "empty_type"
    | "missing_required"
    | "bad_value";
  message: string;
  documentNo: string | null;
};

/** Kept for sessions imported before v2.6; nothing writes it any more. */
export type ImportValidationJson = {
  totalRows: number;
  readyRows: number;
  emptyTypeRows: number;
  duplicateDocumentRows: number;
  nettoMismatchRows: number;
  missingRequiredRows: number;
  badValueRows: number;
  issues: ImportIssueJson[];
};

export type ImportResultJson = {
  importedRows: number;
  skippedRows: number;
  durationMs: number;
};

/**
 * What became of a source row. Empty — the row has not been processed yet.
 *  - `record`: an operation of its type was made from it;
 *  - `error`: its type or result cannot be told — set aside with the reason, can be corrected and processed again;
 *  - `review`: it may be an operation that is already in the system — waits for a decision;
 *  - `duplicate`: the same operation is already in the system — linked to it, nothing added;
 *  - `total`: a total row — never added on top of the detail;
 *  - `note`: a row that carries no operation (a note, a repeated header).
 */
export const IMPORT_ROW_OUTCOMES = ["record", "error", "review", "duplicate", "total", "note"] as const;
export type ImportRowOutcome = (typeof IMPORT_ROW_OUTCOMES)[number];

/** `detail` — one row is one operation; `period_totals` — the sheet only gives totals of periods (no trips are made). */
export const IMPORT_SHEET_KINDS = ["detail", "period_totals"] as const;
export type ImportSheetKind = (typeof IMPORT_SHEET_KINDS)[number];

export const IMPORT_REVIEW_DECISIONS = ["same", "separate"] as const;
export type ImportReviewDecision = (typeof IMPORT_REVIEW_DECISIONS)[number];

export const IMPORT_WEIGHT_UNITS = ["kg", "ton"] as const;
export type ImportWeightUnit = (typeof IMPORT_WEIGHT_UNITS)[number];

export type ImportReasonCount = { outcome: ImportRowOutcome; code: string; count: number };

/** Whose bookkeeping a workbook is: `scale` — the weighbridge records, `hauling` — the trips of Daşınma. */
export const IMPORT_DEPARTMENTS = ["scale", "hauling"] as const;
export type ImportDepartment = (typeof IMPORT_DEPARTMENTS)[number];

/** The result of trying the current settings on every row without saving anything. */
export type ImportPreviewJson = {
  rows: number;
  records: number;
  errors: number;
  review: number;
  duplicates: number;
  totals: number;
  notes: number;
  periodTotals: number;
  byType: Record<string, number>;
  reasons: ImportReasonCount[];
  warnings: { code: string; count: number }[];
};

// ---------------------------------------------------------------- tables

export const importSessionsTable = pgTable("import_sessions", {
  id: serial("id").primaryKey(),
  fileName: text("file_name").notNull(),
  /** Sessions made before Daşınma had a historical import are all `scale`. */
  department: text("department").$type<ImportDepartment>().notNull().default("scale"),
  status: importStatusEnum("status").notNull().default("uploaded"),
  uploadedById: integer("uploaded_by_id")
    .notNull()
    .references(() => usersTable.id),
  totalRows: integer("total_rows").notNull().default(0),
  /**
   * `headerRowNo`, `headers`, `sampleRows` and `mapping` describe the single
   * sheet of a session uploaded before v2.6. Since then they live per sheet
   * in `import_sheets`; the start-up step copies these there once.
   */
  headerRowNo: integer("header_row_no").notNull().default(1),
  headers: jsonb("headers").$type<string[]>().notNull().default([]),
  sampleRows: jsonb("sample_rows").$type<string[][]>().notNull().default([]),
  mapping: jsonb("mapping")
    .$type<Record<string, string>>()
    .notNull()
    .default({}),
  validation: jsonb("validation").$type<ImportValidationJson | null>(),
  result: jsonb("result").$type<ImportResultJson | null>(),
  /** The dry run of the current sheet settings; emptied whenever they change. */
  preview: jsonb("preview").$type<ImportPreviewJson | null>(),
  /**
   * The account the records of this session are made under. Empty — the
   * uploader (also when Super Admin starts the processing: no trace is left).
   */
  runById: integer("run_by_id").references(() => usersTable.id),
  /** Moves with every processed batch, so a run that stopped half-way can be told from one that works. */
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  progress: integer("progress").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});
export type ImportSessionRow = typeof importSessionsTable.$inferSelect;

/**
 * The uploaded workbook itself, byte for byte, with its fingerprint. The same
 * file is never taken twice. A session uploaded before v2.6 has none until
 * the file is added to it.
 */
export const importFilesTable = pgTable(
  "import_files",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    sha256: text("sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("import_files_session_uq").on(t.sessionId),
    uniqueIndex("import_files_sha256_uq").on(t.sha256),
  ],
);
export type ImportFileRow = typeof importFilesTable.$inferSelect;

export const importSheetsTable = pgTable(
  "import_sheets",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    /** Position of the sheet in the workbook, from 1. */
    sheetNo: integer("sheet_no").notNull(),
    /** Empty only for a session uploaded before v2.6 — its sheet name was not kept. */
    name: text("name"),
    headerRowNo: integer("header_row_no").notNull().default(1),
    headers: jsonb("headers").$type<string[]>().notNull().default([]),
    sampleRows: jsonb("sample_rows").$type<string[][]>().notNull().default([]),
    totalRows: integer("total_rows").notNull().default(0),
    kind: text("kind").$type<ImportSheetKind>().notNull().default("detail"),
    /** Taken into the import; a sheet left out keeps its rows but makes nothing. */
    selected: boolean("selected").notNull().default(true),
    /** Column header → what it is (a record field or one of the import targets); "" — not used. */
    mapping: jsonb("mapping")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    /** The type cell as written in the source → operation type; "" — not decided (the row is set aside). */
    typeMapping: jsonb("type_mapping")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    /** The type of every row whose type cell is empty (or of the whole sheet when it has no type column). */
    defaultType: operationTypeEnum("default_type"),
    /** The unit the weight columns of the sheet are written in; records keep kilograms. */
    weightUnit: text("weight_unit").$type<ImportWeightUnit>().notNull().default("kg"),
    /** Period-totals sheet: the unit of a total when the sheet has no unit column — as typed, never guessed. */
    totalUnit: text("total_unit"),
  },
  (t) => [uniqueIndex("import_sheets_session_no_uq").on(t.sessionId, t.sheetNo)],
);
export type ImportSheetRow = typeof importSheetsTable.$inferSelect;

export const importRowsTable = pgTable(
  "import_rows",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    sheetId: integer("sheet_id").references(() => importSheetsTable.id, { onDelete: "cascade" }),
    rowNo: integer("row_no").notNull(),
    /** The cells exactly as they were read from the file. Never overwritten. */
    cells: jsonb("cells").$type<string[]>().notNull(),
    /** Corrections made on the «Xətalı sətirlər» list: column position (from 0) → value used instead of the cell. */
    fixes: jsonb("fixes").$type<Record<string, string> | null>(),
    outcome: text("outcome").$type<ImportRowOutcome>(),
    /**
     * `record` — the record made from this row; `duplicate` — the record it
     * repeats; `review` — the record it may repeat.
     */
    recordId: integer("record_id").references((): AnyPgColumn => recordsTable.id, { onDelete: "set null" }),
    reasonCode: text("reason_code"),
    reason: text("reason"),
    warnings: jsonb("warnings").$type<{ code: string; message: string }[] | null>(),
    /** Every value the row carries, normalised — two rows with the same one are the same line of bookkeeping. */
    signature: text("signature"),
    /** Type + date + vehicle + document (or time): what tells an operation apart when the values differ. */
    identityKey: text("identity_key"),
    /** The answer given on the «Yoxlama» list; kept, so processing the row again does not ask twice. */
    decision: text("decision").$type<ImportReviewDecision>(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    index("import_rows_session_idx").on(t.sessionId, t.rowNo),
    index("import_rows_sheet_outcome_idx").on(t.sheetId, t.outcome),
    index("import_rows_record_idx").on(t.recordId),
    index("import_rows_signature_idx").on(t.signature),
    index("import_rows_identity_idx").on(t.identityKey),
  ],
);
export type ImportRowRow = typeof importRowsTable.$inferSelect;

/**
 * A total of a period taken from a sheet that gives no detail. It is kept for
 * that period and unit only — no trip, receipt or record is made from it and
 * it is never added to the tonnage of the detail records.
 */
export const importPeriodTotalsTable = pgTable(
  "import_period_totals",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    sheetId: integer("sheet_id")
      .notNull()
      .references(() => importSheetsTable.id, { onDelete: "cascade" }),
    rowId: integer("row_id")
      .notNull()
      .references(() => importRowsTable.id, { onDelete: "cascade" }),
    /** The period as the source writes it. */
    periodLabel: text("period_label").notNull(),
    /** First and last day of the period, when the label can be read as dates. */
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    /** What the total is of (a material, a type) — as written; empty when the sheet does not say. */
    label: text("label"),
    value: doublePrecision("value").notNull(),
    /** The unit as written in the source; empty when the source gives none. */
    unitText: text("unit_text"),
  },
  (t) => [
    index("import_period_totals_sheet_idx").on(t.sheetId),
    index("import_period_totals_row_idx").on(t.rowId),
    index("import_period_totals_period_idx").on(t.periodFrom, t.periodTo),
  ],
);
export type ImportPeriodTotalRow = typeof importPeriodTotalsTable.$inferSelect;

/** Kept for sessions imported before v2.6; nothing writes it any more. */
export const importIssuesTable = pgTable(
  "import_issues",
  {
    id: serial("id").primaryKey(),
    sessionId: integer("session_id")
      .notNull()
      .references(() => importSessionsTable.id, { onDelete: "cascade" }),
    rowNo: integer("row_no").notNull(),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    documentNo: text("document_no"),
  },
  (t) => [index("import_issues_session_idx").on(t.sessionId)],
);
export type ImportIssueRow = typeof importIssuesTable.$inferSelect;
