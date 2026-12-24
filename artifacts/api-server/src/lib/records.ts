import { extraProjectRows, insertProjects, prepareProjectEdit, projectChange, resolveExtraProjects, saveProjectEdit, type ExtraProject } from "./record-projects";
import { catalogName } from "./catalog-aliases";
import type { TemplateRow } from "./registration-templates";
import { enforceRestrictions } from "./restrictions";
import { recordAdmin } from "./record-admin";
import { hasCompletedWeighing, operatorExitReading } from "@workspace/scale";
import { combine, rawRows, runSnapshot, selectedRows, type SummaryQuery } from "./summary-query";
import { getTableColumns, and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import {
  db,
  recordsTable,
  recordLinesTable,
  recordVersionsTable,
  correctionRequestsTable,
  usersTable,
  vehiclesTable,
  receiptPrintsTable,
  importRowsTable,
  type WeightSource,
  type RecordRow,
  type RecordLineRow,
  type RecordVersionRow,
  type ScaleReadingRow,
  type InsertRecord,
  scaleReadingsTable,
  activityLogTable,
  type FieldChange,
  type OperationType,
  type Direction,
  type Unit,
  type User,
  type ChangeType,
  type CargoDirection,
} from "@workspace/db";
import {
  FIELD_RULES,
  operatorRegistrationRules,
  AUTO_WEIGHT_SOURCE,
  RECORD_FIELD_LABELS,
  DIRECTION_LABELS,
  UNIT_LABELS,
  WEIGHT_SOURCE_LABELS,
  OPERATION_TYPE_LABELS,
  type RecordFieldKey,
} from "./meta";
import {
  formCatalogQuery,
  completeFormCatalog,
  resolveCompany,
  resolveDriver,
  resolveProduct,
  resolveProject,
  resolveVehicle,
  cleanName,
  normalizePlate,
} from "./catalogs";
import { bakuDateString, formatBakuDateTime } from "./time";
import { hasPermission, visibleOperationTypes } from "./permissions";
import { HttpError } from "./http-error";
import { FIELD_MAX, phoneProblem, timeProblem, tooLong } from "./field-limits";
import { checkLinkedDispatch, linkRecordInTx, newCargoWrites, numberedCargoWrites, readCargoChoice, type CargoChoice, type CargoLinkOutcome } from "./cargo-links";
import { automaticCargoDirection } from "./cargo-registration";
import { reconcileEditedWarehouseRecord } from "./cargo-reconcile";
import {
  type ReadingInput,
  type VerifiedReading,
  describeReading,
  verifyReadings,
  requireConfirmedConnection,
  rejectStoredReadings,
  storedReadingsQuery,
  assertUnusedReading,
  storingReadings,
  insertReadings,
  lastOfKind,
  loadReadingRows,
  finalPair,
  readingChanges,
  nextReceiptNo,
  loadReceiptPrints,
} from "./readings";

export { HttpError } from "./http-error";
export type { ReadingInput } from "./readings";

// ---------------------------------------------------------------- types

export type LineInput = {
  productId?: number | null;
  productName: string;
  quantity?: number | null;
  unit?: Unit | null;
  /** Historical records only: the unit as the source writes it, sent back unchanged when the unit was not edited. */
  unitText?: string | null;
  documentWeightKg?: number | null;
};

export type RecordInput = {
  operationType: OperationType;
  direction?: Direction | null;
  entryAt?: Date | null;
  exitAt?: Date | null;
  plateNumber: string;
  vehicleMake?: string | null;
  driverId?: number | null;
  driverName?: string | null;
  driverPhone?: string | null;
  senderCompanyId?: number | null;
  senderCompanyName?: string | null;
  receiverCompanyId?: number | null;
  receiverCompanyName?: string | null;
  projectId?: number | null;
  projectName?: string | null;
  additionalProjectNames?: string[];
  documentNo?: string | null;
  /**
   * Weighbridge records only: every weight taken from the indicator, in the
   * order taken. A weight never arrives as a plain number, and an edit never
   * carries readings — only creation and exit do.
   */
  readings?: ReadingInput[] | null;
  documentWeightKg?: number | null;
  receivedBy?: string | null;
  note?: string | null;
  lines: LineInput[];
  /**
   * Mərkəzi Anbar: the cargo a new record belongs to — one that exists, or a
   * new one opened with this direction. Creation only; a saved record is
   * linked from its card.
   */
  cargo?: { cargoId?: number | null; direction?: CargoDirection | null } | null;
};

export type SerializedLine = {
  id: number;
  productId: number | null;
  productName: string;
  quantity: number | null;
  unit: Unit | null;
  unitText: string | null;
  documentWeightKg: number | null;
  sortOrder: number;
};

export type SerializedRecord = ReturnType<typeof serializeOne>;

// ---------------------------------------------------------------- helpers

/**
 * "On site" (entry registered, exit not yet) is tracked only for weighbridge
 * records: the truck is weighed on the way in and again on the way out, in
 * every direction (loaded in → empty out, or empty in → loaded out). Document
 * records (Qaimə, Akt, Texnika, customs…) are plain registrations made by the
 * Excel operator — nobody registers an exit for them, so they must never pile
 * up in the live list (feedback round 2, 02.11.2026).
 *
 * Only an entry opened in the panel counts: a row of the historical Excel
 * bookkeeping whose exit time is empty is not a truck on site (v2.6).
 */
export function isOnSite(r: Pick<RecordRow, "status" | "exitAt" | "operationType" | "origin">): boolean {
  return (
    r.origin === "panel" &&
    r.operationType === "scale" &&
    (r.status === "active" || r.status === "pending_check") &&
    r.exitAt === null
  );
}

export const onSiteCondition: SQL = and(
  eq(recordsTable.origin, "panel"),
  eq(recordsTable.operationType, "scale"),
  inArray(recordsTable.status, ["active", "pending_check"]),
  sql`${recordsTable.exitAt} IS NULL`,
)!;

/** A record taken from the Excel bookkeeping kept before the system — an old «arxiv (idxal)» row included. */
export function isHistorical(r: Pick<RecordRow, "origin" | "status">): boolean {
  return r.origin === "historical_excel" || r.status === "archive_import";
}

/**
 * Where the stored weight of a historical record comes from. It is never an
 * indicator reading: a row with Tara, Brutto or Netto carries the weight of
 * the old bookkeeping, a row with only a document weight — the document's.
 */
export function historicalWeightSource(r: {
  tareKg: number | null;
  grossKg: number | null;
  netKg: number | null;
  documentWeightKg: number | null;
}): WeightSource {
  if (r.tareKg !== null || r.grossKg !== null || r.netKg !== null) return "onec";
  return r.documentWeightKg !== null ? "document" : "none";
}

/**
 * Row filter for what a user may see: operators only see the records of their
 * own kind of work (weighbridge → scale, Excel → documents), everyone else sees all.
 * Returns `undefined` when no restriction applies.
 */
export const BIN_TAG = "[sb-bin]";
export const outsideBin = sql`${recordsTable.cancelReason} is distinct from ${BIN_TAG}`;
export function recordScope(user: Pick<User, "role">): SQL | undefined {
  const types = visibleOperationTypes(user.role);
  if (!types) return outsideBin;
  return types.length ? and(outsideBin, inArray(recordsTable.operationType, types)) : sql`false`;
}

export function canSeeRecord(user: Pick<User, "role">, r: Pick<RecordRow, "operationType">): boolean {
  const types = visibleOperationTypes(user.role);
  return (!("cancelReason" in r) || r.cancelReason !== BIN_TAG) && (!types || types.includes(r.operationType));
}

/**
 * Effective date of a record: entry time, or exit time when no entry. A
 * historical record whose source gives no time for either is placed by its
 * operation date.
 */
export const effectiveAt: SQL = sql`coalesce(${recordsTable.entryAt}, ${recordsTable.exitAt}, ${recordsTable.operationDate}, ${recordsTable.createdAt})`;

export function autoDirection(type: OperationType, given: Direction | null | undefined): Direction {
  if (type === "entry_decl") return "in";
  if (type === "release_act") return "out";
  return given ?? "in";
}

export function computeNet(
  type: OperationType,
  tare: number | null,
  gross: number | null,
): number | null {
  if (type !== "scale") return null;
  if (tare === null || gross === null) return null;
  return Math.round((gross - tare) * 1000) / 1000;
}

function numOrNull(v: number | null | undefined): number | null {
  return v === undefined || v === null || Number.isNaN(v) ? null : v;
}

// ---------------------------------------------------------------- validation

/**
 * `kept` is the stored record of an edit: a text or a time that the edit leaves exactly as stored is not asked again,
 * so an old record with an odd value stays editable in its other fields.
 */
export function validateRecordInput(input: RecordInput, kept?: Partial<Pick<RecordRow, "driverName" | "driverPhone" | "senderCompanyName" | "receiverCompanyName" | "projectName" | "documentNo" | "receivedBy" | "note" | "vehicleMake" | "entryAt" | "exitAt" | "documentWeightKg">>, rules = FIELD_RULES[input.operationType], historical = false): string[] {
  const type = input.operationType;
  const direction = autoDirection(type, input.direction);
  const errors: string[] = [];
  // A newly permitted blank field must not prevent later unrelated edits.
  // A previously populated required field is still checked on admin edits.
  const keptOptional: Partial<Record<RecordFieldKey, keyof NonNullable<typeof kept>>> = {
    senderCompany: "senderCompanyName", receiverCompany: "receiverCompanyName", project: "projectName",
    ...(type === "invoice" ? { documentNo: "documentNo" as const } : {}),
  };
  const req = (key: RecordFieldKey, present: boolean) => {
    const previousKey = keptOptional[key];
    const previous = previousKey ? kept?.[previousKey] : undefined;
    const previouslyBlank = !!kept && !!previousKey && (previous == null || (typeof previous === "string" && !previous.trim()));
    if (rules[key] === "required" && !present && !previouslyBlank)
      errors.push(`${RECORD_FIELD_LABELS[key]} məcburidir`);
    if (rules[key] === "absent" && present && key !== "direction")
      errors.push(`${RECORD_FIELD_LABELS[key]} bu əməliyyat növündə doldurulmur`);
  };
  const has = (s: string | null | undefined) => !!cleanName(s);
  const hasN = (n: number | null | undefined) => n !== null && n !== undefined && !Number.isNaN(n);

  req("plateNumber", has(input.plateNumber));
  if (has(input.plateNumber) && normalizePlate(input.plateNumber).length < 2)
    errors.push("NV nömrəsi düzgün deyil");
  req("driverName", has(input.driverName) || !!input.driverId);
  req("senderCompany", has(input.senderCompanyName) || !!input.senderCompanyId);
  req("receiverCompany", has(input.receiverCompanyName) || !!input.receiverCompanyId);
  req("project", has(input.projectName) || !!input.projectId);
  req("documentNo", has(input.documentNo));
  // A weight is an indicator reading: only weighbridge records may carry one.
  // (How many and which — at least one at entry, both after exit — is checked
  // where the readings are stored: createRecord and registerExit.)
  const readingKinds = new Set((input.readings ?? []).map((r) => r.kind));
  req("tareKg", readingKinds.has("tare"));
  req("grossKg", readingKinds.has("gross"));
  req("documentWeightKg", hasN(input.documentWeightKg));

  // Sizes: a name, a number or a note has a sensible length, a phone is a phone, a weight is not below zero.
  const same = (key: keyof NonNullable<typeof kept>, value: unknown) => kept !== undefined && (kept[key] ?? null) === (value ?? null);
  const textLimit = (key: keyof NonNullable<typeof kept>, label: string, value: string | null | undefined, max: number) => {
    const v = cleanName(value);
    const problem = same(key, value) || same(key, v) ? null : tooLong(label, v, max);
    if (problem) errors.push(problem);
  };
  textLimit("vehicleMake", RECORD_FIELD_LABELS.vehicleMake, input.vehicleMake, FIELD_MAX.make);
  textLimit("driverName", RECORD_FIELD_LABELS.driverName, input.driverName, FIELD_MAX.name);
  textLimit("senderCompanyName", RECORD_FIELD_LABELS.senderCompany, input.senderCompanyName, FIELD_MAX.name);
  textLimit("receiverCompanyName", RECORD_FIELD_LABELS.receiverCompany, input.receiverCompanyName, FIELD_MAX.name);
  textLimit("projectName", RECORD_FIELD_LABELS.project, input.projectName, FIELD_MAX.name);
  textLimit("documentNo", RECORD_FIELD_LABELS.documentNo, input.documentNo, FIELD_MAX.documentNo);
  textLimit("receivedBy", RECORD_FIELD_LABELS.receivedBy, input.receivedBy, FIELD_MAX.receivedBy);
  textLimit("note", RECORD_FIELD_LABELS.note, input.note, FIELD_MAX.note);
  if (!same("driverPhone", input.driverPhone) && !same("driverPhone", cleanName(input.driverPhone))) {
    const problem = phoneProblem(RECORD_FIELD_LABELS.driverPhone, cleanName(input.driverPhone));
    if (problem) errors.push(problem);
  }
  if (hasN(input.documentWeightKg) && input.documentWeightKg! < 0 && !same("documentWeightKg", input.documentWeightKg))
    errors.push(`${RECORD_FIELD_LABELS.documentWeightKg} mənfi ola bilməz`);
  for (const [key, label, value] of [["entryAt", RECORD_FIELD_LABELS.entryAt, input.entryAt], ["exitAt", RECORD_FIELD_LABELS.exitAt, input.exitAt]] as const) {
    if (same(key, value ?? null) || (value && kept?.[key] && value.getTime() === kept[key]!.getTime())) continue;
    const problem = timeProblem(label, value, Date.now(), historical);
    if (problem) errors.push(problem);
  }

  if (rules.entryAt === "absent") req("entryAt", !!input.entryAt);
  if (rules.exitAt === "absent") req("exitAt", !!input.exitAt);
  // Direction-dependent times. A weighbridge trip always starts with an entry,
  // whatever the direction; document records in the "out" direction are
  // registered at the moment the truck leaves.
  if (type === "scale") {
    if (!input.entryAt) errors.push("Giriş vaxtı məcburidir");
  } else if (direction === "out") {
    if (!input.exitAt) errors.push("Çıxış vaxtı məcburidir");
  } else if (rules.entryAt === "required" && !input.entryAt) {
    errors.push("Giriş vaxtı məcburidir");
  }
  if (input.entryAt && input.exitAt && input.exitAt < input.entryAt)
    errors.push("Çıxış vaxtı giriş vaxtından əvvəl ola bilməz");

  // Lines
  if (!input.lines || input.lines.length === 0) {
    errors.push("Ən azı bir mal sətri olmalıdır");
  } else {
    if (type === "machinery" && input.lines.length > 1)
      errors.push("Texnika qeydində yalnız bir sətir ola bilər");
    input.lines.forEach((line, i) => {
      const n = i + 1;
      if (!has(line.productName)) errors.push(`${n}-ci sətir: Malın adı məcburidir`);
      if (rules.quantity === "required" && !hasN(line.quantity))
        errors.push(`${n}-ci sətir: Miqdar məcburidir`);
      if (rules.quantity === "absent" && hasN(line.quantity)) req("quantity", true);
      if (hasN(line.quantity) && line.quantity! < 0)
        errors.push(`${n}-ci sətir: Miqdar mənfi ola bilməz`);
      if (hasN(line.documentWeightKg) && line.documentWeightKg! < 0)
        errors.push(`${n}-ci sətir: Sənəd üzrə çəki mənfi ola bilməz`);
      const lineName = cleanName(line.productName);
      if (lineName && lineName.length > FIELD_MAX.name) errors.push(`${n}-ci sətir: ${RECORD_FIELD_LABELS.productName} ən çoxu ${FIELD_MAX.name} simvol ola bilər`);
      if (rules.unit === "required" && !line.unit)
        errors.push(`${n}-ci sətir: Vahid məcburidir`);
      if (rules.unit === "absent" && line.unit) req("unit", true);
      if (rules.documentWeightKg === "absent" && hasN(line.documentWeightKg))
        errors.push(`${n}-ci sətir: Sənəd üzrə çəki bu növdə doldurulmur`);
    });
  }
  return errors;
}

/** Documents use the current Baku day. Queued scale trips are checked
 * against the date of the original capture, not the day they reconnect. */
export function registrationDateProblem(input: RecordInput, actor: Pick<User, "role">, now = new Date()): string | null {
  if (recordAdmin(actor)) return null;
  const expected = bakuDateString(now);
  for (const date of [input.entryAt, input.exitAt]) {
    if (date && Number.isFinite(date.getTime()) && bakuDateString(date) !== expected)
      return "Qeydiyyat tarixi cari Bakı tarixi olmalıdır";
  }
  return null;
}

// ---------------------------------------------------------------- duplicate Qaimə

function duplicateInvoiceFilter(no: string, excludeId?: number) {
  const conds: SQL[] = [
    eq(recordsTable.operationType, "invoice"),
    ne(recordsTable.status, "cancelled"),
    sql`lower(${recordsTable.documentNo}) = ${no.toLowerCase()}`,
  ];
  if (excludeId) conds.push(ne(recordsTable.id, excludeId));
  return and(...conds);
}

// Check for an existing invoice before creating catalog entries. The check
// under the transaction lock below is still authoritative for concurrent saves.
function invoiceCheck(no: string, excludeId?: number) {
  return db.select({ id: recordsTable.id }).from(recordsTable)
    .where(duplicateInvoiceFilter(no, excludeId)).orderBy(desc(recordsTable.id)).limit(1);
}

function rejectDuplicate(id: number): never {
  throw new HttpError(409, `Bu Qaimə nömrəsi artıq mövcuddur (qeyd №${id})`, { existingRecordId: id });
}

// The session query may carry these reads. No write or validation decision
// is performed there. Apply the checks only after the form was validated.
type RegistrationRead = {
  known: ReturnType<ReturnType<typeof formCatalogQuery>["decode"]>;
  hit?: { recordId: number };
  duplicate?: number;
  guard?: boolean;
};

export function registrationQuery(input: RecordInput, excludeId?: number): SummaryQuery<RegistrationRead> {
  const lookup = registrationLookup(input, excludeId);
  if (excludeId || process.env.SEABREEZE_REGISTRATION_GUARD === "0") return lookup;
  // Piggyback on the authorized lookup. Older databases and API roles without
  // the private helper use the original transaction, with no failed INSERT.
  const capability = rawRows<{ available: boolean }>(sql`select exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'sb_registration' and p.proname = 'reserve_v1'
      and n.nspowner = current_user::regrole and p.proowner = n.nspowner
      and p.provolatile = 'v' and not p.prosecdef and p.prorettype = 'integer'::regtype
      and p.pronargs = 2 and p.proargtypes[0] = 'text'::regtype and p.proargtypes[1] = 'boolean'::regtype
      and obj_description(p.oid, 'pg_proc') = 'sb-registration-v1:' || md5(p.prosrc)
      and has_schema_privilege(n.oid, 'usage') and has_function_privilege(p.oid, 'execute')
      and current_setting('transaction_isolation') = 'read committed'
      and to_regclass('records') = to_regclass('public.records')
      and to_regclass('warehouse_cargo') = to_regclass('public.warehouse_cargo')
  ) as available`);
  return combine([lookup, capability], (read, [row]) => ({ ...read, guard: row?.available === true }));
}

function registrationLookup(input: RecordInput, excludeId?: number): SummaryQuery<RegistrationRead> {
  const catalog = formCatalogQuery(input);
  if (input.operationType === "scale" && input.readings?.length)
    return combine([catalog, storedReadingsQuery(input.readings)], (known, [hit]) => ({ known, hit }));
  const no = input.operationType === "invoice" && cleanName(input.documentNo);
  if (!no) return combine([catalog], known => ({ known }));
  const check = selectedRows({ id: recordsTable.id }, invoiceCheck(no, excludeId));
  return combine([catalog, check], (known, [dup]) => ({ known, duplicate: dup?.id }));
}

export async function findDuplicateInvoice(
  documentNo: string,
  excludeId?: number,
  exec: Pick<typeof db, "select"> = db,
): Promise<RecordRow | null> {
  const no = cleanName(documentNo);
  if (!no) return null;
  const [row] = await exec
    .select()
    .from(recordsTable)
    .where(duplicateInvoiceFilter(no, excludeId))
    .orderBy(desc(recordsTable.id))
    .limit(1);
  return row ?? null;
}

function invoiceLock(no: string) {
  return sql`pg_advisory_xact_lock(hashtextextended(${"invoice:" + no.toLowerCase()}, 760033))`;
}

/**
 * Inside the transaction that stores a Qaimə: waits for any other transaction storing the same number, then looks again.
 * The check made before the transaction cannot see a record another request is just committing; this one can.
 */
async function assertInvoiceNoFree(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], documentNo: string, excludeId?: number): Promise<void> {
  const no = cleanName(documentNo);
  if (!no) return;
  await tx.execute(sql`select ${invoiceLock(no)}`);
  const dup = await findDuplicateInvoice(no, excludeId, tx);
  if (dup) rejectDuplicate(dup.id);
}

/**
 * Inside the transaction that stores an entry: waits for any other entry of the same plate, then looks for an open trip.
 * Two entries sent at the same moment cannot both pass.
 */
async function assertNotOnSite(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], plateNumber: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"onsite:" + plateNumber}, 760034))`);
  const [open] = await tx
    .select({ id: recordsTable.id })
    .from(recordsTable)
    .where(and(onSiteCondition, eq(recordsTable.plateNumber, plateNumber)))
    .orderBy(desc(recordsTable.id))
    .limit(1);
  if (open)
    throw new HttpError(409, `Bu maşın artıq ərazidədir (qeyd №${open.id}). Əvvəlcə onun çıxışını qeyd edin`, { existingRecordId: open.id });
}

// ---------------------------------------------------------------- building rows

/**
 * The columns a form decides. Weights, the readings they come from, the
 * receipt number and the old order number are not among them: creation and
 * exit set the first three from indicator readings, an edit leaves all of
 * them exactly as they are.
 */
export type RecordFormValues = Pick<RecordRow,
  "operationType" | "direction" | "status" | "entryAt" | "exitAt" | "plateNumber" | "vehicleId" |
  "vehicleMake" | "driverId" | "driverName" | "driverPhone" | "senderCompanyId" | "senderCompanyName" |
  "receiverCompanyId" | "receiverCompanyName" | "projectId" | "projectName" | "documentNo" |
  "documentWeightKg" | "weightSource" | "receivedBy" | "note" | "createdById" | "version">;

type NewLine = Omit<RecordLineRow, "id" | "recordId" | "unitText">;

export async function buildRecordValues(
  input: RecordInput,
  actor: User,
  rules = FIELD_RULES[input.operationType],
  excludeId?: number,
  prepared?: RegistrationRead,
): Promise<{ record: RecordFormValues; lines: NewLine[]; vehicleId: number | null; guard?: boolean }> {
  const type = input.operationType;
  const direction = autoDirection(type, input.direction);

  // The operator may type the make when the vehicle card has none (or override it for this record).
  const typedMake = rules.vehicleMake === "absent" ? null : cleanName(input.vehicleMake);
  const { known, hit, duplicate, guard } = prepared ?? await runSnapshot(registrationQuery(input, excludeId));
  if (duplicate != null) rejectDuplicate(duplicate);
  assertUnusedReading(hit);
  const units = input.lines.map((line): Unit | null => {
    if (type === "machinery") return "pcs";
    const unit = rules.unit === "absent" ? null : line.unit ?? null;
    return type === "scale" && !unit ? "kg" : unit;
  });
  if (excludeId == null) await completeFormCatalog(input, known, actor.id, typedMake, units);
  const phone = cleanName(input.driverPhone);
  const inlineVehicle = excludeId == null && !known.vehicle && typedMake;
  const [vehicle, driver, project] = await Promise.all([
    inlineVehicle
      ? { id: null, plateNumber: normalizePlate(input.plateNumber), make: typedMake }
      : known.vehicle && (!typedMake || known.vehicle.make)
        ? known.vehicle : resolveVehicle(input.plateNumber, typedMake, actor.id),
    known.driver && (!phone || phone === known.driver.phone)
      ? known.driver : resolveDriver(input.driverId, input.driverName, input.driverPhone, actor.id),
    known.project ?? resolveProject(input.projectId, input.projectName, actor.id),
  ]);
  // Preserve creation order if the same new company is typed on both sides.
  const sender = known.sender ?? await resolveCompany(input.senderCompanyId, input.senderCompanyName, actor.id);
  const receiver = known.receiver ?? await resolveCompany(input.receiverCompanyId, input.receiverCompanyName, actor.id);

  const lines: NewLine[] = [];
  let lineDocWeight = 0;
  let anyLineDocWeight = false;
  for (let i = 0; i < input.lines.length; i++) {
    const l = input.lines[i]!;
    const unit = units[i]!;
    let quantity = rules.quantity === "absent" ? null : numOrNull(l.quantity);
    if (type === "machinery") quantity = quantity ?? 1;
    const product = known.products[i] ?? await resolveProduct(l.productId, l.productName, unit, actor.id);
    const docW = rules.documentWeightKg === "absent" ? null : numOrNull(l.documentWeightKg);
    if (docW !== null) {
      lineDocWeight += docW;
      anyLineDocWeight = true;
    }
    lines.push({
      productId: product?.id ?? null,
      productName: product?.name ?? cleanName(l.productName) ?? "",
      quantity,
      unit,
      documentWeightKg: docW,
      sortOrder: i,
    });
  }

  let documentWeightKg =
    rules.documentWeightKg === "absent" ? null : numOrNull(input.documentWeightKg);
  // A partial subtotal must not mask the other lines' kg/ton quantities.
  if (documentWeightKg === null && anyLineDocWeight && lines.every(l => l.documentWeightKg != null))
    documentWeightKg = lineDocWeight;

  const record: RecordFormValues = {
    operationType: type,
    direction,
    status: "active",
    entryAt: input.entryAt ?? null,
    exitAt: input.exitAt ?? null,
    plateNumber: vehicle.plateNumber,
    vehicleId: vehicle.id,
    vehicleMake: typedMake ?? vehicle.make,
    driverId: driver?.id ?? null,
    driverName: driver?.name ?? null,
    // The phone is not part of any form any more; keep what a record already has, but do not copy it from the driver card.
    driverPhone: rules.driverPhone === "absent" ? cleanName(input.driverPhone) : driver?.phone ?? cleanName(input.driverPhone),
    senderCompanyId: sender?.id ?? null,
    senderCompanyName: sender?.name ?? null,
    receiverCompanyId: receiver?.id ?? null,
    receiverCompanyName: receiver?.name ?? null,
    projectId: project?.id ?? null,
    projectName: project?.name ?? null,
    documentNo: rules.documentNo === "absent" ? null : cleanName(input.documentNo),
    documentWeightKg,
    weightSource: type !== "scale" && rules.documentWeightKg === "absent" ? "none" : AUTO_WEIGHT_SOURCE[type],
    receivedBy: cleanName(input.receivedBy),
    note: cleanName(input.note),
    createdById: actor.id,
    version: 1,
  };
  return { record, lines, vehicleId: vehicle.id, guard };
}

// ---------------------------------------------------------------- snapshot & diff

export type Snapshot = Record<string, string | null>;

function fmtNum(n: number | null | undefined): string | null {
  if (n === null || n === undefined) return null;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

/** The unit of a line as shown: the source spelling of a historical row as it is written, else the panel's own unit. */
export function lineUnitText(l: Pick<RecordLineRow, "unit"> & { unitText?: string | null }): string | null {
  return l.unitText ?? (l.unit ? UNIT_LABELS[l.unit] : null);
}

export function linesToText(
  lines: (Pick<RecordLineRow, "productName" | "quantity" | "unit" | "documentWeightKg"> & { unitText?: string | null })[],
): string {
  return lines
    .map((l) => {
      let s = l.productName;
      if (l.quantity !== null) s += ` × ${fmtNum(l.quantity)}`;
      const unit = lineUnitText(l);
      if (unit) s += ` ${unit}`;
      if (l.documentWeightKg !== null) s += ` (${fmtNum(l.documentWeightKg)} kq)`;
      return s;
    })
    .join("; ");
}

type SnapshotRecord = RecordFormValues & Pick<RecordRow, "order1cNo" | "receiptNo" | "tareKg" | "grossKg" | "netKg">;

export function snapshot(r: SnapshotRecord, lines: Parameters<typeof linesToText>[0]): Snapshot {
  const first = lines[0];
  return {
    operationType: OPERATION_TYPE_LABELS[r.operationType],
    direction: r.direction ? DIRECTION_LABELS[r.direction] : null,
    status: r.status,
    entryAt: r.entryAt ? formatBakuDateTime(r.entryAt) : null,
    exitAt: r.exitAt ? formatBakuDateTime(r.exitAt) : null,
    plateNumber: r.plateNumber,
    vehicleMake: r.vehicleMake,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    senderCompany: r.senderCompanyName,
    receiverCompany: r.receiverCompanyName,
    project: r.projectName,
    documentNo: r.documentNo,
    order1cNo: r.order1cNo,
    receiptNo: r.receiptNo,
    productName: first?.productName ?? null,
    quantity: fmtNum(first?.quantity),
    unit: first ? lineUnitText(first) : null,
    tareKg: fmtNum(r.tareKg),
    grossKg: fmtNum(r.grossKg),
    netKg: fmtNum(r.netKg),
    documentWeightKg: fmtNum(r.documentWeightKg),
    weightSource: WEIGHT_SOURCE_LABELS[r.weightSource],
    receivedBy: r.receivedBy,
    note: r.note,
    lines: linesToText(lines),
  };
}

export function diffSnapshots(before: Snapshot, after: Snapshot): FieldChange[] {
  const changes: FieldChange[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const b = before[key] ?? null;
    const a = after[key] ?? null;
    if (b !== a) changes.push({ field: key, before: b, after: a });
  }
  // when individual line fields changed, "lines" duplicates them — keep both but drop
  // the first-line fields if only the lines text changed (multi-line edits)
  return changes;
}

export async function addVersion(
  recordId: number,
  version: number,
  changeType: ChangeType,
  actor: User | null,
  changes: FieldChange[],
  reason: string | null = null,
  /** When the change was made, if that is not now (something done at the post without connection). */
  at?: Date,
): Promise<void> {
  if (actor?.role === "super_admin") return; // never leaves a trace
  await db.insert(recordVersionsTable).values(versionFields(recordId, version, changeType, actor, changes, reason, at));
}

function versionFields<T extends number | SQL<number>>(recordId: T, version: number, changeType: ChangeType,
  actor: User | null, changes: FieldChange[], reason: string | null, at?: Date) {
  return {
    recordId,
    version,
    changeType,
    changedById: actor?.id ?? null,
    changedByName: actor?.fullName ?? "Sistem",
    reason,
    changes,
    ...(at ? { changedAt: at } : {}),
  };
}

// ---------------------------------------------------------------- loading & serialization

export async function loadLines(recordIds: number[], exec: Pick<typeof db, "select"> = db): Promise<Map<number, RecordLineRow[]>> {
  const map = new Map<number, RecordLineRow[]>();
  if (recordIds.length === 0) return map;
  const rows = await exec
    .select()
    .from(recordLinesTable)
    .where(inArray(recordLinesTable.recordId, recordIds))
    .orderBy(recordLinesTable.sortOrder, recordLinesTable.id);
  for (const l of rows) {
    const arr = map.get(l.recordId) ?? [];
    arr.push(l);
    map.set(l.recordId, arr);
  }
  return map;
}

export async function loadUserNames(ids: (number | null)[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((v): v is number => v !== null))];
  const map = new Map<number, string>();
  if (unique.length === 0) return map;
  const rows = await db
    .select({ id: usersTable.id, fullName: usersTable.fullName })
    .from(usersTable)
    .where(inArray(usersTable.id, unique));
  for (const r of rows) map.set(r.id, r.fullName);
  return map;
}

// A display rank only. Entry time, a later exit, filters and page boundaries
// never change which earlier records this creator registered. An imported row
// has no panel author sequence. Explicit outer names avoid SQL alias shadowing.
function registrationRank(author: SQL, id: SQL) {
  return sql<number>`(select count(*)::int + 1 from records prior
    where prior.created_by_id = ${author} and prior.origin = 'panel' and prior.id < ${id})`;
}

const operatorNo = sql<number | null>`case when records.origin = 'panel' and records.created_by_id is not null
  then ${registrationRank(sql`records.created_by_id`, sql`records.id`)} end`;

async function loadRecordInfo(recordIds: number[]) {
  const map = new Map<number, { count: number; operatorNo: number | null; extraProjects: ExtraProject[] | null }>();
  if (recordIds.length === 0) return map;
  const c = correctionRequestsTable;
  const pending = db.select({ n: sql`count(*)::int` }).from(c)
    .where(and(eq(c.recordId, recordsTable.id), eq(c.status, "pending")));
  const rows = await db.select({ id: recordsTable.id, operatorNo, extraProjects: extraProjectRows, count: sql<number>`(${pending})` })
    .from(recordsTable).where(inArray(recordsTable.id, recordIds));
  for (const r of rows) map.set(r.id, r);
  return map;
}

function serializeOne(
  r: RecordRow & { operatorNo?: number | null; extraProjects?: ExtraProject[] | null },
  lines: RecordLineRow[],
  users: Map<number, string>,
  pending: number,
) {
  return {
    id: r.id,
    ...(r.operatorNo != null ? { operatorNo: r.operatorNo } : {}),
    operationType: r.operationType,
    direction: r.direction,
    status: r.status,
    origin: r.origin,
    operationDate: r.operationDate,
    entryAt: r.entryAt,
    exitAt: r.exitAt,
    plateNumber: r.plateNumber,
    vehicleId: r.vehicleId,
    vehicleMake: r.vehicleMake,
    driverId: r.driverId,
    driverName: r.driverName,
    driverPhone: r.driverPhone,
    senderCompanyId: r.senderCompanyId,
    senderCompanyName: r.senderCompanyName,
    receiverCompanyId: r.receiverCompanyId,
    receiverCompanyName: r.receiverCompanyName,
    projectId: r.projectId,
    projectName: r.projectName,
    ...(r.extraProjects?.length ? { extraProjects: r.extraProjects } : {}),
    documentNo: r.documentNo,
    order1cNo: r.order1cNo,
    receiptNo: r.receiptNo,
    originalReceiptNo: r.originalReceiptNo,
    tareKg: r.tareKg,
    grossKg: r.grossKg,
    netKg: r.netKg,
    grossReadingId: r.grossReadingId,
    tareReadingId: r.tareReadingId,
    documentWeightKg: r.documentWeightKg,
    weightSource: r.weightSource,
    receivedBy: r.receivedBy,
    note: r.note,
    cancelReason: r.cancelReason,
    cancelledAt: r.cancelledAt,
    cancelledByName: r.cancelledById ? (users.get(r.cancelledById) ?? null) : null,
    version: r.version,
    createdById: r.createdById,
    createdByName: r.createdById ? (users.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    importSessionId: r.importSessionId,
    isOnSite: isOnSite(r),
    pendingRequestCount: pending,
    clientKey: r.clientKey,
    receivedAt: r.receivedAt,
    lines: lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      productName: l.productName,
      quantity: l.quantity,
      unit: l.unit,
      unitText: l.unitText,
      documentWeightKg: l.documentWeightKg,
      sortOrder: l.sortOrder,
    })),
  };
}

/**
 * One bounded list read. Resolve each visible row's related data inside the
 * same PostgreSQL statement. The line and correction lookups use the record
 * ID indexes. Do not join lines into the outer list or change its paging.
 */
export async function recordPage(where: SQL | undefined, order: SQL[], limit: number, offset = 0) {
  return recordPageQuery(where, order, limit, offset).run();
}

export function recordPageQuery(where: SQL | undefined, order: SQL[], limit: number, offset = 0) {
  const query = recordRowsQuery(where, order, limit, offset);
  return {
    expression: query.expression,
    decode: (value: unknown) => query.decode(value).map(row => row.record),
    run: async () => (await query.run()).map(row => row.record),
  };
}

/** Keep the import reference beside the serialized record, never in the public list. */
export function recordRowsQuery(where: SQL | undefined, order: SQL[], limit: number, offset = 0) {
  const r = recordsTable;
  const line = recordLinesTable;
  const correction = correctionRequestsTable;
  const name = (column: typeof r.createdById | typeof r.cancelledById) =>
    sql<string | null>`(${db.select({ name: usersTable.fullName }).from(usersTable).where(eq(usersTable.id, column))})`;
  const lines = db.select({
    items: sql`json_agg(json_build_object(
      'id', ${line.id}, 'recordId', ${line.recordId}, 'productId', ${line.productId},
      'productName', ${line.productName}, 'quantity', ${line.quantity}, 'unit', ${line.unit},
      'unitText', ${line.unitText}, 'documentWeightKg', ${line.documentWeightKg}, 'sortOrder', ${line.sortOrder}
    ) order by ${line.sortOrder}, ${line.id})`,
  }).from(line).where(eq(line.recordId, r.id));
  const pending = db.select({ n: sql`count(*)::int` }).from(correction)
    .where(and(eq(correction.recordId, r.id), eq(correction.status, "pending")));
  const fields = {
    ...getTableColumns(r), operatorNo, extraProjects: extraProjectRows, lines: sql<RecordLineRow[] | null>`(${lines})`,
    author: name(r.createdById), canceller: name(r.cancelledById), pending: sql<number>`(${pending})`,
  };
  const query = db.select(fields).from(r).where(where).orderBy(...order).limit(limit).offset(offset);
  return combine([selectedRows(fields, query)], rows => rows.map(({ lines, author, canceller, pending, ...record }) => {
    const users = new Map<number, string>();
    if (record.createdById !== null && author !== null) users.set(record.createdById, author);
    if (record.cancelledById !== null && canceller !== null) users.set(record.cancelledById, canceller);
    const { importRowId, importSessionId, importRowNo } = record;
    return { record: serializeOne(record, lines ?? [], users, pending), sourceRef: { importRowId, importSessionId, importRowNo } };
  }));
}

export async function serializeRecords(rows: RecordRow[]) {
  const ids = rows.map((r) => r.id);
  const [lines, users, info] = await Promise.all([
    loadLines(ids),
    loadUserNames(rows.flatMap((r) => [r.createdById, r.cancelledById])),
    loadRecordInfo(ids),
  ]);
  return rows.map((r) => {
    const extra = info.get(r.id);
    return serializeOne({ ...r, operatorNo: extra?.operatorNo ?? null, extraProjects: extra?.extraProjects }, lines.get(r.id) ?? [], users, extra?.count ?? 0);
  });
}

/**
 * Feeds records (with their lines) to the Excel export in a stable order —
 * effective date, then id — reading them in pages so an 88k-row archive does
 * not have to fit in memory.
 */
export async function iterateRecordsForExport(
  where: SQL | undefined,
  emit: (record: RecordRow, lines: RecordLineRow[]) => void,
  batch = 2000,
): Promise<void> {
  let offset = 0;
  for (;;) {
    const rows = await db
      .select({ ...getTableColumns(recordsTable), extraProjects: extraProjectRows })
      .from(recordsTable)
      .where(where)
      .orderBy(asc(effectiveAt), asc(recordsTable.id))
      .limit(batch)
      .offset(offset);
    if (!rows.length) break;
    const lines = await loadLines(rows.map((r) => r.id));
    for (const r of rows) {
      const projectName = r.extraProjects?.length
        ? [r.projectName, ...r.extraProjects.map(p => p.name)].filter(Boolean).join(" · ") : r.projectName;
      emit({ ...r, projectName }, lines.get(r.id) ?? []);
    }
    offset += rows.length;
    if (rows.length < batch) break;
  }
}

export async function getRecordRow(id: number): Promise<RecordRow | null> {
  const [row] = await db.select().from(recordsTable).where(eq(recordsTable.id, id));
  return row ?? null;
}

export async function serializeRecordById(id: number) {
  const [record] = await recordPage(eq(recordsTable.id, id), [], 1);
  return record ?? null;
}

export async function loadHistory(recordId: number) {
  const rows = await db
    .select()
    .from(recordVersionsTable)
    .where(eq(recordVersionsTable.recordId, recordId))
    .orderBy(desc(recordVersionsTable.version), desc(recordVersionsTable.id));
  return rows.map((v) => ({
    id: v.id,
    recordId: v.recordId,
    version: v.version,
    changeType: v.changeType,
    changedById: v.changedById,
    changedByName: v.changedByName,
    changedAt: v.changedAt,
    reason: v.reason,
    changes: v.changes,
  }));
}

// ---------------------------------------------------------------- create / update

const VERSION_CONFLICT = "Qeyd başqa istifadəçi tərəfindən dəyişdirilib. Səhifəni yeniləyin.";

/**
 * The exit time closes a weighbridge trip, and a closed trip has both of its
 * weights: afterwards the truck is no longer on site and nothing can be read
 * for it any more. Asked wherever an exit time is put on a live weighbridge
 * record — when the record is created, at «Çıxışı qeyd et», and when an edit
 * or an approved correction writes the time.
 */
export function requireBothWeights(gross: number | null, tare: number | null): { gross: number; tare: number } {
  if (tare === null) throw new HttpError(400, "Çıxışı tamamlamaq üçün Tara tərəzidən oxunmalıdır");
  if (gross === null) throw new HttpError(400, "Çıxışı tamamlamaq üçün Brutto tərəzidən oxunmalıdır");
  return { gross, tare };
}

/**
 * Something done at the weighbridge post and delivered afterwards (the panel
 * keeps working without connection). The time is the moment it was done
 * there, and the key makes delivering it twice harmless.
 */
export type PostOrigin = {
  clientKey: string;
  at: Date;
  /** Admin accepted it after a check: the connection confirmation of the moment it arrives is not asked. */
  skipConnectionCheck?: boolean;
};

/** A record made at the post carries the receipt number the post computer took from its own block. */
export type PostRecordOrigin = PostOrigin & { receiptNo: string; receivedAt: Date };

export type CreateRecordOptions = {
  /**
   * A cargo that cannot take the record does not stop the record: a weighing
   * delivered after the fact is stored without the link, and the outcome says why.
   */
  lenientCargo?: boolean;
  /** New entries from the operator screens (including scale offline sync). */
  operatorForm?: boolean;
  /** Live settings read by the offline delivery check for this request only. */
  connection?: { scaleConfirmedAt: Date | null };
  /** Internal, decoded from this form's authorized session query, never req.body. */
  prepared?: RegistrationRead;
  detail?: boolean;
  /** Journal the accepted API operation atomically, including its offline label if applicable. */
  journal?: { late: string };
};

export async function createRecord(
  input: RecordInput,
  actor: User,
  origin?: PostRecordOrigin,
  options?: CreateRecordOptions,
) {
  return (await createRecordWithCargo(input, actor, origin, options)).created;
}

export type RegistrationResult = {
  created: RecordRow & { extraProjects?: ExtraProject[] };
  cargo: CargoLinkOutcome | null;
  lineRows: RecordLineRow[];
  frames: ScaleReadingRow[];
  history: RecordVersionRow[];
};

/**
 * Creates a record and automatically opens/links a central warehouse cargo
 * in the same transaction. Legacy explicit choices remain supported for
 * previously queued requests. A failed record opens no cargo. A warehouse
 * company name alone is never used to guess another cargo's identity.
 */
export async function createRecordWithCargo(
  input: RecordInput,
  actor: User,
  origin?: PostRecordOrigin,
  options: CreateRecordOptions = {},
): Promise<RegistrationResult> {
  const isScale = input.operationType === "scale";
  if (input.additionalProjectNames?.length && actor.role !== (isScale ? "op_1c" : "op_excel"))
    throw new HttpError(403, "Əlavə layihələri yalnız müvafiq operator daxil edə bilər");
  // Asked first: without the confirmation nothing can be weighed, whatever the form says.
  if (isScale && !origin?.skipConnectionCheck) await requireConfirmedConnection(options.connection);

  const rules = options.operatorForm ? operatorRegistrationRules(input.operationType, actor.role, autoDirection(input.operationType, input.direction)) : FIELD_RULES[input.operationType];
  const errors = validateRecordInput(input, undefined, rules, recordAdmin(actor));
  if (errors.length) throw new HttpError(400, errors.join(". "));
  // The queue caps a fast device clock at the server receipt time. In that
  // case a delayed trip still has the original indicator timestamp. Only use
  // it when it agrees with the submitted event and predates the receipt.
  const observed = origin && input.readings?.[0]?.readAt;
  const captured = origin && observed && origin.at.getTime() === origin.receivedAt.getTime()
    && observed <= origin.at && observed.getTime() === input.entryAt?.getTime() ? observed : origin?.at;
  const dateProblem = options.operatorForm ? registrationDateProblem(input, actor, captured) : null;
  if (dateProblem) throw new HttpError(400, dateProblem);

  // A selected WhatsApp act already has a cargo ID. Resolve that choice
  // before company rules so the same registration cannot open a second load.
  let cargoChoice: CargoChoice | null = null;
  let cargoUnread: string | null = null;
  try {
    cargoChoice = readCargoChoice(input.cargo);
    if (cargoChoice && !hasPermission(actor, "cargo.view"))
      throw new HttpError(403, "Qeydi yükə bağlamaq icazəniz yoxdur");
  } catch (err) {
    if (!options.lenientCargo || !(err instanceof HttpError)) throw err;
    cargoChoice = null;
    cargoUnread = err.message;
  }

  let readings: VerifiedReading[] = [];
  if (isScale) {
    if (!input.readings?.length) throw new HttpError(400, "Girişdə Brutto və ya Tara tərəzidən oxunmalıdır");
    readings = verifyReadings(input.readings);
    const gross = lastOfKind(readings, "gross");
    const tare = lastOfKind(readings, "tare");
    // A record written with its exit time is a finished trip from the start.
    if (input.exitAt) requireBothWeights(gross?.kg ?? null, tare?.kg ?? null);
    if (gross && tare && gross.kg < tare.kg) throw new HttpError(400, "Brutto Taradan kiçik ola bilməz");
  }

  await enforceRestrictions(input);
  const { record, lines, guard } = await buildRecordValues(input, actor, rules, undefined, options.prepared);
  await enforceRestrictions(record);
  const extraProjects = await resolveExtraProjects(input.additionalProjectNames ?? [], record, actor);
  // Use the resolved company and project names, including when the input only carries
  // a catalog ID. All roles allowed to create a record get automatic linking,
  // without granting them permission to relink arbitrary existing cargo.
  // A backdated entry must appear in the same day in both departments.
  // Keep the existing timestamps for explicit manual cargo/act links.
  const cargoAt = cargoChoice ? origin?.at : record.entryAt ?? record.exitAt ?? origin?.at;
  if (!cargoChoice) {
    const direction = automaticCargoDirection({ ...record, extraProjects });
    if (direction) cargoChoice = { direction };
  }
  const invoice = input.operationType === "invoice" ? cleanName(input.documentNo) : null;
  const templates = actor.role === "op_1c" || actor.role === "op_excel"
    ? submittedTemplates(input, record, lines) : [];
  const save = (exec: Pick<typeof db, "with">, receiptNo: string | null, opening?: OpeningCargo) =>
    insertRegistration(exec, record, lines, templates, extraProjects, actor, readings, receiptNo, origin, options, invoice, opening);
  return storingReadings(readings, async () => {
    // One PostgreSQL statement is already atomic. Only start a multi-statement
    // transaction when a separate lock, number allocation or cargo link needs it.
    if (!invoice && !cargoChoice && (!isScale || origin)) {
      const saved = await save(db, origin?.receiptNo ?? null);
      return { ...saved, cargo: cargoUnread ? { linked: false as const, reason: cargoUnread } : null };
    }
    const openingCargo = cargoChoice && "direction" in cargoChoice ? cargoChoice.direction : null;
    // Existing cargo and unreserved weighbridge receipts need other locks.
    // Do not use this path for either. A failed write is never replayed.
    if (guard && (!cargoChoice || openingCargo) && (!isScale || origin)) {
      const number = sql<number>`(select cargo_number from registration_id)`;
      const opening = openingCargo
        ? numberedCargoWrites(number, savedId, openingCargo, actor, cargoAt, !!options.journal)
        : undefined;
      const reservation = sql`sb_registration.reserve_v1(${invoice?.toLowerCase() ?? null}::text,
        ${!!opening}::boolean) as reservation(cargo_number)`;
      try {
        const saved = await insertRegistration(db, record, lines, templates, extraProjects, actor, readings, origin?.receiptNo ?? null,
          origin, options, null, opening, reservation);
        return cargoUnread && !opening ? { ...saved, cargo: { linked: false as const, reason: cargoUnread } } : saved;
      } catch (error) {
        const cause = error instanceof Error ? error.cause ?? error : error;
        const pg = cause as { code?: string; detail?: string } | null;
        if (pg?.code === "SB409" && pg.detail && /^\d+$/.test(pg.detail)) rejectDuplicate(Number(pg.detail));
        throw error;
      }
    }
    return db.transaction(async tx => {
      const priorLock = invoice ? invoiceLock(invoice) : undefined;
      if (priorLock && !openingCargo) await tx.execute(sql`select ${priorLock}`);
      if (isScale && !input.exitAt && !origin) await assertNotOnSite(tx, record.plateNumber);
      const receiptNo = origin ? origin.receiptNo : isScale ? await nextReceiptNo(tx, new Date()) : null;
      if (openingCargo) {
        const opening = await newCargoWrites(tx, savedId, openingCargo, actor, cargoAt,
          { priorLock, journal: !!options.journal });
        return save(tx, receiptNo, opening);
      }
      const saved = await save(tx, receiptNo);
      const cargo: CargoLinkOutcome | null = cargoChoice
        ? await linkRecordInTx(tx, saved.created.id, cargoChoice, actor, { lenient: options.lenientCargo, at: origin?.at })
        : cargoUnread ? { linked: false, reason: cargoUnread } : null;
      return { ...saved, cargo };
    });
  });
}

type OpeningCargo = Awaited<ReturnType<typeof newCargoWrites>>;
const savedId = sql<number>`(select id from saved)`;

// Keep the submitted spelling even when reporting resolves it to a catalog
// alias. An ID alone or a make filled from a vehicle card teaches nothing.
function submittedTemplates(input: RecordInput, record: RecordFormValues, lines: NewLine[]) {
  const rows = new Map<string, TemplateRow>();
  function add(kind: Exclude<TemplateRow["kind"], "plates">, raw: string | null | undefined) {
    const value = cleanName(raw)?.normalize("NFC");
    if (!value || value.length > (kind === "makes" ? FIELD_MAX.make : FIELD_MAX.name)
      || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) return;
    const matchKey = value.toLocaleLowerCase("az");
    const key = kind + "\0" + matchKey;
    if (!rows.has(key)) rows.set(key, { kind, matchKey, value });
  }
  if (record.vehicleMake) add("makes", input.vehicleMake);
  if (record.projectName) add("projects", input.projectName);
  for (const name of input.additionalProjectNames ?? []) add("projects", name);
  for (const field of ["senderCompanyName", "receiverCompanyName"] as const) {
    if (!record[field]) continue;
    add("senders", input[field]);
    add("receivers", input[field]);
  }
  for (const line of lines) {
    if (line.productName) add("products", input.lines[line.sortOrder]?.productName);
  }
  return [...rows.values()];
}

// PostgreSQL checks foreign keys at the end of the statement. Reserve one
// record ID for the reading rows and use their RETURNING keys for the two
// selected weights. No unweighed intermediate row or follow-up UPDATE.
async function insertRegistration(
  exec: Pick<typeof db, "with">, record: RecordFormValues, lines: NewLine[], templates: TemplateRow[], extraProjects: ExtraProject[], actor: User,
  readings: VerifiedReading[], receiptNo: string | null, origin: PostRecordOrigin | undefined,
  { journal, detail }: CreateRecordOptions, invoice: string | null, opening?: OpeningCargo, reservation?: SQL,
) {
  const writes = [];
  let frames = sql<ScaleReadingRow[]>`'[]'::json`;
  let history = sql<RecordVersionRow[]>`'[]'::json`;
  const gross = lastOfKind(readings, "gross");
  const tare = lastOfKind(readings, "tare");
  const grossKg = gross?.kg ?? null;
  const tareKg = tare?.kg ?? null;
  const values = {
    ...record, receiptNo, grossKg, tareKg, netKg: computeNet(record.operationType, tareKg, grossKg),
    ...(origin ? { clientKey: origin.clientKey, createdAt: origin.at, receivedAt: origin.receivedAt } : {}),
  };
  const reserved = sql<number>`(select id from registration_id)`;
  // A single materialized CTE reserves the ID and any warehouse number
  // before writing. The VOLATILE function runs once even for invoice-only saves.
  if (readings.length || reservation) {
    writes.push(db.$with("registration_id").as(db.select({
      id: sql<number>`nextval(pg_get_serial_sequence('records','id'))::int`.as("id"),
      ...(reservation ? { number: sql<number>`reservation.cargo_number`.as("cargo_number") } : {}),
    }).from(reservation ?? sql`(values (1)) as one(n)`)));
  }
  if (readings.length) {
    const taken = db.$with("taken").as(db.insert(scaleReadingsTable).values(readings.map(r => ({
      ...r, recordId: reserved, operatorId: actor.id, operatorName: actor.fullName,
    }))).returning());
    writes.push(taken);
    if (detail) {
      const rows = selectedRows(getTableColumns(scaleReadingsTable), db.select().from(taken).orderBy(taken.id));
      frames = rows.expression.mapWith(rows.decode);
    }
  }
  const readingId = (r: VerifiedReading | null) =>
    r ? sql<number>`(select id from taken where client_key = ${r.clientKey})` : null;
  // A new plate with an explicit make needs no separate catalogue request.
  // Respect the lock order (invoice, cargo, vehicle) even on concurrent trips.
  let vehicleId: number | SQL<number> | null = record.vehicleId;
  if (vehicleId == null && record.vehicleMake) {
    const plateNumber = reservation
      ? sql<string>`(select ${record.plateNumber}::text from registration_id)` : record.plateNumber;
    writes.push(db.$with("trip_vehicle").as(db.insert(vehiclesTable).values({
      plateNumber, make: record.vehicleMake, createdById: actor.id, lastDriverId: record.driverId,
    }).onConflictDoUpdate({
      target: vehiclesTable.plateNumber,
      set: {
        make: sql`coalesce(nullif(${vehiclesTable.make}, ''), excluded.make)`,
        lastDriverId: sql`coalesce(excluded.last_driver_id, ${vehiclesTable.lastDriverId})`,
      },
    }).returning({ id: vehiclesTable.id })));
    vehicleId = sql<number>`(select id from trip_vehicle)`;
  }
  const saved = db.$with("saved").as(db.insert(recordsTable).values({
    ...values, vehicleId, ...(readings.length || reservation ? { id: reserved } : {}),
    grossReadingId: readingId(gross), tareReadingId: readingId(tare),
  }).returning());
  writes.push(saved);
  const id = savedId;
  if (extraProjects.length) writes.push(db.$with("saved_projects", {}).as(insertProjects(id, extraProjects)));
  if (record.driverId && record.vehicleId) {
    writes.push(db.$with("driver_link").as(db.update(vehiclesTable)
      .set({ lastDriverId: record.driverId })
      .where(eq(vehiclesTable.id, reservation ? sql<number>`(select vehicle_id from saved)` : record.vehicleId))
      .returning({ id: vehiclesTable.id })));
  }
  if (actor.role !== "super_admin") {
    const changes: FieldChange[] = Object.entries(snapshot({ ...values, order1cNo: null }, lines))
      .filter(([, v]) => v !== null)
      .map(([field, after]) => ({ field, before: null, after }));
    if (extraProjects.length) changes.push(projectChange([], extraProjects));
    if (gross) changes.push({ field: "grossReading", before: null, after: describeReading(gross) });
    if (tare) changes.push({ field: "tareReading", before: null, after: describeReading(tare) });
    const first = db.$with("first_version").as(db.insert(recordVersionsTable)
      .values(versionFields(id, 1, "create", actor, changes, null, origin?.at)).returning());
    writes.push(first);
    if (detail && hasPermission(actor, "records.history")) {
      const rows = selectedRows(getTableColumns(recordVersionsTable), db.select().from(first));
      history = rows.expression.mapWith(rows.decode);
    }
    if (journal) {
      const { operationType, plateNumber, documentNo } = record;
      const label = OPERATION_TYPE_LABELS[operationType];
      writes.push(db.$with("creation_log").as(db.insert(activityLogTable).values({
        actorId: actor.id, actorName: actor.fullName, actorRole: actor.role,
        action: "record.create", entityType: "record", entityId: id, recordId: id,
        summary: sql`'Yeni qeyd №' || ${id}::text || ${": " + label + " · " + plateNumber + journal.late}::text`,
        details: origin ? { operationType, plateNumber, receiptNo, offline: !!journal.late }
          : { operationType, plateNumber, documentNo },
      }).returning({ id: activityLogTable.id })));
    }
  }
  let goods = sql<RecordLineRow[]>`'[]'::json`;
  if (lines.length) {
    const items = db.$with("goods").as(db.insert(recordLinesTable)
      .values(lines.map(line => ({ ...line, recordId: id }))).returning());
    writes.push(items);
    goods = sql<RecordLineRow[]>`${selectedRows(getTableColumns(recordLinesTable),
      db.select().from(items).orderBy(items.sortOrder, items.id)).expression}`;
  }
  if (templates.length) {
    // The same statement covers online and queued saves. Skip known keys
    // before allocating IDs, and handle simultaneous saves in a fixed order.
    writes.push(db.$with("learned_templates", {}).as(sql`
      insert into public.registration_templates (kind, match_key, value)
      select t.kind, t."matchKey", t.value from saved
      cross join jsonb_to_recordset(${JSON.stringify(templates)}::jsonb)
        as t(kind text, "matchKey" text, value text)
      where saved.origin = 'panel' and not exists (
        select 1 from public.registration_templates p where p.kind = t.kind and p.match_key = t."matchKey"
      )
      order by t.kind, t."matchKey"
      on conflict (kind, match_key) do nothing returning id`));
  }
  if (opening) writes.push(...opening.writes);
  const fields = selectedRows(getTableColumns(recordsTable), db.select().from(saved));
  // The previous statement acquired the invoice lock. At READ COMMITTED
  // this new statement sees anyone we waited for, but a SELECT on records
  // cannot see the sibling INSERT in the same CTE. On a race abort the
  // transaction, including lines, cargo, numbering and journal, before COMMIT.
  const duplicate = invoice ? sql<number | null>`(${invoiceCheck(invoice)})` : sql<null>`null`;
  const [result] = await exec.with(...writes).select({
    rows: fields.expression, lineRows: goods, cargo: opening?.result ?? sql<null>`null`,
    // The INSERT is invisible to a sibling SELECT. Count only earlier IDs.
    operatorNo: registrationRank(sql`${actor.id}`, savedId),
    frames, history, duplicate,
  }).from(saved);
  if (result!.duplicate != null) rejectDuplicate(result!.duplicate);
  return { created: { ...fields.decode(result!.rows)[0]!, operatorNo: result!.operatorNo, extraProjects },
    lineRows: result!.lineRows, cargo: result!.cargo,
    frames: result!.frames, history: result!.history };
}

export function serializeCreated(record: RecordRow, lines: RecordLineRow[], actor: User) {
  return serializeOne(record, lines, new Map([[actor.id, actor.fullName]]), 0);
}

export type RecordUpdateInput = Partial<Omit<RecordInput, "lines" | "readings" | "cargo">> & {
  version: number;
  lines?: LineInput[];
};

export async function updateRecord(
  id: number,
  patch: RecordUpdateInput,
  actor: User,
  options: { changeType?: ChangeType; reason?: string | null } = {},
) {
  const existing = await getRecordRow(id);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (existing.cancelReason === BIN_TAG) throw new HttpError(404, "Qeyd səbətdədir");
  if (existing.version !== patch.version) throw new HttpError(409, VERSION_CONFLICT, { versionConflict: true });
  const changingType = patch.operationType !== undefined && patch.operationType !== existing.operationType;
  if (changingType) {
    if (!recordAdmin(actor)) throw new HttpError(403, "Əməliyyat növünü yalnız administrator dəyişə bilər");
    if (existing.status === "cancelled") throw new HttpError(400, "Əvvəlcə ləğv edilmiş qeydi bərpa edin");
    if (patch.operationType === "unassigned") throw new HttpError(400, "Əməliyyat növünü seçin");
  }
  const oldLines = (await loadLines([id])).get(id) ?? [];

  const merged: RecordInput = {
    operationType: patch.operationType ?? existing.operationType,
    direction: patch.direction !== undefined ? patch.direction : existing.direction,
    entryAt: patch.entryAt !== undefined ? patch.entryAt : existing.entryAt,
    exitAt: patch.exitAt !== undefined ? patch.exitAt : existing.exitAt,
    plateNumber: patch.plateNumber ?? existing.plateNumber,
    vehicleMake: patch.vehicleMake !== undefined ? patch.vehicleMake : existing.vehicleMake,
    driverId: patch.driverId !== undefined ? patch.driverId : patch.driverName !== undefined ? null : existing.driverId,
    driverName: patch.driverName !== undefined ? patch.driverName : existing.driverName,
    driverPhone: patch.driverPhone !== undefined ? patch.driverPhone : existing.driverPhone,
    senderCompanyId:
      patch.senderCompanyId !== undefined ? patch.senderCompanyId : patch.senderCompanyName !== undefined ? null : existing.senderCompanyId,
    senderCompanyName:
      patch.senderCompanyName !== undefined ? patch.senderCompanyName : existing.senderCompanyName,
    receiverCompanyId:
      patch.receiverCompanyId !== undefined ? patch.receiverCompanyId : patch.receiverCompanyName !== undefined ? null : existing.receiverCompanyId,
    receiverCompanyName:
      patch.receiverCompanyName !== undefined ? patch.receiverCompanyName : existing.receiverCompanyName,
    projectId: patch.projectId !== undefined ? patch.projectId : patch.projectName !== undefined ? null : existing.projectId,
    projectName: patch.projectName !== undefined ? patch.projectName : existing.projectName,
    documentNo: patch.documentNo !== undefined ? patch.documentNo : existing.documentNo,
    documentWeightKg:
      patch.documentWeightKg !== undefined ? patch.documentWeightKg : existing.documentWeightKg,
    receivedBy: patch.receivedBy !== undefined ? patch.receivedBy : existing.receivedBy,
    note: patch.note !== undefined ? patch.note : existing.note,
    lines:
      patch.lines ??
      oldLines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        quantity: l.quantity,
        unit: l.unit,
        unitText: l.unitText,
        documentWeightKg: l.documentWeightKg,
      })),
  };

  // A historical row carries what its source has and nothing more: it goes its own way.
  if (isHistorical(existing)) return updateHistoricalRecord(existing, oldLines, merged, patch, actor, options);

  {
    // Reclassify the same row. Neither the PATCH body nor a paper receipt
    // can provide an indicator reading or a new receipt number.
    if (changingType && (existing.operationType === "scale" || merged.operationType === "scale") &&
        !hasCompletedWeighing(existing)) {
      throw new HttpError(400, existing.operationType === "scale"
        ? "Əvvəlcə tərəzi çəkisini və maşının çıxışını tamamlayın"
        : "Tərəzi çəkisi üçün təsdiqlənmiş Brutto, Tara və qəbz lazımdır. Kağız sənəd üçün «Tərəzi qəbzi» seçin");
    }
    if (existing.weightSource === "scale" && (merged.operationType !== "scale" || changingType)) {
      if (!merged.exitAt) throw new HttpError(400, "Tərəzi ölçüləri saxlanılan sənəddə çıxış vaxtı məcburidir");
      if (merged.documentWeightKg != null || merged.lines.some(l => l.documentWeightKg != null))
        throw new HttpError(400, "Çəki tərəzidən alınıb. Əlavə sənəd çəkisi daxil edilmir");
    }
    if (changingType && merged.operationType === "machinery" && merged.lines.some(l => l.unit && l.unit !== "pcs"))
      throw new HttpError(400, "Texnika qeydində vahid «ədəd» olmalıdır. Miqdarı və vahidi yoxlayın");
    const errors = validateRecordInput(merged, existing);
    if (errors.length) throw new HttpError(400, errors.join(". "));
    // An edit or an approved correction that writes the exit time closes the
    // trip just as «Çıxışı qeyd et» does, but it cannot read the missing weight.
    // Asked only when this change sets or moves the time, so the other fields
    // of a record stay editable whatever its weights are.
    if (merged.operationType === "scale" && merged.exitAt && merged.exitAt.getTime() !== existing.exitAt?.getTime())
      requireBothWeights(existing.grossKg, existing.tareKg);
  }

  const { record, lines } = await buildRecordValues(merged, actor, FIELD_RULES[merged.operationType], id);
  await enforceRestrictions(record);
  const newVersion = existing.version + 1;
  const projectEdit = await prepareProjectEdit(id, patch.additionalProjectNames, record, actor);
  return db.transaction(async (tx) => {
    if (merged.operationType === "invoice" && merged.documentNo) await assertInvoiceNoFree(tx, merged.documentNo, id);
    if (isOnSite({ ...existing, operationType: record.operationType, exitAt: record.exitAt }) &&
        (!isOnSite(existing) || record.plateNumber !== existing.plateNumber))
      await assertNotOnSite(tx, record.plateNumber);
    const [row] = await tx
      .update(recordsTable)
      .set({
        // `record` holds form columns only — weights, reading references, the
        // receipt number and the old order number stay as they are.
        ...record,
        // A completed weighing remains the sole mass source even after
        // reclassification. Reports must not also count kg in the goods.
        weightSource: existing.weightSource === "scale" || existing.weightSource === "onec" ||
          (!changingType && !(existing.weightSource === "none" && record.documentWeightKg != null))
          ? existing.weightSource : record.weightSource,
        status: existing.status,
        createdById: existing.createdById,
        version: newVersion,
      })
      .where(and(eq(recordsTable.id, id), eq(recordsTable.version, existing.version)))
      .returning();
    if (!row) throw new HttpError(409, VERSION_CONFLICT, { versionConflict: true });
    if (row.status !== "cancelled" && (row.direction !== existing.direction || row.plateNumber !== existing.plateNumber))
      await checkLinkedDispatch(tx, id);
    await saveProjectEdit(tx, id, projectEdit);
    await reconcileEditedWarehouseRecord(tx, row, existing, actor, projectEdit.extras);
    // A classification-only change must retain the existing line IDs and
    // spelling. Machinery is the only type that supplies a count and unit.
    if (patch.lines || (changingType && merged.operationType === "machinery")) {
      await tx.delete(recordLinesTable).where(eq(recordLinesTable.recordId, id));
      if (lines.length)
        await tx.insert(recordLinesTable).values(lines.map((l) => ({ ...l, recordId: id })));
    }
    const newLines = (await loadLines([id], tx)).get(id) ?? [];
    const changes = diffSnapshots(snapshot(existing, oldLines), snapshot(row, newLines));
    if (projectEdit.change) changes.push(projectEdit.change);
    if (actor.role !== "super_admin") {
      await tx.insert(recordVersionsTable).values(versionFields(
        id, newVersion, options.changeType ?? "update", actor, changes, options.reason ?? null,
      ));
    }
    return { updated: row, changes };
  });
}

/**
 * An edit of a historical record. The field matrix of new records is not
 * asked (the source may simply not have a field), nothing is filled in on its
 * behalf — no direction, no unit, no quantity — and a name is kept as it is
 * written: the catalog entry is linked, its spelling is not put in its place.
 * Weights are never typed here either; they stay as the source gave them.
 */
async function updateHistoricalRecord(
  existing: RecordRow,
  oldLines: RecordLineRow[],
  merged: RecordInput,
  patch: RecordUpdateInput,
  actor: User,
  options: { changeType?: ChangeType; reason?: string | null },
) {
  const id = existing.id;
  if (merged.entryAt && merged.exitAt && merged.exitAt < merged.entryAt)
    throw new HttpError(400, "Çıxış vaxtı giriş vaxtından əvvəl ola bilməz");
  const type = merged.operationType;
  const plate = normalizePlate(merged.plateNumber ?? "");
  if (cleanName(merged.plateNumber) && plate.length < 2) throw new HttpError(400, "NV nömrəsi düzgün deyil");

  const vehicleMake = cleanName(merged.vehicleMake);
  const vehicle = plate ? await resolveVehicle(plate, vehicleMake, actor.id) : null;
  const driver = await resolveDriver(merged.driverId, merged.driverName, null, actor.id);
  const sender = await resolveCompany(merged.senderCompanyId, merged.senderCompanyName, actor.id);
  const receiver = await resolveCompany(merged.receiverCompanyId, merged.receiverCompanyName, actor.id);
  const project = await resolveProject(merged.projectId, merged.projectName, actor.id);

  await enforceRestrictions({
    plateNumber: plate, driverName: cleanName(merged.driverName) ?? driver?.name ?? null,
    senderCompanyName: catalogName(merged.senderCompanyName) ?? sender?.name ?? null,
    receiverCompanyName: catalogName(merged.receiverCompanyName) ?? receiver?.name ?? null,
  });
  const lines: Omit<RecordLineRow, "id" | "recordId">[] = [];
  for (let i = 0; i < merged.lines.length; i++) {
    const l = merged.lines[i]!;
    const name = cleanName(l.productName);
    if (!name) throw new HttpError(400, `${i + 1}-ci sətir: Malın adı məcburidir`);
    const quantity = numOrNull(l.quantity);
    if (quantity !== null && quantity < 0) throw new HttpError(400, `${i + 1}-ci sətir: Miqdar mənfi ola bilməz`);
    const unit: Unit | null = l.unit ?? null;
    const product = await resolveProduct(l.productId, name, unit, actor.id);
    // The source spelling stays only next to the unit it was read with: a unit chosen in the edit has no source spelling.
    // A request that does not mention the spelling at all (an edit of another field) must not lose it:
    // the line keeps the spelling it had while its product and unit are the same.
    const sourceText =
      l.unitText === undefined
        ? (oldLines.find((o) => o.unitText !== null && o.unit === unit && o.productName === name)?.unitText ?? null)
        : cleanName(l.unitText);
    const unitText = sourceText && oldLines.some((o) => o.unitText === sourceText && o.unit === unit) ? sourceText : null;
    lines.push({
      productId: product?.id ?? null,
      productName: name,
      quantity,
      unit,
      unitText,
      documentWeightKg: numOrNull(l.documentWeightKg),
      sortOrder: i,
    });
  }

  const documentWeightKg = numOrNull(merged.documentWeightKg);
  const direction: Direction | null =
    type === "entry_decl" ? "in" : type === "release_act" ? "out" : (merged.direction ?? null);
  const newVersion = existing.version + 1;
  const projectEdit = await prepareProjectEdit(id, patch.additionalProjectNames, {
    projectId: project?.id ?? null, projectName: catalogName(merged.projectName) ?? project?.name ?? null,
  }, actor);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(recordsTable)
      .set({
        operationType: type,
        direction,
        entryAt: merged.entryAt ?? null,
        exitAt: merged.exitAt ?? null,
        plateNumber: plate,
        vehicleId: vehicle?.id ?? null,
        vehicleMake,
        driverId: driver?.id ?? null,
        driverName: cleanName(merged.driverName) ?? driver?.name ?? null,
        driverPhone: cleanName(merged.driverPhone),
        senderCompanyId: sender?.id ?? null,
        senderCompanyName: catalogName(merged.senderCompanyName) ?? sender?.name ?? null,
        receiverCompanyId: receiver?.id ?? null,
        receiverCompanyName: catalogName(merged.receiverCompanyName) ?? receiver?.name ?? null,
        projectId: project?.id ?? null,
        projectName: catalogName(merged.projectName) ?? project?.name ?? null,
        documentNo: cleanName(merged.documentNo),
        documentWeightKg,
        weightSource: historicalWeightSource({ ...existing, documentWeightKg }),
        receivedBy: cleanName(merged.receivedBy),
        note: cleanName(merged.note),
        version: newVersion,
      })
      .where(and(eq(recordsTable.id, id), eq(recordsTable.version, existing.version)))
      .returning();
    if (!row) throw new HttpError(409, VERSION_CONFLICT, { versionConflict: true });
    if (row.status !== "cancelled" && (row.direction !== existing.direction || row.plateNumber !== existing.plateNumber))
      await checkLinkedDispatch(tx, id);
    await saveProjectEdit(tx, id, projectEdit);
    await reconcileEditedWarehouseRecord(tx, row, existing, actor, projectEdit.extras);
    if (patch.lines) {
      await tx.delete(recordLinesTable).where(eq(recordLinesTable.recordId, id));
      if (lines.length) await tx.insert(recordLinesTable).values(lines.map((l) => ({ ...l, recordId: id })));
    }
    const newLines = (await loadLines([id], tx)).get(id) ?? [];
    const changes = diffSnapshots(snapshot(existing, oldLines), snapshot(row, newLines));
    if (projectEdit.change) changes.push(projectEdit.change);
    if (actor.role !== "super_admin") {
      await tx.insert(recordVersionsTable).values(versionFields(
        id, newVersion, options.changeType ?? "update", actor, changes, options.reason ?? null,
      ));
    }
    return { updated: row, changes };
  });
}

/**
 * Close an open trip. The truck may be weighed again on the way out: every
 * reading sent here is added to the ones already stored, and the last new
 * reading of a kind becomes the one calculated with; a kind that was not read
 * again keeps its earlier weight. After the exit both Brutto and Tara must be
 * known — Netto = Brutto − Tara is computed at this point.
 */
export async function registerExit(
  id: number,
  data: { exitAt: Date; version?: number; readings?: ReadingInput[] | null; note?: string | null },
  actor: User,
  origin?: PostOrigin,
) {
  const existing = await getRecordRow(id);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (data.version !== existing.version) throw new HttpError(409, VERSION_CONFLICT);
  if (!isOnSite(existing)) throw new HttpError(400, "Bu qeyd üzrə maşın ərazidə deyil");
  if (existing.entryAt && data.exitAt < existing.entryAt)
    throw new HttpError(400, "Çıxış vaxtı giriş vaxtından əvvəl ola bilməz");
  const oldLines = (await loadLines([id])).get(id) ?? [];

  let readings: VerifiedReading[] = [];
  if (data.readings?.length) {
    if (!origin?.skipConnectionCheck) await requireConfirmedConnection();
    readings = verifyReadings(data.readings);
  }
  const { gross, tare } = requireBothWeights(
    lastOfKind(readings, "gross")?.kg ?? existing.grossKg,
    lastOfKind(readings, "tare")?.kg ?? existing.tareKg,
  );
  const requiredKind = operatorExitReading(actor.role, existing);
  if (requiredKind && readings.some(r => r.kind !== requiredKind)) {
    const forbidden = requiredKind === "tare" ? "grossKg" : "tareKg";
    throw new HttpError(400, `${RECORD_FIELD_LABELS[forbidden]} bu əməliyyat növündə doldurulmur`);
  }
  if (gross < tare) throw new HttpError(400, "Brutto Taradan kiçik ola bilməz");
  await rejectStoredReadings(readings);

  const before = finalPair(existing, await loadReadingRows(id));
  const updated = await storingReadings(readings, () =>
    db.transaction(async (tx) => {
      const stored = await insertReadings(tx, id, readings, actor);
      const newGross = lastOfKind(stored, "gross");
      const newTare = lastOfKind(stored, "tare");
      const set: Partial<InsertRecord> = {
        exitAt: data.exitAt,
        netKg: computeNet("scale", tare, gross),
        version: existing.version + 1,
      };
      if (origin) set.exitClientKey = origin.clientKey;
      if (newGross) {
        set.grossKg = newGross.kg;
        set.grossReadingId = newGross.id;
      }
      if (newTare) {
        set.tareKg = newTare.kg;
        set.tareReadingId = newTare.id;
      }
      if (data.note !== undefined && data.note !== null) set.note = cleanName(data.note);
      const [row] = await tx
        .update(recordsTable)
        .set(set)
        .where(and(eq(recordsTable.id, id), eq(recordsTable.version, existing.version)))
        .returning();
      if (!row) throw new HttpError(409, VERSION_CONFLICT);
      return row;
    }),
  );
  const changes = [
    ...diffSnapshots(snapshot(existing, oldLines), snapshot(updated, oldLines)),
    ...readingChanges(before, finalPair(updated, await loadReadingRows(id))),
  ];
  await addVersion(id, updated.version, "exit", actor, changes, null, origin?.at);
  return updated;
}

/**
 * Chooses which stored readings the calculation uses. Nothing is typed and no
 * reading is changed or removed: the record points at another row of its own
 * readings, Netto is computed again and the choice stays in the history.
 */
export async function selectFinalWeights(
  id: number,
  data: { version: number; grossReadingId?: number | null; tareReadingId?: number | null },
  actor: User,
) {
  const existing = await getRecordRow(id);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (existing.operationType !== "scale") throw new HttpError(400, "Oxunuş yalnız tərəzi qeydində seçilir");
  if (existing.status === "cancelled") throw new HttpError(400, "Ləğv edilmiş qeyddə oxunuş seçilmir");
  if (existing.version !== data.version) throw new HttpError(409, VERSION_CONFLICT);
  if (!data.grossReadingId && !data.tareReadingId) throw new HttpError(400, "Seçiləcək oxunuş göstərilməyib");

  const rows = await loadReadingRows(id);
  const pick = (readingId: number | null | undefined, kind: "gross" | "tare") => {
    if (!readingId) return null;
    const row = rows.find((r) => r.id === readingId);
    if (!row) throw new HttpError(400, "Seçilən oxunuş bu qeydə aid deyil");
    if (row.kind !== kind)
      throw new HttpError(400, kind === "gross" ? "Seçilən oxunuş Brutto deyil" : "Seçilən oxunuş Tara deyil");
    return row;
  };
  const before = finalPair(existing, rows);
  const after = {
    gross: pick(data.grossReadingId, "gross") ?? before.gross,
    tare: pick(data.tareReadingId, "tare") ?? before.tare,
  };
  const readingDiff = readingChanges(before, after);
  if (!readingDiff.length) return { updated: existing, changes: [] };

  // A kind without a selected reading (a record from before the indicator connection) keeps its stored weight.
  const gross = after.gross?.kg ?? existing.grossKg;
  const tare = after.tare?.kg ?? existing.tareKg;
  if (gross !== null && tare !== null && gross < tare) throw new HttpError(400, "Brutto Taradan kiçik ola bilməz");

  const [updated] = await db
    .update(recordsTable)
    .set({
      grossReadingId: after.gross?.id ?? null,
      tareReadingId: after.tare?.id ?? null,
      grossKg: gross,
      tareKg: tare,
      netKg: computeNet("scale", tare, gross),
      version: existing.version + 1,
    })
    .where(and(eq(recordsTable.id, id), eq(recordsTable.version, existing.version)))
    .returning();
  if (!updated) throw new HttpError(409, VERSION_CONFLICT);
  const lines = (await loadLines([id])).get(id) ?? [];
  const changes = [...diffSnapshots(snapshot(existing, lines), snapshot(updated, lines)), ...readingDiff];
  await addVersion(id, updated.version, "weight_select", actor, changes);
  return { updated, changes };
}

/**
 * Notes that the receipt went to the printer. A reprint is this row and
 * nothing else: the record, its number, its weights and its version do not
 * change. Super Admin prints leave no row.
 */
export async function logReceiptPrint(id: number, actor: User, origin?: PostOrigin) {
  const existing = await getRecordRow(id);
  // A record outside the operator's scope is reported as missing, not as forbidden.
  if (!existing || !canSeeRecord(actor, existing)) throw new HttpError(404, "Qeyd tapılmadı");
  if (!existing.receiptNo) throw new HttpError(400, "Bu qeydin qəbz nömrəsi yoxdur");
  const earlier = await loadReceiptPrints(id);
  if (actor.role !== "super_admin") {
    await db.insert(receiptPrintsTable).values({
      recordId: id,
      printedById: actor.id,
      printedByName: actor.fullName,
      ...(origin ? { printedAt: origin.at, clientKey: origin.clientKey } : {}),
    });
  }
  return { record: existing, isReprint: earlier.length > 0, prints: await loadReceiptPrints(id) };
}

export async function cancelRecord(id: number, reason: string, actor: User, expected: number) {
  const existing = await getRecordRow(id);
  if (existing?.cancelReason === BIN_TAG) throw new HttpError(409, "Qeyd səbətdədir");
  if (existing && existing.version !== expected) throw new HttpError(409, VERSION_CONFLICT);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (existing.status === "cancelled") throw new HttpError(400, "Qeyd artıq ləğv edilib");
  if (reason.trim() === BIN_TAG) throw new HttpError(400, "Ləğv səbəbini dəyişin");
  const [updated] = await db
    .update(recordsTable)
    .set({
      status: "cancelled",
      cancelReason: reason,
      cancelledAt: new Date(),
      cancelledById: actor.id,
      version: existing.version + 1,
    })
    .where(and(eq(recordsTable.id, id), eq(recordsTable.version, expected)))
    .returning();
  if (!updated) throw new HttpError(409, VERSION_CONFLICT);
  await addVersion(
    id,
    updated!.version,
    "cancel",
    actor,
    [{ field: "status", before: existing.status, after: "cancelled" }],
    reason,
  );
  return { updated: updated!, previousStatus: existing.status };
}

export async function restoreRecord(id: number, actor: User, expected: number) {
  const existing = await getRecordRow(id);
  if (existing?.cancelReason === BIN_TAG) throw new HttpError(409, "Qeyd səbətdədir");
  if (existing && existing.version !== expected) throw new HttpError(409, VERSION_CONFLICT);
  if (!existing) throw new HttpError(404, "Qeyd tapılmadı");
  if (existing.status !== "cancelled") throw new HttpError(400, "Qeyd ləğv edilməyib");
  // A historical record is an ordinary active record of its type. Only a row
  // taken in before v2.6 and not processed again since goes back to «arxiv (idxal)».
  let restoredStatus: "active" | "archive_import" = "active";
  if (existing.importSessionId) {
    const [source] = existing.importRowId
      ? await db
          .select({ processedAt: importRowsTable.processedAt })
          .from(importRowsTable)
          .where(eq(importRowsTable.id, existing.importRowId))
      : [];
    if (!source?.processedAt) restoredStatus = "archive_import";
  }
  const updated = await db.transaction(async tx => {
    const [row] = await tx.update(recordsTable)
      .set({
        status: restoredStatus,
        cancelReason: null,
        cancelledAt: null,
        cancelledById: null,
        version: existing.version + 1,
      })
      .where(and(eq(recordsTable.id, id), eq(recordsTable.status, "cancelled"), eq(recordsTable.version, existing.version)))
      .returning();
    if (!row) throw new HttpError(409, VERSION_CONFLICT);
    await checkLinkedDispatch(tx, id);
    await reconcileEditedWarehouseRecord(tx, row, existing, actor);
    return row;
  });
  await addVersion(id, updated.version, "restore", actor, [
    { field: "status", before: "cancelled", after: restoredStatus },
  ]);
  return updated;
}

// A cancelled row keeps all original IDs, lines, readings and warehouse links.
// Only the matching deletion version can be restored. Never purge financial data.
let binReady: Promise<void> | undefined;
export function ensureRecycleBin() {
  return binReady ??= db.execute(sql`create table if not exists sb_registration.recycled_records (
    record_id integer primary key references public.records(id) on delete cascade,
    removed_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '30 days',
    removed_by integer not null, deleted_version integer not null, previous_status text not null,
    previous_reason text, previous_by integer, previous_at timestamptz
  )`).then(() => {}).catch(e => { binReady = undefined; throw e; });
}
export async function recycleRecord(id: number, expected: number, actor: User, restore: boolean) {
  if (actor.role !== "super_admin") throw new HttpError(403, "Səlahiyyət yoxdur");
  await ensureRecycleBin();
  await db.transaction(async tx => {
    const [current] = await tx.select().from(recordsTable).where(eq(recordsTable.id, id)).for("update");
    if (!current) throw new HttpError(404, "Qeyd tapılmadı");
    if (current.version !== expected || (current.cancelReason === BIN_TAG) !== restore) throw new HttpError(409, VERSION_CONFLICT);
    const version = current.version + 1;
    if (!restore) {
      await tx.execute(sql`insert into sb_registration.recycled_records
        (record_id, removed_by, deleted_version, previous_status, previous_reason, previous_by, previous_at)
        values (${id}, ${actor.id}, ${version}, ${current.status}, ${current.cancelReason}, ${current.cancelledById}, ${current.cancelledAt})`);
      await tx.update(recordsTable).set({status:"cancelled", version, cancelReason: BIN_TAG,
        cancelledById: actor.id, cancelledAt: new Date()}).where(eq(recordsTable.id,id));
      return;
    }
    const {rows:[saved]} = await tx.execute<{previous_status:RecordRow["status"];previous_reason:string|null;previous_by:number|null;previous_at:string|null}>(sql`
      delete from sb_registration.recycled_records where record_id=${id} and deleted_version=${expected}
        and expires_at > now() returning previous_status,previous_reason,previous_by,previous_at`);
    if (!saved) throw new HttpError(409, "Bərpa müddəti bitib və ya qeyd dəyişib");
    const status = saved.previous_status;
    if (status !== "cancelled") {
      if (current.operationType === "invoice" && current.documentNo) await assertInvoiceNoFree(tx,current.documentNo,id);
      if (isOnSite({...current,status})) await assertNotOnSite(tx, current.plateNumber);
    }
    const [row] = await tx.update(recordsTable).set({version, status, cancelReason:saved.previous_reason,
      cancelledAt:saved.previous_at ? new Date(saved.previous_at) : null, cancelledById:saved.previous_by})
      .where(eq(recordsTable.id,id)).returning();
    if (row && status !== "cancelled") {
      await checkLinkedDispatch(tx, id);
      await reconcileEditedWarehouseRecord(tx, row, current, actor);
    }
  });
}
