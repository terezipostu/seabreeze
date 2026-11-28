import bcrypt from "bcryptjs";
import { eq, asc } from "drizzle-orm";
import { db, usersTable, settingsTable, activityLogTable, type Role } from "@workspace/db";
import { getSettings } from "./settings";
import { logger } from "./logger";

/**
 * The account roster of 23.11.2026: fixed logins and passwords chosen by the owner, 15 accounts over 7 roles.
 *
 * - `takeOver` accounts are the ones that already exist for that role (lowest id): they are renamed and given the
 *   new password in place, so their id, journal rows, record history and everything they created stay attached.
 * - The rest are created. A login that already exists is not duplicated: with the right role it only gets the
 *   password of the table, with another role it is left alone and reported.
 * - It runs ONCE (`settings.account_roster_applied_at`). Passwords changed afterwards, a deactivated account or a
 *   deleted one are never put back by a restart.
 * - 26.11.2026: the Audit and Mərkəzi Anbardar entries were deleted with their roles.
 * - The passwords are the owner's own and weak by design of the request; they are stored only as bcrypt hashes.
 */
export type RosterEntry = { username: string; password: string; role: Role; fullName: string; takeOver?: boolean };

export const ACCOUNT_ROSTER: RosterEntry[] = [
  { username: "terezi1", password: "terezi1", role: "op_1c", fullName: "Tərəzi operatoru 1", takeOver: true },
  { username: "terezi2", password: "terezi2", role: "op_1c", fullName: "Tərəzi operatoru 2" },
  { username: "terezi3", password: "terezi3", role: "op_1c", fullName: "Tərəzi operatoru 3" },
  { username: "qeydiyyat1", password: "qeydiyyat1", role: "op_excel", fullName: "Qeydiyyat operatoru 1", takeOver: true },
  { username: "qeydiyyat2", password: "qeydiyyat2", role: "op_excel", fullName: "Qeydiyyat operatoru 2" },
  { username: "qeydiyyat3", password: "qeydiyyat3", role: "op_excel", fullName: "Qeydiyyat operatoru 3" },
  { username: "admin1", password: "admin1", role: "admin", fullName: "Texniki Admin 1", takeOver: true },
  { username: "admin2", password: "admin2", role: "admin", fullName: "Texniki Admin 2" },
  { username: "rehber1", password: "rehber1", role: "manager", fullName: "Rəhbər 1", takeOver: true },
  { username: "rehber2", password: "rehber2", role: "manager", fullName: "Rəhbər 2" },
  { username: "ilkin", password: "1234", role: "super_admin", fullName: "Super Admin", takeOver: true },
];

export type RosterResult = {
  created: string[];
  /** `from → to` for accounts that were renamed in place. */
  renamed: string[];
  /** Existing logins of the roster that only got the password of the table. */
  passwordSet: string[];
  /** A roster login that belongs to another role: left as it is. */
  conflicts: string[];
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function rosterHashes(): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  for (const entry of ACCOUNT_ROSTER) hashes.set(entry.username, await bcrypt.hash(entry.password, 10));
  return hashes;
}

async function rosterIn(tx: Tx, hashes: Map<string, string>): Promise<RosterResult> {
  const logins = new Set(ACCOUNT_ROSTER.map((e) => e.username));
  const result: RosterResult = { created: [], renamed: [], passwordSet: [], conflicts: [] };
  for (const entry of ACCOUNT_ROSTER) {
    const passwordHash = hashes.get(entry.username)!;
    const [existing] = await tx.select().from(usersTable).where(eq(usersTable.username, entry.username));
    if (existing) {
      if (existing.role !== entry.role) { result.conflicts.push(entry.username); continue; }
      await tx.update(usersTable).set({ passwordHash, isActive: true }).where(eq(usersTable.id, existing.id));
      result.passwordSet.push(entry.username);
      continue;
    }
    if (entry.takeOver) {
      const sources = await tx.select().from(usersTable).where(eq(usersTable.role, entry.role)).orderBy(asc(usersTable.id));
      const source = sources.find((u) => !logins.has(u.username));
      if (source) {
        await tx.update(usersTable).set({ username: entry.username, passwordHash, isActive: true }).where(eq(usersTable.id, source.id));
        result.renamed.push(`${source.username} → ${entry.username}`);
        continue;
      }
    }
    await tx.insert(usersTable).values({ username: entry.username, passwordHash, role: entry.role, fullName: entry.fullName });
    result.created.push(entry.username);
  }
  return result;
}

/** One pass over the roster, without the once-only marker. Safe to repeat: nothing is created or renamed twice. */
export async function applyRosterOnce(): Promise<RosterResult> {
  const hashes = await rosterHashes();
  return db.transaction((tx) => rosterIn(tx, hashes));
}

/**
 * Start-up step: applies the roster the first time only. Two servers starting together cannot both do it — the
 * settings row is locked while the marker is checked and written.
 */
export async function applyAccountRoster(): Promise<RosterResult | null> {
  await getSettings();
  const hashes = await rosterHashes();
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ at: settingsTable.accountRosterAppliedAt }).from(settingsTable).where(eq(settingsTable.id, 1)).for("update");
    if (row?.at) return null;
    const result = await rosterIn(tx, hashes);
    await tx.update(settingsTable).set({ accountRosterAppliedAt: new Date() }).where(eq(settingsTable.id, 1));
    await tx.insert(activityLogTable).values({
      actorName: "Sistem",
      action: "user.roster",
      entityType: "user",
      summary: `Hesab siyahısı tətbiq olundu: ${result.created.length} yeni, ${result.renamed.length} yenilənmiş, ${result.passwordSet.length} şifrəsi təyin edilmiş`,
      details: { ...result },
    });
    logger.info({ ...result }, "Account roster applied");
    if (result.conflicts.length) logger.warn({ conflicts: result.conflicts }, "Account roster: logins that belong to another role were left alone");
    return result;
  });
}

/**
 * Accounts added after the one-time roster. Every start makes sure they exist — so a new account reaches the
 * published database too — but only ever CREATES: an account that exists (whatever its password, state or role) is
 * left exactly as it is, so a password changed later is never put back. Stored as bcrypt hashes like the roster.
 */
export const ENSURED_ACCOUNTS: RosterEntry[] = [
  // `anbarmudiri1` was ensured here until 25.11.2026: the Mərkəzi Anbar Müdiri role is retired and the account removed (see staff-update.ts).
];

export async function ensureAccounts(accounts: RosterEntry[] = ENSURED_ACCOUNTS): Promise<string[]> {
  const created: string[] = [];
  for (const entry of accounts) {
    const passwordHash = await bcrypt.hash(entry.password, 10);
    // `username` is unique: two servers starting together cannot both create it.
    const inserted = await db.insert(usersTable)
      .values({ username: entry.username, passwordHash, role: entry.role, fullName: entry.fullName })
      .onConflictDoNothing({ target: usersTable.username })
      .returning({ id: usersTable.id });
    if (inserted.length) {
      created.push(entry.username);
      await db.insert(activityLogTable).values({
        actorName: "Sistem", action: "user.ensure", entityType: "user", entityId: inserted[0]!.id,
        summary: `Hesab yaradıldı: ${entry.username}`, details: { role: entry.role },
      });
    }
  }
  if (created.length) logger.info({ created }, "Accounts ensured");
  return created;
}
