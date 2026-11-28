import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { db, botNumbersTable, activityLogTable, type BotNumberKind } from "@workspace/db";
import { logger } from "./logger";

/** The kinds cancelled on 26.11.2026 (everything except Texniki Admin, Departament Müdiri, Operator and Müraciət). */
export const RETIRED_BOT_KINDS: readonly BotNumberKind[] = [
  "standard", "warehouse", "field_chief", "project_lead", "storekeeper",
  "material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant", "registration_operator",
];

/**
 * Start-up step of 26.11.2026: a number of a cancelled kind becomes «Müraciət»; the old Tərəzi Operatoru (`receipt`) becomes «Operator»,
 * because that is what it did (it only sends receipts). The old reporting lines (`supervisor_id`) are dropped with the kinds that used them.
 * Safe to run on every start: once no cancelled kind is left it changes nothing, and none can be given again (see `OFFERED_KINDS`).
 */
export async function retireBotKinds(): Promise<{ toRequest: number; toOperator: number } | null> {
  return db.transaction(async (tx) => {
    const old = await tx.select({ id: botNumbersTable.id, kind: botNumbersTable.kind }).from(botNumbersTable)
      .where(or(inArray(botNumbersTable.kind, [...RETIRED_BOT_KINDS, "receipt"]), and(isNotNull(botNumbersTable.supervisorId), inArray(botNumbersTable.kind, ["request", "operator"]))));
    if (old.length === 0) return null;
    const receipt = old.filter((n) => n.kind === "receipt").map((n) => n.id);
    const rest = old.filter((n) => n.kind !== "receipt").map((n) => n.id);
    if (receipt.length) await tx.update(botNumbersTable).set({ kind: "operator", supervisorId: null }).where(inArray(botNumbersTable.id, receipt));
    if (rest.length) await tx.update(botNumbersTable).set({ kind: "request", supervisorId: null }).where(inArray(botNumbersTable.id, rest));
    const result = { toRequest: rest.length, toOperator: receipt.length };
    await tx.insert(activityLogTable).values({
      actorName: "Sistem", action: "bot.number.kinds", entityType: "bot_number",
      summary: `Ləğv olunmuş bot növləri dəyişdirildi: ${result.toRequest} nömrə «Müraciət», ${result.toOperator} nömrə «Operator» oldu`, details: { ...result },
    });
    logger.info(result, "Cancelled bot kinds retired");
    return result;
  });
}
