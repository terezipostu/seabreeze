import { pgEnum } from "drizzle-orm/pg-core";

export const ROLES = [
  "op_1c",
  "op_excel",
  "admin",
  "manager",
  "top_manager",
  "super_admin",
  // 24.11.2026 — the three roles of the field hierarchy: Layihə Rəhbəri, Sahə Rəisi, Sahə Anbardarı. They see only their own bot requests.
  "project_manager",
  "site_chief",
  "site_storekeeper",
  // 25.11.2026 — Mərkəzi anbar staff (read-only for now): Baş anbardar, Material koordinatoru, Anbar nəzarətçisi, İş icraçısı, Anbardar köməkçisi.
  // «Anbardar» is `site_storekeeper` under its new name.
  "chief_storekeeper",
  "material_coordinator",
  "warehouse_inspector",
  "work_executor",
  "storekeeper_assistant",
] as const;
export type Role = (typeof ROLES)[number];
/**
 * 26.11.2026: `audit`, `warehouse_manager` and `warehouse_clerk` were deleted from the application (no account has them, nothing offers or
 * checks them). They stay ONLY as unused values of the database type: removing a value from a Postgres enum means rebuilding the type
 * under a live table, which Publish cannot do safely. Never use them in code; `Role` does not contain them.
 */
const UNUSED_DB_ROLES = ["audit", "warehouse_manager", "warehouse_clerk"] as const;
export const roleEnum = pgEnum("role", [...ROLES, ...UNUSED_DB_ROLES]);

export const OPERATION_TYPES = [
  "scale",
  "invoice",
  "act",
  "machinery",
  "customs",
  "entry_decl",
  "release_act",
  "unassigned",
  "scale_receipt", // document only, never a physical indicator reading
] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];
export const operationTypeEnum = pgEnum("operation_type", OPERATION_TYPES);

export const DIRECTIONS = ["in", "out", "internal"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const directionEnum = pgEnum("direction", DIRECTIONS);

export const WEIGHT_SOURCES = ["scale", "document", "none", "onec"] as const;
export type WeightSource = (typeof WEIGHT_SOURCES)[number];
export const weightSourceEnum = pgEnum("weight_source", WEIGHT_SOURCES);

export const RECORD_STATUSES = [
  "active",
  "cancelled",
  "archive_import",
  "pending_check",
] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export const recordStatusEnum = pgEnum("record_status", RECORD_STATUSES);

/**
 * Where a record comes from: made in the panel, or a row of the Excel
 * bookkeeping kept before the system («Tarixi Excel idxalı»). A historical
 * record is an ordinary record of its type; it only never counts as a truck
 * on site and its weights are never indicator readings.
 */
export const RECORD_ORIGINS = ["panel", "historical_excel"] as const;
export type RecordOrigin = (typeof RECORD_ORIGINS)[number];
export const recordOriginEnum = pgEnum("record_origin", RECORD_ORIGINS);

export const UNITS = [
  "kg",
  "ton",
  "m3",
  "pcs",
  "pallet",
  "sack",
  "m",
  "m2",
  "l",
  "set",
  "roll",
  "pack",
] as const;
export type Unit = (typeof UNITS)[number];
export const unitEnum = pgEnum("unit", UNITS);

export const CORRECTION_STATUSES = ["pending", "approved", "rejected"] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];
export const correctionStatusEnum = pgEnum(
  "correction_status",
  CORRECTION_STATUSES,
);

export const CHANGE_TYPES = [
  "create",
  "update",
  "correction",
  "cancel",
  "restore",
  "exit",
  "import",
  "weight_select",
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const changeTypeEnum = pgEnum("change_type", CHANGE_TYPES);

export const IMPORT_STATUSES = [
  "uploaded",
  "validated",
  "running",
  "done",
  "failed",
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export const importStatusEnum = pgEnum("import_status", IMPORT_STATUSES);

/** Which weight an indicator reading is: the loaded truck (gross) or the empty one (tare). */
export const READING_KINDS = ["gross", "tare"] as const;
export type ReadingKind = (typeof READING_KINDS)[number];
export const readingKindEnum = pgEnum("reading_kind", READING_KINDS);
