/**
 * «Bildirişlər» (v2.6 §10): notices of improvement works.
 *
 * A notice is three instants — when everybody starts seeing it, when the works
 * begin and when they end. Which stage it is in is worked out from them at the
 * moment of each request; no timer moves it along, because the server may be
 * asleep when a boundary passes. During the works sign-in and every screen go
 * on working — the notice is only a strip with an apology.
 *
 * Only one notice may be open at a time, so the strip never has to choose.
 */
import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { db, maintenanceNoticesTable, type MaintenanceNoticeRow, type User } from "@workspace/db";
import { logActivity } from "./activity";
import { HttpError } from "./http-error";
import { formatBakuDateTime } from "./time";

export const NOTICE_PHASES = ["scheduled", "announced", "active", "finished", "cancelled"] as const;
export type NoticePhase = (typeof NOTICE_PHASES)[number];

type Instants = Pick<MaintenanceNoticeRow, "startsAt" | "endsAt" | "publishAt" | "cancelledAt" | "endedAt">;

/**
 * The stage of a notice at `now`:
 * cancelled — withdrawn before the works began;
 * finished  — the end time has come, or the works were ended by hand;
 * scheduled — not shown to anybody yet;
 * active    — the works are under way;
 * announced — shown, the works have not begun.
 * A boundary instant belongs to the stage that starts at it.
 */
export function noticePhase(notice: Instants, now: Date): NoticePhase {
  const at = now.getTime();
  if (notice.cancelledAt) return "cancelled";
  if (at >= (notice.endedAt ?? notice.endsAt).getTime()) return "finished";
  if (at < notice.publishAt.getTime()) return "scheduled";
  if (at >= notice.startsAt.getTime()) return "active";
  return "announced";
}

function serializeNotice(notice: MaintenanceNoticeRow, now: Date) {
  return {
    id: notice.id,
    phase: noticePhase(notice, now),
    startsAt: notice.startsAt,
    endsAt: notice.endsAt,
    publishAt: notice.publishAt,
    createdAt: notice.createdAt,
    createdByName: notice.createdByName,
    cancelledAt: notice.cancelledAt,
    cancelledByName: notice.cancelledByName,
    endedAt: notice.endedAt,
    endedByName: notice.endedByName,
  };
}
export type NoticeEntry = ReturnType<typeof serializeNotice>;

/** Not withdrawn, not ended by hand, end time still ahead. */
function isOpen(now: Date) {
  return and(
    isNull(maintenanceNoticesTable.cancelledAt),
    isNull(maintenanceNoticesTable.endedAt),
    gt(maintenanceNoticesTable.endsAt, now),
  );
}

/** What everybody — signed in or not — may know: the stage and the two times. */
export async function currentNotice(now: Date = new Date()) {
  const [notice] = await db
    .select()
    .from(maintenanceNoticesTable)
    .where(and(isOpen(now), lte(maintenanceNoticesTable.publishAt, now)))
    .orderBy(maintenanceNoticesTable.startsAt)
    .limit(1);
  if (!notice) return { serverTime: now, notice: null };
  const phase = noticePhase(notice, now);
  if (phase !== "announced" && phase !== "active") return { serverTime: now, notice: null };
  return { serverTime: now, notice: { id: notice.id, phase, startsAt: notice.startsAt, endsAt: notice.endsAt } };
}

export async function listNotices(now: Date = new Date()): Promise<NoticeEntry[]> {
  const rows = await db
    .select()
    .from(maintenanceNoticesTable)
    .orderBy(desc(maintenanceNoticesTable.createdAt), desc(maintenanceNoticesTable.id));
  return rows.map((n) => serializeNotice(n, now));
}

/** A Super Admin leaves no trace — neither in the journal nor on the notice. */
function nameOf(actor: User): string | null {
  return actor.role === "super_admin" ? null : actor.fullName;
}

function period(notice: Pick<MaintenanceNoticeRow, "startsAt" | "endsAt">): string {
  return `${formatBakuDateTime(notice.startsAt)} – ${formatBakuDateTime(notice.endsAt)}`;
}

/** Serialises the «is another notice open?» check and the insert that follows it. */
const NOTICE_LOCK_KEY = 760_031;

export type NoticeInput = { startsAt: Date; endsAt: Date; publishAt?: Date | null };

export async function createNotice(input: NoticeInput, actor: User, now: Date = new Date()): Promise<NoticeEntry> {
  const { startsAt, endsAt } = input;
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw new HttpError(400, "Başlama və bitmə vaxtı düzgün daxil edilməlidir");
  }
  if (endsAt.getTime() <= startsAt.getTime()) {
    throw new HttpError(400, "Bitmə vaxtı başlama vaxtından sonra olmalıdır", { field: "endsAt" });
  }
  if (endsAt.getTime() <= now.getTime()) {
    throw new HttpError(400, "Bitmə vaxtı keçmişdə ola bilməz", { field: "endsAt" });
  }
  // «At once», and a moment that has passed already, both mean now.
  let publishAt = input.publishAt ?? now;
  if (Number.isNaN(publishAt.getTime())) throw new HttpError(400, "Yayım vaxtı düzgün daxil edilməlidir", { field: "publishAt" });
  if (publishAt.getTime() < now.getTime()) publishAt = now;
  if (publishAt.getTime() >= endsAt.getTime()) {
    throw new HttpError(400, "Yayım vaxtı işlərin bitməsindən əvvəl olmalıdır", { field: "publishAt" });
  }

  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${NOTICE_LOCK_KEY})`);
    const [open] = await tx.select({ id: maintenanceNoticesTable.id }).from(maintenanceNoticesTable).where(isOpen(now)).limit(1);
    if (open) {
      throw new HttpError(409, "Açıq bildiriş var. Yenisini yaratmaq üçün əvvəlcə onu ləğv edin və ya işləri bitirin.");
    }
    const [row] = await tx
      .insert(maintenanceNoticesTable)
      .values({
        startsAt,
        endsAt,
        publishAt,
        createdAt: now,
        createdById: actor.role === "super_admin" ? null : actor.id,
        createdByName: nameOf(actor),
      })
      .returning();
    return row!;
  });
  await logActivity(actor, {
    action: "notice.create",
    entityType: "notice",
    entityId: created.id,
    summary:
      `Təkmilləşdirmə bildirişi yaradıldı: ${period(created)}` +
      (created.publishAt.getTime() > now.getTime() ? ` (yayım: ${formatBakuDateTime(created.publishAt)})` : ""),
    details: { startsAt: created.startsAt, endsAt: created.endsAt, publishAt: created.publishAt },
  });
  return serializeNotice(created, now);
}

const NOTICE_NOT_FOUND = "Bildiriş tapılmadı";

/** «Ləğv et»: only before the works begin. */
export async function cancelNotice(id: number, actor: User, now: Date = new Date()): Promise<NoticeEntry> {
  const cancelled = await db.transaction(async (tx) => {
    const [notice] = await tx.select().from(maintenanceNoticesTable).where(eq(maintenanceNoticesTable.id, id)).for("update");
    if (!notice) throw new HttpError(404, NOTICE_NOT_FOUND);
    const phase = noticePhase(notice, now);
    if (phase === "active") throw new HttpError(409, "İşlər artıq başlayıb: bildirişi bağlamaq üçün «İşləri bitir» seçin");
    if (phase !== "scheduled" && phase !== "announced") throw new HttpError(409, "Bildiriş artıq bağlanıb");
    const [row] = await tx
      .update(maintenanceNoticesTable)
      .set({ cancelledAt: now, cancelledByName: nameOf(actor) })
      .where(eq(maintenanceNoticesTable.id, id))
      .returning();
    return row!;
  });
  await logActivity(actor, {
    action: "notice.cancel",
    entityType: "notice",
    entityId: id,
    summary: `Təkmilləşdirmə bildirişi ləğv edildi: ${period(cancelled)}`,
  });
  return serializeNotice(cancelled, now);
}

/** «İşləri bitir»: the works ended earlier than planned; the strip disappears for everybody. */
export async function finishNotice(id: number, actor: User, now: Date = new Date()): Promise<NoticeEntry> {
  const finished = await db.transaction(async (tx) => {
    const [notice] = await tx.select().from(maintenanceNoticesTable).where(eq(maintenanceNoticesTable.id, id)).for("update");
    if (!notice) throw new HttpError(404, NOTICE_NOT_FOUND);
    const phase = noticePhase(notice, now);
    if (phase === "scheduled" || phase === "announced") {
      throw new HttpError(409, "İşlər hələ başlamayıb: bildirişi geri götürmək üçün «Ləğv et» seçin");
    }
    if (phase !== "active") throw new HttpError(409, "Bildiriş artıq bağlanıb");
    const [row] = await tx
      .update(maintenanceNoticesTable)
      .set({ endedAt: now, endedByName: nameOf(actor) })
      .where(eq(maintenanceNoticesTable.id, id))
      .returning();
    return row!;
  });
  await logActivity(actor, {
    action: "notice.finish",
    entityType: "notice",
    entityId: id,
    summary: `Təkmilləşdirmə işləri bitirildi: ${period(finished)}`,
  });
  return serializeNotice(finished, now);
}
