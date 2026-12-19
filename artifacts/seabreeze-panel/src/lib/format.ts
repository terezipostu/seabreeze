import { t, tk } from "@/i18n";
export { fmtD, fmtDT, fmtTime, fromLocalInput, toLocalInput } from "./baku-time";

/** Only for display. Navigation, mutations and receipts retain their original identifiers. */
export function recordDisplayNo(record: { id: number; operatorNo?: number }, role: string): number {
  return role === "op_1c" || role === "op_excel" ? record.operatorNo ?? record.id : record.id;
}

export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
}

/** A weight exactly as the indicator gave it: thousands separated, decimals kept when there are any. */
export function fmtKg(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const [whole, frac] = (Math.round(n * 1000) / 1000).toString().split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return frac ? `${grouped},${frac}` : grouped;
}

/** Only totals with the same unit are comparable. Keep source labels on imported lines. */
export function fmtQuantities(quantities: Record<string, number>) {
  return Object.entries(quantities).map(([key, value]) => {
    const unit = key === "none" ? t("hl.noUnit") : key.startsWith("text:") ? key.slice(5) : tk("unit", key);
    const amount = value > 0 && value < 0.001 ? "<0,001" : fmtKg(value);
    return amount + "\u00a0" + unit;
  }).join(" · ");
}

/** One kilogram is 0.001 t. Do not round a positive load down to a displayed zero. */
export function fmtTon(kg: number | null | undefined): string {
  if (kg == null || !Number.isFinite(kg)) return "—";
  if (kg > 0 && kg < 1) return "<0,001";
  return fmtKg(kg / 1000);
}

export function elapsed(from: string | null | undefined, now = new Date()): string {
  if (!from) return "—";
  const mins = Math.max(0, Math.trunc((now.getTime() - Date.parse(from)) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? t("onsite.h", { h, m }) : t("onsite.m", { m });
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
