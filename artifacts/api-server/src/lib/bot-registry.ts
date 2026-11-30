import { asc, eq } from "drizzle-orm";
import { db, botDraftsTable, botNumbersTable, centralStaffTable, usersTable, type BotNumberKind, type BotNumberRow, type BotSender, type User } from "@workspace/db";
import type { BotNumberInput } from "@workspace/api-zod";
import { normalizePhone } from "./profiles";
import { HttpError } from "./http-error";
import { logActivity } from "./activity";
import { botServices } from "./bot-intake";
import { dispatchBotOutbox } from "./bot-outbox";
import { FIELD_ROLE_KIND } from "./permissions";
import { mainPhoneId } from "./bot-phone";

/** Kinds of the Mərkəzi anbar staff (25.11.2026): they report to a «Baş anbardar» number (`warehouse`); no bot right is defined for them yet. */
export const CENTRAL_STAFF_KINDS: readonly BotNumberKind[] = ["material_coordinator", "warehouse_inspector", "work_executor", "storekeeper_assistant"];

/** The only kinds that can be given to a number since 26.11.2026. */
export const OFFERED_KINDS: readonly BotNumberKind[] = ["operator", "request", "tech_admin", "department_head", "warehouse", "storekeeper"];

export function senderSnapshot(row: BotNumberRow): BotSender {
  return { phone: row.phone, firstName: row.firstName, lastName: row.lastName, position: row.position, company: row.company };
}

export function listBotNumbers() {
  return db.select().from(botNumbersTable).orderBy(asc(botNumbersTable.firstName), asc(botNumbersTable.id));
}

export async function saveBotNumber(id: number | null, input: BotNumberInput, actor: User) {
  // Names are stored as entered; trimming is used only to validate emptiness.
  for (const key of ["firstName", "lastName", "position", "company"] as const) {
    if (!input[key].trim()) throw new HttpError(400, "Şəxsin bütün qeydiyyat məlumatlarını doldurun", { field: key });
  }
  const phone = normalizePhone(input.phone);
  if (!phone) throw new HttpError(400, "Əlaqə nömrəsini daxil edin", { field: "phone" });
  let saved: BotNumberRow;
  try {
    saved = await db.transaction(async (tx) => {
      const current = id === null ? null : (await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, id)).for("update"))[0];
      if (id !== null && !current) throw new HttpError(404, "Bot nömrəsi tapılmadı");
      // 26.11.2026: only four kinds can be given. A cancelled kind is refused, except on a number that still has it (old data being saved unchanged).
      if (!OFFERED_KINDS.includes(input.kind) && current?.kind !== input.kind) throw new HttpError(400, "Bu növ artıq təyin edilmir", { field: "kind" });
      // Who a Sahə Rəisi / Sahə Anbardarı reports to: an existing Layihə Rəhbəri number, never himself; nobody for the other kinds.
      // 25.11.2026: the Mərkəzi anbar staff (and an Anbardar who works there) report to a Baş anbardar number instead.
      let supervisorId: number | null = null;
      const bossKinds: BotNumberKind[] | null = input.kind === "field_chief" ? ["project_lead"]
        : input.kind === "storekeeper" ? ["project_lead", "warehouse"]
        : CENTRAL_STAFF_KINDS.includes(input.kind) ? ["warehouse"] : null;
      if (bossKinds && input.supervisorId != null) {
        const [boss] = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, input.supervisorId));
        if (!boss || !boss.isActive || !bossKinds.includes(boss.kind) || boss.id === id)
          throw new HttpError(400, CENTRAL_STAFF_KINDS.includes(input.kind) ? "Tabe olduğu Baş anbardarı siyahıdan seçin" : "Tabe olduğu Layihə Rəhbərini siyahıdan seçin", { field: "supervisorId" });
        supervisorId = boss.id;
      }
      if (current && current.kind === "warehouse" && input.kind !== "warehouse") {
        const [sub] = await tx.select({ id: botNumbersTable.id }).from(botNumbersTable).where(eq(botNumbersTable.supervisorId, current.id)).limit(1);
        if (sub) throw new HttpError(409, "Bu Baş anbardarın tabeliyində şəxslər var. Əvvəlcə onların tabeliyini dəyişin", { field: "kind" });
      }
      if (current && current.kind === "project_lead" && input.kind !== "project_lead") {
        const [sub] = await tx.select({ id: botNumbersTable.id }).from(botNumbersTable).where(eq(botNumbersTable.supervisorId, current.id)).limit(1);
        if (sub) throw new HttpError(409, "Bu Layihə Rəhbərinin tabeliyində şəxslər var. Əvvəlcə onların tabeliyini dəyişin", { field: "kind" });
      }
      // The panel account tied to this number needs a number of its own role's kind.
      if (current && current.kind !== input.kind) {
        const [linked] = await tx.select({ role: usersTable.role }).from(usersTable).where(eq(usersTable.botNumberId, current.id));
        if (linked && FIELD_ROLE_KIND[linked.role as keyof typeof FIELD_ROLE_KIND] !== input.kind && input.kind !== "request") throw new HttpError(409, "Bu nömrə bir panel hesabına bağlıdır, növünü dəyişmək olmaz", { field: "kind" });
      }
      const centralEmployee = input.kind === "storekeeper" || CENTRAL_STAFF_KINDS.includes(input.kind);
      if (centralEmployee && supervisorId === null) throw new HttpError(400, "Tabe olduğu Baş anbardarı seçin", { field: "supervisorId" });
      if (centralEmployee) {
        const [boss] = await tx.select().from(botNumbersTable).where(eq(botNumbersTable.id, supervisorId!));
        if (boss?.kind !== "warehouse") throw new HttpError(400, "Baş anbardarı seçin");
      }
      // Another person behind the number: what the old one wrote (24-hour window, business number) does not carry over.
      const values = { ...input, supervisorId, phone, ...(current && current.phone !== phone ? { lastInboundAt: null, phoneId: mainPhoneId() } : {}) };
      const rows = id === null
        ? await tx.insert(botNumbersTable).values(values).returning()
        : await tx.update(botNumbersTable).set(values).where(eq(botNumbersTable.id, id)).returning();
      const row = rows[0]!;
      if (input.kind === "warehouse" || centralEmployee) {
        const [member] = await tx.select().from(centralStaffTable).where(eq(centralStaffTable.botNumberId, row.id));
        const link = { isChief: input.kind === "warehouse", chiefNumberId: supervisorId };
        if (member) await tx.update(centralStaffTable).set(link).where(eq(centralStaffTable.botNumberId, row.id));
        else await tx.insert(centralStaffTable).values({ botNumberId: row.id, ...link });
      } else await tx.delete(centralStaffTable).where(eq(centralStaffTable.botNumberId, row.id));
      // Never continue someone else's draft after a number/type or active-state change.
      if (current && (current.phone !== phone || current.kind !== input.kind || current.isActive !== input.isActive || current.supervisorId !== supervisorId)) {
        await tx.delete(botDraftsTable).where(eq(botDraftsTable.numberId, current.id));
      }
      return rows[0]!;
    });
  } catch (err) {
    const code = (err as { code?: string; cause?: { code?: string } });
    if (code.code === "23505" || code.cause?.code === "23505") throw new HttpError(409, "Bu nömrə artıq qeydiyyatdadır", { field: "phone" });
    throw err;
  }
  // A new or changed Departament Müdiri number settles the requests that waited for a recipient.
  await dispatchBotOutbox(botServices, { waiting: true }).catch(() => undefined);
  await logActivity(actor, {
    action: id === null ? "bot.number.create" : "bot.number.update", entityType: "bot_number", entityId: saved.id,
    summary: id === null ? "WhatsApp bot nömrəsi qeydiyyata alındı" : "WhatsApp bot nömrəsinin məlumatları dəyişdirildi",
  });
  return saved;
}
