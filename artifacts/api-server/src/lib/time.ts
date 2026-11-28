// The checkpoint runs in Asia/Baku (UTC+04:00, no daylight saving).
export const BAKU_OFFSET_MINUTES = 4 * 60;
const OFFSET_MS = BAKU_OFFSET_MINUTES * 60 * 1000;

/** YYYY-MM-DD of an instant in Baku local time. */
export function bakuDateString(d: Date): string {
  const shifted = new Date(d.getTime() + OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/** Start instant (UTC) of a Baku calendar day given as YYYY-MM-DD. */
export function bakuDayStart(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map((v) => parseInt(v, 10));
  return new Date(Date.UTC(y!, m! - 1, d!) - OFFSET_MS);
}

export function bakuDayEnd(dateStr: string): Date {
  return new Date(bakuDayStart(dateStr).getTime() + 24 * 60 * 60 * 1000);
}

export function addDays(dateStr: string, days: number): string {
  const start = bakuDayStart(dateStr);
  return bakuDateString(new Date(start.getTime() + days * 86400000 + OFFSET_MS));
}

export function isValidDateString(s: string | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
}

/** True for a real calendar day written YYYY-MM-DD (2026-02-30 is not one). */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * What is wrong with the dates of a request, in words for the person; null when they are fine. A date left out
 * or empty is fine (no limit on that side); one that is given must be a real day, and the start not after the end.
 */
export function dateProblem(p: { date?: string; dateFrom?: string; dateTo?: string }): string | null {
  const wrong = (value: string | undefined): boolean => value !== undefined && value !== "" && !isRealDate(value);
  if (wrong(p.date)) return "Tarix düzgün deyil. Tarix GGGG-AA-GG formatında olmalıdır (məsələn 2026-11-24).";
  if (wrong(p.dateFrom)) return "Başlanğıc tarix düzgün deyil. Tarix GGGG-AA-GG formatında olmalıdır (məsələn 2026-11-24).";
  if (wrong(p.dateTo)) return "Son tarix düzgün deyil. Tarix GGGG-AA-GG formatında olmalıdır (məsələn 2026-11-24).";
  if (p.dateFrom && p.dateTo && p.dateFrom > p.dateTo) return "Başlanğıc tarix son tarixdən sonra ola bilməz.";
  return null;
}

/** Local Baku hour (0–23) of an instant. */
export function bakuHour(d: Date): number {
  return new Date(d.getTime() + OFFSET_MS).getUTCHours();
}

/** Shift window containing the given instant: day 08–20, night 20–08. */
export function shiftWindow(now: Date): {
  label: string;
  start: Date;
  end: Date;
} {
  const hour = bakuHour(now);
  const today = bakuDateString(now);
  const dayStart = bakuDayStart(today);
  const h = (n: number) => new Date(dayStart.getTime() + n * 3600000);
  if (hour >= 8 && hour < 20) {
    return { label: "Gündüz növbəsi 08:00–20:00", start: h(8), end: h(20) };
  }
  if (hour >= 20) {
    return { label: "Gecə növbəsi 20:00–08:00", start: h(20), end: h(32) };
  }
  return { label: "Gecə növbəsi 20:00–08:00", start: h(-4), end: h(8) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** dd.MM.yyyy in Baku time. */
export function formatBakuDate(d: Date | null | undefined): string {
  if (!d) return "";
  const s = new Date(d.getTime() + OFFSET_MS);
  return `${pad(s.getUTCDate())}.${pad(s.getUTCMonth() + 1)}.${s.getUTCFullYear()}`;
}

/** HH:mm in Baku time. */
export function formatBakuTime(d: Date | null | undefined): string {
  if (!d) return "";
  const s = new Date(d.getTime() + OFFSET_MS);
  return `${pad(s.getUTCHours())}:${pad(s.getUTCMinutes())}`;
}

export function formatBakuDateTime(d: Date | null | undefined): string {
  if (!d) return "";
  return `${formatBakuDate(d)} ${formatBakuTime(d)}`;
}

/**
 * Parse an Excel/text value into a Date, interpreting naive values as Baku local time.
 * Accepts dd.MM.yyyy[ HH:mm[:ss]], yyyy-MM-dd[ HH:mm], ISO strings and Excel serials.
 */
export function parseBakuDateTime(raw: string | number | null | undefined): Date | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!isFinite(raw) || raw <= 0) return null;
    // Excel serial date (1900 system)
    const ms = Math.round((raw - 25569) * 86400000);
    return new Date(ms - OFFSET_MS);
  }
  const s = raw.trim();
  if (!s) return null;
  let m = s.match(
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (m) {
    const [, d, mo, y, hh, mm, ss] = m;
    return new Date(
      Date.UTC(+y!, +mo! - 1, +d!, +(hh ?? 0), +(mm ?? 0), +(ss ?? 0)) -
        OFFSET_MS,
    );
  }
  m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (m) {
    const [, y, mo, d, hh, mm, ss] = m;
    return new Date(
      Date.UTC(+y!, +mo! - 1, +d!, +(hh ?? 0), +(mm ?? 0), +(ss ?? 0)) -
        OFFSET_MS,
    );
  }
  const t = Date.parse(s);
  if (!isNaN(t)) return new Date(t);
  return null;
}

/**
 * Parse "HH:mm" (time only). Returns minutes since midnight or null. "24:xx"
 * is accepted as the operators write it for just after midnight.
 */
export function parseTimeOnly(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const h = +m[1]!;
  const mi = +m[2]!;
  if (h > 24 || mi > 59) return null;
  return h * 60 + mi;
}

/** Combine a Baku date (from a Date) with minutes since midnight. */
export function combineDateAndMinutes(day: Date, minutes: number): Date {
  const dateStr = bakuDateString(day);
  return new Date(bakuDayStart(dateStr).getTime() + minutes * 60000);
}
