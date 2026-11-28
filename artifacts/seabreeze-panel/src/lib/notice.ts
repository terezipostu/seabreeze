/**
 * The notice of improvement works, as the screens need it.
 *
 * The server answers with the stage of the notice and its two times, and with
 * its own clock at that moment. Between two answers the strip moves on by
 * itself: it counts the time that has passed on this computer since the answer
 * arrived and adds it to the server's clock, so a wrong clock here does not
 * shift a stage change.
 */
export type StripNotice = { phase: "announced" | "active"; startsAt: string; endsAt: string };

export type StripView = {
  phase: "announced" | "active";
  startsAt: string;
  /** The moment (server clock, ms) at which the strip changes next: the start of the works, then their end. */
  nextChangeMs: number;
};

/** The server's clock now, from its clock in the last answer and the time passed here since that answer arrived. */
export function serverNowMs(serverTime: string, receivedAtMs: number, localNowMs: number): number {
  return Date.parse(serverTime) + (localNowMs - receivedAtMs);
}

/**
 * What the strip shows at `nowMs` (server clock): nothing once the works are
 * over, the apology from their start on, the announcement before it. A stage
 * never goes back: a notice the server already called «active» stays so even
 * if the clock worked out here is a little behind.
 */
export function stripViewAt(notice: StripNotice | null | undefined, nowMs: number): StripView | null {
  if (!notice) return null;
  const start = Date.parse(notice.startsAt);
  const end = Date.parse(notice.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(nowMs)) return null;
  if (nowMs >= end) return null;
  if (notice.phase === "active" || nowMs >= start) return { phase: "active", startsAt: notice.startsAt, nextChangeMs: end };
  return { phase: "announced", startsAt: notice.startsAt, nextChangeMs: start };
}

/** A browser timer cannot wait longer than about 24 days; an hour is far enough — the strip arms it again. */
export const MAX_TIMER_MS = 60 * 60 * 1000;
/** Fired a moment after the boundary, so the stage has changed for certain when the strip looks again. */
const TIMER_SLACK_MS = 300;

export function timerDelayMs(nextChangeMs: number, nowMs: number): number {
  return Math.min(MAX_TIMER_MS, Math.max(0, nextChangeMs - nowMs) + TIMER_SLACK_MS);
}

// ---------------------------------------------------------------- the «Bildirişlər» form

/** The panel works in Asia/Baku (UTC+04:00, no daylight saving) whatever zone the browser is in. */
const BAKU_OFFSET_MS = 4 * 60 * 60 * 1000;

/**
 * A date-and-time field holds Baku wall time (`2026-11-21T00:30`); the server
 * takes an instant. 00:30 in Baku is 20:30 of the previous day in UTC. Anything
 * that is not a real date and time gives null.
 */
export function bakuInputToIso(value: string): string | null {
  // A field may add seconds to what was typed; a notice is set to the minute, so they are left out.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  const wall = new Date(Date.UTC(year, month - 1, day, hour, minute));
  // 31.02 or 25:00 would silently roll over to another day.
  if (wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day || wall.getUTCHours() !== hour || wall.getUTCMinutes() !== minute) return null;
  return new Date(wall.getTime() - BAKU_OFFSET_MS).toISOString();
}

/** The value a date-and-time field shows for an instant: its Baku wall time, to the minute. */
export function bakuInputFromMs(ms: number): string {
  return new Date(ms + BAKU_OFFSET_MS).toISOString().slice(0, 16);
}

export type NoticeForm = {
  /** Values of the date-and-time fields: Baku wall time, `YYYY-MM-DDTHH:mm`. */
  startsAt: string;
  endsAt: string;
  publishMode: "now" | "later";
  publishAt: string;
};

export type NoticeFormField = "startsAt" | "endsAt" | "publishAt";
export type NoticeFormProblem = { field: NoticeFormField; reason: "required" | "endBeforeStart" | "endPast" | "publishRequired" | "publishAfterEnd" };

export type NoticeTimes = { startsAt: string; endsAt: string; publishAt: string | null };

/**
 * The same rules the server applies, checked before the form is sent: the end
 * comes after the start and lies ahead; a chosen sending time comes before the
 * end. A sending time that has already passed is not a mistake — the server
 * sends the notice at once.
 */
export function readNoticeForm(form: NoticeForm, nowMs: number): { ok: true; times: NoticeTimes } | { ok: false; problem: NoticeFormProblem } {
  const startsAt = bakuInputToIso(form.startsAt);
  if (!startsAt) return { ok: false, problem: { field: "startsAt", reason: "required" } };
  const endsAt = bakuInputToIso(form.endsAt);
  if (!endsAt) return { ok: false, problem: { field: "endsAt", reason: "required" } };
  const end = Date.parse(endsAt);
  if (end <= Date.parse(startsAt)) return { ok: false, problem: { field: "endsAt", reason: "endBeforeStart" } };
  if (end <= nowMs) return { ok: false, problem: { field: "endsAt", reason: "endPast" } };
  if (form.publishMode === "now") return { ok: true, times: { startsAt, endsAt, publishAt: null } };
  const publishAt = bakuInputToIso(form.publishAt);
  if (!publishAt) return { ok: false, problem: { field: "publishAt", reason: "publishRequired" } };
  if (Date.parse(publishAt) >= end) return { ok: false, problem: { field: "publishAt", reason: "publishAfterEnd" } };
  return { ok: true, times: { startsAt, endsAt, publishAt } };
}
