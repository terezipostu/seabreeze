import { warehouseCreatedActsScope, warehouseNumbering } from "./warehouse-acts";
import { hasDeparture, openDispatches } from "./warehouse-dispatch";
import { and, count, desc, eq, gte, ilike, inArray, lte, notInArray, or, sql } from "drizzle-orm";
import {
  db, botMediaTable, botNumbersTable, botOutboxTable, botRequestsTable, activityLogTable, warehouseCargoTable, type BotMediaRow, type BotOutboxRow, type BotRequestRow, type User,
} from "@workspace/db";
import { HttpError } from "./http-error";
import { FIELD_ROLE_KIND, hasPermission } from "./permissions";
import { isReleaseLike } from "./bot-document";
import { botServices } from "./bot-intake";
import { enqueueDecisionNotices, kickBotOutbox } from "./bot-outbox";
import { bakuDayStart, bakuDayEnd, isValidDateString } from "./time";

/** Leadership-facing lists present both release-act types as one ordinary act. */
export function mergesLeadershipActs(role: User["role"] | undefined): boolean {
  return role === "manager" || role === "top_manager";
}

// Operators share a single label and filter, but keep the original request,
// document and dispatch numbers. Only management uses the warehouse series.
export function isRequestOperator(role: User["role"] | undefined): boolean {
  return role === "op_1c" || role === "op_excel";
}

/** Apply the same scope to direct document and media access as to the list. */
export async function isWarehouseCreatedAct(id: number): Promise<boolean> {
  const [row] = await db.select({ id: botRequestsTable.id }).from(botRequestsTable)
    .where(and(eq(botRequestsTable.id, id), warehouseCreatedActsScope())).limit(1);
  return !!row;
}

export async function warehouseViewNumber(id: number): Promise<number | undefined> {
  const numbering = warehouseNumbering();
  const [row] = await db.select({ viewNumber: numbering.viewNumber }).from(numbering)
    .where(eq(numbering.requestId, id)).limit(1);
  return row?.viewNumber;
}

const mediaFields = {
  id: botMediaTable.id, requestId: botMediaTable.requestId, mimeType: botMediaTable.mimeType,
  size: botMediaTable.size, caption: botMediaTable.caption, createdAt: botMediaTable.createdAt,
};
const noticeFields = {
  id: botOutboxTable.id, requestId: botOutboxTable.requestId, kind: botOutboxTable.kind,
  status: botOutboxTable.status, reason: botOutboxTable.reason, delivery: botOutboxTable.delivery,
  deliveryError: botOutboxTable.deliveryError, attempts: botOutboxTable.attempts,
  sentAt: botOutboxTable.sentAt, deliveredAt: botOutboxTable.deliveredAt,
};
type Media = Pick<BotMediaRow, keyof typeof mediaFields>;
type Notice = Pick<BotOutboxRow, keyof typeof noticeFields>;

// Preserve database order within a request. Never join unrelated media to a row.
function byRequest<T extends { requestId: number | null }>(records: T[]) {
  const groups = new Map<number, T[]>();
  for (const record of records) {
    if (record.requestId === null) continue;
    const group = groups.get(record.requestId);
    if (group) group.push(record);
    else groups.set(record.requestId, [record]);
  }
  return groups;
}
export function serializeBotMedia(row: Media) {
  return { id: row.id, mimeType: row.mimeType, size: row.size, caption: row.caption, createdAt: row.createdAt };
}
function serializeNotice(row: Notice | undefined) {
  return row ? {
    state: row.status, reason: row.reason, delivery: row.delivery, deliveryError: row.deliveryError,
    attempts: row.attempts, sentAt: row.sentAt, deliveredAt: row.deliveredAt,
  } : null;
}
/**
 * The request goes to several people: the panel shows the notice that needs attention first (one that is waiting or
 * failing), otherwise one that went out. Rows made unnecessary (decided before they went out) count last.
 */
function managerNoticeOf(rows: Notice[]): Notice | undefined {
  const rank = (n: Notice) => (n.status === "waiting" ? 0 : n.status === "pending" ? 1 : n.delivery === "failed" ? 2 : n.status === "sent" ? 3 : 4);
  let best: Notice | undefined;
  for (const n of rows) {
    if (n.kind !== "manager_request") continue;
    if (!best || rank(n) < rank(best) || (rank(n) === rank(best) && n.id < best.id)) best = n;
  }
  return best;
}
/** The request's status and its notices are separate facts: a notice that did not arrive never changes the status. */
/**
 * Whom a waiting Mərkəzi Anbar request is waiting for: `chief` (the Baş anbardar), `leadership` (the second approver of a leadership act) or
 * `final` (the old final approvers, Departament Müdiri / Texniki Admin). Null for every other request and once it is decided.
 */
function waitingForOf(row: BotRequestRow): "chief" | "leadership" | "final" | null {
  if (row.status !== "pending" || !row.centralRelated) return null;
  if (row.approvalStage === "final") return "final";
  const open = (row.approvals ?? []).filter((a) => a.role === "central" && a.status === "pending" && !a.superseded);
  if (open.some((a) => !a.hidden && a.step !== 2)) return "chief";
  return open.length ? "leadership" : null;
}
function serializeRequest(row: BotRequestRow, media: Media[], notices: Notice[], actor?: User, viewNumber?: number) {
  const { decidedByPhone: _phone, decidedByNumberId: _number, decidedByUserId: _user, ...rest } = row;
  // Give both act types the same operator view. The stored note, internal
  // approval sequence and notification history can disclose the workflow.
  if (isRequestOperator(actor?.role) && isReleaseLike(row.requestType)) {
    return {
      ...rest, requestType: "release_act" as const, rawText: "", media: media.map(serializeBotMedia),
      approvals: null, waitingFor: null, decidedByName: null, decidedAt: null, decidedVia: null,
      managerNotice: null, requesterNotice: null,
    };
  }
  const privileged = actor?.role === "admin" || actor?.role === "super_admin";
  const restricted = row.centralRelated && !privileged;
  const privateDecision = restricted && (row.approvals ?? []).some(a => a.role === "central" && (a.step === 2 || a.hidden) && a.status !== "pending" && a.numberId === row.decidedByNumberId);
  return {
    // An internal approver (hidden) is never written to the panel: his decision lives only in the stored history.
    ...rest,
    requestType: mergesLeadershipActs(actor?.role) && row.requestType === "leadership_act" ? "release_act" as const : row.requestType,
    ...(viewNumber !== undefined ? { number: viewNumber, documentNumber: viewNumber } : {}),
    ...(privateDecision ? { decidedByName: null, decidedAt: null, decidedVia: null } : {}), waitingFor: viewNumber !== undefined ? null : waitingForOf(row),
    approvals: row.approvals ? row.approvals.filter(a => !a.superseded && (!restricted || (!a.hidden && a.step !== 2))).map(({ group: _group, superseded: _superseded, hidden: _hidden, ...a }) => a) : row.approvals, media: media.map(serializeBotMedia),
    managerNotice: serializeNotice(managerNoticeOf(notices)),
    requesterNotice: serializeNotice(notices.find((n) => n.kind === "requester_decision")),
  };
}
const noticesOf = async (ids: number[]): Promise<Notice[]> => ids.length
  ? db.select(noticeFields).from(botOutboxTable).where(and(
      inArray(botOutboxTable.requestId, ids),
      inArray(botOutboxTable.kind, ["manager_request", "requester_decision"]),
    ))
  : [];
const mediaOf = async (ids: number[]): Promise<Media[]> => ids.length
  ? db.select(mediaFields).from(botMediaTable).where(inArray(botMediaTable.requestId, ids)).orderBy(botMediaTable.id)
  : [];

// Keep the cargo join even for a direct request ID. Neither a departed act
// nor a staff act missing its required link may become an ordinary request.
const registrationColumns = {
  staffAct: sql<boolean>`coalesce(${warehouseCreatedActsScope()}, false)`,
  cargoId: warehouseCargoTable.id,
  waiting: sql<boolean>`coalesce(${warehouseCargoTable.direction} = 'outgoing' and not ${hasDeparture}, false)`,
};
type RegistrationColumns = { staffAct: boolean; cargoId: number | null; waiting: boolean };
function registrationLink({ staffAct, cargoId, waiting }: Partial<RegistrationColumns>): { dispatchCargoId?: number; registrationBlocked?: true } {
  if (!staffAct && cargoId == null) return {};
  return staffAct && cargoId != null && waiting ? { dispatchCargoId: cargoId } : { registrationBlocked: true };
}

/** Resolve the record form's read-only reference from either entry point. */
export async function registrationRequest(input: { requestId: number } | { cargoId: number }, role: User["role"]) {
  const b = botRequestsTable, c = warehouseCargoTable;
  const [match] = await db.select({
    id: b.id, number: b.number, kind: b.kind, requestType: b.requestType, sourceKind: b.sourceKind,
    status: b.status, approvalStage: b.approvalStage, createdAt: b.createdAt, sender: b.sender,
    project: b.project, material: b.material, destination: b.destination, purpose: b.purpose,
    plate: b.plate, document: b.document, documentNumber: b.documentNumber,
    ...registrationColumns,
  }).from(b).leftJoin(c, eq(c.dispatchRequestId, b.id)).where(and(
    "cargoId" in input ? eq(c.id, input.cargoId) : eq(b.id, input.requestId),
    eq(b.approvalStage, "final"), eq(b.status, "approved"),
  )).limit(1);
  if (!match || registrationLink(match).registrationBlocked) throw new HttpError(404, "Qeyd üçün uyğun müraciət tapılmadı");
  const { cargoId, staffAct: _staffAct, waiting: _waiting, ...request } = match;
  return {
    ...request, ...(cargoId !== null ? { dispatchCargoId: cargoId } : {}),
    requestType: isRequestOperator(role) && isReleaseLike(request.requestType) ? "release_act" as const : request.requestType,
    media: (await mediaOf([request.id])).map(serializeBotMedia),
    rawText: "", approvals: null, waitingFor: null, decidedAt: null, decidedByName: null,
    decidedVia: null, managerNotice: null, requesterNotice: null,
  };
}

type Filters = { search?: string; dateFrom?: string; dateTo?: string; page?: number };
function period(input: Filters) {
  for (const date of [input.dateFrom, input.dateTo]) {
    if (date && !isValidDateString(date)) throw new HttpError(400, "Tarix düzgün deyil");
  }
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo) throw new HttpError(400, "Tarix aralığı düzgün deyil");
  return { from: input.dateFrom ? bakuDayStart(input.dateFrom) : undefined, to: input.dateTo ? bakuDayEnd(input.dateTo) : undefined };
}
function pattern(search: string) { return `%${search.replace(/[\\%_]/g, "\\$&")}%`; }

export async function listBotRequests(input: Filters & {
  status?: "pending" | "approved" | "cancelled"; sourceKind?: "warehouse";
  /** One request type, or the combined warehouse filter (legacy warehouse source and central-related release acts). */
  requestType?: "regular" | "declaration" | "release_act" | "leadership_act" | "warehouse";
  /** The direction: entry or exit. */
  kind?: "entry" | "exit";
}, actor?: User) {
  const range = period(input), page = input.page ?? 1, pageSize = 20;
  const query = input.search ? pattern(input.search) : undefined;
  const mergeActs = mergesLeadershipActs(actor?.role);
  const operator = isRequestOperator(actor?.role);
  const unifiedWarehouse = input.sourceKind === "warehouse" && mergeActs;
  const numbering = warehouseNumbering();
  // Document types are independent of their entry/exit direction and source.
  // The merged view cannot be separated by calling the API with the hidden type.
  // The Tərəzi «Anbar» filter includes both central-related release act types,
  // even when their creator has a standard/request bot number. Keep legacy
  // warehouse-source requests too. The surrounding status and final-stage
  // conditions still apply, and the separate warehouse staff scope is unchanged.
  const typed = input.requestType === "warehouse" ? or(
      eq(botRequestsTable.sourceKind, "warehouse"),
      and(
        eq(botRequestsTable.centralRelated, true),
        inArray(botRequestsTable.requestType, ["release_act", "leadership_act"]),
      ),
    )
    : (mergeActs || operator) && (input.requestType === "release_act" || input.requestType === "leadership_act")
      ? inArray(botRequestsTable.requestType, ["release_act", "leadership_act"])
      : input.requestType ? eq(botRequestsTable.requestType, input.requestType)
      : input.sourceKind && input.kind ? eq(botRequestsTable.requestType, "regular") : undefined;
  const where = and(
    // The warehouse list includes its own acts from creation, independently of approval stage.
    input.sourceKind === "warehouse" ? warehouseCreatedActsScope() : eq(botRequestsTable.approvalStage, "final"),
    eq(botRequestsTable.status, input.status ?? "pending"),
    typed,
    input.kind ? eq(botRequestsTable.kind, input.kind) : undefined,
    range.from ? gte(botRequestsTable.createdAt, range.from) : undefined,
    range.to ? lte(botRequestsTable.createdAt, range.to) : undefined,
    query ? or(
      // Exclude hidden notes from matches and totals as well as from the response.
      and(operator ? notInArray(botRequestsTable.requestType, ["release_act", "leadership_act"]) : undefined,
        ilike(botRequestsTable.rawText, query)),
      ilike(botRequestsTable.project, query), ilike(botRequestsTable.material, query),
      ilike(botRequestsTable.plate, query), ilike(botRequestsTable.destination, query), ilike(botRequestsTable.purpose, query),
      ilike(sql`${botRequestsTable.sender}::text`, query),
      unifiedWarehouse ? ilike(sql`${numbering.viewNumber}::text`, query) : ilike(sql`${botRequestsTable.number}::text`, query),
      unifiedWarehouse ? undefined : ilike(sql`${botRequestsTable.documentNumber}::text`, query),
    ) : undefined,
  );
  // Two bounded read waves: page + total, then media + notices for that page.
  // Do not change the visibility predicates, numbering or serialization.
  const showDispatch = input.status === "approved" && actor && hasPermission(actor, "cargo.view") &&
    (hasPermission(actor, "records.create.other") || hasPermission(actor, "records.create.scale"));
  const loadPage = async (): Promise<({ row: BotRequestRow; viewNumber?: number } & Partial<RegistrationColumns>)[]> => unifiedWarehouse
    ? await db.select({ row: botRequestsTable, viewNumber: numbering.viewNumber }).from(botRequestsTable)
        .innerJoin(numbering, eq(numbering.requestId, botRequestsTable.id)).where(where)
        .orderBy(desc(numbering.viewNumber)).limit(pageSize).offset((page - 1) * pageSize)
    : showDispatch
    ? await db.select({ row: botRequestsTable, ...registrationColumns }).from(botRequestsTable)
        .leftJoin(warehouseCargoTable, eq(warehouseCargoTable.dispatchRequestId, botRequestsTable.id)).where(where)
        .orderBy(desc(botRequestsTable.createdAt), desc(botRequestsTable.id)).limit(pageSize).offset((page - 1) * pageSize)
    : await db.select({ row: botRequestsTable })
        .from(botRequestsTable).where(where)
        .orderBy(desc(botRequestsTable.createdAt), desc(botRequestsTable.id)).limit(pageSize).offset((page - 1) * pageSize);
  const [[total], rows] = await Promise.all([
    unifiedWarehouse
      ? db.select({ n: count() }).from(botRequestsTable)
          .innerJoin(numbering, eq(numbering.requestId, botRequestsTable.id)).where(where)
      : db.select({ n: count() }).from(botRequestsTable).where(where),
    loadPage(),
  ]);
  const ids = rows.map(({ row }) => row.id);
  const [media, notices] = await Promise.all([mediaOf(ids).then(byRequest), noticesOf(ids).then(byRequest)]);
  const items = rows.map(({ row, viewNumber, ...registration }) => ({
    ...serializeRequest(row, media.get(row.id) ?? [], notices.get(row.id) ?? [], actor, viewNumber),
    ...registrationLink(registration),
  }));
  return { items, total: total!.n, page, pageSize };
}
export type MyRequestType = "entry" | "exit" | "declaration" | "release_act";
/**
 * «Mənim müraciətlərim» of a Layihə Rəhbəri, Sahə Rəisi or Sahə Anbardarı: only the requests made from the bot number linked to the account
 * (by id), in every stage — a release act still waiting for its first approvals included — with the figures of the chosen period.
 * A different account never gets any other row: the number comes from the session's account, never from the request.
 */
export async function listMyRequests(actor: User, input: Filters & { type?: MyRequestType }) {
  const ROLE_NOT_LINKED = "Hesabınız bot nömrənizə düzgün bağlanmayıb. Administrator ilə əlaqə saxlayın.";
  const kind = FIELD_ROLE_KIND[actor.role as keyof typeof FIELD_ROLE_KIND];
  if (!hasPermission(actor, "myrequests.view") || !kind || actor.botNumberId === null) throw new HttpError(409, ROLE_NOT_LINKED);
  const [number] = await db.select({ kind: botNumbersTable.kind }).from(botNumbersTable).where(eq(botNumbersTable.id, actor.botNumberId));
  // Since 26.11.2026 the old field kinds are cancelled and their numbers became «Müraciət» ones: that still counts as linked.
  if (number?.kind !== kind && number?.kind !== "request") throw new HttpError(409, ROLE_NOT_LINKED);
  const range = period(input), page = input.page ?? 1, pageSize = 20;
  const warehouseScope = or(eq(botRequestsTable.sourceKind, "warehouse"), eq(botRequestsTable.centralRelated, true));
  const mine = and(
    eq(botRequestsTable.createdByNumberId, actor.botNumberId),
    range.from ? gte(botRequestsTable.createdAt, range.from) : undefined,
    range.to ? lte(botRequestsTable.createdAt, range.to) : undefined,
  );
  const typed = input.type === "entry" || input.type === "exit" ? and(eq(botRequestsTable.requestType, "regular"), eq(botRequestsTable.kind, input.type))
    : input.type ? eq(botRequestsTable.requestType, input.type) : undefined;
  const where = and(mine, typed);
  // Only after the original account/number checks above have succeeded.
  const [grouped, [total], rows] = await Promise.all([
    db.select({ requestType: botRequestsTable.requestType, kind: botRequestsTable.kind, status: botRequestsTable.status, n: count() })
      .from(botRequestsTable).where(mine).groupBy(botRequestsTable.requestType, botRequestsTable.kind, botRequestsTable.status),
    db.select({ n: count() }).from(botRequestsTable).where(where),
    db.select().from(botRequestsTable).where(where).orderBy(desc(botRequestsTable.createdAt), desc(botRequestsTable.id)).limit(pageSize).offset((page - 1) * pageSize),
  ]);
  const stats = { total: 0, pending: 0, approved: 0, cancelled: 0, entry: 0, exit: 0, declaration: 0, releaseAct: 0 };
  for (const g of grouped) {
    stats.total += g.n; stats[g.status] += g.n;
    if (g.requestType === "declaration") stats.declaration += g.n;
    else if (g.requestType === "release_act") stats.releaseAct += g.n;
    else stats[g.kind] += g.n;
  }
  const media = byRequest(await mediaOf(rows.map((r) => r.id)));
  // The delivery details of the managers' notices are no business of the requester.
  return { stats, items: rows.map((r) => serializeRequest(r, media.get(r.id) ?? [], [], actor)), total: total!.n, page, pageSize };
}
export function pendingBotRequestsQuery(sourceKind?: "warehouse") {
  return db.select({ pending: count() }).from(botRequestsTable)
    .where(and(
      sourceKind === "warehouse" ? warehouseCreatedActsScope() : eq(botRequestsTable.approvalStage, "final"),
      eq(botRequestsTable.status, "pending"),
    ));
}

export async function countBotRequests(sourceKind?: "warehouse") {
  const [row] = await pendingBotRequestsQuery(sourceKind);
  return row!;
}
export async function decideBotRequest(id: number, status: "approved" | "cancelled", actor: User) {
  if (!hasPermission(actor, "bot.requests.decide")) throw new HttpError(403, "Bu əməliyyata icazə yoxdur");
  const decided = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(botRequestsTable).where(eq(botRequestsTable.id, id)).for("update");
    if (!current || current.approvalStage !== "final") throw new HttpError(404, "Müraciət tapılmadı");
    if (current.status !== "pending") throw new HttpError(409, "Bu müraciət üzrə artıq qərar verilib");
    const [updated] = await tx.update(botRequestsTable).set({
      status, decidedAt: new Date(), decidedByName: actor.role === "super_admin" ? null : actor.fullName, decidedVia: "panel",
      decidedByUserId: actor.role === "super_admin" ? null : actor.id,
    }).where(eq(botRequestsTable.id, id)).returning();
    if (actor.role !== "super_admin") {
      await tx.insert(activityLogTable).values({
        actorId: actor.id, actorName: actor.fullName, actorRole: actor.role,
        action: `bot.request.${status}`, entityType: "bot_request", entityId: id,
        summary: `Müraciət №${current.number} ${status === "approved" ? "təsdiqləndi" : "ləğv edildi"}`, details: {},
      });
    }
    if (status === "approved") await openDispatches(tx, updated!);
    // Written with the decision: a refused (already decided) click never reaches this line, so one decision, one notice.
    return { row: updated!, notices: await enqueueDecisionNotices(tx, updated!, null) };
  });
  // After the commit. A notice that cannot go out stays queued; the decision is already final.
  if (decided.notices.length) await kickBotOutbox(decided.notices, botServices);
  const row = decided.row;
  const [media, notices] = await Promise.all([mediaOf([id]), noticesOf([id])]);
  return serializeRequest(row, media, notices, actor);
}
export async function listBotArchive(input: Filters) {
  const range = period(input), page = input.page ?? 1, pageSize = 20;
  const warehouseScope = or(eq(botRequestsTable.sourceKind, "warehouse"), eq(botRequestsTable.centralRelated, true));
  const query = input.search ? pattern(input.search) : undefined;
  const where = and(
    eq(botMediaTable.archive, true),
    range.from ? gte(botMediaTable.createdAt, range.from) : undefined,
    range.to ? lte(botMediaTable.createdAt, range.to) : undefined,
    query ? or(ilike(botMediaTable.caption, query), ilike(sql`${botMediaTable.sender}::text`, query)) : undefined,
  );
  const [[total], rows] = await Promise.all([
    db.select({ n: count() }).from(botMediaTable).where(where),
    db.select().from(botMediaTable).where(where).orderBy(desc(botMediaTable.createdAt), desc(botMediaTable.id)).limit(pageSize).offset((page - 1) * pageSize),
  ]);
  return { items: rows.map((r) => ({ sender: r.sender, media: serializeBotMedia(r) })), total: total!.n, page, pageSize };
}
export async function loadBotMedia(id: number, actor: User) {
  const [row] = await db.select().from(botMediaTable).where(eq(botMediaTable.id, id));
  if (!row || (!row.archive && row.requestId === null && row.cargoId === null)) throw new HttpError(404, "Sənəd tapılmadı");
  // A page of a Mərkəzi Anbar invoice opens for whoever reads the cargo — in Tərəzi or in the department itself.
  let allowed = row.cargoId !== null
    ? hasPermission(actor, "cargo.view") || hasPermission(actor, "warehouse.view")
    : hasPermission(actor, row.archive ? "bot.archive.view" : "bot.requests.view");
  // Warehouse-only readers may open only attachments of the warehouse's own acts.
  if (!allowed && row.requestId !== null && hasPermission(actor, "warehouse.view")) {
    allowed = await isWarehouseCreatedAct(row.requestId);
  }
  // A Layihə Rəhbəri / Sahə Rəisi / Sahə Anbardarı opens the photos of his OWN requests, nobody else's.
  if (!allowed && row.requestId !== null && hasPermission(actor, "myrequests.view") && actor.botNumberId !== null) {
    const [request] = await db.select({ by: botRequestsTable.createdByNumberId }).from(botRequestsTable).where(eq(botRequestsTable.id, row.requestId));
    allowed = request?.by === actor.botNumberId;
  }
  if (!allowed) throw new HttpError(403, "Bu sənədə baxmağa icazə yoxdur");
  return row;
}
