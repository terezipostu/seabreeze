/**
 * The ONE WhatsApp business number of the bot (+994 55 251 66 55). Its Meta id is kept in WHATSAPP_PHONE_NUMBER_ID.
 * When it is set: messages that arrive on any other business number are ignored, every message goes out from this number only,
 * and every stored contact is moved to it at start-up. In tests the id comes from WHATSAPP_TEST_MAIN_PHONE_ID (unset = not enforced).
 */
import { sql, isNotNull, ne, or, isNull } from "drizzle-orm";
import { db, botNumbersTable } from "@workspace/db";

export function mainPhoneId(): string | null {
  const raw = process.env["NODE_ENV"] === "test" ? process.env["WHATSAPP_TEST_MAIN_PHONE_ID"] : process.env["WHATSAPP_PHONE_NUMBER_ID"];
  const id = raw?.trim();
  return id && /^\d+$/.test(id) ? id : null;
}

/** The id to send from: always the main number when one is configured. */
export const useMainPhoneId = (phoneId: string): string => mainPhoneId() ?? phoneId;

/** Start-up step, safe to repeat: every registered contact is recorded as talking to the main number (history, requests and photos stay). */
export async function moveContactsToMainNumber(): Promise<{ moved: number }> {
  const main = mainPhoneId();
  if (!main) return { moved: 0 };
  const rows = await db.update(botNumbersTable).set({ phoneId: main }).where(or(isNull(botNumbersTable.phoneId), ne(botNumbersTable.phoneId, main))).returning({ id: botNumbersTable.id });
  return { moved: rows.length };
}
