import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { logger } from "./logger";

/**
 * Requests made before the number that made them was recorded (`created_by_number_id`) get it from the phone written in their sender
 * snapshot, so «Mənim müraciətlərim» also shows the older ones. Only rows still without a number are touched, so it is safe on every
 * start; a phone that no longer belongs to a registered number leaves its rows without one (they belong to nobody's list).
 */
export async function backfillRequestCreators(): Promise<number> {
  const done = await db.execute(sql`
    update bot_requests r set created_by_number_id = n.id
    from bot_numbers n
    where r.created_by_number_id is null and n.phone = r.sender->>'phone'`);
  const count = done.rowCount ?? 0;
  if (count) logger.info({ count }, "Requests tied to the bot number that made them");
  return count;
}
