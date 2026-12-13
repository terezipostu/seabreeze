import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { db, botDraftsTable, botMediaTable, botNumbersTable } from "@workspace/db";
import { BOT_DRAFT_TTL_MS } from "./bot-form-token";
import { BOT_EXPIRED } from "./bot-messages";
import type { BotServices } from "./bot-intake";
import type { Tx } from "./bot-outbox";
import { logger } from "./logger";
import { shutdownWork } from "./shutdown-work";

/**
 * A request lives BOT_DRAFT_TTL_MS (20 minutes) from the moment its draft was created. Discarding it removes the
 * partial answers, the session, the photos of this request (rows now, stored files after the commit) — and with the
 * draft the form link and every old button stop matching. Requests that were already sent are never touched:
 * only photos that belong to no request (`request_id is null`) and are not archive documents are deleted.
 * Returns the stored files to delete once the transaction has committed.
 */
export async function discardDraft(tx: Tx, numberId: number, mediaIds: number[]): Promise<string[]> {
  await tx.delete(botDraftsTable).where(eq(botDraftsTable.numberId, numberId));
  if (!mediaIds.length) return [];
  const gone = await tx.delete(botMediaTable)
    .where(and(inArray(botMediaTable.id, mediaIds), isNull(botMediaTable.requestId), eq(botMediaTable.archive, false)))
    .returning({ objectKey: botMediaTable.objectKey });
  return gone.map((row) => row.objectKey);
}
export async function removeStoredFiles(services: BotServices, keys: string[]): Promise<void> {
  await Promise.allSettled(keys.map((key) => services.storage.remove(key)));
}

/** Discards every expired draft and tells its owner once (the draft is deleted in the same transaction that decides who tells). */
export async function sweepExpiredDrafts(services: BotServices, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - BOT_DRAFT_TTL_MS);
  const due = await db.select({ numberId: botDraftsTable.numberId }).from(botDraftsTable).where(lt(botDraftsTable.startedAt, cutoff)).limit(50);
  let removed = 0;
  for (const { numberId } of due) {
    const outcome = await db.transaction(async (tx) => {
      const [number] = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, numberId));
      if (!number) return null;
      // The lock a conversation turn and the form take: a draft is never discarded in the middle of its own message.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${number.phone}, 760032))`);
      const [draft] = await tx.select().from(botDraftsTable).where(eq(botDraftsTable.numberId, numberId));
      if (!draft || draft.startedAt.getTime() > cutoff.getTime()) return null;
      return { number, keys: await discardDraft(tx, numberId, draft.mediaIds) };
    }).catch(() => null);
    if (!outcome) continue;
    removed += 1;
    await removeStoredFiles(services, outcome.keys);
    if (outcome.number.phoneId && outcome.number.isActive) {
      await services.transport.send(outcome.number.phoneId, outcome.number.phone, BOT_EXPIRED).catch(() => {
        logger.warn({ event: "bot.expiry.notice.failed" }, "The «time is over» notice could not be delivered; the request was discarded");
      });
    }
  }
  return removed;
}

const SWEEP_MS = 30_000;
let timer: NodeJS.Timeout | null = null;
/** Started once by the server (never in tests). A restart loses nothing: the start time is in the database. */
export function startBotExpiry(services: BotServices) {
  if (timer || shutdownWork.draining) return;
  const sweep = () => shutdownWork.track(sweepExpiredDrafts(services)).catch((err) => logger.error({ err, event: "bot.expiry.sweep" }, "Expiry sweep failed"));
  timer = setInterval(sweep, SWEEP_MS);
  timer.unref();
  void sweep();
}

export function stopBotExpiry(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
