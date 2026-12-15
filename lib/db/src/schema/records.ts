import { sql } from "drizzle-orm";
import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  doublePrecision,
  jsonb,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import {
  operationTypeEnum,
  directionEnum,
  weightSourceEnum,
  recordStatusEnum,
  unitEnum,
  changeTypeEnum,
  readingKindEnum,
  recordOriginEnum,
} from "./enums";
import { usersTable } from "./users";
import { companiesTable, projectsTable, productsTable } from "./catalogs";
import { driversTable, vehiclesTable } from "./fleet";
import { importSessionsTable, importRowsTable } from "./imports";

export const recordsTable = pgTable(
  "records",
  {
    id: serial("id").primaryKey(),
    operationType: operationTypeEnum("operation_type").notNull(),
    /**
     * Empty only on a historical record whose source names no direction —
     * nothing is assumed for it. A record made in the panel always has one.
     */
    direction: directionEnum("direction").default("in"),
    status: recordStatusEnum("status").notNull().default("active"),
    origin: recordOriginEnum("origin").notNull().default("panel"),
    /**
     * Historical records: the day of the operation as the source gives it
     * (Baku midnight). Entry and exit stay empty when the source has no time
     * for them, so this is what places such a record in a period.
     */
    operationDate: timestamp("operation_date", { withTimezone: true }),
    entryAt: timestamp("entry_at", { withTimezone: true }),
    exitAt: timestamp("exit_at", { withTimezone: true }),
    plateNumber: text("plate_number").notNull(),
    vehicleId: integer("vehicle_id").references(() => vehiclesTable.id),
    vehicleMake: text("vehicle_make"),
    driverId: integer("driver_id").references(() => driversTable.id),
    driverName: text("driver_name"),
    driverPhone: text("driver_phone"),
    senderCompanyId: integer("sender_company_id").references(
      () => companiesTable.id,
    ),
    senderCompanyName: text("sender_company_name"),
    receiverCompanyId: integer("receiver_company_id").references(
      () => companiesTable.id,
    ),
    receiverCompanyName: text("receiver_company_name"),
    projectId: integer("project_id").references(() => projectsTable.id),
    projectName: text("project_name"),
    documentNo: text("document_no"),
    /** Not on any form since v2.6; older records keep the value they had. */
    order1cNo: text("order_1c_no"),
    /**
     * Receipt number of a weighbridge record: given once when the record is
     * created, never reused, the same on every reprint. Empty for document
     * records and for archive rows.
     */
    receiptNo: text("receipt_no"),
    /** Historical records: the receipt number written in the source, kept apart from the panel's own sequence. */
    originalReceiptNo: text("original_receipt_no"),
    /**
     * For a record weighed through the indicator these two columns always
     * equal the readings selected below; a record without readings (archive,
     * records made before the indicator connection) keeps the values it had.
     */
    tareKg: doublePrecision("tare_kg"),
    grossKg: doublePrecision("gross_kg"),
    netKg: doublePrecision("net_kg"),
    /** The readings used for the final calculation (Netto = Brutto − Tara). */
    grossReadingId: integer("gross_reading_id").references(
      (): AnyPgColumn => scaleReadingsTable.id,
      { onDelete: "set null" },
    ),
    tareReadingId: integer("tare_reading_id").references(
      (): AnyPgColumn => scaleReadingsTable.id,
      { onDelete: "set null" },
    ),
    documentWeightKg: doublePrecision("document_weight_kg"),
    weightSource: weightSourceEnum("weight_source").notNull().default("none"),
    receivedBy: text("received_by"),
    note: text("note"),
    cancelReason: text("cancel_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledById: integer("cancelled_by_id").references(() => usersTable.id),
    version: integer("version").notNull().default(1),
    createdById: integer("created_by_id").references(() => usersTable.id),
    importSessionId: integer("import_session_id").references(
      () => importSessionsTable.id,
    ),
    importRowNo: integer("import_row_no"),
    /** The source row a historical record was made from; one row never makes two records. */
    importRowId: integer("import_row_id").references((): AnyPgColumn => importRowsTable.id, {
      onDelete: "set null",
    }),
    /**
     * Set when the record was made on the post computer and delivered through
     * the offline queue: the key the browser gave it. Delivering the same
     * record again finds this row instead of making a second one.
     */
    clientKey: text("client_key"),
    /** The key of the exit registered through the offline queue — the same exit is never applied twice. */
    exitClientKey: text("exit_client_key"),
    /**
     * When the server received a record made on the post computer. For such a
     * record `createdAt` is the moment it was made there; the two differ by
     * the time the post was without connection. Empty for every other record.
     */
    receivedAt: timestamp("received_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // Matches effectiveAt on Tərəzi lists, dashboards and reports.
    index("records_effective_at_id_idx").on(sql`coalesce(${t.entryAt}, ${t.exitAt}, ${t.operationDate}, ${t.createdAt})`, t.id),
    index("records_entry_idx").on(t.entryAt),
    index("records_exit_idx").on(t.exitAt),
    index("records_plate_idx").on(t.plateNumber),
    index("records_doc_idx").on(t.documentNo),
    index("records_doc_lower_id_idx").on(sql`lower(${t.documentNo})`, t.id),
    index("records_status_idx").on(t.status),
    index("records_type_idx").on(t.operationType),
    index("records_created_by_idx").on(t.createdById),
    index("records_sender_idx").on(t.senderCompanyId),
    // A company is looked up on either side of a record; with only the sender indexed, each such lookup read every record.
    index("records_receiver_idx").on(t.receiverCompanyId),
    index("records_project_idx").on(t.projectId),
    index("records_import_idx").on(t.importSessionId),
    uniqueIndex("records_import_row_uq").on(t.importRowId),
    index("records_origin_idx").on(t.origin),
    index("records_operation_date_idx").on(t.operationDate),
    uniqueIndex("records_receipt_no_uq").on(t.receiptNo),
    uniqueIndex("records_client_key_uq").on(t.clientKey),
    uniqueIndex("records_exit_client_key_uq").on(t.exitClientKey),
    // Removing a reading empties these two columns; without an index every removed reading scans all records.
    index("records_gross_reading_idx").on(t.grossReadingId),
    index("records_tare_reading_idx").on(t.tareReadingId),
  ],
);
export const insertRecordSchema = createInsertSchema(recordsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertRecord = z.infer<typeof insertRecordSchema>;
export type RecordRow = typeof recordsTable.$inferSelect;

export const recordLinesTable = pgTable(
  "record_lines",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id")
      .notNull()
      .references(() => recordsTable.id, { onDelete: "cascade" }),
    productId: integer("product_id").references(() => productsTable.id),
    productName: text("product_name").notNull(),
    quantity: doublePrecision("quantity"),
    unit: unitEnum("unit"),
    /** Historical records: the unit exactly as the source writes it; `unit` is set only when it is one of the panel's units. */
    unitText: text("unit_text"),
    documentWeightKg: doublePrecision("document_weight_kg"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    index("record_lines_record_idx").on(t.recordId),
    index("record_lines_product_idx").on(t.productId),
  ],
);
export const insertRecordLineSchema = createInsertSchema(
  recordLinesTable,
).omit({ id: true });
export type InsertRecordLine = z.infer<typeof insertRecordLineSchema>;
export type RecordLineRow = typeof recordLinesTable.$inferSelect;

/**
 * One weight taken from the indicator. Rows are only ever added: reading the
 * same kind again keeps the earlier rows, and the record points at the pair
 * used for the final calculation.
 */
export const scaleReadingsTable = pgTable(
  "scale_readings",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id")
      .notNull()
      .references((): AnyPgColumn => recordsTable.id, { onDelete: "cascade" }),
    kind: readingKindEnum("kind").notNull(),
    kg: doublePrecision("kg").notNull(),
    /** When the operator took the reading (clock of the post computer). */
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
    operatorId: integer("operator_id").references(() => usersTable.id),
    operatorName: text("operator_name").notNull(),
    /** The indicator frame the weight was decoded from, CR LF included, as lower-case hex. */
    rawHex: text("raw_hex").notNull(),
    /** Made in the browser when the reading is taken; the same reading can never be stored twice. */
    clientKey: text("client_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("scale_readings_record_idx").on(t.recordId),
    uniqueIndex("scale_readings_client_key_uq").on(t.clientKey),
  ],
);
export type ScaleReadingRow = typeof scaleReadingsTable.$inferSelect;
export type InsertScaleReading = typeof scaleReadingsTable.$inferInsert;

/** Every time a receipt was sent to the printer. A reprint adds a row here and nothing else. */
export const receiptPrintsTable = pgTable(
  "receipt_prints",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id")
      .notNull()
      .references(() => recordsTable.id, { onDelete: "cascade" }),
    printedById: integer("printed_by_id").references(() => usersTable.id),
    printedByName: text("printed_by_name").notNull(),
    printedAt: timestamp("printed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Set for a print noted on the post computer while it had no connection; the same note is never stored twice. */
    clientKey: text("client_key"),
  },
  (t) => [
    index("receipt_prints_record_idx").on(t.recordId),
    uniqueIndex("receipt_prints_client_key_uq").on(t.clientKey),
  ],
);
export type ReceiptPrintRow = typeof receiptPrintsTable.$inferSelect;

export type FieldChange = {
  field: string;
  before: string | null;
  after: string | null;
};

export const recordVersionsTable = pgTable(
  "record_versions",
  {
    id: serial("id").primaryKey(),
    recordId: integer("record_id")
      .notNull()
      .references(() => recordsTable.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    changeType: changeTypeEnum("change_type").notNull(),
    changedById: integer("changed_by_id").references(() => usersTable.id),
    changedByName: text("changed_by_name").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    reason: text("reason"),
    changes: jsonb("changes").$type<FieldChange[]>().notNull().default([]),
  },
  (t) => [index("record_versions_record_idx").on(t.recordId)],
);
export type RecordVersionRow = typeof recordVersionsTable.$inferSelect;
