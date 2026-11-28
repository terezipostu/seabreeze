import { eq, isNull } from "drizzle-orm";
import { db, botNumbersTable, botAuthorityChangesTable, centralStaffTable, type BotAuthoritySnapshot } from "@workspace/db";
import { chiefNumber, sameName, personNameOf } from "./central";
import { logger } from "./logger";

/**
 * Temporary change of WhatsApp-bot authority (27.11.2026). Only the bot is touched: no panel role, login, account or registered number changes.
 *  - Ağahüseyn Hüseynov acts as the Baş anbardar's EQUAL substitute (his own ordinary bot functions stay frozen, because the department's
 *    menu offers the two acts only).
 *  - Şakir Quliyev counts as one of the Baş anbardar's subordinates (the two acts only, the area fixed to «Mərkəzi Anbar»).
 * Both effects come from one `central_staff` row each. The person's earlier state is stored first (`bot_authority_changes.snapshot`); nothing is
 * deleted. The restore runs ONLY when the owner orders it (it is not called at start-up).
 */
export const TEMPORARY_AUTHORITY = [
  { name: "Ağahüseyn Hüseynov", role: "deputy" },
  { name: "Şakir Quliyev", role: "subordinate" },
] as const;

/** Start-up step, safe to repeat: applies the change to every person who is registered and not changed yet (and never again after a restore). */
export async function applyTemporaryAuthority(): Promise<{ applied: string[]; missing: string[] }> {
  const applied: string[] = [];
  const missing: string[] = [];
  for (const person of TEMPORARY_AUTHORITY) {
    const done = await db.transaction(async (tx) => {
      const hits = (await tx.select().from(botNumbersTable).for("update")).filter((n) => sameName(n, person.name));
      if (hits.length !== 1) return false; // not registered (or ambiguous): never a guess, tried again at the next start
      const number = hits[0]!;
      if ((await tx.select().from(botAuthorityChangesTable).where(eq(botAuthorityChangesTable.botNumberId, number.id))).length) return null; // already done, or restored
      const chief = await chiefNumber(tx);
      if (!chief || chief.id === number.id) return false;
      const [staff] = await tx.select().from(centralStaffTable).where(eq(centralStaffTable.botNumberId, number.id));
      const snapshot: BotAuthoritySnapshot = {
        number: { kind: number.kind, isActive: number.isActive, supervisorId: number.supervisorId, position: number.position, company: number.company },
        centralStaff: staff ? { userId: staff.userId, isChief: staff.isChief, chiefNumberId: staff.chiefNumberId } : null,
      };
      await tx.insert(botAuthorityChangesTable).values({ botNumberId: number.id, role: person.role, snapshot });
      const link = { isChief: person.role === "deputy", chiefNumberId: person.role === "deputy" ? null : chief.id };
      await tx.insert(centralStaffTable).values({ botNumberId: number.id, userId: staff?.userId ?? null, ...link })
        .onConflictDoUpdate({ target: centralStaffTable.botNumberId, set: link });
      return true;
    });
    if (done === true) applied.push(person.name);
    else if (done === false) missing.push(person.name);
  }
  if (applied.length) logger.info({ event: "bot.authority.applied", count: applied.length }, "Temporary bot authority applied");
  if (missing.length) logger.warn({ event: "bot.authority.missing", count: missing.length }, "Temporary bot authority: some people are not registered yet");
  return { applied, missing };
}

/**
 * The owner's order «Ağahüseyn Hüseynovu və Şakir Quliyevi əvvəlki vəziyyətlərinə qaytar»: puts the stored state of every changed person back
 * (the department link as it was, the number's own fields as they were) and closes the change. Requests and history made meanwhile stay.
 * Not called anywhere by itself.
 */
export async function restoreTemporaryAuthority(only?: readonly string[]): Promise<{ restored: string[] }> {
  const restored: string[] = [];
  await db.transaction(async (tx) => {
    const open = await tx.select({ change: botAuthorityChangesTable, number: botNumbersTable }).from(botAuthorityChangesTable)
      .innerJoin(botNumbersTable, eq(botNumbersTable.id, botAuthorityChangesTable.botNumberId)).where(isNull(botAuthorityChangesTable.restoredAt));
    for (const { change, number } of open) {
      if (only && !only.some((name) => sameName(number, name))) continue; // an order may name one person only: the others stay as they are
      const { snapshot } = change;
      await tx.update(botNumbersTable).set({ kind: snapshot.number.kind, isActive: snapshot.number.isActive, supervisorId: snapshot.number.supervisorId }).where(eq(botNumbersTable.id, number.id));
      if (snapshot.centralStaff) {
        await tx.update(centralStaffTable).set(snapshot.centralStaff).where(eq(centralStaffTable.botNumberId, number.id));
      } else await tx.delete(centralStaffTable).where(eq(centralStaffTable.botNumberId, number.id));
      await tx.update(botAuthorityChangesTable).set({ restoredAt: new Date() }).where(eq(botAuthorityChangesTable.id, change.id));
      restored.push(personNameOf(number));
    }
  });
  return { restored };
}
