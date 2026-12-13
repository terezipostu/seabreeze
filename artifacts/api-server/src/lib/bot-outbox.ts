import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  db, botMediaTable, botNumbersTable, botOutboxTable, botRequestsTable, type BotRequestRow,
  type BotDelivery, type BotOutboxKind, type BotOutboxReason, type BotOutboxRow,
} from "@workspace/db";
import { approverDocumentMessage, centralFinalApprovalMessage, centralFinalInformation, isDocumentType, managerDocumentMessage } from "./bot-document";
import { centralApprovedText, centralCancelledText, managerDecisionNotice, managerRequestTemplate, requestApprovedText, requestCancelledText, managerRequestMessage } from "./bot-messages";
import { WhatsAppSendError, type BotReply } from "./bot-transport";
import { uploadDraftPhotos, uploadDraftPreview } from "./bot-confirm";
import { pdfLine, sendBotReply } from "./bot-send";
import type { BotServices } from "./bot-intake";
import { botPdfUrl, botPublicOrigin, botRequestPdfToken } from "./bot-pdf-token";
import { logger } from "./logger";
import { shutdownWork } from "./shutdown-work";
import { acceptsGeneralDecision, canTakeCentralStep } from "./central";
import { mainPhoneId } from "./bot-phone";
import { renderDocumentPdf } from "./bot-pdf";
import { renderPdfPreview } from "./bot-pdf-preview";

/**
 * The durable queue of WhatsApp notices of the request workflow.
 *
 * A row is written inside the transaction that saves the request (notice to the Departament Müdiri) or the decision
 * (notice to the sender), so a restart loses nothing. Sending starts at once after the commit; whatever did not go
 * out stays in the table and is picked up again — when the person it waits for writes to the bot, when a number is
 * saved in the panel, and by the sweeper. One row per (request, kind) is what keeps a repeated delivery or a double
 * click from producing a second message. The request's own status never depends on this table.
 */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Services = BotServices;

/** The photos of a request the final approver's picture shows side by side (the rest are in the panel). */
const PREVIEW_PHOTOS = 2; // the car and the load
const WINDOW_MS = 24 * 60 * 60 * 1000;
const CLAIM_MS = 60_000;
const WAITING_RECHECK_MS = 30_000;
const SWEEP_MS = 30_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const TEMPLATE_RECHECK_MS = 10 * 60_000;
const TEMPLATE_RETRY_MS = 30 * 60_000;

/** Queue a recipient set in the request's transaction. Retries rely on the
 * unique (request, kind, recipient) key and send only newly inserted rows. */
export async function enqueueBotNotices(tx: Tx, requestId: number, kind: BotOutboxKind, phones: string[]): Promise<number[]> {
  if (!phones.length) return [];
  const rows = await tx.insert(botOutboxTable).values(phones.map(phone => ({
    requestId, kind, recipientKey: phone, recipientPhone: phone || null,
  }))).onConflictDoNothing().returning({ id: botOutboxTable.id });
  return rows.map(row => row.id);
}

/** The active numbers that may decide a request: the only recipients of a finished request. */
async function deciders(tx: Pick<Tx, "select">) {
  return tx.select({ phone: botNumbersTable.phone }).from(botNumbersTable)
    .where(and(eq(botNumbersTable.generalApproval, true), eq(botNumbersTable.isActive, true)))
    .orderBy(asc(botNumbersTable.id));
}

/**
 * Inside the transaction that saves a finished request: one notice for EACH active number that may decide it (the same
 * request, not a copy per person). Nobody to send to: one waiting row remembers that and is spread over the numbers
 * as soon as there are any.
 */
export async function enqueueManagerRequests(tx: Tx, requestId: number): Promise<number[]> {
  const people = await deciders(tx);
  if (!people.length) {
    const [row] = await tx.insert(botOutboxTable).values({ requestId, kind: "manager_request", status: "waiting", reason: "no_recipient" }).onConflictDoNothing().returning({ id: botOutboxTable.id });
    return row ? [row.id] : [];
  }
  return enqueueBotNotices(tx, requestId, "manager_request", people.map(p => p.phone));
}

/**
 * Inside the transaction that saves a decision: the result goes to the sender (unless the sender is the one who just
 * decided) and, naming who decided, to every OTHER person the request was already sent to
 * (the sender gets one message, not two, when he is among them). What had not gone out yet is not needed any more.
 */
export async function enqueueDecisionNotices(tx: Tx, request: { id: number; sender: { phone: string }; status?: string; requestType?: BotRequestRow["requestType"]; approvals?: BotRequestRow["approvals"] }, decidedByPhone: string | null): Promise<number[]> {
  await tx.update(botOutboxTable).set({ status: "skipped", reason: null, claimedUntil: null })
    .where(and(eq(botOutboxTable.requestId, request.id), inArray(botOutboxTable.kind, ["manager_request", "approver_request", "central_reminder"]), inArray(botOutboxTable.status, ["pending", "waiting"])));
  const ids: number[] = [];
  if (decidedByPhone !== request.sender.phone) {
    ids.push(...await enqueueBotNotices(tx, request.id, "requester_decision", [""]));
  }
  if (request.requestType === "leadership_act" && request.status === "approved" && request.approvals?.some(a => a.role === "central" && a.step === 2 && a.final && a.status === "approved")) {
    const matches = await tx.select({ phone: botNumbersTable.phone }).from(botNumbersTable)
      .where(and(eq(botNumbersTable.isActive, true), eq(botNumbersTable.approvalInformation, true)));
    const phones = matches.map(n => n.phone).filter(phone => phone !== decidedByPhone && phone !== request.sender.phone);
    ids.push(...await enqueueBotNotices(tx, request.id, "central_information", phones));
  }
  const received = await tx.select({ phone: botOutboxTable.recipientPhone }).from(botOutboxTable)
    .where(and(eq(botOutboxTable.requestId, request.id), eq(botOutboxTable.kind, "manager_request"), eq(botOutboxTable.status, "sent")));
  const phones = received.map(n => n.phone).filter((phone): phone is string =>
    !!phone && phone !== decidedByPhone && phone !== request.sender.phone);
  ids.push(...await enqueueBotNotices(tx, request.id, "manager_decision", phones));
  return ids;
}

type Outcome = { status: "pending" | "waiting" | "skipped"; reason: BotOutboxReason | null; recipientPhone?: string | null; delay?: number };

async function dispatchOne(id: number, services: Services): Promise<void> {
  const now = new Date();
  // Whoever gets the claim sends; a crashed sender's claim simply expires.
  const [row] = await db.update(botOutboxTable).set({ claimedUntil: new Date(now.getTime() + CLAIM_MS) }).where(and(
    eq(botOutboxTable.id, id), inArray(botOutboxTable.status, ["pending", "waiting"]),
    or(isNull(botOutboxTable.claimedUntil), lt(botOutboxTable.claimedUntil, now)),
  )).returning();
  if (!row) return;
  const release = (values: Partial<BotOutboxRow>) => db.update(botOutboxTable).set({ claimedUntil: null, ...values }).where(eq(botOutboxTable.id, id));
  const hold = (o: Outcome) => release({
    status: o.status, reason: o.reason, ...(o.recipientPhone !== undefined ? { recipientPhone: o.recipientPhone } : {}),
    nextAttemptAt: new Date(Date.now() + (o.delay ?? WAITING_RECHECK_MS)),
  });
  try {
    const [request] = await db.select().from(botRequestsTable).where(eq(botRequestsTable.id, row.requestId));
    if (!request) return void await hold({ status: "skipped", reason: null });
    // A closed request or a warehouse-only stage must not receive general decision buttons.
    if (row.kind === "manager_request" && (request.status !== "pending" || !acceptsGeneralDecision(request))) return void await hold({ status: "skipped", reason: null });
    if (row.kind === "requester_decision" && request.status === "pending") return void await hold({ status: "skipped", reason: null });
    // A preliminary approval (Mərkəzi Anbar acts) is asked only while the request still waits for it; afterwards (decided, or already final) the row is closed.
    if (row.kind === "approver_request" && (request.status !== "pending" || request.approvalStage !== "preliminary")) return void await hold({ status: "skipped", reason: null });

    if (row.kind === "central_information" && (request.requestType !== "leadership_act" || request.status !== "approved" || !request.approvals?.some(a => a.step === 2 && a.final && a.status === "approved"))) return void await hold({ status: "skipped", reason: null });
    const finalApprover = request.requestType === "leadership_act" ? request.approvals?.find(a => a.role === "central" && a.step === 2 && a.final && a.phone === row.recipientPhone) : undefined;
    if (row.kind === "central_reminder" && (request.status !== "pending" || finalApprover?.status !== "pending" || finalApprover.superseded)) return void await hold({ status: "skipped", reason: null });
    if (row.kind === "approver_request" && !request.approvals?.some(a => a.role === "central" && a.phone === row.recipientPhone && a.status === "pending" && !a.superseded)) return void await hold({ status: "skipped", reason: null });
    if (row.kind === "manager_decision" && request.status === "pending") return void await hold({ status: "skipped", reason: null });

    // A request that found nobody: it goes to whoever may decide it now, one notice per person, and this row is done.
    if (row.kind === "manager_request" && !row.recipientKey) {
      const people = await deciders(db);
      if (!people.length) return void await hold({ status: "waiting", reason: "no_recipient", recipientPhone: null });
      const fresh = await db.transaction(async (tx) => {
        const made = await enqueueBotNotices(tx, request.id, "manager_request", people.map(p => p.phone));
        await tx.update(botOutboxTable).set({ status: "skipped", reason: null, claimedUntil: null }).where(eq(botOutboxTable.id, row.id));
        return made;
      });
      await Promise.allSettled(fresh.map((id) => dispatchOne(id, services)));
      return;
    }
    const phone = row.kind === "requester_decision" ? request.sender.phone : row.recipientPhone!;

    const [number] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.phone, phone));
    // Check the stored recipient ID too. A reused phone number does not transfer a pending approval.
    if (row.kind === "approver_request" || row.kind === "central_reminder") {
      const assigned = request.approvals?.find(a => a.role === "central" && a.numberId === number?.id && a.phone === phone);
      if (!number || !assigned || !canTakeCentralStep(request, assigned, number)) {
        return void await hold({ status: "skipped", reason: null });
      }
    }
    // A person who was switched off, or whose number no longer may decide, gets nothing more.
    // General and information recipients need their own explicit grants.
    const allowed = !!number && (row.kind === "approver_request" || row.kind === "central_reminder" || (row.kind === "central_information" ? number.approvalInformation : number.generalApproval));
    if (row.kind !== "requester_decision" && (!number?.isActive || !allowed)) return void await hold({ status: "skipped", reason: null, recipientPhone: phone });
    let phoneId = mainPhoneId() ?? number?.phoneId ?? null;
    if (!phoneId) {
      const [any] = await db.select({ id: botNumbersTable.phoneId }).from(botNumbersTable).where(isNotNull(botNumbersTable.phoneId)).orderBy(desc(botNumbersTable.id)).limit(1);
      phoneId = any?.id ?? null;
    }
    if (!phoneId) return void await hold({ status: "waiting", reason: "no_phone_id", recipientPhone: phone });
    if (row.kind === "central_reminder" && row.nextAttemptAt.getTime() > now.getTime()) return void await release({});
    // Free-form messages reach a number only for 24 hours after it last wrote; the notice waits for its next message.
    if (!number?.lastInboundAt || now.getTime() - number.lastInboundAt.getTime() >= WINDOW_MS) {
      // A request must not wait for a person to write first: an approved template message opens the 24 hours.
      if (row.kind === "manager_request" || row.kind === "approver_request") return void await openWithTemplate(row, request, phone, phoneId, services, release, hold);
      return void await hold({ status: "waiting", reason: "window_closed", recipientPhone: phone });
    }

    const decided = request.status === "approved" ? "approved" as const : "cancelled" as const;
    const decider = request.decidedByName;
    let reply: BotReply;
    let photoIds: number[] = [];
    if (row.kind === "central_information" || row.kind === "central_reminder" || (row.kind === "approver_request" && finalApprover)) {
      const [finalDecider] = row.kind === "central_information" && request.decidedByNumberId != null ? await db.select({ firstName: botNumbersTable.firstName }).from(botNumbersTable).where(eq(botNumbersTable.id, request.decidedByNumberId)) : [];
      reply = row.kind === "central_information" ? centralFinalInformation(request, "", number?.firstName, finalDecider?.firstName) : centralFinalApprovalMessage(request, undefined, "", row.kind === "central_reminder", number?.firstName);
    } else if (row.kind === "manager_request" || row.kind === "approver_request") {
      const photos = await db.select({ id: botMediaTable.id }).from(botMediaTable).where(eq(botMediaTable.requestId, request.id)).orderBy(asc(botMediaTable.id));
      const ids = photos.map((p) => p.id);
      if (request.document && isDocumentType(request.requestType)) {
        // An electronic form: ONE message, never a separate picture or file message: the two photos as one picture, the organisation and the secure PDF link.
        const origin = botPublicOrigin();
        const url = origin ? botPdfUrl(origin, botRequestPdfToken(request.id)) : null;
        const shown = ids.slice(0, PREVIEW_PHOTOS);
        const image = shown.length ? await uploadDraftPreview(services, phoneId, shown) : undefined;
        reply = (row.kind === "approver_request" ? approverDocumentMessage : managerDocumentMessage)(request, image, url);
      } else {
        photoIds = ids;
        reply = managerRequestMessage(request);
      }
    } else if (row.kind === "manager_decision") {
      reply = { text: managerDecisionNotice(request.number, decided, decider) };
    } else {
      // A request that went through the Mərkəzi Anbar preliminary approvals is told as «N13 nömrəli müraciətiniz …» (never who decided).
      const central = request.approvals?.some((a) => a.role === "central") === true;
      const base = (central ? (decided === "approved" ? centralApprovedText : centralCancelledText) : (decided === "approved" ? requestApprovedText : requestCancelledText))(request.number);
      // A Mərkəzi Anbar staff act approved at its final step: the notice carries the link of the stamped PDF (the link always shows the current file).
      const origin = botPublicOrigin();
      const stamped = decided === "approved" && request.approvals?.some((a) => a.final && a.status === "approved") === true && !!origin;
      reply = { text: stamped ? `${base}\n\n${pdfLine(botPdfUrl(origin!, botRequestPdfToken(request.id)))}` : base };
    }
    try {
      // Everyone who decides sees the same photos as the request, then the data with the two buttons.
      if (photoIds.length) for (const id of await uploadDraftPhotos(services, phoneId, photoIds)) await services.transport.sendImage(phoneId, phone, id);
      if (row.kind === "central_information" || ((row.kind === "approver_request" || row.kind === "central_reminder") && finalApprover)) {
        if (!request.document || !isDocumentType(request.requestType)) throw new Error("Missing document for PDF image");
        const pdf = await renderDocumentPdf(request, request.requestType, request.document);
        const jpeg = await renderPdfPreview(pdf);
        reply.image = await services.transport.upload(phoneId, jpeg, "image/jpeg");
      }
      const messageId = await sendBotReply(services, phoneId, phone, reply);
      const recurring = row.kind === "central_reminder";
      await release({
        status: recurring ? "pending" : "sent", ...(recurring ? { nextAttemptAt: new Date(Date.now() + 60 * 60_000) } : {}), reason: null, recipientPhone: phone, attempts: row.attempts + 1, providerMessageId: messageId,
        delivery: "accepted", deliveryError: null, sentAt: new Date(),
      });
      if (row.kind === "approver_request" && finalApprover) await db.insert(botOutboxTable).values({ requestId: request.id, kind: "central_reminder", recipientKey: phone, recipientPhone: phone, nextAttemptAt: new Date(Date.now() + 60 * 60_000) }).onConflictDoNothing();
    } catch (err) {
      const attempts = row.attempts + 1;
      if (err instanceof WhatsAppSendError && err.windowClosed) {
        await db.update(botNumbersTable).set({ lastInboundAt: null }).where(eq(botNumbersTable.phone, phone));
        await release({ status: "waiting", reason: "window_closed", recipientPhone: phone, attempts, deliveryError: `HTTP ${err.status} / ${err.code}`, nextAttemptAt: new Date() });
      } else {
        const detail = err instanceof WhatsAppSendError ? `HTTP ${err.status}${err.code ? ` / ${err.code}` : ""}` : "no answer";
        await release({
          status: "pending", reason: "send_failed", recipientPhone: phone, attempts, deliveryError: detail,
          nextAttemptAt: new Date(Date.now() + Math.min(MAX_BACKOFF_MS, 15_000 * 2 ** Math.min(attempts - 1, 10))),
        });
      }
      // Deliberately no upstream text, phone number or token in logs.
      logger.warn({ event: "bot.outbox.failed", kind: row.kind }, "WhatsApp notice could not be sent; it stays queued");
    }
  } catch (err) {
    await release({ nextAttemptAt: new Date(Date.now() + WAITING_RECHECK_MS) }).catch(() => undefined);
    logger.error({ err, event: "bot.outbox.error" }, "WhatsApp notice processing failed");
  }
}

/**
 * The recipient's 24 hours are over, so the request itself cannot go out yet. One template message (the only kind
 * WhatsApp allows then) tells him a request waits and carries a button; his tap (or any message) opens the 24 hours
 * and the next pass sends the request with its photos. Once per notice: the row keeps `templateSentAt` and waits.
 * «Accepted by the API» is only the template's `delivery: accepted`; the row becomes `sent` when the request itself is.
 */
async function openWithTemplate(
  row: BotOutboxRow, request: BotRequestRow, phone: string, phoneId: string, services: Services,
  release: (values: Partial<BotOutboxRow>) => Promise<unknown>, hold: (o: Outcome) => Promise<unknown>,
): Promise<void> {
  if (row.templateSentAt) return void await hold({ status: "waiting", reason: "awaiting_reply", recipientPhone: phone, delay: TEMPLATE_RECHECK_MS });
  // Every message anybody writes wakes the waiting rows: a template Meta has not accepted is not asked for again before its time.
  if (row.deliveryError?.startsWith("template ") && row.nextAttemptAt.getTime() > Date.now()) return void await release({});
  try {
    const messageId = await services.transport.sendTemplate(phoneId, phone, managerRequestTemplate(request, `bo:${request.id}`));
    await release({
      status: "waiting", reason: "awaiting_reply", recipientPhone: phone, attempts: row.attempts + 1, providerMessageId: messageId,
      delivery: "accepted", deliveryError: null, templateSentAt: new Date(), nextAttemptAt: new Date(Date.now() + TEMPLATE_RECHECK_MS),
    });
  } catch (err) {
    const attempts = row.attempts + 1;
    const detail = err instanceof WhatsAppSendError ? `HTTP ${err.status}${err.code ? ` / ${err.code}` : ""}` : "no answer";
    if (err instanceof WhatsAppSendError && err.templateUnavailable) {
      // Not created / not approved by Meta yet: the request waits for the person to write, as before; asked again rarely.
      await release({ status: "waiting", reason: "window_closed", recipientPhone: phone, attempts, deliveryError: `template ${detail}`, nextAttemptAt: new Date(Date.now() + TEMPLATE_RETRY_MS) });
    } else {
      await release({
        status: "pending", reason: "send_failed", recipientPhone: phone, attempts, deliveryError: detail,
        nextAttemptAt: new Date(Date.now() + Math.min(MAX_BACKOFF_MS, 15_000 * 2 ** Math.min(attempts - 1, 10))),
      });
    }
    logger.warn({ event: "bot.outbox.template.failed" }, "WhatsApp template message could not be sent; the request stays queued");
  }
}

/** Sends the given rows now (right after the commit that wrote them). Never throws. */
export function kickBotOutbox(ids: number[], services: Services): Promise<void> {
  return shutdownWork.track(Promise.allSettled(ids.map((id) => dispatchOne(id, services))).then(() => undefined));
}

/**
 * Picks up whatever is due. `waiting` limits it to rows that wait for a person or a setting (used when a number writes
 * or is saved), and then their retry time is ignored.
 */
export function dispatchBotOutbox(services: Services, options: { waiting?: boolean } = {}): Promise<number> {
  return shutdownWork.track(dispatchDue(services, options));
}

async function dispatchDue(services: Services, options: { waiting?: boolean }): Promise<number> {
  const now = new Date();
  const due = await db.select({ id: botOutboxTable.id }).from(botOutboxTable).where(and(
    options.waiting ? eq(botOutboxTable.status, "waiting") : inArray(botOutboxTable.status, ["pending", "waiting"]),
    options.waiting ? undefined : lte(botOutboxTable.nextAttemptAt, now),
    or(isNull(botOutboxTable.claimedUntil), lt(botOutboxTable.claimedUntil, now)),
  )).orderBy(asc(botOutboxTable.id)).limit(25);
  await kickBotOutbox(due.map((r) => r.id), services);
  return due.length;
}

let sweeper: NodeJS.Timeout | null = null;
/** Retries what could not go out and survived a restart. Started once by the server, never in tests. */
export function startBotOutbox(services: Services) {
  if (sweeper || shutdownWork.draining) return;
  const sweep = () => dispatchBotOutbox(services).catch((err) => logger.error({ err, event: "bot.outbox.sweep" }, "Outbox sweep failed"));
  sweeper = setInterval(sweep, SWEEP_MS);
  sweeper.unref();
  void sweep();
}

export function stopBotOutbox(): void {
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
}

// ------------------------------------------------------------------ delivery status notifications

type Status = { messageId: string; status: BotDelivery; code: number | null };
const DELIVERY_STATUS: Record<string, BotDelivery> = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
const rank = (column: unknown) => sql`(case ${column} when 'accepted' then 0 when 'sent' then 1 when 'failed' then 2 when 'delivered' then 3 when 'read' then 4 else -1 end)`;

function plain(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
/** The `statuses` of a notification: lenient, because a status never starts anything. */
export function botStatuses(payload: unknown): Status[] {
  const result: Status[] = [];
  const entries = plain(payload)["entry"];
  if (!Array.isArray(entries)) return result;
  for (const entry of entries) {
    const changes = plain(entry)["changes"];
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const statuses = plain(plain(change)["value"])["statuses"];
      if (!Array.isArray(statuses)) continue;
      for (const raw of statuses) {
        const s = plain(raw);
        const status = typeof s["status"] === "string" ? DELIVERY_STATUS[s["status"]] : undefined;
        if (typeof s["id"] !== "string" || !s["id"] || s["id"].length > 300 || !status) continue;
        const first = Array.isArray(s["errors"]) ? plain(s["errors"][0]) : {};
        result.push({ messageId: s["id"], status, code: typeof first["code"] === "number" ? first["code"] : null });
      }
    }
  }
  return result;
}

/** Monotonic and repeatable: an older or repeated status changes nothing. */
export async function applyBotStatuses(statuses: Status[]): Promise<void> {
  for (const s of statuses) {
    const reached = s.status === "delivered" || s.status === "read";
    await db.update(botOutboxTable).set({
      delivery: s.status,
      deliveryError: s.status === "failed" ? `code ${s.code ?? "?"}` : null,
      ...(reached ? { deliveredAt: sql`coalesce(${botOutboxTable.deliveredAt}, now())` } : {}),
    }).where(and(eq(botOutboxTable.providerMessageId, s.messageId), sql`${rank(botOutboxTable.delivery)} < ${rank(sql`${s.status}`)}`));
    // «The recipient has not written within 24 hours» can also arrive only as a status: the notice waits again.
    if (s.status === "failed" && (s.code === 131047 || s.code === 131051)) {
      const [row] = await db.update(botOutboxTable).set({ status: "waiting", reason: "window_closed", nextAttemptAt: new Date() })
        .where(and(eq(botOutboxTable.providerMessageId, s.messageId), eq(botOutboxTable.delivery, "failed"))).returning();
      if (row?.recipientPhone) await db.update(botNumbersTable).set({ lastInboundAt: null }).where(eq(botNumbersTable.phone, row.recipientPhone));
    }
  }
}
