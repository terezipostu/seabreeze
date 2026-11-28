import { format, differenceInMinutes } from "date-fns";
import { t } from "@/i18n";

/** The checkpoint works in Asia/Baku (UTC+04:00, no DST) regardless of the browser's timezone. */
const BAKU_OFFSET_MIN = 4 * 60;

/** Returns a Date whose *local* wall-clock fields equal the Baku wall-clock time of `d`. */
function toBakuWall(d: Date): Date {
  return new Date(d.getTime() + (BAKU_OFFSET_MIN + d.getTimezoneOffset()) * 60000);
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
}

/** A weight exactly as the indicator gave it: thousands separated, decimals kept when there are any. */
export function fmtKg(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const [whole, frac] = (Math.round(n * 1000) / 1000).toString().split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return frac ? `${grouped},${frac}` : grouped;
}

/** Kilograms as tons with one decimal — for the overview figures only; a report shows the kilograms exactly (`fmtKg`). */
export function fmtTon(kg: number | null | undefined): string {
  if (kg === null || kg === undefined || Number.isNaN(kg)) return "—";
  // Rounded as one number first: 1 999,96 kg is 2 t — rounding the fraction on its own gave «1,10».
  const tenths = Math.round(kg / 100);
  const whole = Math.trunc(Math.abs(tenths) / 10);
  const frac = Math.abs(tenths) % 10;
  return `${tenths < 0 ? "−" : ""}${fmtNum(whole)}${frac ? `,${frac}` : ""}`;
}

export function fmtDT(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return format(toBakuWall(d), "dd.MM.yyyy HH:mm");
}

export function fmtD(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : format(toBakuWall(d), "dd.MM.yyyy");
}

export function fmtTime(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : format(toBakuWall(d), "HH:mm");
}

export function elapsed(from: string | null | undefined, now = new Date()): string {
  if (!from) return "—";
  const mins = Math.max(0, differenceInMinutes(now, new Date(from)));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? t("onsite.h", { h, m }) : t("onsite.m", { m });
}

/** value for <input type="datetime-local"> */
export function toLocalInput(d: Date | string | null | undefined): string {
  if (!d) return "";
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return "";
  return format(toBakuWall(dt), "yyyy-MM-dd'T'HH:mm");
}

export function fromLocalInput(s: string): string | null {
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const [, y, mo, d, h, mi] = m;
  const utc = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!) - BAKU_OFFSET_MIN * 60000;
  return new Date(utc).toISOString();
}

export function apiErrorMessage(err: unknown): string {
  const e = err as { data?: { error?: string } | null; message?: string; status?: unknown } | null;
  // No answer from the server at all (no connection, a request cut short): the browser's own wording is not shown.
  if (typeof e?.status !== "number") return t("common.errorText");
  return e?.data?.error || e?.message || t("common.errorText");
}

/** The form field a rejected request points at (`{ error, field }`), when the server names one. */
export function apiErrorField(err: unknown): string | undefined {
  const field = (err as { data?: { field?: unknown } | null } | null)?.data?.field;
  return typeof field === "string" ? field : undefined;
}

export function apiStatus(err: unknown): number | undefined {
  return (err as { status?: number } | null)?.status;
}

export const apiBase = `${import.meta.env.BASE_URL}api`;
