import { isDeepStrictEqual } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { db, botNumbersTable, botDraftsTable, botFormAreasTable, type BotAnswers, type BotDocument, type BotNumberRow, type BotRequestType } from "@workspace/db";
import { isDocumentType, isReleaseLike, validateDocument, type DocumentType } from "./bot-document";
import { HttpError } from "./http-error";
import { botServices } from "./bot-intake";
import {
  BOT_FIELD_MAX, botPhotosNeeded, capitalizeWords, BOT_QUESTIONS, botFieldRequired, botFieldTooLong, tidyAnswer, type BotQuestion,
} from "./bot-messages";
import { sendConfirmation, uploadDraftPreview } from "./bot-confirm";
import { BOT_DRAFT_TTL_MS, parseBotFormToken } from "./bot-form-token";
import { botDraftPdfToken, botPdfUrl, botPublicOrigin } from "./bot-pdf-token";
import { foldName } from "./form-lists";
import { CENTRAL_AREA, CENTRAL_NOT_READY, CHIEF_CANNOT_CREATE, isRealChief, centralStaffOf, chiefNumber, isDeputy, handoverNotFound, isCentralArea, isHiddenApprover, numbersNamed, personNameOf } from "./central";

export const GONE = "Bu keçid köhnəlib. WhatsApp-da botdan yeni keçid istəmək üçün istənilən mesaj yazın.";
export class BotFormError extends HttpError {
  constructor(status: number, message: string, public readonly fields: Record<string, string> = {}) {
    super(status, message);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The draft the token points to, locked together with its sender's conversation. */
async function lockedDraft(tx: Tx, token: string, now: Date) {
  const parsed = parseBotFormToken(token);
  if (!parsed) throw new BotFormError(404, GONE);
  const [registered] = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, parsed.numberId));
  if (!registered?.isActive) throw new BotFormError(404, GONE);
  // The same lock the conversation takes: a form and a button press of one sender never interleave.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${registered.phone}, 760032))`);
  const [draft] = await tx.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, registered.id));
  if (!draft || draft.startedAt.getTime() !== parsed.startedAt || now.getTime() - draft.startedAt.getTime() >= BOT_DRAFT_TTL_MS) {
    throw new BotFormError(404, GONE);
  }
  if (draft.mediaIds.length < botPhotosNeeded(draft.requestType) || draft.step === "kind" || draft.step === "photos") {
    throw new BotFormError(409, "Əvvəlcə WhatsApp-da ən azı 2 şəkil göndərməlisiniz.");
  }
  // «Bitdi» was pressed: only «Əminəm» / «Ləğv et» in the chat go on; the form no longer changes the request.
  if (draft.step === "final") throw new BotFormError(409, "Müraciət göndərilməyə hazırdır. WhatsApp-da «Düzəliş et» seçin və ya göndərməni təsdiqləyin.");
  return { registered, draft };
}

/** What the page of an electronic form shows before anything is typed: the organisation and the mobile number come from the registration, the date is today. */
/**
 * Mərkəzi Anbar acts: what the form fixes for this person. `staff` — one of the department's eight (the area is always «Mərkəzi Anbar»);
 * otherwise the fixing starts only when the area typed is «Mərkəzi Anbar». The chief is always Bəhmən; the handing-over Anbardar is the creator,
 * except for Bəhmən, who picks him from the list (`pickHandover`).
 */
export type CentralForm = { staff: boolean; area: string; chiefName: string; handoverName: string | null; pickHandover: boolean };
async function centralFormOf(tx: Pick<typeof db, "select">, registered: BotNumberRow, type: BotRequestType): Promise<CentralForm | null> {
  const staff = await centralStaffOf(tx, registered.id);
  if (!staff && type !== "release_act") return null;
  // A temporary substitute of the Baş anbardar signs as the chief himself (his own name is what is recorded).
  const chief = staff?.isChief ? registered : staff?.chiefNumberId ? (await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, staff.chiefNumberId)))[0] : await chiefNumber(tx);
  if (!chief) return null;
  return { staff: !!staff, area: CENTRAL_AREA, chiefName: personNameOf(chief), handoverName: staff?.isChief ? null : personNameOf(registered), pickHandover: !!staff?.isChief };
}

export type BotFormLoad = {
  requestType: BotRequestType; answers: BotAnswers; photos: number; central: CentralForm | null;
  document: BotDocument | null;
  sender: { company: string; phone: string; responsible: string; date: string };
};
export async function loadBotForm(token: string, now = new Date()): Promise<BotFormLoad> {
  return db.transaction(async (tx) => {
    const { registered, draft } = await lockedDraft(tx, token, now);
    const sender = { company: registered.company, phone: registered.phone, responsible: capitalizeWords(`${registered.firstName} ${registered.lastName}`), date: now.toISOString() };
    // Warm up what saving will need while the person fills the form in; a failure here is harmless.
    if (registered.phoneId) {
      // (An electronic form carries no photos in its summary: only an ordinary request prepares the preview picture.)
      if (!isDocumentType(draft.requestType)) uploadDraftPreview(botServices, registered.phoneId, draft.mediaIds).catch(() => undefined);
      void botServices.transport.businessNumber(registered.phoneId).catch(() => undefined);
    }
    if (isDocumentType(draft.requestType)) return { requestType: draft.requestType, answers: {}, photos: draft.mediaIds.length, central: await centralFormOf(tx, registered, draft.requestType), document: draft.document, sender };
    return { requestType: draft.requestType, answers: draft.answers, photos: draft.mediaIds.length, central: null, document: null, sender };
  });
}

/** Validates the five answers, keeps the good ones in the draft whatever the others are, and only when all are fine shows the summary with «Bitdi». */
export async function saveBotForm(token: string, body: unknown, now = new Date(), origin?: string): Promise<{ notified: boolean; whatsappUrl: string | null }> {
  const parsedToken = parseBotFormToken(token);
  if (parsedToken) {
    const [row] = await db.select({ requestType: botDraftsTable.requestType }).from(botDraftsTable).where(eq(botDraftsTable.numberId, parsedToken.numberId));
    if (row && isDocumentType(row.requestType)) return saveDocumentForm(token, row.requestType, body, now, origin);
  }
  const given = body !== null && typeof body === "object" ? body as Record<string, unknown> : {};
  // The photos go to the provider while the answers are being saved: only the three sends are left afterwards.
  const prefetch = prepareConfirmation(token, given, now);
  const outcome = await db.transaction(async (tx) => {
    const { registered, draft } = await lockedDraft(tx, token, now);
    const answers: BotAnswers = { ...draft.answers };
    const fields: Record<string, string> = {};
    for (const q of BOT_QUESTIONS) {
      const value = typeof given[q] === "string" ? (given[q] as string).trim() : "";
      if (!value) fields[q] = botFieldRequired(q);
      else if (value.length > BOT_FIELD_MAX[q]) fields[q] = botFieldTooLong(q);
      else answers[q] = tidyAnswer(q, value);
    }
    const failed = Object.keys(fields).length > 0;
    // The same answers saved again (a double click, a second tab) while their summary is sent or on its way: no second summary.
    const same = draft.step === "confirm" && BOT_QUESTIONS.every((q) => draft.answers[q] === answers[q]);
    const claimedAgo = draft.summaryClaimedAt ? now.getTime() - draft.summaryClaimedAt.getTime() : Infinity;
    const duplicate = !failed && same && (draft.summarySentAt !== null || claimedAgo < 60_000);
    await tx.update(botDraftsTable).set(
      failed ? { answers } : duplicate ? { answers } : { answers, step: "confirm", summaryClaimedAt: now, summarySentAt: null },
    ).where(eq(botDraftsTable.numberId, registered.id));
    return { registered, draft, answers, fields, failed, duplicate };
  });
  if (outcome.failed) {
    prefetch.catch(() => undefined);
    const first = BOT_QUESTIONS.find((q) => outcome.fields[q])!;
    throw new BotFormError(400, outcome.fields[first]!, outcome.fields);
  }
  // Committed first, told afterwards: a message that cannot be sent never undoes the saved answers.
  const { registered, draft, answers } = outcome;
  const ready = await prefetch.catch(() => null);
  const whatsappUrl = ready?.whatsappUrl ?? null;
  if (outcome.duplicate) return { notified: true, whatsappUrl };
  if (!registered.phoneId) return { notified: false, whatsappUrl };
  const notified = await sendConfirmation(
    botServices, registered.phoneId, registered.phone, { startedAt: draft.startedAt, kind: draft.kind, requestType: draft.requestType, answers },
    ready?.preview ?? uploadDraftPreview(botServices, registered.phoneId, draft.mediaIds),
  );
  if (notified) {
    // Stamped only for the summary that was really accepted; a failed one stays claimable, so saving again resends it.
    await db.update(botDraftsTable).set({ summarySentAt: new Date() }).where(and(eq(botDraftsTable.numberId, registered.id), eq(botDraftsTable.startedAt, draft.startedAt)));
  } else {
    await db.update(botDraftsTable).set({ summaryClaimedAt: null }).where(and(eq(botDraftsTable.numberId, registered.id), eq(botDraftsTable.startedAt, draft.startedAt)));
  }
  return { notified, whatsappUrl };
}

/** Everything the confirmation needs that does not depend on the saved answers: the uploaded photos and the chat link. */
async function prepareConfirmation(token: string, given: Record<string, unknown>, now: Date) {
  const parsed = parseBotFormToken(token);
  const complete = BOT_QUESTIONS.every((q) => typeof given[q] === "string" && (given[q] as string).trim() && (given[q] as string).trim().length <= BOT_FIELD_MAX[q]);
  if (!parsed || !complete) return null;
  const [registered] = await db.select().from(botNumbersTable).where(eq(botNumbersTable.id, parsed.numberId));
  if (!registered?.isActive || !registered.phoneId) return null;
  const [draft] = await db.select({ mediaIds: botDraftsTable.mediaIds, startedAt: botDraftsTable.startedAt }).from(botDraftsTable).where(eq(botDraftsTable.numberId, registered.id));
  if (!draft || draft.startedAt.getTime() !== parsed.startedAt || now.getTime() - draft.startedAt.getTime() >= BOT_DRAFT_TTL_MS) return null;
  const preview = uploadDraftPreview(botServices, registered.phoneId, draft.mediaIds);
  preview.catch(() => undefined);
  const number = await botServices.transport.businessNumber(registered.phoneId);
  return { preview, whatsappUrl: number ? `https://wa.me/${number}` : null };
}

const squash = (value: string) => value.replace(/\s+/g, " ").trim();
export const personName = (row: Pick<BotNumberRow, "firstName" | "lastName">) => capitalizeWords(squash(`${row.firstName} ${row.lastName}`));

/** The electronic form of «Buraxılış aktı» / «Giriş Bəyannaməsi»: checked as a whole, kept in the draft, then the plain summary is sent to the chat. */
async function saveDocumentForm(token: string, type: DocumentType, body: unknown, now: Date, origin?: string): Promise<{ notified: boolean; whatsappUrl: string | null }> {
  const outcome = await db.transaction(async (tx) => {
    const { registered, draft } = await lockedDraft(tx, token, now);
    // The department's people make the two acts only, and nobody else the leadership act (checked here as well as in the chat menu).
    const staff = await centralStaffOf(tx, registered.id);
    if (staff?.isChief && await isRealChief(tx, registered.id)) throw new BotFormError(403, CHIEF_CANNOT_CREATE);
    if (staff ? !isReleaseLike(type) : type === "leadership_act") throw new BotFormError(403, "Bu müraciət növü sizin üçün əlçatan deyil.");
    let given: unknown = body;
    if (isReleaseLike(type)) {
      const asked = body !== null && typeof body === "object" ? body as Record<string, unknown> : {};
      if (staff || (type === "release_act" && isCentralArea(typeof asked["area"] === "string" ? asked["area"] : ""))) {
        const central = await centralFormOf(tx, registered, type);
        if (!central) throw new BotFormError(409, CENTRAL_NOT_READY);
        const picked = typeof (asked["handover"] as Record<string, unknown> | undefined)?.["name"] === "string" ? String((asked["handover"] as Record<string, unknown>)["name"]) : "";
        if (central.pickHandover) {
          // Bəhmən chooses the handing-over Anbardar: a registered person, never himself and never the internal approver.
          const found = await numbersNamed(tx, picked);
          if (found.length !== 1 || found[0]!.id === registered.id || isHiddenApprover(found[0]!)) {
            const message = handoverNotFound(picked.trim());
            throw new BotFormError(400, message, { "handover.name": message });
          }
          central.handoverName = personNameOf(found[0]!);
        }
        const chief = staff?.isChief ? registered : staff?.chiefNumberId ? (await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, staff.chiefNumberId)))[0] : await chiefNumber(tx);
        const handover = central.pickHandover ? (await numbersNamed(tx, central.handoverName ?? ""))[0] : registered;
        if (!chief || !handover) throw new BotFormError(409, CENTRAL_NOT_READY);
        given = { ...asked, area: CENTRAL_AREA,
          chief: { name: personNameOf(chief), organization: chief.company, phone: chief.phone },
          handover: { name: personNameOf(handover), organization: handover.company, phone: handover.phone } };

      }
    }
    if (staff && isReleaseLike(type) && !(typeof (given as Record<string, unknown>)?.destination === "string" && String((given as Record<string, unknown>).destination).trim())) throw new BotFormError(400, "Malın göndərildiyi yer mütləqdir.", { destination: "Malın göndərildiyi yer mütləqdir." });
    const checked = validateDocument(type, given, draft.document?.obligationAcceptedAt ?? null, now);
    if ("errors" in checked) {
      const first = Object.values(checked.errors)[0]!;
      throw new BotFormError(400, first, checked.errors);
    }
    // An area that is in the company's list is stored exactly as the list writes it, however it was typed («royale casino» → «ROYALE CASİNO»).
    const known = (await tx.select({ name: botFormAreasTable.name }).from(botFormAreasTable)).find((r) => foldName(r.name) === foldName(checked.document.area));
    const document = known ? { ...checked.document, area: known.name } : checked.document;
    // The same form saved again (a double click, a second tab) while its summary is sent or on its way: no second summary.
    const same = draft.step === "confirm" && isDeepStrictEqual(draft.document, document);
    const claimedAgo = draft.summaryClaimedAt ? now.getTime() - draft.summaryClaimedAt.getTime() : Infinity;
    const duplicate = same && (draft.summarySentAt !== null || claimedAgo < 60_000);
    if (!duplicate) await tx.update(botDraftsTable).set({ document, step: "confirm", summaryClaimedAt: now, summarySentAt: null }).where(eq(botDraftsTable.numberId, registered.id));
    return { registered, draft, document, duplicate };
  });
  const { registered, draft, document } = outcome;
  const number = registered.phoneId ? await botServices.transport.businessNumber(registered.phoneId).catch(() => null) : null;
  const whatsappUrl = number ? `https://wa.me/${number}` : null;
  if (outcome.duplicate) return { notified: true, whatsappUrl };
  if (!registered.phoneId) return { notified: false, whatsappUrl };
  const notified = await sendConfirmation(
    botServices, registered.phoneId, registered.phone,
    {
      startedAt: draft.startedAt, kind: draft.kind, requestType: type, answers: {}, document,
      pdf: { token: botDraftPdfToken(registered.id, draft.startedAt), url: botPublicOrigin(origin) ? botPdfUrl(botPublicOrigin(origin)!, botDraftPdfToken(registered.id, draft.startedAt)) : null },
    },
  );
  const where = and(eq(botDraftsTable.numberId, registered.id), eq(botDraftsTable.startedAt, draft.startedAt));
  if (notified) await db.update(botDraftsTable).set({ summarySentAt: new Date() }).where(where);
  else await db.update(botDraftsTable).set({ summaryClaimedAt: null }).where(where);
  return { notified, whatsappUrl };
}
