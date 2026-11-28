import { inArray } from "drizzle-orm";
import { db, botMediaTable, type BotAnswers, type BotDocument, type BotRequestType } from "@workspace/db";
import { botDocumentConfirm, isDocumentType, type PdfRef } from "./bot-document";
import { sendBotReply } from "./bot-send";
import { botConfirm } from "./bot-messages";
import { composePhotoPreview } from "./bot-preview";
import type { BotServices } from "./bot-intake";
import { logger } from "./logger";

/**
 * What the sender sees in the chat once the form is saved: ONE message — the two photos side by side as one picture
 * on top, under it the summary and the buttons («Bitdi», «Düzəliş», «Ləğv et»). The picture is made and handed to the
 * provider (upload) while the form is still being saved, so only the single send is left to wait for.
 */
const handedOver = new Map<string, { at: number; ids: Promise<string[]> }>();
/**
 * Hands the draft's photos to the provider once and remembers the answer for the length of a request: the form
 * asks for it when it is opened (the person is still typing), so saving the form only has the sends left.
 * A server that does not have it (another instance, a restart) simply uploads again.
 */
export function uploadDraftPhotos(services: BotServices, phoneId: string, mediaIds: number[]): Promise<string[]> {
  if (!mediaIds.length) return Promise.resolve([]);
  const now = Date.now();
  for (const [key, entry] of handedOver) if (now - entry.at > 25 * 60_000) handedOver.delete(key);
  const key = `${phoneId}:${mediaIds.join(",")}`;
  const known = handedOver.get(key);
  if (known) return known.ids;
  const ids = (async () => {
    const rows = await db.select().from(botMediaTable).where(inArray(botMediaTable.id, mediaIds));
    const ordered = mediaIds.map((id) => rows.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r && r.mimeType.startsWith("image/"));
    return Promise.all(ordered.map(async (row) => services.transport.upload(phoneId, await services.storage.get(row.objectKey), row.mimeType)));
  })();
  handedOver.set(key, { at: now, ids });
  ids.catch(() => handedOver.delete(key));
  return ids;
}

/** Same idea as `uploadDraftPhotos`, for the one preview picture the summary message carries. */
const previews = new Map<string, { at: number; id: Promise<string> }>();
export function uploadDraftPreview(services: BotServices, phoneId: string, mediaIds: number[]): Promise<string> {
  const now = Date.now();
  for (const [key, entry] of previews) if (now - entry.at > 25 * 60_000) previews.delete(key);
  const key = `${phoneId}:${mediaIds.join(",")}`;
  const known = previews.get(key);
  if (known) return known.id;
  const id = (async () => {
    const rows = await db.select().from(botMediaTable).where(inArray(botMediaTable.id, mediaIds));
    const ordered = mediaIds.map((m) => rows.find((r) => r.id === m)).filter((r): r is NonNullable<typeof r> => !!r && r.mimeType.startsWith("image/"));
    const bytes = await composePhotoPreview(await Promise.all(ordered.map((row) => services.storage.get(row.objectKey))));
    return services.transport.upload(phoneId, bytes, "image/jpeg");
  })();
  previews.set(key, { at: now, id });
  id.catch(() => previews.delete(key));
  return id;
}

export type Confirmation = { startedAt: Date; kind: "entry" | "exit" | null; requestType: BotRequestType; answers: BotAnswers; document?: BotDocument | null; pdf?: PdfRef | null };
/** Sends the one summary message. Resolves true only when the provider accepted it. A failure never falls back to separate pictures. */
export async function sendConfirmation(
  services: BotServices, phoneId: string, to: string, draft: Confirmation, preview: Promise<string> | null = null,
): Promise<boolean> {
  try {
    if (isDocumentType(draft.requestType) && draft.document) {
      // An electronic form: ONE message — one sentence, the PDF of the form and the three buttons (no photos, no data list).
      await sendBotReply(services, phoneId, to, botDocumentConfirm(draft.startedAt.getTime(), draft.pdf ?? null));
      return true;
    }
    const image = preview ? await preview : undefined;
    await services.transport.send(phoneId, to, { ...botConfirm(draft.startedAt.getTime(), draft.answers, draft.kind, draft.requestType), image });
    return true;
  } catch {
    // Deliberately no upstream text, phone number or token in the log.
    logger.warn({ event: "bot.confirm.failed" }, "WhatsApp summary could not be delivered; answers were kept");
    return false;
  }
}
