import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import { db, usersTable, type Role } from "@workspace/db";
import { getSettings } from "./settings";
import { logger } from "./logger";

const SEEDED_SCALE_OPERATOR_NAME = "Operator (Tərəzi)";
/** The name the weighbridge operator account was seeded with before v2.6. */
const LEGACY_SCALE_OPERATOR_NAME = "Operator (1C)";

/**
 * Accounts created on an empty database. Passwords are NOT fixed: each install
 * gets fresh random ones, printed once to the server log by `seedIfEmpty()`.
 */
export const DEFAULT_USERS: { username: string; fullName: string; role: Role }[] = [
  { username: "superadmin", fullName: "Super Admin", role: "super_admin" },
  { username: "admin", fullName: "Sistem Admini", role: "admin" },
  // The role key is from before v2.6; the login and the name carry the role's current name.
  { username: "op_terezi", fullName: SEEDED_SCALE_OPERATOR_NAME, role: "op_1c" },
  { username: "op_excel", fullName: "Operator (Excel)", role: "op_excel" },
  { username: "rehber", fullName: "Rəhbər", role: "manager" },
  { username: "top_manager", fullName: "Üst Rəhbər", role: "top_manager" },
];

/**
 * Login renames requested after the first installs were seeded (03.11.2026:
 * «manager» → «rehber»; v2.6, 18.11.2026: «op_1c» → «op_terezi»). Applied on
 * every start, idempotent: skipped when the old login is gone or the new one
 * is already taken. Passwords are untouched.
 */
const RENAMED_LOGINS: { from: string; to: string }[] = [
  { from: "manager", to: "rehber" },
  { from: "op_1c", to: "op_terezi" },
];

async function renameLegacyLogins(): Promise<void> {
  for (const { from, to } of RENAMED_LOGINS) {
    const [taken] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.username, to));
    if (taken) continue;
    const renamed = await db
      .update(usersTable)
      .set({ username: to })
      .where(eq(usersTable.username, from))
      .returning({ id: usersTable.id });
    if (renamed.length) logger.info(`Login renamed: ${from} → ${to}`);
  }
}

/**
 * v2.6 start-up steps for a database that was in use before the indicator
 * connection. Both are idempotent and touch nothing a second time.
 */
async function applyIndicatorTransition(): Promise<void> {
  // The seeded weighbridge operator still carries the display name it was
  // created with; an account Admin has renamed since is left alone. History
  // and journal rows keep the name that was current when they were written.
  const renamed = await db
    .update(usersTable)
    .set({ fullName: SEEDED_SCALE_OPERATOR_NAME })
    .where(and(eq(usersTable.role, "op_1c"), eq(usersTable.fullName, LEGACY_SCALE_OPERATOR_NAME)))
    .returning({ id: usersTable.id });
  if (renamed.length) logger.info("Seeded weighbridge operator display name updated");

  // Receipts printed before v2.6 carried the record number. Those records keep
  // exactly that as their receipt number, so a reprint shows what the first
  // print showed; new records get a number from the receipt sequence. Archive
  // rows never had a receipt. Raw SQL: the rows' «updated» time must not move.
  const numbered = await db.execute(sql`
    update records
       set receipt_no = id::text
     where operation_type = 'scale'
       and origin = 'panel'
       and import_session_id is null
       and receipt_no is null
  `);
  if (numbered.rowCount) logger.info({ records: numbered.rowCount }, "Receipt numbers given to earlier weighbridge records");
}

// Unambiguous alphabet (no 0/O, 1/l/I) so the printed password can be retyped reliably.
const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const PASSWORD_LENGTH = 16; // ~93 bits of entropy

/** Cryptographically random initial password. */
export function generateInitialPassword(): string {
  let out = "";
  for (let i = 0; i < PASSWORD_LENGTH; i++) {
    out += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  }
  return out;
}

/**
 * Catalog names the first installs were given by code as examples. Nothing
 * creates them any more (v2.6: no example data); the list stays only so the
 * one-time reset can remove those of them that no record ever used.
 */
export const SAMPLE_CATALOG_NAMES = {
  companies: ["SeaBreeze Construction MMC", "Azərinşaat MMC", "Qaradağ Sement ASC"],
  projects: ["SeaBreeze Resort — Blok A", "SeaBreeze Resort — Blok B", "Yol infrastrukturu"],
  products: ["Qum", "Çınqıl", "Sement", "Beton", "Armatur", "Kərpic"],
} as const;

/** Creates the settings row and the default accounts on an empty database. Catalogs start empty. */
export async function seedIfEmpty(): Promise<void> {
  await getSettings();
  await renameLegacyLogins();
  await applyIndicatorTransition();
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(usersTable);
  if (count > 0) return;

  logger.info("Empty database — creating default users");
  const credentials = DEFAULT_USERS.map((u) => ({ username: u.username, password: generateInitialPassword() }));
  const users = await Promise.all(
    DEFAULT_USERS.map(async (u, i) => ({
      username: u.username,
      fullName: u.fullName,
      role: u.role,
      passwordHash: await bcrypt.hash(credentials[i]!.password, 10),
    })),
  );
  await db.insert(usersTable).values(users);

  // The only place these passwords ever appear. They are not stored in plain text anywhere.
  const lines = credentials.map((c) => `  ${c.username.padEnd(12)} ${c.password}`).join("\n");
  logger.warn(
    `\n${"=".repeat(64)}\n` +
      "İLKİN HESABLAR YARADILDI — bu şifrələr yalnız bir dəfə göstərilir.\n" +
      "Qeyd edin və ilk girişdən sonra hər hesabın şifrəsini dəyişin.\n" +
      "(Initial accounts created — passwords are shown only once.)\n\n" +
      `${lines}\n${"=".repeat(64)}`,
  );
}
