import { desc, eq, isNotNull } from "drizzle-orm";
import { db, botNumbersTable } from "@workspace/db";
import { botServices } from "./bot-intake";
import { logger } from "./logger";

/**
 * A notice to the person who sent a request (approved / cancelled). It is sent
 * only after the new status is committed, so a failed delivery never undoes the
 * decision, and a decision that is refused (already decided) sends nothing —
 * pressing the same button twice cannot produce two notices.
 *
 * The business phone id comes from the person's own last message; a number that
 * has not written since the id was first recorded borrows the newest one of any
 * registered number (they all write to the same business number).
 */
async function phoneIdFor(phone: string): Promise<string | null> {
  const [own] = await db.select({ id: botNumbersTable.phoneId }).from(botNumbersTable).where(eq(botNumbersTable.phone, phone));
  if (own?.id) return own.id;
  const [any] = await db.select({ id: botNumbersTable.phoneId }).from(botNumbersTable).where(isNotNull(botNumbersTable.phoneId)).orderBy(desc(botNumbersTable.id)).limit(1);
  return any?.id ?? null;
}

export async function notifyBotSender(phone: string | null | undefined, text: string): Promise<boolean> {
  if (!phone) return false;
  try {
    const phoneId = await phoneIdFor(phone);
    if (!phoneId) {
      logger.warn({ event: "bot.notice.noPhoneId" }, "Bot notice not sent: the business phone id is not known yet");
      return false;
    }
    await botServices.transport.send(phoneId, phone, { text });
    return true;
  } catch {
    // Deliberately no upstream body, phone number or token in logs.
    logger.warn({ event: "bot.notice.failed" }, "Bot notice could not be delivered; the decision was kept");
    return false;
  }
}
