import bcrypt from "bcryptjs";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, botNumbersTable, sessionsTable, settingsTable, activityLogTable, type BotNumberKind, type Role } from "@workspace/db";
import { getSettings } from "./settings";
import { normalizePhone } from "./profiles";
import { logger } from "./logger";

/**
 * The staff update of 25.11.2026, applied ONCE (`settings.staff_update_applied_at`):
 *
 * - the old Mərkəzi anbar accounts and the old Tərəzi / Qeydiyyat accounts are removed. An account that has already left
 *   history behind (records, weighings, …) cannot be deleted without breaking that history: it is switched off, its login is
 *   renamed so the name is free again, and its sessions end. Both outcomes are reported in the result and in the journal;
 * - eight Mərkəzi anbar accounts are created, read-only, with their bot numbers registered but switched off. The two
 *   subordinate-to-Baş-anbardar kinds report to the Baş anbardar's number.
 *
 * A login that already exists is never touched or duplicated. The passwords are the owner's own, stored only as bcrypt hashes.
 * The six new Tərəzi accounts are NOT here: their logins and numbers have not been given yet.
 */
export const REMOVED_LOGINS = [
  // Mərkəzi anbar
  "anbarmudiri1", "anbardar1", "anbardar2", "audit", "auditkomekci1", "auditkomekci2",
  // the spelling of the request; the accounts exist as `auditkomekci1/2`
  "auditkomekcisi1", "auditkomekcisi2",
  // Tərəzi
  "qeydiyyat1", "qeydiyyat2", "qeydiyyat3", "terezi1", "terezi2", "terezi3",
] as const;

type StaffEntry = {
  username: string; password: string; firstName: string; lastName: string; phone: string; position: string;
  role: Role; botKind: BotNumberKind;
};

export const BOT_COMPANY = "SeaBreeze Construction MMC";

export const CENTRAL_STAFF: StaffEntry[] = [
  { username: "eliyevbehmen", password: "behmen1234", firstName: "Bəhmən", lastName: "Əliyev", phone: "+994552440440", position: "Baş anbardar", role: "chief_storekeeper", botKind: "warehouse" },
  { username: "cavadovhuseynqulu", password: "huseynqulu1234", firstName: "Hüseynqulu", lastName: "Cavadov", phone: "+994557450523", position: "Material koordinatoru", role: "material_coordinator", botKind: "material_coordinator" },
  { username: "memmedovzaur", password: "zaur1234", firstName: "Zaur", lastName: "Məmmədov", phone: "+994554445286", position: "Anbardar", role: "site_storekeeper", botKind: "storekeeper" },
  { username: "nifteliresul", password: "resul1234", firstName: "Rəsul", lastName: "Niftəli", phone: "+994555130015", position: "Anbar nəzarətçisi", role: "warehouse_inspector", botKind: "warehouse_inspector" },
  { username: "kerimovmalik", password: "malik1234", firstName: "Malik", lastName: "Kərimov", phone: "+994514444001", position: "Material koordinatoru", role: "material_coordinator", botKind: "material_coordinator" },
  { username: "yusifovyusif", password: "yusif1234", firstName: "Yusif", lastName: "Yusifov", phone: "+994558819944", position: "Anbardar", role: "site_storekeeper", botKind: "storekeeper" },
  { username: "elifovrasim", password: "rasim1234", firstName: "Rasim", lastName: "Əlifov", phone: "+994554446334", position: "İş icraçısı", role: "work_executor", botKind: "work_executor" },
  { username: "melikovtelman", password: "telman1234", firstName: "Telman", lastName: "Məlikov", phone: "+994103766774", position: "Anbardar köməkçisi", role: "storekeeper_assistant", botKind: "storekeeper_assistant" },
];

export type StaffUpdateResult = {
  removed: string[];
  /** Accounts with history: switched off and renamed instead of deleted. */
  switchedOff: string[];
  created: string[];
  /** Logins or phone numbers that already existed and were left as they are. */
  skipped: string[];
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const isForeignKeyViolation = (err: unknown) => (err as { code?: string; cause?: { code?: string } }).code === "23503" || (err as { cause?: { code?: string } }).cause?.code === "23503";

async function removeOld(tx: Tx, result: StaffUpdateResult): Promise<void> {
  const rows = await tx.select().from(usersTable).where(inArray(usersTable.username, [...REMOVED_LOGINS]));
  for (const user of rows) {
    try {
      // A savepoint: a refused delete must not abort the whole update.
      await tx.transaction(async (sp) => { await sp.delete(usersTable).where(eq(usersTable.id, user.id)); });
      result.removed.push(user.username);
    } catch (err) {
      if (!isForeignKeyViolation(err)) throw err;
      await tx.update(usersTable).set({ isActive: false, username: `silinib-${user.id}`, botNumberId: null }).where(eq(usersTable.id, user.id));
      await tx.delete(sessionsTable).where(eq(sessionsTable.userId, user.id));
      result.switchedOff.push(user.username);
    }
  }
}

async function createStaff(tx: Tx, hashes: Map<string, string>, result: StaffUpdateResult): Promise<void> {
  let bossNumberId: number | null = null;
  for (const entry of CENTRAL_STAFF) {
    const phone = normalizePhone(entry.phone)!;
    const fullName = `${entry.firstName} ${entry.lastName}`;
    const [login] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.username, entry.username));
    if (login) result.skipped.push(entry.username);
    else {
      await tx.insert(usersTable).values({
        username: entry.username, passwordHash: hashes.get(entry.username)!, role: entry.role, fullName,
        firstName: entry.firstName, lastName: entry.lastName, position: entry.position, phone,
      });
      result.created.push(entry.username);
    }
    // The bot number: registered, switched off. The first entry is the Baş anbardar, the others report to him.
    const [existing] = await tx.select({ id: botNumbersTable.id }).from(botNumbersTable).where(eq(botNumbersTable.phone, phone));
    let numberId: number;
    if (existing) {
      numberId = existing.id;
      result.skipped.push(`bot ${phone}`);
    } else {
      const [row] = await tx.insert(botNumbersTable).values({
        phone, firstName: entry.firstName, lastName: entry.lastName, position: entry.position, company: BOT_COMPANY,
        kind: entry.botKind, isActive: false, supervisorId: entry.botKind === "warehouse" ? null : bossNumberId,
      }).returning({ id: botNumbersTable.id });
      numberId = row!.id;
    }
    if (entry.botKind === "warehouse") bossNumberId = numberId;
  }
}

/** Start-up step: applies the update the first time only. Two servers starting together cannot both do it (the settings row is locked). */
export async function applyStaffUpdate(): Promise<StaffUpdateResult | null> {
  await getSettings();
  const hashes = new Map<string, string>();
  for (const entry of CENTRAL_STAFF) hashes.set(entry.username, await bcrypt.hash(entry.password, 10));
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ at: settingsTable.staffUpdateAppliedAt }).from(settingsTable).where(eq(settingsTable.id, 1)).for("update");
    if (row?.at) return null;
    const result: StaffUpdateResult = { removed: [], switchedOff: [], created: [], skipped: [] };
    await removeOld(tx, result);
    await createStaff(tx, hashes, result);
    await tx.update(settingsTable).set({ staffUpdateAppliedAt: new Date() }).where(eq(settingsTable.id, 1));
    await tx.insert(activityLogTable).values({
      actorName: "Sistem",
      action: "user.staff",
      entityType: "user",
      summary: `Əməkdaşlar yeniləndi: ${result.removed.length} hesab silindi, ${result.switchedOff.length} hesab söndürüldü, ${result.created.length} yeni hesab`,
      details: { ...result },
    });
    logger.info({ ...result }, "Staff update applied");
    return result;
  });
}
