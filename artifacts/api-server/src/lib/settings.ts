import { eq } from "drizzle-orm";
import { db, settingsTable, type SettingsRow } from "@workspace/db";

export async function getSettings(): Promise<SettingsRow> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.id, 1));
  if (row) return row;
  const [created] = await db
    .insert(settingsTable)
    .values({ id: 1 })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [again] = await db.select().from(settingsTable).where(eq(settingsTable.id, 1));
  return again!;
}

export async function updateSettings(
  patch: Partial<Omit<SettingsRow, "id">>,
): Promise<SettingsRow> {
  await getSettings();
  const [row] = await db
    .update(settingsTable)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(settingsTable.id, 1))
    .returning();
  return row!;
}

export function serializeSettings(s: SettingsRow) {
  return {
    companyName: s.companyName,
    checkpointName: s.checkpointName,
    receiptFooter: s.receiptFooter,
    journalHidden: s.journalHidden,
    updatedAt: s.updatedAt,
  };
}
