import { actItems, actPlate, dispatchInfo, dispatchesFor, dispatchNumbers, hasDeparture } from "./warehouse-dispatch";
import { documentKg, measuredKg } from "./record-weights";
import { combine, runDashboard, selectedRows } from "./summary-query";
import { and, asc, count, desc, eq, gte, inArray, lt, ne, or, isNull, isNotNull, sql, type SQL } from "drizzle-orm";
import {
  db,
  botRequestsTable,
  activityLogTable,
  botMediaTable,
  recordsTable,
  recordLinesTable,
  warehouseCargoTable,
  warehouseCargoRecordsTable,
  warehouseCargoHistoryTable,
  type CargoDirection,
  type CargoRow,
  type CargoStatus,
  type RecordRow,
  type User,
} from "@workspace/db";
import { HttpError } from "./http-error";
import { hasPermission } from "./permissions";
import { outsideBin, recordScope } from "./records";
import { mergesLeadershipActs, serializeBotMedia } from "./bot-records";
import { notifyBotSender } from "./bot-notify";
import { cargoApprovedText, cargoCancelledText } from "./bot-messages";
import { uniqueViolation } from "./readings";
import { bakuDayEnd, bakuDayStart, isValidDateString } from "./time";
import {
  CARGO_NOT_FOUND,
  addCargoHistory,
  cargoName,
  linkRecordInTx,
  logCargoLink,
  type CargoChoice,
} from "./cargo-links";
import { logActivity } from "./activity";

/**
 * Mərkəzi Anbar (v2.6) — the cargo as both departments read it.
 *
 * Tərəzi («Anbar müraciətləri») and the Mərkəzi Anbar department are answered
 * by the same functions from the same rows, so the number, the invoice, the
 * linked records and the current status cannot differ between them. A cargo
 * belongs to one list (legacy invoice status, panel cargo or staff dispatch).
 */

export type CargoList = CargoStatus | "panel" | "dispatch";
export const CARGO_PAGE_SIZE = 20;

export function cargoListOf(row: Pick<CargoRow, "origin" | "status" | "dispatchRequestId">): CargoList {
  if (row.dispatchRequestId != null) return "dispatch";
  return row.origin === "panel" || row.status === null ? "panel" : row.status;
}

function listCondition(list: CargoList): SQL {
  if (list === "dispatch") return isNotNull(warehouseCargoTable.dispatchRequestId);
  return list === "panel"
    ? and(isNull(warehouseCargoTable.dispatchRequestId), or(eq(warehouseCargoTable.origin, "panel"), isNull(warehouseCargoTable.status)))!
    : and(isNull(warehouseCargoTable.dispatchRequestId), eq(warehouseCargoTable.origin, "bot"), eq(warehouseCargoTable.status, list))!;
}

export type CargoFilters = {
  list?: CargoList;
  direction?: CargoDirection;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
};

/** Without `list` every cargo of the department is meant. */
function cargoConditions(input: CargoFilters): SQL | undefined {
  for (const date of [input.dateFrom, input.dateTo]) {
    if (date && !isValidDateString(date)) throw new HttpError(400, "Tarix düzgün deyil");
  }
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo)
    throw new HttpError(400, "Tarix aralığı düzgün deyil");
  // The number is searched as written: «12» finds №12, №112 and №120.
  const digits = input.search?.replace(/\D/g, "") ?? "";
  if (input.search?.trim() && !digits) throw new HttpError(400, "Axtarışa yükün nömrəsini yazın");
  return and(
    input.list ? listCondition(input.list) : undefined,
    input.direction ? eq(warehouseCargoTable.direction, input.direction) : undefined,
    digits ? sql`${warehouseCargoTable.number}::text like ${`%${digits}%`}` : undefined,
    input.dateFrom ? gte(warehouseCargoTable.createdAt, bakuDayStart(input.dateFrom)) : undefined,
    input.dateTo ? lt(warehouseCargoTable.createdAt, bakuDayEnd(input.dateTo)) : undefined,
  );
}

const newestFirst = [desc(warehouseCargoTable.createdAt), desc(warehouseCargoTable.number)] as const;

/**
 * Which linked records a reader is shown. The Mərkəzi Anbar department sees
 * everything that is linked to its cargo; a Tərəzi role sees what it sees in
 * «Qeydlər» — an operator only the records of its own kind of work.
 */
function linkedRecordScope(reader: Pick<User, "role" | "botNumberId">): SQL | undefined {
  return hasPermission(reader, "warehouse.view") ? outsideBin : recordScope(reader);
}

export function canReadCargo(reader: Pick<User, "role" | "botNumberId">): boolean {
  return hasPermission(reader, "cargo.view") || hasPermission(reader, "warehouse.view");
}

async function countsFor(ids: number[], reader: Pick<User, "role" | "botNumberId">) {
  const pages = new Map<number, number>();
  const records = new Map<number, number>();
  if (!ids.length) return { pages, records };
  const [pageRows, recordRows] = await Promise.all([
    db.select({ cargoId: botMediaTable.cargoId, n: count() })
      .from(botMediaTable)
      .where(inArray(botMediaTable.cargoId, ids))
      .groupBy(botMediaTable.cargoId),
    db.select({ cargoId: warehouseCargoRecordsTable.cargoId, n: count() })
      .from(warehouseCargoRecordsTable)
      .innerJoin(recordsTable, eq(recordsTable.id, warehouseCargoRecordsTable.recordId))
      .where(and(inArray(warehouseCargoRecordsTable.cargoId, ids), linkedRecordScope(reader)))
      .groupBy(warehouseCargoRecordsTable.cargoId),
  ]);
  for (const r of pageRows) if (r.cargoId !== null) pages.set(r.cargoId, r.n);
  for (const r of recordRows) records.set(r.cargoId, r.n);
  return { pages, records };
}

function serializeCargo(row: CargoRow, pageCount: number, recordCount: number, dispatch?: ReturnType<typeof dispatchInfo>) {
  return {
    ...(dispatch ? { dispatch } : {}),
    id: row.id,
    number: row.number,
    direction: row.direction,
    origin: row.origin,
    status: row.origin === "panel" ? null : row.status,
    list: cargoListOf(row),
    sender: row.sender,
    openedByName: row.openedByName,
    createdAt: row.createdAt,
    statusAt: row.statusAt,
    pageCount,
    recordCount,
  };
}

async function serializeCargoRows(rows: CargoRow[], reader: Pick<User, "role" | "botNumberId">) {
  const [{ pages, records }, dispatches] = await Promise.all([
    countsFor(rows.map(r => r.id), reader),
    dispatchesFor(rows.filter(r => r.dispatchRequestId != null).map(r => r.id), mergesLeadershipActs(reader.role)),
  ]);
  return rows.map((r) => serializeCargo(r, pages.get(r.id) ?? 0, records.get(r.id) ?? 0, dispatches.get(r.id)));
}

export async function listCargo(input: CargoFilters & { page?: number }, reader: Pick<User, "role" | "botNumberId">) {
  const where = cargoConditions({ ...input, list: input.list ?? "pending" });
  const page = input.page ?? 1;
  const [total] = await db.select({ n: count() }).from(warehouseCargoTable).where(where);
  const rows = await db
    .select()
    .from(warehouseCargoTable)
    .where(where)
    .orderBy(...newestFirst)
    .limit(CARGO_PAGE_SIZE)
    .offset((page - 1) * CARGO_PAGE_SIZE);
  return { items: await serializeCargoRows(rows, reader), total: total!.n, page, pageSize: CARGO_PAGE_SIZE };
}

/**
 * Warehouse-only overview: count actual cargo rows, not joined documents or
 * product lines. Date filters refer to the Baku day on which cargo was opened.
 * Direction tabs narrow the list, but the three counters share the same period.
 * Old bot cargo remains available in this view with its original status.
 */
export async function listWarehouseCargoOverview(input: Omit<CargoFilters, "list"> & { page?: number }, reader: Pick<User, "role" | "botNumberId">) {
  if (!hasPermission(reader, "warehouse.view")) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  if ((input.page ?? 1) === 1) return runDashboard(warehouseQuery(input, mergesLeadershipActs(reader.role)));
  const { grouped, readPage } = warehouseParts(input, mergesLeadershipActs(reader.role));
  const counts = warehouseCounts(input, await grouped.run());
  const rows = await readPage(counts.page).run();
  return warehouseResult(counts, rows);
}

type OverviewInput = Omit<CargoFilters, "list"> & { page?: number };

// Only the authorized warehouse overview has unrestricted linked records.
// Other cargo lists continue to apply the caller's recordScope.
function warehouseParts(input: OverviewInput, merged: boolean | SQL) {
  const series = dispatchNumbers(merged);
  const filters = { search: input.search, dateFrom: input.dateFrom, dateTo: input.dateTo };
  const readPage = (page: number) => {
    const c = warehouseCargoTable;
    const l = warehouseCargoRecordsTable;
    const r = recordsTable;
    // Limit cargo before expanding links. A cargo without a visible record
    // and a record without a product must both survive the outer joins.
    const visible = db.select({
      id: c.id, number: c.number, direction: c.direction, createdAt: c.createdAt, origin: c.origin, status: c.status, dispatchRequestId: c.dispatchRequestId,
    }).from(c).where(cargoConditions({ ...filters, direction: input.direction }))
      .orderBy(...newestFirst).limit(CARGO_PAGE_SIZE).offset((page - 1) * CARGO_PAGE_SIZE).as("visible");
    const columns = {
      id: visible.id, number: visible.number, direction: visible.direction, createdAt: visible.createdAt,
      dispatchRequestId: visible.dispatchRequestId, requestNumber: series.number,
      actPlate, actItems, recordDirection: r.direction,
      origin: visible.origin, status: visible.status, recordId: r.id, plateNumber: r.plateNumber,
      netKg: sql<number | null>`(${measuredKg})::float`, documentWeightKg: sql<number | null>`(${documentKg})::float`, product: recordLinesTable.productName,
    };
    const query = db.select(columns).from(visible)
      .leftJoin(botRequestsTable, eq(botRequestsTable.id, visible.dispatchRequestId))
      .leftJoin(series.numbering, series.on)
      .leftJoin(l, eq(l.cargoId, visible.id))
      .leftJoin(r, and(eq(r.id, l.recordId), ne(r.status, "cancelled")))
      .leftJoin(recordLinesTable, eq(recordLinesTable.recordId, r.id))
      .orderBy(desc(visible.createdAt), desc(visible.number), asc(l.linkedAt), asc(l.id),
        asc(recordLinesTable.sortOrder), asc(recordLinesTable.id));
    return selectedRows(columns, query);
  };
  const columns = {
    direction: warehouseCargoTable.direction, n: count(),
    firstDay: sql<string>`to_char(min(${warehouseCargoTable.createdAt}) at time zone 'Asia/Baku','YYYY-MM-DD')`,
    lastDay: sql<string>`to_char(max(${warehouseCargoTable.createdAt}) at time zone 'Asia/Baku','YYYY-MM-DD')`,
  };
  const grouped = selectedRows(columns, db.select(columns)
    .from(warehouseCargoTable).where(cargoConditions(filters)).groupBy(warehouseCargoTable.direction));
  return { grouped, readPage };
}

type WarehouseParts = ReturnType<typeof warehouseParts>;
type WarehouseRows = Awaited<ReturnType<ReturnType<WarehouseParts["readPage"]>["run"]>>;

// Only the first page is independent of the count. Later pages are clamped.
export function warehouseQuery(input: OverviewInput, merged: boolean | SQL = false) {
  const { grouped, readPage } = warehouseParts(input, merged);
  return combine([grouped, readPage(1)], (groups, rows) => warehouseResult(warehouseCounts(input, groups), rows));
}

function warehouseCounts(input: OverviewInput, grouped: Awaited<ReturnType<WarehouseParts["grouped"]["run"]>>) {
  const summary = { total: 0, incoming: 0, outgoing: 0 };
  let availableDates: { from: string; to: string } | undefined;
  for (const group of grouped) {
    summary.total += Number(group.n);
    if (group.direction === "incoming" || group.direction === "outgoing") summary[group.direction] += Number(group.n);
    if (input.direction && group.direction !== input.direction) continue;
    availableDates ??= { from: group.firstDay, to: group.lastDay };
    if (group.firstDay < availableDates.from) availableDates.from = group.firstDay;
    if (group.lastDay > availableDates.to) availableDates.to = group.lastDay;
  }
  const total = input.direction ? summary[input.direction] : summary.total;
  const page = Math.min(input.page ?? 1, Math.max(1, Math.ceil(total / CARGO_PAGE_SIZE)));
  return { summary, total, page, availableDates };
}

function warehouseResult({ summary, total, page, availableDates }: ReturnType<typeof warehouseCounts>, rows: WarehouseRows) {

  type ItemRecord = {
    recordId: number; plateNumber: string; products: string[];
    weightKg: number | null; weightKind: "net" | "document" | null;
  };
  type Row = (typeof rows)[number];
  type Item = Pick<Row, "id" | "number" | "direction" | "createdAt"> & { list: CargoList; dispatch?: ReturnType<typeof dispatchInfo>; records: ItemRecord[] };
  const items = new Map<number, Item>();
  for (const row of rows) {
    const { id, number, direction, createdAt, recordId } = row;
    let item = items.get(id);
    if (!item) {
      item = { id, number, direction, createdAt, list: cargoListOf(row), records: [] };
      if (row.requestNumber != null) item.dispatch = dispatchInfo(row.requestNumber, row.actPlate, row.actItems, false);
      items.set(id, item);
    }
    if (recordId === null || row.plateNumber === null) continue;
    if (item.dispatch && row.recordDirection === "out") item.dispatch.status = "departed";
    // A unique link precedes all of its ordered product rows. Count its
    // weight once, preferring the actual Netto over a document value.
    let record = item.records.at(-1);
    if (record?.recordId !== recordId) {
      record = {
        recordId, plateNumber: row.plateNumber, products: [],
        weightKg: row.netKg ?? row.documentWeightKg ?? null,
        weightKind: row.netKg != null ? "net" : row.documentWeightKg != null ? "document" : null,
      };
      item.records.push(record);
    }
    if (row.product !== null && !record.products.includes(row.product)) record.products.push(row.product);
  }
  return { summary, total, page, availableDates, pageSize: CARGO_PAGE_SIZE, items: [...items.values()] };
}

export function pendingCargoQuery() {
  return db.select({ pending: count() }).from(warehouseCargoTable).where(listCondition("pending"));
}

export async function countCargo() {
  const c = warehouseCargoTable;
  const isDispatch = isNotNull(c.dispatchRequestId);
  const rows = await db.select({ origin: c.origin, status: c.status, isDispatch, n: count() })
    .from(c).groupBy(c.origin, c.status, isDispatch);
  const counts = { pending: 0, inReview: 0, cancelled: 0, panel: 0 };
  let dispatch = 0;
  for (const r of rows) {
    if (r.isDispatch) dispatch += r.n;
    else if (r.origin === "panel" || r.status == null) counts.panel += r.n;
    else if (r.status === "in_review") counts.inReview += r.n;
    else counts[r.status] += r.n;
  }
  return { ...counts, ...(dispatch ? { dispatch } : {}) };
}

/** Cargo a Tərəzi record can be linked to: exclude cancelled requests and occupied acts. */
export async function listCargoOptions(search: string | undefined, reader: Pick<User, "role" | "botNumberId">) {
  const digits = search?.replace(/\D/g, "") ?? "";
  const rows = await db
    .select()
    .from(warehouseCargoTable)
    .where(
      and(
        or(isNull(warehouseCargoTable.status), ne(warehouseCargoTable.status, "cancelled")),
        or(isNull(warehouseCargoTable.dispatchRequestId), sql`not ${hasDeparture}`),
        digits ? sql`${warehouseCargoTable.number}::text like ${`%${digits}%`}` : undefined,
      ),
    )
    .orderBy(...newestFirst)
    .limit(50);
  return serializeCargoRows(rows, reader);
}

/** What a cargo shows of a linked record. Read from the record itself — nothing of it is stored with the cargo. */
function serializeLinkedRecord(record: RecordRow, linkedAt: Date) {
  return {
    recordId: record.id,
    operationType: record.operationType,
    status: record.status,
    plateNumber: record.plateNumber,
    documentNo: record.documentNo,
    receiptNo: record.receiptNo ?? record.originalReceiptNo,
    grossKg: record.grossKg,
    tareKg: record.tareKg,
    netKg: record.netKg,
    documentWeightKg: record.documentWeightKg,
    at: record.entryAt ?? record.exitAt ?? record.operationDate ?? record.createdAt,
    entryAt: record.entryAt,
    exitAt: record.exitAt,
    linkedAt,
  };
}

async function linkedRecords(cargoIds: number[], reader: Pick<User, "role" | "botNumberId">) {
  if (!cargoIds.length) return [];
  const rows = await db
    .select({ cargoId: warehouseCargoRecordsTable.cargoId, linkedAt: warehouseCargoRecordsTable.linkedAt, record: recordsTable,
      effectiveNet: sql<number | null>`(${measuredKg})::float`,
      effectiveDoc: sql<number | null>`(${documentKg})::float` })
    .from(warehouseCargoRecordsTable)
    .innerJoin(recordsTable, eq(recordsTable.id, warehouseCargoRecordsTable.recordId))
    .where(and(inArray(warehouseCargoRecordsTable.cargoId, cargoIds), linkedRecordScope(reader)))
    .orderBy(asc(warehouseCargoRecordsTable.linkedAt), asc(warehouseCargoRecordsTable.id));
  return rows.map(({ record, effectiveNet, effectiveDoc, ...rest }) => ({
    ...rest, record: { ...record, netKg: effectiveNet, documentWeightKg: effectiveDoc },
  }));
}

export async function getCargo(id: number, reader: Pick<User, "role" | "botNumberId">) {
  const [row] = await db.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.id, id));
  if (!row) throw new HttpError(404, CARGO_NOT_FOUND);
  const [media, records, history, dispatches] = await Promise.all([
    db.select().from(botMediaTable).where(eq(botMediaTable.cargoId, id)).orderBy(asc(botMediaTable.id)),
    linkedRecords([id], reader),
    db
      .select()
      .from(warehouseCargoHistoryTable)
      .where(eq(warehouseCargoHistoryTable.cargoId, id))
      .orderBy(asc(warehouseCargoHistoryTable.id)),
    dispatchesFor(row.dispatchRequestId != null ? [row.id] : [], mergesLeadershipActs(reader.role)),
  ]);
  return {
    ...serializeCargo(row, media.length, records.length, dispatches.get(id)),
    media: media.map(serializeBotMedia),
    records: records.map((r) => serializeLinkedRecord(r.record, r.linkedAt)),
    history: history.map((h) => ({
      id: h.id,
      action: h.action,
      at: h.at,
      actorName: h.actorName,
      recordId: h.recordId,
      direction: h.direction,
    })),
  };
}

// ---------------------------------------------------------------- the request status (Tərəzi, Admin / Super Admin)

export type CargoDecision = "review" | "cancel";

/**
 * «Təsdiq et» (action `review`, status `in_review` = «Təsdiqdə olan müraciət») and «Ləğv et». There are three statuses and two steps:
 * pending → in_review, and pending or in_review → cancelled. Nothing leads
 * back. The row is locked and the step is judged by the status found then,
 * so two decisions taken at once cannot both go through.
 */
export async function decideCargo(id: number, decision: CargoDecision, actor: User) {
  if (!hasPermission(actor, "cargo.decide")) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  const decided = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.id, id)).for("update");
    if (!current) throw new HttpError(404, CARGO_NOT_FOUND);
    if (current.dispatchRequestId != null) throw new HttpError(409, "Buraxılış aktının yekun qərarı yük kartından dəyişdirilmir");
    if (current.origin !== "bot" || current.status === null)
      throw new HttpError(409, "Paneldə açılan yükün müraciət statusu yoxdur");
    if (current.status === "cancelled") throw new HttpError(409, "Bu müraciət artıq ləğv edilib");
    if (decision === "review" && current.status !== "pending")
      throw new HttpError(409, "Bu müraciət artıq təsdiq edilib");
    const status: CargoStatus = decision === "review" ? "in_review" : "cancelled";
    const now = new Date();
    await tx.update(warehouseCargoTable).set({ status, statusAt: now }).where(eq(warehouseCargoTable.id, id));
    await addCargoHistory(tx, id, decision, actor, { at: now });
    // Super Admin leaves no trace: the status changes, nothing says who changed it.
    if (actor.role !== "super_admin") {
      await tx.insert(activityLogTable).values({
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: `cargo.${decision}`,
        entityType: "cargo",
        entityId: id,
        summary:
          decision === "review"
            ? `${cargoName(current)} təsdiq edildi — Təsdiqdə olan müraciət`
            : `${cargoName(current)} ləğv edildi — Ləğv edilmiş müraciət`,
        details: { cargoNumber: current.number, from: current.status, to: status },
      });
    }
    return current;
  });
  // After the commit, and only for a decision that went through: the sender of the invoice is told once.
  const sender = decided.sender;
  await notifyBotSender(sender?.phone, (decision === "review" ? cargoApprovedText : cargoCancelledText)(decided.number));
  return getCargo(id, actor);
}

// ---------------------------------------------------------------- linking a saved record (Tərəzi, Admin / Super Admin)

export function serializeRecordCargo(row: Pick<CargoRow, "id" | "number" | "direction" | "origin" | "status" | "dispatchRequestId">) {
  return {
    id: row.id,
    number: row.number,
    direction: row.direction,
    origin: row.origin,
    status: row.origin === "panel" ? null : row.status,
    list: cargoListOf(row),
  };
}

/** The cargo a record belongs to, for the record's card. */
export async function recordCargo(recordId: number) {
  const [row] = await db
    .select({ cargo: warehouseCargoTable })
    .from(warehouseCargoRecordsTable)
    .innerJoin(warehouseCargoTable, eq(warehouseCargoTable.id, warehouseCargoRecordsTable.cargoId))
    .where(eq(warehouseCargoRecordsTable.recordId, recordId));
  return row ? serializeRecordCargo(row.cargo) : null;
}

const RECORD_NOT_FOUND = "Qeyd tapılmadı";

/**
 * Links a saved record to a cargo — one that exists, or a new one opened here
 * with the chosen direction. A record has one cargo at most, so an earlier
 * link is replaced, and the cargo it leaves keeps a line about it.
 */
export async function linkRecord(recordId: number, choice: CargoChoice, actor: User) {
  if (!hasPermission(actor, "cargo.link")) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      // The record row is locked, so two links of one record are made one after the other.
      const [record] = await tx.select().from(recordsTable).where(eq(recordsTable.id, recordId)).for("update");
      if (!record) throw new HttpError(404, RECORD_NOT_FOUND);
      if (record.status === "cancelled") throw new HttpError(409, "Ləğv edilmiş qeyd yükə bağlanmır");
      const [existing] = await tx
        .select()
        .from(warehouseCargoRecordsTable)
        .where(eq(warehouseCargoRecordsTable.recordId, recordId));
      if (existing && "cargoId" in choice && existing.cargoId === choice.cargoId) {
        const [same] = await tx.select().from(warehouseCargoTable).where(eq(warehouseCargoTable.id, existing.cargoId));
        return { cargo: same!, changed: false as const };
      }
      if (existing) {
        await tx.delete(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.id, existing.id));
        await addCargoHistory(tx, existing.cargoId, "record_unlinked", actor, { recordId });
      }
      const linked = await linkRecordInTx(tx, recordId, choice, actor);
      if (!linked.linked) throw new HttpError(409, linked.reason);
      return { cargo: linked.cargo, changed: true as const, linked };
    });
  } catch (err) {
    if (uniqueViolation(err) === "warehouse_cargo_records_record_uq")
      throw new HttpError(409, "Bu qeyd elə indi başqa yükə bağlandı — səhifəni yeniləyin");
    throw err;
  }
  if (outcome.changed) await logCargoLink(actor, recordId, outcome.linked);
  return serializeRecordCargo(outcome.cargo);
}

export async function unlinkRecord(recordId: number, actor: User): Promise<void> {
  if (!hasPermission(actor, "cargo.link")) throw new HttpError(403, "Bu əməliyyat üçün icazəniz yoxdur");
  const removed = await db.transaction(async (tx) => {
    const [record] = await tx.select({ id: recordsTable.id }).from(recordsTable).where(eq(recordsTable.id, recordId)).for("update");
    if (!record) throw new HttpError(404, RECORD_NOT_FOUND);
    const [existing] = await tx
      .select({ link: warehouseCargoRecordsTable, cargo: warehouseCargoTable })
      .from(warehouseCargoRecordsTable)
      .innerJoin(warehouseCargoTable, eq(warehouseCargoTable.id, warehouseCargoRecordsTable.cargoId))
      .where(eq(warehouseCargoRecordsTable.recordId, recordId));
    if (!existing) return null;
    await tx.delete(warehouseCargoRecordsTable).where(eq(warehouseCargoRecordsTable.id, existing.link.id));
    await addCargoHistory(tx, existing.cargo.id, "record_unlinked", actor, { recordId });
    return existing.cargo;
  });
  if (!removed) return;
  await logActivity(actor, {
    action: "cargo.unlink",
    entityType: "cargo",
    entityId: removed.id,
    recordId,
    summary: `Qeyd №${recordId} yükdən ayrıldı: ${cargoName(removed)}`,
    details: { cargoNumber: removed.number },
  });
}

// ---------------------------------------------------------------- export (Mərkəzi Anbar)

/** Every cargo of the filter with the records linked to it, newest first — the rows of the Excel file. */
export async function cargoForExport(input: CargoFilters, reader: Pick<User, "role" | "botNumberId">) {
  const rows = await db
    .select()
    .from(warehouseCargoTable)
    .where(cargoConditions(input))
    .orderBy(...newestFirst);
  const ids = rows.map((r) => r.id);
  const { pages } = await countsFor(ids, reader);
  const byCargo = new Map<number, RecordRow[]>();
  for (const link of await linkedRecords(ids, reader)) {
    const list = byCargo.get(link.cargoId) ?? [];
    list.push(link.record);
    byCargo.set(link.cargoId, list);
  }
  return rows.map((cargo) => ({ cargo, pageCount: pages.get(cargo.id) ?? 0, records: byCargo.get(cargo.id) ?? [] }));
}
