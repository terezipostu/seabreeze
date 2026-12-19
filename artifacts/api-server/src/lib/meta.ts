import { operatorFirstReading } from "@workspace/scale";
import type {
  Role,
  OperationType,
  Direction,
  WeightSource,
  RecordStatus,
  Unit,
  ReadingKind,
  RecordOrigin,
} from "@workspace/db";

export type FieldRule = "required" | "optional" | "auto" | "absent";

export const ROLE_LABELS: Record<Role, string> = {
  op_1c: "Tərəzi Operatoru", // the key is from before v2.6 and stays
  op_excel: "Qeydiyyat Operatoru", // the key is from before 23.11.2026 and stays
  admin: "Texniki Admin", // the key stays; only the visible name changed (23.11.2026)
  manager: "Rəhbər",
  top_manager: "Üst Rəhbər",
  super_admin: "Super Admin",
  project_manager: "Layihə Rəhbəri",
  site_chief: "Sahə Rəisi",
  site_storekeeper: "Anbardar", // 25.11.2026: was «Sahə Anbardarı»; the same role also serves the Mərkəzi anbar
  chief_storekeeper: "Baş anbardar",
  material_coordinator: "Material koordinatoru",
  warehouse_inspector: "Anbar nəzarətçisi",
  work_executor: "İş icraçısı",
  storekeeper_assistant: "Anbardar köməkçisi",
};

export const OPERATION_TYPE_LABELS: Record<OperationType, string> = {
  scale: "Tərəzi çəkisi",
  scale_receipt: "Tərəzi qəbzi",
  invoice: "Qaimə",
  act: "Akt",
  machinery: "Texnika",
  customs: "Gömrük bəyannaməsi",
  entry_decl: "Giriş deklarasiyası",
  release_act: "Buraxılış aktı",
  unassigned: "Təyin edilməyib",
};

export const DIRECTION_LABELS: Record<Direction, string> = {
  in: "Giriş",
  out: "Çıxış",
  internal: "Daxili",
};

export const WEIGHT_SOURCE_LABELS: Record<WeightSource, string> = {
  scale: "Tərəzi",
  document: "Sənəd",
  none: "Yoxdur",
  onec: "Tarixi Excel idxalı", // the key is historical and stays
};

export const ORIGIN_LABELS: Record<RecordOrigin, string> = {
  panel: "Paneldə yaradılıb",
  historical_excel: "Tarixi Excel idxalı",
};

export const STATUS_LABELS: Record<RecordStatus, string> = {
  active: "Aktiv",
  cancelled: "Ləğv edildi",
  archive_import: "Arxiv (idxal)",
  pending_check: "Yoxlama gözləyir",
};

export const UNIT_LABELS: Record<Unit, string> = {
  kg: "kq",
  ton: "ton",
  m3: "m³",
  pcs: "ədəd",
  pallet: "palet",
  sack: "kisə",
  m: "metr",
  m2: "m²",
  l: "litr",
  set: "dəst",
  roll: "rulon",
  pack: "paçka",
};

export const RECORD_FIELD_KEYS = [
  "direction",
  "entryAt",
  "exitAt",
  "plateNumber",
  "vehicleMake",
  "driverName",
  "driverPhone",
  "senderCompany",
  "receiverCompany",
  "project",
  "documentNo",
  "productName",
  "quantity",
  "unit",
  "tareKg",
  "grossKg",
  "netKg",
  "documentWeightKg",
  "weightSource",
  "receivedBy",
  "note",
] as const;
export type RecordFieldKey = (typeof RECORD_FIELD_KEYS)[number];

export const RECORD_FIELD_LABELS: Record<RecordFieldKey, string> = {
  direction: "İstiqamət",
  entryAt: "Giriş vaxtı",
  exitAt: "Çıxış vaxtı",
  plateNumber: "NV nömrəsi",
  vehicleMake: "NV markası",
  driverName: "Sürücü",
  driverPhone: "Sürücü telefonu",
  senderCompany: "Göndərən şirkət",
  receiverCompany: "Qəbul edən şirkət",
  project: "Layihə",
  documentNo: "Sənəd №",
  productName: "Malın adı",
  quantity: "Miqdar",
  unit: "Vahid",
  tareKg: "Tara (kq)",
  grossKg: "Brutto (kq)",
  netKg: "Netto (kq)",
  documentWeightKg: "Sənəd üzrə çəki (kq)",
  weightSource: "Çəki mənbəyi",
  receivedBy: "Təhvil alan",
  note: "Qeyd",
};

/**
 * Keys that appear in a record's change history (and in older correction
 * requests) but are not form fields. The order number left every form in
 * v2.6; a record that already has a value keeps it and its history.
 */
export const EXTRA_FIELD_LABELS: Record<string, string> = {
  status: "Status",
  operationType: "Əməliyyat növü",
  lines: "Mallar",
  order1cNo: "Sifariş №",
  receiptNo: "Qəbz №",
  grossReading: "Yekun Brutto oxunuşu",
  tareReading: "Yekun Tara oxunuşu",
};

export const READING_KIND_LABELS: Record<ReadingKind, string> = {
  gross: "Brutto",
  tare: "Tara",
};

export function fieldLabel(key: string): string {
  return (
    (RECORD_FIELD_LABELS as Record<string, string>)[key] ??
    EXTRA_FIELD_LABELS[key] ??
    key
  );
}

// Columns: scale | invoice | act | machinery | customs | entry_decl | release_act
const TYPE_ORDER: OperationType[] = [
  "scale",
  "invoice",
  "act",
  "machinery",
  "customs",
  "entry_decl",
  "release_act",
];

const M: FieldRule = "required";
const O: FieldRule = "optional";
const A: FieldRule = "auto";
const X: FieldRule = "absent";

// Feedback round 2 (02.11.2026, Excel operator): the make is typed by hand for
// document records (vehicle card is still auto-filled from it); driver phone
// and "received by" are dropped from every form; quantity/unit are optional
// for document records and the machinery quantity is editable.
// Feedback round 5 (02.11.2026, weighbridge operator): the make is typed by
// hand for scale records too and the document № is gone from the scale form.
// The base rules support historical and admin records. Only the operator's
// new scale form chooses the first reading by direction (see below).
// v2.6: a weight is never typed — tareKg / grossKg stand for "an indicator
// reading of that kind"; the order number is not a field any more.
const MATRIX: Record<RecordFieldKey, FieldRule[]> = {
  direction: [M, M, M, M, M, A, A],
  entryAt: [M, M, M, M, M, M, O],
  exitAt: [O, O, O, O, O, O, M],
  plateNumber: [M, M, M, M, M, M, M],
  vehicleMake: [O, O, O, O, O, O, O],
  driverName: [M, M, O, M, M, M, M],
  driverPhone: [X, X, X, X, X, X, X],
  senderCompany: [M, M, M, M, M, M, M],
  receiverCompany: [O, M, O, O, M, M, O],
  project: [M, M, O, O, M, M, O],
  documentNo: [X, M, M, X, M, M, M],
  productName: [M, M, M, M, M, M, M],
  quantity: [O, O, O, O, O, O, O],
  unit: [A, O, O, A, O, O, O],
  tareKg: [O, X, X, X, X, X, X], // at least one of Tara/Brutto at entry, both after exit (checked in records.ts)
  grossKg: [O, X, X, X, X, X, X],
  netKg: [A, X, X, X, X, X, X],
  documentWeightKg: [X, O, O, X, O, O, O],
  weightSource: [A, A, A, A, A, A, A],
  receivedBy: [X, X, X, X, X, X, X],
  note: [O, O, O, O, O, O, O],
};

export const FIELD_RULES: Record<
  OperationType,
  Record<RecordFieldKey, FieldRule>
> = (() => {
  const out = {} as Record<OperationType, Record<RecordFieldKey, FieldRule>>;
  TYPE_ORDER.forEach((type, i) => {
    const rules = {} as Record<RecordFieldKey, FieldRule>;
    for (const key of RECORD_FIELD_KEYS) rules[key] = MATRIX[key][i]!;
    out[type] = rules;
  });
  const unassigned = {} as Record<RecordFieldKey, FieldRule>;
  for (const key of RECORD_FIELD_KEYS) unassigned[key] = O;
  unassigned.plateNumber = M;
  unassigned.vehicleMake = A;
  unassigned.netKg = A;
  unassigned.weightSource = A;
  out.unassigned = unassigned;
  // A paper receipt is a document record, not a weighbridge trip.
  out.scale_receipt = { ...out.invoice };
  return out;
})();

/** New registration form rules only. The base matrix is retained for historical
 * data, admin forms, and existing corrections. The scale's weighing rules are
 * not relaxed. */
export function operatorRegistrationRules(type: OperationType, role: Role, direction: Direction): Record<RecordFieldKey, FieldRule> {
  const base = FIELD_RULES[type];
  if (role !== "op_1c" && role !== "op_excel") return base;
  const rules = { ...base, senderCompany: O, receiverCompany: O, project: O };
  const first = type === "scale" ? operatorFirstReading(role, direction) : null;
  if (first) {
    rules.grossKg = first === "gross" ? M : X;
    rules.tareKg = first === "tare" ? M : X;
  }
  if (role === "op_excel" && type !== "scale") {
    if (type === "invoice") rules.documentNo = O;
    rules.documentWeightKg = type === "scale_receipt" ? O : X;
    if (type === "scale_receipt") {
      rules.quantity = X;
      rules.unit = X;
    }
    // Document registration captures only the timestamp for its direction.
    rules.entryAt = direction === "out" ? X : M;
    rules.exitAt = direction === "out" ? M : X;
  }
  return rules;
}

export const AUTO_WEIGHT_SOURCE: Record<OperationType, WeightSource> = {
  scale: "scale",
  scale_receipt: "document",
  invoice: "document",
  act: "document",
  machinery: "none",
  customs: "document",
  entry_decl: "document",
  release_act: "document",
  unassigned: "none",
};

/**
 * Fields an operator may ask to correct. Weights are not here: a weight only
 * comes from the indicator, and the way to change the calculation is to choose
 * another stored reading.
 */
export const CORRECTABLE_FIELDS: string[] = [
  "direction",
  "entryAt",
  "exitAt",
  "plateNumber",
  "driverName",
  "driverPhone",
  "senderCompany",
  "receiverCompany",
  "project",
  "documentNo",
  "productName",
  "quantity",
  "unit",
  "documentWeightKg",
  "receivedBy",
  "note",
];

export const EXPORT_COLUMNS: string[] = [
  "Tarix",
  "Giriş vaxtı",
  "Çıxış vaxtı",
  "Əməliyyat növü",
  "İstiqamət",
  "NV nömrəsi",
  "NV markası",
  "Sürücü",
  "Göndərən",
  "Qəbul edən",
  "Layihə",
  "Sənəd №",
  "Qəbz №",
  "Malın adı",
  "Miqdar",
  "Vahid",
  "Tara",
  "Brutto",
  "Netto",
  "Sənəd üzrə çəki",
  "Təhvil alan",
  "Qeyd",
];

/**
 * What a column of a historical detail sheet can be: a record field, or one
 * of the targets only the import knows — the type cell, the day of the
 * operation, the receipt number of the old bookkeeping, the person who kept
 * it (stays at the front of the note) and the order number older rows carry.
 * «Giriş vaxtı» / «Çıxış vaxtı» take a date column, a time column or both.
 */
export const IMPORT_TARGET_LABELS = {
  operationTypeLabel: "Əməliyyat növü",
  operationDate: "Tarix",
  entryAt: "Giriş vaxtı (tarix və ya saat)",
  exitAt: "Çıxış vaxtı (tarix və ya saat)",
  direction: RECORD_FIELD_LABELS.direction,
  plateNumber: RECORD_FIELD_LABELS.plateNumber,
  vehicleMake: RECORD_FIELD_LABELS.vehicleMake,
  driverName: RECORD_FIELD_LABELS.driverName,
  driverPhone: RECORD_FIELD_LABELS.driverPhone,
  senderCompany: RECORD_FIELD_LABELS.senderCompany,
  receiverCompany: RECORD_FIELD_LABELS.receiverCompany,
  project: RECORD_FIELD_LABELS.project,
  documentNo: RECORD_FIELD_LABELS.documentNo,
  originalReceiptNo: "İlkin qəbz №",
  productName: RECORD_FIELD_LABELS.productName,
  quantity: RECORD_FIELD_LABELS.quantity,
  unit: RECORD_FIELD_LABELS.unit,
  tareKg: "Tara",
  grossKg: "Brutto",
  netKg: "Netto",
  documentWeightKg: "Sənəd üzrə çəki",
  receivedBy: RECORD_FIELD_LABELS.receivedBy,
  note: RECORD_FIELD_LABELS.note,
  registrarName: "Qeydiyyatı aparan",
  order1cNo: "Sifariş №",
} as const;
export type ImportTarget = keyof typeof IMPORT_TARGET_LABELS;

/** What a column of a sheet that only gives totals of periods can be. */
export const IMPORT_TOTAL_TARGET_LABELS = {
  periodLabel: "Dövr",
  periodFrom: "Dövrün başlanğıcı",
  periodTo: "Dövrün sonu",
  totalLabel: "Nəyin cəmi",
  totalValue: "Cəm",
  totalUnit: "Vahid",
} as const;
export type ImportTotalTarget = keyof typeof IMPORT_TOTAL_TARGET_LABELS;

function labeled<K extends string>(labels: Record<K, string>) {
  return (Object.keys(labels) as K[]).map((key) => ({
    key,
    label: labels[key],
  }));
}

export function buildMeta() {
  return {
    operationTypes: labeled(OPERATION_TYPE_LABELS),
    directions: labeled(DIRECTION_LABELS),
    units: labeled(UNIT_LABELS),
    statuses: labeled(STATUS_LABELS),
    weightSources: labeled(WEIGHT_SOURCE_LABELS),
    origins: labeled(ORIGIN_LABELS),
    importTargets: labeled(IMPORT_TARGET_LABELS),
    importTotalTargets: labeled(IMPORT_TOTAL_TARGET_LABELS),
    roles: labeled(ROLE_LABELS),
    recordFields: RECORD_FIELD_KEYS.map((key) => ({
      key,
      label: RECORD_FIELD_LABELS[key],
    })),
    historyFields: labeled(EXTRA_FIELD_LABELS),
    fieldRules: FIELD_RULES,
    correctableFields: CORRECTABLE_FIELDS,
    exportColumns: EXPORT_COLUMNS,
  };
}
