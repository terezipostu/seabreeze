import { sendBotReply } from "./bot-send";
import { DOCUMENT_ID_LABEL, botDocumentConfirm, documentColumns, documentDirection, isCompleteDocument, isDocumentType, type DocumentType } from "./bot-document";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, botNumbersTable, botDraftsTable, botMediaTable, botMessagesTable, botRequestsTable, botDocumentSeriesTable, botOutboxTable, activityLogTable, type BotDocument, type BotNumberKind, type BotNumberRow, type BotApproval } from "@workspace/db";

import { HttpError } from "./http-error";
import { botStorage, type BotStorage } from "./bot-storage";
import { BOT_MEDIA_LIMIT, botTransport, sniffBotMedia, WhatsAppSendError, type BotReply, type BotTransport } from "./bot-transport";
import {
  BOT_DECIDERS, BOT_DOCUMENT_INCOMPLETE, BOT_EXPIRED, BOT_KIND_NAMES, botCanCreate, botPhotoCap, botPhotosNeeded, BOT_PHOTOS_FULL, BOT_RECEIPT,
  BOT_STALE_BUTTON, BOT_UNKNOWN, MANAGER_REQUEST_GONE, botConfirm, botEditLink, botFormLink, botGreeting, botIncomplete,
  BOT_CANCELLED_BY_SENDER, parseKindChoice, botMinPhotos, botPhotos, botSure, firstMissingField, managerNothingPending,
  parseBotButton, parseManagerButton, parseTemplateOpen, requestAcceptedText, parseApproverButton, APPROVER_NOT_YOURS,
  BOT_REQUEST_TYPE_NAMES,
} from "./bot-messages";
import { acceptsGeneralDecision, canTakeCentralStep, CHIEF_CANNOT_CREATE, centralStaffOf, isRealChief, planCentralApproval, personNameOf } from "./central";
import { applyBotStatuses, botStatuses, dispatchBotOutbox, enqueueBotNotices, enqueueDecisionNotices, enqueueManagerRequests, kickBotOutbox, type Tx } from "./bot-outbox";
import { BOT_DRAFT_TTL_MS, botFormUrl } from "./bot-form-token";
import { botDraftPdfToken, botPdfUrl } from "./bot-pdf-token";
import { rememberFormValues } from "./form-lists";
import { senderSnapshot } from "./bot-registry";
import { discardDraft, removeStoredFiles } from "./bot-expiry";
import { logger } from "./logger";
import { mainPhoneId } from "./bot-phone";

const BOT_DECIDERS_SET = new Set<string>(BOT_DECIDERS);
export type BotServices = { storage: BotStorage; transport: BotTransport };
export const botServices: BotServices = { storage: botStorage, transport: botTransport };
export const BOT_DRAFT_TTL = BOT_DRAFT_TTL_MS;

export function verifyBotSignature(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (!/^sha256=[a-f0-9]{64}$/.test(signature ?? "")) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature!.slice(7), "hex"));
}

export type BotProcessing = { /** Public address of this server as the provider reached it; the form link is built from it. */ origin?: string };
type Incoming = { id: string; from: string; phoneId: string; text: string | null; mediaId: string | null; caption: string; image: boolean;
  /** A picture or a file that may be a picture (a photo sent «as a document»): at the photo stage both count as a photo when the file really is one. */
  photoLike: boolean };
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function string(value: unknown, max = 20_000): string | null {
  return typeof value === "string" && value.length <= max ? value : null;
}
/** Extract the documented subset only. Delivery/read status notifications have no messages and are ignored. */
export function botNotifications(payload: unknown): Incoming[] {
  const root = object(payload);
  if (root["object"] !== "whatsapp_business_account" || !Array.isArray(root["entry"])) throw new HttpError(400, "Yanlış bildiriş");
  const messages: Incoming[] = [];
  for (const entry of root["entry"]) {
    const changes = object(entry)["changes"];
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = object(object(change)["value"]);
      if (!Array.isArray(value["messages"])) continue;
      const phoneId = string(object(value["metadata"])["phone_number_id"], 100);
      if (!phoneId || !/^\d+$/.test(phoneId)) throw new HttpError(400, "Yanlış bildiriş");
      // Only the main business number is served: anything that arrives on another number (the old test number) is ignored.
      if (mainPhoneId() && phoneId !== mainPhoneId()) continue;
      for (const raw of value["messages"]) {
        const msg = object(raw);
        const id = string(msg["id"], 300), from = string(msg["from"], 20);
        if (!id || !from || !/^[1-9]\d{7,14}$/.test(from)) throw new HttpError(400, "Yanlış bildiriş");
        const type = msg["type"];
        const media = object(type === "image" ? msg["image"] : type === "document" ? msg["document"] : null);
        const interactiveBody = object(msg["interactive"]);
        const interactive = object(interactiveBody["button_reply"] ?? interactiveBody["list_reply"]);
        const text = type === "text" ? string(object(msg["text"])["body"])
          : type === "interactive" ? string(interactive["id"], 100)
          : type === "button" ? string(object(msg["button"])["payload"], 100) : null;
        messages.push({
          id, from: `+${from}`, phoneId, text, mediaId: string(media["id"], 300),
          caption: string(media["caption"]) ?? "", image: type === "image", photoLike: type === "image" || type === "document",
        });
      }
    }
  }
  return messages;
}

/** What a stored media file is, once downloaded and checked: nothing of it depends on the draft. */
type Media = { objectKey: string; mimeType: string; size: number };
type MediaOutcome = { media: Media } | { refusal: string };
const MEDIA_REFUSED_IMAGE = "Yalnız şəkil qəbul edilir; fayl ən çoxu 10 MB ola bilər.";
const MEDIA_REFUSED_ANY = "Yalnız şəkil və PDF qəbul edilir; fayl ən çoxu 10 MB ola bilər.";

/**
 * Downloads, checks and stores the file of a message. It touches neither the draft nor any lock, and a retry
 * writes the same object (the key comes from the message), so it can run before the conversation's turn.
 * A provider failure throws without any marker: the redelivery tries again.
 */
async function fetchMedia(msg: Incoming, services: BotServices, imagesOnly: boolean): Promise<MediaOutcome> {
  if (!services.storage.configured()) throw new HttpError(503, "Sənəd saxlanması qoşulmayıb");
  let bytes: Buffer;
  try { bytes = await services.transport.download(msg.mediaId!); }
  catch (err) {
    if (err instanceof HttpError && err.status === 400) return { refusal: err.message };
    throw err;
  }
  const mimeType = sniffBotMedia(bytes);
  if (!mimeType || (imagesOnly && !mimeType.startsWith("image/")) || bytes.length > BOT_MEDIA_LIMIT) {
    return { refusal: imagesOnly ? MEDIA_REFUSED_IMAGE : MEDIA_REFUSED_ANY };
  }
  const objectKey = `bot/${createHash("sha256").update(`${msg.id}:${msg.mediaId}`).digest("hex")}`;
  await services.storage.put(objectKey, bytes, mimeType);
  return { media: { objectKey, mimeType, size: bytes.length } };
}

/**
 * Whether the file of this message will be needed, judged without a lock: from a registered, active number that
 * has not written this message before — a receipt number always, a standard number once its photos are asked
 * for. If the judgement turns out wrong the conversation fetches the file itself (and stray files are removed).
 */
async function wantsMedia(msg: Incoming): Promise<"image" | "any" | null> {
  if (!msg.mediaId) return null;
  // One round trip: the number, whether this message was seen, and its draft.
  const [row] = await db.select({
    kind: botNumbersTable.kind, isActive: botNumbersTable.isActive, step: botDraftsTable.step, requestType: botDraftsTable.requestType, photos: botDraftsTable.mediaIds,
    startedAt: botDraftsTable.startedAt, seen: botMessagesTable.id,
  }).from(botNumbersTable)
    .leftJoin(botDraftsTable, eq(botDraftsTable.numberId, botNumbersTable.id))
    .leftJoin(botMessagesTable, eq(botMessagesTable.id, msg.id))
    .where(eq(botNumbersTable.phone, msg.from));
  if (!row?.isActive || row.seen) return null;
  if (row.kind === "receipt" || row.kind === "operator") return "any";
  if (!botCanCreate(row.kind) || !msg.photoLike) return null;
  // Only a photo that will be kept is fetched: the request is asking for photos (two) and has fewer; an electronic form also keeps
  // further photos, in every step after «kind», up to its limit.
  if (!row.step || row.step === "kind" || row.step === "direction" || Date.now() - row.startedAt!.getTime() >= BOT_DRAFT_TTL_MS) return null;
  const type = row.requestType ?? "regular";
  const kept = row.photos?.length ?? 0;
  if (type !== "regular") return kept < botPhotoCap(type) ? "image" : null;
  return row.step !== "confirm" && row.step !== "final" && kept < botPhotosNeeded(type) ? "image" : null;
}

/**
 * Commit first, send afterwards. Failed outgoing messages never undo an accepted document or advance a step again.
 * Messages of different senders are handled at the same time; the messages of one sender strictly one after the
 * other, in the order they came (and across servers the sender's database lock keeps that order too).
 */
export async function processBotNotification(payload: unknown, services: BotServices = botServices, now = new Date(), options: BotProcessing = {}) {
  const bySender = new Map<string, Incoming[]>();
  for (const message of botNotifications(payload)) bySender.set(message.from, [...(bySender.get(message.from) ?? []), message]);
  // Delivery statuses of earlier notices: they only update the notice, never start or touch a conversation.
  const statuses = botStatuses(payload);
  const statusWork = statuses.length ? applyBotStatuses(statuses).catch(() => logger.warn({ event: "bot.status.failed" }, "Delivery status could not be saved")) : Promise.resolve();
  const results = await Promise.allSettled([statusWork, ...[...bySender.values()].map(async (messages) => {
    for (const message of messages) {
      const wanted = await wantsMedia(message);
      const fetched = wanted ? await fetchMedia(message, services, wanted === "image") : null;
      let used = false;
      const outbox: number[] = [];
      const discarded: string[] = [];
      const reply = await applyMessage(message, services, now, options, fetched, () => { used = true; }, outbox, discarded);
      if (discarded.length) void removeStoredFiles(services, discarded);
      if (fetched && "media" in fetched && !used) {
        // The same delivery twice shares one object key: remove it only when no stored file points at it.
        const key = fetched.media.objectKey;
        const [kept] = await db.select({ id: botMediaTable.id }).from(botMediaTable).where(eq(botMediaTable.objectKey, key)).limit(1);
        if (!kept) await services.storage.remove(key).catch(() => undefined);
      }
      // The sender's answer and the notices written by this message leave at the same moment, not one after the other.
      await Promise.all([
        reply ? sendBotReply(services, message.phoneId, message.from, reply).catch((err: unknown) => {
          // Deliberately no upstream exception/body/phone/token in logs: only the HTTP status and the provider's numeric error code.
          logger.warn({ event: "bot.reply.failed", ...(err instanceof WhatsAppSendError ? { status: err.status, code: err.code } : { reason: "not-a-provider-refusal" }) }, "WhatsApp reply could not be delivered; conversation was retained");
        }) : null,
        outbox.length ? kickBotOutbox(outbox, services) : null,
      ]);
      // A registered number that wrote has just opened its 24 hours: what waited for it goes out now.
      // (also after a silent turn: the tap on a template button has no answer of its own.)
      await dispatchBotOutbox(services, { waiting: true }).catch(() => undefined);
    }
  })]);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

type Draft = typeof botDraftsTable.$inferSelect;
type Step = "kind" | "photos" | "form" | "confirm" | "final";
/** The step a draft is really in. Drafts of earlier versions (a question step, the free note) continue in the form. */
function stepOf(draft: Draft): Step {
  if (draft.step === "kind") return "kind";
  if (draft.step === "confirm") return "confirm";
  if (draft.step === "final") return "final";
  return draft.mediaIds.length >= botPhotosNeeded(draft.requestType) ? "form" : "photos";
}

/** The PDF of an unsent form, as the message carries it (drawn from the draft at the moment of sending, so an edit refreshes it). */
const draftPdf = (origin: string, numberId: number, startedAt: Date) => {
  const token = botDraftPdfToken(numberId, startedAt);
  return { token, url: botPdfUrl(origin, token) };
};

/** What the sender is asked next, judged from the step the draft is in. */
function promptFor(draft: Draft, step: Step, greeting: BotReply, origin: string, numberId: number): BotReply {
  if (step === "kind") return greeting;
  if (step === "photos") return botPhotos(draft.requestType);
  if (step === "confirm") return isDocumentType(draft.requestType) && draft.document ? botDocumentConfirm(draft.startedAt.getTime(), draftPdf(origin, numberId, draft.startedAt)) : botConfirm(draft.startedAt.getTime(), draft.answers, draft.kind, draft.requestType);
  if (step === "final") return botSure(draft.startedAt.getTime());
  return botFormLink(botFormUrl(origin, numberId, draft.startedAt));
}

/** Lock the request before deciding. Repeat and opposite presses stay silent,
 * including presses after a panel decision. Notifications go through the outbox. */
async function applyManagerMessage(tx: Tx, msg: Incoming, manager: BotNumberRow, now: Date, outbox: number[]): Promise<BotReply | null> {
  const press = parseManagerButton(msg.text);
  if (!press) {
    const [pending] = await tx.select({ n: count() }).from(botRequestsTable).where(eq(botRequestsTable.status, "pending"));
    return pending!.n ? { text: `Gözləyən müraciətlərin sayı: ${pending!.n}. Qərar vermək üçün müraciətin altındakı düymələrdən istifadə edin.` } : managerNothingPending();
  }
  const [current] = await tx.select().from(botRequestsTable).where(eq(botRequestsTable.id, press.requestId)).for("update");
  // A request still waiting for its preliminary approvals has no final decision to take: the managers are not even shown it (the panel says the same).
  if (!current || !manager.generalApproval || !acceptsGeneralDecision(current)) return { text: MANAGER_REQUEST_GONE };
  if (current.status !== "pending") return null;
  const name = `${manager.firstName} ${manager.lastName}`.trim();
  const [decided] = await tx.update(botRequestsTable).set({
    status: press.decision, decidedAt: now, decidedByName: name, decidedVia: "whatsapp", decidedByPhone: manager.phone, decidedByNumberId: manager.id,
  }).where(eq(botRequestsTable.id, current.id)).returning();
  await tx.insert(activityLogTable).values({
    actorId: null, actorName: name, actorRole: manager.kind, action: `bot.request.${press.decision}`,
    entityType: "bot_request", entityId: current.id,
    summary: `Müraciət №${current.number} ${press.decision === "approved" ? "təsdiqləndi" : "ləğv edildi"} (${BOT_KIND_NAMES[manager.kind] ?? manager.kind}, WhatsApp)`,
    details: { botNumberId: manager.id },
  });
  outbox.push(...await enqueueDecisionNotices(tx, decided!, manager.phone));
  return null;
}

/**
 * A PRELIMINARY approver (Mərkəzi Anbar acts) pressing «Təsdiqlə» / «Ləğv et»: any registered number, but only on a request routed to it.
 * The request row is locked, so a double click or two approvers at once never record a decision twice. One cancellation ends the process at
 * once (the request never reaches the final approvers); when every approver has approved, the request goes to the final approvers.
 * The decision (who, when) is stored in the request's approval history; an internal approver's name is never written anywhere visible.
 */
async function applyApproverMessage(tx: Tx, msg: Incoming, person: BotNumberRow, now: Date, outbox: number[]): Promise<BotReply | null> {
  const press = parseApproverButton(msg.text)!;
  const [current] = await tx.select().from(botRequestsTable).where(eq(botRequestsTable.id, press.requestId)).for("update");
  const mine = current?.approvals?.find((a) => a.role === "central" && a.numberId === person.id);
  if (!current || !mine) return { text: APPROVER_NOT_YOURS };
  if (current.status !== "pending" || !canTakeCentralStep(current, mine, person)) return null;
  if (mine.step && current.approvals!.some(a => a.role === "central" && (a.step ?? 0) < mine.step! && a.status === "pending" && !a.superseded)) return null;
  if (current.approvalStage !== "preliminary") return { text: MANAGER_REQUEST_GONE };
  // A legacy request with no second step, or a revoked final grant, must
  // not be stamped as a completed leadership decision by the first signer.
  if (current.requestType === "leadership_act" && press.decision === "approved" && mine.step !== 2) {
    const finals = current.approvals!.filter(a => a.role === "central" && a.step === 2 && a.final &&
      a.status === "pending" && !a.superseded && a.numberId !== person.id && a.numberId !== current.createdByNumberId);
    const assigned = new Map(finals.map(a => [a.numberId, a.phone]));
    const eligible = !mine.final && assigned.size ? await tx.select({ id: botNumbersTable.id, phone: botNumbersTable.phone })
      .from(botNumbersTable).where(and(inArray(botNumbersTable.id, [...assigned.keys()]),
        eq(botNumbersTable.isActive, true), eq(botNumbersTable.finalApproval, true))) : [];
    if (!eligible.some(n => assigned.get(n.id) === n.phone)) {
      return { text: "Yekun təsdiqləyici aktiv deyil. Müraciət təsdiqlənmədi. Admin ilə əlaqə saxlayın." };
    }
  }
  const hidden = mine.hidden === true || mine.step === 2;
  // Equal approvers (the Baş anbardar and his substitute): the first approval completes their stage; the other one is not asked any more.
  const equalIds = new Set(mine.group ? current.approvals!.filter((a) => a.role === "central" && a.group === mine.group && a.numberId !== person.id && a.status === "pending").map((a) => a.numberId) : []);
  const approvals: BotApproval[] = current.approvals!.map((a) => (a === mine || (a.role === "central" && a.numberId === person.id)
    ? { ...a, status: press.decision === "approved" ? "approved" as const : "cancelled" as const, decidedAt: now.toISOString() }
    : press.decision === "approved" && a.role === "central" && equalIds.has(a.numberId) ? { ...a, hidden: true, superseded: true } : a));
  const logName = hidden ? "Daxili təsdiqləyici" : personNameOf(person);
  await tx.insert(activityLogTable).values({
    actorId: null, actorName: logName, actorRole: hidden ? "internal" : person.kind, action: `bot.request.preliminary.${press.decision}`,
    entityType: "bot_request", entityId: current.id,
    summary: `Müraciət №${current.number} üzrə ilkin təsdiq: ${press.decision === "approved" ? "təsdiqləndi" : "ləğv edildi"}${hidden ? " (daxili)" : ""}`,
    details: hidden ? {} : { botNumberId: person.id },
  });
  if (press.decision === "cancelled") {
    // The process stops here: the request is cancelled, never offered to the final approvers, and the creator is told.
    const [decided] = await tx.update(botRequestsTable).set({
      approvals, status: "cancelled", approvalStage: "final", decidedAt: now, decidedByName: hidden ? null : personNameOf(person), decidedVia: "whatsapp",
      decidedByPhone: person.phone, decidedByNumberId: person.id,
    }).where(eq(botRequestsTable.id, current.id)).returning();
    outbox.push(...await enqueueDecisionNotices(tx, decided!, person.phone));
    return null;
  }
  if (mine.final) {
    // Mərkəzi Anbar staff act: this approval is the final decision. The request is approved here and now (nobody else is asked), and the
    // time and the approval that the official stamp rests on are written to the activity log; the PDF is stamped from exactly this record.
    const [decided] = await tx.update(botRequestsTable).set({
      approvals, status: "approved", approvalStage: "final", decidedAt: now, decidedByName: hidden ? null : personNameOf(person), decidedVia: "whatsapp",
      decidedByPhone: person.phone, decidedByNumberId: person.id,
    }).where(eq(botRequestsTable.id, current.id)).returning();
    await tx.insert(activityLogTable).values({
      actorId: null, actorName: logName, actorRole: hidden ? "internal" : person.kind, action: "bot.request.stamped", entityType: "bot_request", entityId: current.id,
      summary: `Müraciət №${current.number}: yekun təsdiq qeyd olundu, rəsmi möhür vuruldu`,
      details: { stampedAt: now.toISOString(), basis: hidden ? "internal approval" : "approval", ...(hidden ? {} : { botNumberId: person.id }) },
    });
    if (equalIds.size) {
      await tx.update(botOutboxTable).set({ status: "skipped", reason: null, claimedUntil: null }).where(and(
        eq(botOutboxTable.requestId, current.id), eq(botOutboxTable.kind, "approver_request"), inArray(botOutboxTable.status, ["pending", "waiting"]),
      ));
    }
    outbox.push(...await enqueueDecisionNotices(tx, decided!, person.phone));
    return null;
  }
  const waiting = approvals.some((a) => a.status === "pending" && !a.superseded);
  if (equalIds.size) {
    const phones = approvals.filter((a) => a.superseded).map((a) => a.phone);
    await tx.update(botOutboxTable).set({ status: "skipped", reason: null, claimedUntil: null }).where(and(
      eq(botOutboxTable.requestId, current.id), eq(botOutboxTable.kind, "approver_request"), inArray(botOutboxTable.recipientPhone, phones), inArray(botOutboxTable.status, ["pending", "waiting"]),
    ));
  }
  await tx.update(botRequestsTable).set({ approvals, ...(waiting ? {} : { approvalStage: "final" as const }) }).where(eq(botRequestsTable.id, current.id));
  // A sequential flow: the next step is asked only now, after this step approved (the earlier cancel path already stopped everything).
  const nextStep = mine.step ? approvals.filter((a) => a.role === "central" && a.status === "pending" && !a.superseded && (a.step ?? 0) > mine.step!).map((a) => a.step!).sort((a, b) => a - b)[0] : undefined;
  if (nextStep) {
    const recipients = approvals.filter(a => a.role === "central" && a.status === "pending" && !a.superseded && a.step === nextStep);
    outbox.push(...await enqueueBotNotices(tx, current.id, "approver_request", recipients.map(a => a.phone)));
    return null;
  }
  if (!waiting && acceptsGeneralDecision({ ...current, approvals, approvalStage: "final" })) {
    outbox.push(...await enqueueManagerRequests(tx, current.id));
  }
  return null;
}

/**
 * The next number of the document's own series (declarations and release acts are counted apart, from 1). Called with the
 * advisory lock of the request numbers held, so two requests never get the same one. The first call of a series adopts the
 * documents that were made before the series existed, in the order they were made.
 */
async function nextDocumentNumber(tx: Tx, type: DocumentType): Promise<number> {
  const [created] = await tx.insert(botDocumentSeriesTable).values({ requestType: type, lastNumber: 0 }).onConflictDoNothing().returning();
  if (created) {
    const older = await tx.select({ id: botRequestsTable.id }).from(botRequestsTable)
      .where(and(eq(botRequestsTable.requestType, type), isNull(botRequestsTable.documentNumber))).orderBy(botRequestsTable.id);
    for (const [i, row] of older.entries()) await tx.update(botRequestsTable).set({ documentNumber: i + 1 }).where(eq(botRequestsTable.id, row.id));
    await tx.update(botDocumentSeriesTable).set({ lastNumber: older.length }).where(eq(botDocumentSeriesTable.requestType, type));
  }
  const [series] = await tx.update(botDocumentSeriesTable).set({ lastNumber: sql`${botDocumentSeriesTable.lastNumber} + 1` })
    .where(eq(botDocumentSeriesTable.requestType, type)).returning();
  return series!.lastNumber;
}

async function applyMessage(
  msg: Incoming, services: BotServices, now: Date, options: BotProcessing, fetched: MediaOutcome | null, markUsed: () => void, outbox: number[], discarded: string[],
): Promise<BotReply | null> {
  const origin = options.origin ?? process.env["PUBLIC_APP_URL"] ?? "http://localhost";
  return db.transaction(async (tx) => {
    // Same sender is serialised across processes; row locks also serialize registry edits.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${msg.from}, 760032))`);
    const [registered] = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.phone, msg.from)).for("update");
    if (!registered?.isActive) return BOT_UNKNOWN; // Absolutely no persistence for outsiders or paused numbers.
    if ((await tx.select().from(botMessagesTable).where(eq(botMessagesTable.id, msg.id))).length) return null;
    // The business number the person writes to: later notices (approved / cancelled) are sent from it.
    // Every message of a registered number also opens its 24-hour window for free-form notices.
    await tx.update(botNumbersTable).set({ phoneId: msg.phoneId, lastInboundAt: sql`now()` }).where(eq(botNumbersTable.id, registered.id));
    const mark = async (reply: BotReply | null): Promise<BotReply | null> => {
      await tx.insert(botMessagesTable).values({ id: msg.id, processedAt: now });
      return reply;
    };
    /** The file of this message, from before the turn or, if it was not expected then, fetched now. */
    const mediaOf = async (imagesOnly: boolean): Promise<MediaOutcome> => {
      const outcome = fetched ?? await fetchMedia(msg, services, imagesOnly);
      if ("media" in outcome) {
        if (imagesOnly && !outcome.media.mimeType.startsWith("image/")) return { refusal: MEDIA_REFUSED_IMAGE };
        markUsed();
      }
      return outcome;
    };
    // «Anbar müdiri» (warehouse) makes requests exactly like a standard number; its requests are also shown in Mərkəzi Anbar.
    // Departament Müdiri: receives requests and decides them; it keeps no draft of its own.
    // The tap on the template message's button only opens the 24 hours: what waits for this person is sent right after (below).
    if (parseTemplateOpen(msg.text)) return mark(null);
    // A preliminary approval button (Mərkəzi Anbar acts) works for any registered number the request was routed to, whatever its kind.
    if (parseApproverButton(msg.text)) return mark(await applyApproverMessage(tx, msg, registered, now, outbox));
    if (registered.generalApproval && parseManagerButton(msg.text)) return mark(await applyManagerMessage(tx, msg, registered, now, outbox));
    if (registered.kind === "department_head") return mark(registered.generalApproval ? await applyManagerMessage(tx, msg, registered, now, outbox) : null);
    // Texniki Admin also decides — but only a request button is a decision; everything else is the usual request conversation.
    if (registered.kind === "tech_admin" && parseManagerButton(msg.text)) return mark(await applyManagerMessage(tx, msg, registered, now, outbox));
    // The eight people of Mərkəzi Anbar are offered the two acts only (no entry, exit or declaration, in the menu and on the server).
    const staff = await centralStaffOf(tx, registered.id);
    const greeting = botGreeting(registered.firstName, registered.lastName, !!staff);
    // The Baş anbardar himself creates nothing: no menu, no draft. His only power is the approver buttons above.
    if (staff?.isChief && await isRealChief(tx, registered.id)) {
      const open = (await tx.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, registered.id)))[0];
      if (open) discarded.push(...await discardDraft(tx, registered.id, open.mediaIds));
      return mark({ text: CHIEF_CANNOT_CREATE });
    }

    if (registered.kind === "receipt" || registered.kind === "operator") {
      if (!msg.mediaId) return mark(BOT_RECEIPT);
      const outcome = await mediaOf(false);
      if ("refusal" in outcome) return mark({ text: outcome.refusal });
      await tx.insert(botMediaTable).values({
        messageId: msg.id, ...outcome.media, caption: msg.caption,
        sender: senderSnapshot(registered), archive: true, createdAt: now,
      });
      return mark({ text: "Tərəzi qəbzi arxivə əlavə edildi." });
    }

    let draft: Draft | undefined = (await tx.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, registered.id)))[0];
    if (draft && now.getTime() - draft.startedAt.getTime() >= BOT_DRAFT_TTL) {
      // The 20 minutes are over (checked here on every message, whatever it is — a button, a photo or «Bitdi»): the
      // partial request and its photos are removed and the sender is told; the next message starts an empty one.
      discarded.push(...await discardDraft(tx, registered.id, draft.mediaIds));
      return mark(BOT_EXPIRED);
    }
    const button = parseBotButton(msg.text);
    // The buttons under a request sent to the Departament Müdiri mean nothing to anyone else and never start a request.
    if (parseManagerButton(msg.text)) return mark({ text: BOT_STALE_BUTTON });
    if (!draft) {
      await tx.insert(botDraftsTable).values({ numberId: registered.id, step: "kind", startedAt: now });
      // A button of a request that is sent, cancelled or expired does nothing but start over.
      return mark(button ? { text: `${BOT_STALE_BUTTON}\n${greeting.text}`, buttons: greeting.buttons } : greeting);
    }
    const d = draft;
    const token = d.startedAt.getTime();
    const step = stepOf(d);
    const setDraft = (values: Partial<typeof botDraftsTable.$inferInsert>) =>
      tx.update(botDraftsTable).set(values).where(eq(botDraftsTable.numberId, registered.id));
    const typedDone = msg.text?.trim().toLocaleLowerCase("az") === "bitdi" || msg.text === "done";
    const here = () => promptFor(d, step, greeting, origin, registered.id);

    // Only the buttons of the CURRENT message act: the three under the summary, then the two of the confirmation question
    // (a repeated «Bitdi» under the summary only shows the question again). Everything older just points at the current prompt.
    const live = button !== null && button.token === token && (
      (step === "confirm" && button.step === "confirm" && ["done", "edit", "reset"].includes(button.action))
      || (step === "final" && ((button.step === "final" && (button.action === "sure" || button.action === "reset" || button.action === "edit")) || (button.step === "confirm" && button.action === "done"))));
    if (button && !live) {
      // At the photo stage the request was already asked for its photos: the old button is only named as outdated.
      if (step === "photos") return mark({ text: BOT_STALE_BUTTON });
      const current = here();
      return mark({ text: `${BOT_STALE_BUTTON}\n${current.text}`, buttons: current.buttons, ...(current.pdf ? { pdf: current.pdf } : {}) });
    }
    const typedSure = step === "final" && msg.text?.trim().toLocaleLowerCase("az") === "əminəm";
    const action = button?.action ?? (typedSure ? "sure" : typedDone && (step === "confirm" || step === "final") ? "done" : null);

    if (step === "kind") {
      const choice = parseKindChoice(msg.text, !!staff);
      if (!choice) return mark(greeting);
      // An ordinary request: the choice is its direction and it asks for two photos. A document type has no direction question
      // (the direction is a fact of the document) and asks for the car and the load (two photos at least); the form link follows the second one.
      if (choice === "entry" || choice === "exit") {
        await setDraft({ step: "photos", kind: choice, requestType: "regular" });
        return mark(botPhotos());
      }
      await setDraft({ step: "photos", kind: documentDirection(choice), requestType: choice });
      return mark(botPhotos(choice));
    }

    // An ordinary request has exactly its two photos: later ones are not stored. An electronic form keeps further photos too
    // (silently, they join this request) up to its limit; beyond it they are ignored.
    if ((step === "form" || step === "confirm" || step === "final") && msg.mediaId) {
      if (d.requestType === "regular") { if (msg.image) return mark(BOT_PHOTOS_FULL); }
      else if (msg.photoLike) {
        if (d.mediaIds.length >= botPhotoCap(d.requestType)) return mark(null);
        const outcome = await mediaOf(true);
        if ("refusal" in outcome) return mark({ text: outcome.refusal });
        const [media] = await tx.insert(botMediaTable).values({
          messageId: msg.id, ...outcome.media, caption: msg.caption,
          sender: senderSnapshot(registered), archive: false, createdAt: now,
        }).returning();
        await setDraft({ mediaIds: [...d.mediaIds, media!.id] });
        return mark(null);
      }
    }
    if (step === "photos") {
      if (!msg.mediaId || !msg.photoLike) {
        // «2 şəkil göndərin.» was said once, when this stage began, and is never said again: whatever else arrives here
        // (a typed word, a repeated tap, a sticker, a reaction) changes nothing and gets no answer.
        return mark(null);
      }
      const outcome = await mediaOf(true);
      if ("refusal" in outcome) return mark({ text: outcome.refusal });
      const [media] = await tx.insert(botMediaTable).values({
        messageId: msg.id, ...outcome.media, caption: msg.caption,
        sender: senderSnapshot(registered), archive: false, createdAt: now,
      }).returning();
      const mediaIds = [...d.mediaIds, media!.id];
      if (mediaIds.length < botPhotosNeeded(d.requestType)) {
        // The first photo is kept silently: the prompt of the stage entry already asked for both.
        await setDraft({ mediaIds });
        return mark(null);
      }
      // The second photo opens the form (once: the step changes here, later photos only join the request); the link is tied to this request's start.
      await setDraft({ mediaIds, step: "form" });
      return mark(botFormLink(botFormUrl(origin, registered.id, d.startedAt)));
    }

    // step === "confirm" or "final"
    if (action === "edit") {
      // The same draft goes back to the form with every answer, the photos and the chosen people kept; nothing is created or sent.
      await setDraft({ step: "form" });
      const url = botFormUrl(origin, registered.id, d.startedAt);
      return mark(step === "final" ? botEditLink(url) : botFormLink(url));
    }
    if (action === "reset") {
      // Only this unsent draft is dropped; requests already sent are untouched.
      discarded.push(...await discardDraft(tx, registered.id, d.mediaIds));
      if (step === "final") return mark(BOT_CANCELLED_BY_SENDER); // the sender's own cancel: nothing was sent to anyone; the next message starts a new request
      await tx.insert(botDraftsTable).values({ numberId: registered.id, step: "kind", startedAt: now });
      return mark(greeting);
    }
    if (action === "done" && step === "final") return mark(botSure(token));
    // «Bitdi» (and, in the confirmation, «Əminəm») re-check the draft: a record is made only from five answers and two photos.
    if (action === "done" || action === "sure") {
      const documentType = isDocumentType(d.requestType) ? d.requestType : null;
      // Rights of the type, checked again on the server: the department's people make the two acts only, nobody else the leadership act.
      if (staff ? !(d.requestType === "release_act" || d.requestType === "leadership_act") : d.requestType === "leadership_act") {
        discarded.push(...await discardDraft(tx, registered.id, d.mediaIds));
        return mark({ text: `«${BOT_REQUEST_TYPE_NAMES[d.requestType as Exclude<typeof d.requestType, "regular">] ?? "Müraciət"}» sizin üçün əlçatan deyil.` });
      }
      if (documentType) {
        if (d.mediaIds.length < botPhotosNeeded(d.requestType)) {
          await setDraft({ step: "photos" });
          return mark(botMinPhotos(d.requestType));
        }
        if (!isCompleteDocument(documentType, d.document)) {
          await setDraft({ step: "form" });
          return mark(botFormLink(botFormUrl(origin, registered.id, d.startedAt), BOT_DOCUMENT_INCOMPLETE));
        }
      } else {
        if (d.mediaIds.length < botPhotosNeeded("regular")) {
          await setDraft({ step: "photos" });
          return mark(botMinPhotos());
        }
        const missing = firstMissingField(d.answers);
        if (missing) {
          await setDraft({ step: "form" });
          return mark(botFormLink(botFormUrl(origin, registered.id, d.startedAt), botIncomplete(missing)));
        }
      }
      // «Bitdi» only asks; nothing is created before «Əminəm».
      if (action === "done") {
        await setDraft({ step: "final" });
        return mark(botSure(token));
      }
      // Mərkəzi Anbar acts: who must approve first (the creator's own send is his approval). A missing approver refuses the request here: nothing is created or sent.
      const plan = documentType && d.document ? await planCentralApproval(tx, registered, documentType, d.document, now) : { related: false as const };
      if ("refusal" in plan) return mark({ text: plan.refusal });
      await tx.execute(sql`select pg_advisory_xact_lock(760032)`);
      const [next] = await tx.select({ number: sql<number>`coalesce(max(${botRequestsTable.number}), 0)::int + 1` }).from(botRequestsTable);
      const documentNumber = documentType ? await nextDocumentNumber(tx, documentType) : null;
      const a = d.answers;
      const columns = documentType
        ? { ...documentColumns(documentType, d.document!), document: d.document }
        : { project: a.project!.trim(), material: a.material!.trim(), plate: a.plate!.trim(), destination: a.destination!.trim(), purpose: a.purpose!.trim() };
      const [request] = await tx.insert(botRequestsTable).values({
        number: next!.number, documentNumber, kind: d.kind ?? (documentType ? documentDirection(documentType) : "entry"), requestType: d.requestType, rawText: a.note ?? "",
        ...columns,
        sender: senderSnapshot(registered), sourceKind: registered.kind === "warehouse" ? "warehouse" : "standard", createdAt: now, createdByNumberId: registered.id,
        ...(plan.related ? { centralRelated: true, approvals: plan.approvals, approvalStage: plan.waiting.length ? "preliminary" as const : "final" as const } : {}),
      }).returning();
      // The goods and units this form uses join the lists the next forms offer (the company's own project list is never added to).
      if (documentType && d.document) await rememberFormValues(tx, d.document);
      if (d.mediaIds.length) await tx.update(botMediaTable).set({ requestId: request!.id }).where(inArray(botMediaTable.id, d.mediaIds));
      await tx.delete(botDraftsTable).where(eq(botDraftsTable.numberId, registered.id));
      // Written with the request: the notices exist exactly when the request does.
      if (plan.related && plan.waiting.length) {
        outbox.push(...await enqueueBotNotices(tx, request!.id, "approver_request", plan.waiting.map(a => a.phone)));
      } else outbox.push(...await enqueueManagerRequests(tx, request!.id));
      return mark({ text: requestAcceptedText(request!.number) + (documentType ? `\n${DOCUMENT_ID_LABEL[documentType]}: ${documentNumber}` : "") });
    }
    return mark(here());
  });
}
