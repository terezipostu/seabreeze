/**
 * «Tərəzi məlumatlarının silinməsi» — empties the operational data of the Tərəzi department.
 *
 * Removed: weighbridge records with everything that hangs on them, the vehicle and driver cards, the Tərəzi catalogs
 * (companies, projects, products), the weighbridge Excel uploads with their source rows and history, and the
 * requests made by ordinary bot numbers with their photos and notices.
 *
 * Kept: accounts, roles, profiles, settings, bot numbers and their settings, the indicator connection, the journal,
 * Daşınma, Mərkəzi Anbar (its cargo and the requests of its own bot numbers — one request row is read by both
 * departments), and the blocks of receipt numbers browsers hold. The structure of the database is not touched.
 *
 * Super Admin and Texniki Admin (`admin`) can run it, after typing the phrase and confirming a restore point. Unlike the
 * one-time «İlkin sıfırlama» it can be run again; it needs no export first, because nothing is processed again afterwards.
 * A run by Texniki Admin is written to the journal (who, when, how much was removed), inside the same transaction as the
 * wipe; Super Admin leaves no trace there, as in the rest of the system. The document number series of the bot is not
 * touched, so a number of an act or a declaration is never handed out twice.
 */
import { eq, sql } from "drizzle-orm";
import { activityLogTable, db, settingsTable, type User } from "@workspace/db";
import { HttpError } from "./http-error";
import { botServices } from "./bot-intake";
import { BUSY_MESSAGE, adoptLegacySessions, tryImportLock } from "./imports";
import { logger } from "./logger";
import { getSettings } from "./settings";
import type { Tx } from "./readings";

/** What has to be typed to confirm. */
export const WIPE_PHRASE = "SIL";

const DB_BUSY = "Baza hazırda məşğuldur: başqa bir əməliyyat bitməyib. Bir az sonra yenidən cəhd edin.";
export { WIPED_OPERATION_REASON, madeBeforeWipe } from "./scale-wipe-guard";

export type WipeCount = { key: string; label: string; count: number };

export type WipeStatus = {
  lastWipedAt: Date | null;
  importRunning: boolean;
  phrase: string;
  removes: WipeCount[];
  keeps: WipeCount[];
};

const REMOVE_LABELS = {
  records: "Qeydlər (giriş-çıxış və çəki qeydləri)",
  recordLines: "Qeydlərin mal sətirləri",
  recordVersions: "Qeydlərin dəyişiklik tarixçəsi",
  correctionRequests: "Düzəliş sorğuları",
  scaleReadings: "İndikator oxunuşları",
  receiptPrints: "Qəbz çapı qeydləri",
  syncConflicts: "Oflayn əməliyyatların yoxlama siyahısı",
  vehicles: "Maşınlar",
  drivers: "Sürücülər",
  companies: "Soraqça: şirkətlər",
  projects: "Soraqça: layihələr",
  products: "Soraqça: mallar",
  importSessions: "Arxiv / Excel idxalı: yüklənmiş fayllar",
  importRows: "Arxiv / Excel idxalı: sətirlər",
  botRequests: "Müraciətlər (adi bot nömrələrindən)",
  botMedia: "Müraciətlərin şəkilləri",
} as const;

const KEEP_LABELS = {
  users: "İstifadəçi hesabları",
  botNumbers: "Bot nömrələri",
  warehouseRequests: "Anbar müdirinin müraciətləri (Mərkəzi Anbarla ortaqdır)",
  cargo: "Mərkəzi Anbar yükləri",
  haulingImportSessions: "Daşınma: tarixi Excel faylları",
  haulingReceipts: "Daşınma: boşaltma çekləri",
  journal: "Fəaliyyət jurnalının yazıları",
  receiptBlocks: "Oflayn iş üçün ayrılmış qəbz nömrəsi blokları",
} as const;

type RemoveKey = keyof typeof REMOVE_LABELS;
type KeepKey = keyof typeof KEEP_LABELS;
type Counts = Record<RemoveKey | KeepKey, number>;

/** The requests of ordinary numbers. A `warehouse` request is also Mərkəzi Anbar's, so it stays. */
const STANDARD_REQUESTS = sql.raw(`source_kind = 'standard' and not exists (select 1 from warehouse_cargo wc where wc.dispatch_request_id = bot_requests.id)`);

async function loadCounts(ex: typeof db | Tx): Promise<Counts> {
  const res = await ex.execute<Counts>(sql`
    select
      (select count(*) from records)::int as "records",
      (select count(*) from record_lines)::int as "recordLines",
      (select count(*) from record_versions)::int as "recordVersions",
      (select count(*) from correction_requests)::int as "correctionRequests",
      (select count(*) from scale_readings)::int as "scaleReadings",
      (select count(*) from receipt_prints)::int as "receiptPrints",
      (select count(*) from sync_conflicts)::int as "syncConflicts",
      (select count(*) from vehicles)::int as "vehicles",
      (select count(*) from drivers)::int as "drivers",
      (select count(*) from companies)::int as "companies",
      (select count(*) from projects)::int as "projects",
      (select count(*) from products)::int as "products",
      (select count(*) from import_sessions where department = 'scale')::int as "importSessions",
      (select count(*) from import_rows where session_id in (select id from import_sessions where department = 'scale'))::int as "importRows",
      (select count(*) from bot_requests where ${STANDARD_REQUESTS})::int as "botRequests",
      (select count(*) from bot_media where request_id in (select id from bot_requests where ${STANDARD_REQUESTS}))::int as "botMedia",
      (select count(*) from users)::int as "users",
      (select count(*) from bot_numbers)::int as "botNumbers",
      (select count(*) from bot_requests where not (${STANDARD_REQUESTS}))::int as "warehouseRequests",
      (select count(*) from warehouse_cargo)::int as "cargo",
      (select count(*) from import_sessions where department <> 'scale')::int as "haulingImportSessions",
      (select count(*) from hauling_receipts)::int as "haulingReceipts",
      (select count(*) from activity_log)::int as "journal",
      (select count(*) from receipt_ranges)::int as "receiptBlocks"`);
  return res.rows[0]!;
}

async function importRunning(): Promise<boolean> {
  const res = await db.execute<{ n: number }>(sql`select count(*)::int as n from import_sessions where status = 'running'`);
  return (res.rows[0]?.n ?? 0) > 0;
}

export async function getScaleWipeStatus(): Promise<WipeStatus> {
  const settings = await getSettings();
  const counts = await loadCounts(db);
  return {
    lastWipedAt: settings.scaleWipedAt,
    importRunning: await importRunning(),
    phrase: WIPE_PHRASE,
    removes: (Object.keys(REMOVE_LABELS) as RemoveKey[]).map((key) => ({ key, label: REMOVE_LABELS[key], count: counts[key] })),
    keeps: (Object.keys(KEEP_LABELS) as KeepKey[]).map((key) => ({ key, label: KEEP_LABELS[key], count: counts[key] })),
  };
}

/** The code of the database error behind a failure, when there is one. */
function databaseErrorCode(err: unknown): string | null {
  let e: unknown = err;
  for (let depth = 0; e && depth < 4; depth++) {
    const o = e as { code?: unknown; cause?: unknown };
    if (typeof o.code === "string" && /^[0-9A-Z]{5}$/.test(o.code)) return o.code;
    e = o.cause;
  }
  return null;
}

/** Waited too long for another transaction, or ran into a deadlock with one. */
function isLockFailure(err: unknown): boolean {
  const code = databaseErrorCode(err);
  return code === "55P03" || code === "40P01";
}

/** Everything the wipe changes, in one transaction: either all of it or none. Returns the keys of the photos to remove from storage. */
async function wipeInTransaction(tx: Tx, actor: User): Promise<string[]> {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  // The settings row first: whoever numbers a receipt takes it first as well, so the two never wait for each other in a circle.
  const [settings] = await tx.select().from(settingsTable).where(eq(settingsTable.id, 1)).for("update");
  if (!settings) throw new HttpError(409, DB_BUSY);
  await tx.execute(sql`
    lock table records, record_lines, record_versions, correction_requests, receipt_prints, scale_readings,
               sync_conflicts, receipt_ranges, vehicles, drivers, companies, projects, products,
               bot_requests, bot_media, bot_outbox
      in exclusive mode`);

  // What goes, counted under the lock: the journal entry of a Texniki Admin says exactly how much was removed.
  const before = await loadCounts(tx);

  // Receipt numbers a post computer has spent stay spent: the records and the operations waiting for a
  // check that prove it are about to go, and a number must never be handed out a second time.
  await tx.execute(sql`
    with used as (
      select g.device_key, count(distinct r.id)::int as n
        from records r
        join receipt_ranges g
          on (case when r.receipt_no ~ '^[0-9]{2}-[0-9]+$' then split_part(r.receipt_no, '-', 2)::int end)
             between g.from_no and g.to_no
       where r.client_key is not null
       group by g.device_key
    ), held as (
      select device_key, count(*)::int as n
        from sync_conflicts
       where kind = 'record' and status <> 'accepted'
       group by device_key
    ), latest as (
      select device_key, max(id) as id from receipt_ranges group by device_key
    )
    update receipt_ranges g
       set used_before_reset = g.used_before_reset + coalesce(u.n, 0) + coalesce(h.n, 0)
      from latest l
      left join used u on u.device_key = l.device_key
      left join held h on h.device_key = l.device_key
     where g.id = l.id and coalesce(u.n, 0) + coalesce(h.n, 0) > 0`);

  // Records, then what hangs on them.
  await tx.execute(sql`delete from record_lines`);
  await tx.execute(sql`delete from record_versions`);
  await tx.execute(sql`delete from correction_requests`);
  await tx.execute(sql`delete from receipt_prints`);
  await tx.execute(sql`delete from scale_readings`);
  await tx.execute(sql`delete from sync_conflicts`);
  // The journal stays; its entries just no longer point at a record that is gone.
  await tx.execute(sql`update activity_log set record_id = null where record_id is not null`);
  await tx.execute(sql`delete from records`);

  // The weighbridge uploads, with their files, sheets, source rows, issues and period totals (they go with the
  // session). The uploads of Daşınma have their own department and are not touched.
  await tx.execute(sql`delete from import_sessions where department = 'scale'`);

  // Cards and catalogs, once nothing points at them.
  await tx.execute(sql`delete from vehicles`);
  await tx.execute(sql`delete from drivers`);
  await tx.execute(sql`delete from companies`);
  await tx.execute(sql`delete from projects`);
  await tx.execute(sql`delete from products`);

  // Requests of ordinary numbers with their notices and photos; the requests of Anbar müdiri stay (Mərkəzi Anbar reads them too).
  const keys = await tx.execute<{ object_key: string }>(sql`
    select object_key from bot_media where request_id in (select id from bot_requests where ${STANDARD_REQUESTS})`);
  await tx.execute(sql`delete from bot_outbox where request_id in (select id from bot_requests where ${STANDARD_REQUESTS})`);
  await tx.execute(sql`delete from bot_media where request_id in (select id from bot_requests where ${STANDARD_REQUESTS})`);
  await tx.execute(sql`delete from bot_requests where ${STANDARD_REQUESTS}`);

  // The moment after which an operation that waited on a post computer is no longer accepted.
  await tx.update(settingsTable).set({ scaleWipedAt: new Date() }).where(eq(settingsTable.id, 1));
  if (actor.role !== "super_admin") {
    const removed = Object.fromEntries((Object.keys(REMOVE_LABELS) as RemoveKey[]).map((key) => [key, before[key]]));
    const total = (Object.keys(REMOVE_LABELS) as RemoveKey[]).reduce((n, key) => n + before[key], 0);
    await tx.insert(activityLogTable).values({
      actorId: actor.id, actorName: actor.fullName, actorRole: actor.role, action: "system.scale_wipe", entityType: "system", entityId: null,
      summary: `Tərəzi məlumatları silindi (cəmi ${total} yazı)`, details: { removed },
    });
  }
  return keys.rows.map((r) => r.object_key);
}

/** Removes the photos of the deleted requests from storage. A photo that cannot be removed is only logged: the data is gone from the database already. */
async function removePhotos(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const storage = botServices.storage;
  if (!storage.configured()) return;
  let failed = 0;
  for (let i = 0; i < keys.length; i += 8) {
    const results = await Promise.allSettled(keys.slice(i, i + 8).map((key) => storage.remove(key)));
    failed += results.filter((r) => r.status === "rejected").length;
  }
  if (failed) logger.warn({ failed, total: keys.length }, "Some request photos could not be removed from storage after the Tərəzi wipe");
}

export async function runScaleWipe(input: { phrase: string; restorePointConfirmed: boolean }, actor: User): Promise<WipeStatus> {
  if (input.phrase.trim() !== WIPE_PHRASE) throw new HttpError(400, `Təsdiq üçün «${WIPE_PHRASE}» sözü yazılmalıdır.`);
  if (!input.restorePointConfirmed) throw new HttpError(400, "Bazanın bərpa nöqtəsinin aktiv olduğu təsdiqlənməlidir.");

  const lock = await tryImportLock();
  if (!lock) throw new HttpError(409, BUSY_MESSAGE);
  let photos: string[] = [];
  try {
    await adoptLegacySessions(lock);
    if (await importRunning()) throw new HttpError(409, BUSY_MESSAGE);
    photos = await db.transaction((tx) => wipeInTransaction(tx, actor));
  } catch (err) {
    if (isLockFailure(err)) throw new HttpError(409, DB_BUSY);
    throw err;
  } finally {
    await lock.release();
  }
  await removePhotos(photos);
  return getScaleWipeStatus();
}
