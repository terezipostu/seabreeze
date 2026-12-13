/** The checkpoint uses UTC+04:00 year round. Shift once, then use UTC
 * fields so a browser in a different time zone cannot move a record to another day.
 * The busy table paths need only fixed numeric formats, not locale parsing. */
const BAKU_OFFSET_MIN = 4 * 60;

function bakuMinute(value: string | Date): string {
  const ms = typeof value === "string" ? Date.parse(value) : value.getTime();
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + BAKU_OFFSET_MIN * 60_000).toISOString().slice(0, 16);
}

function displayDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

export function fmtDT(s: string | null | undefined): string {
  if (!s) return "—";
  const iso = bakuMinute(s);
  return iso ? `${displayDate(iso)} ${iso.slice(11)}` : s;
}

export function fmtD(s: string | null | undefined): string {
  if (!s) return "—";
  const iso = bakuMinute(s);
  return iso ? displayDate(iso) : s;
}

export function fmtTime(s: string | null | undefined): string {
  if (!s) return "—";
  return bakuMinute(s).slice(11) || s;
}

/** Value for <input type="datetime-local"> */
export function toLocalInput(d: Date | string | null | undefined): string {
  return d ? bakuMinute(d) : "";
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

/** Baku calendar date (UTC+4, no DST) of a moment, as yyyy-mm-dd. */
export function bakuYmd(d = new Date()): string {
  return new Date(d.getTime() + 4 * 3_600_000).toISOString().slice(0, 10);
}
