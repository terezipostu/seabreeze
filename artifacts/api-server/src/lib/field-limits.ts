/**
 * Limits of the free-text fields typed into records, catalogs and vehicle/driver cards. Before the 25.11.2026 audit
 * nothing stopped a 10 000-character name or a phone number written as «abc».
 */
export const FIELD_MAX = { name: 200, make: 100, documentNo: 100, receivedBy: 200, note: 1000, phone: 30 } as const;

/** Entry and exit times may be this far ahead of the server clock (a post computer's clock can run a little fast). */
export const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
/** Nothing is weighed before the weighbridge existed; the year-2999 kind of typo is refused. */
export const EARLIEST_TIME = new Date("2000-01-01T00:00:00Z");
// Missing paper records may precede installation. Baku calendar controls and
// reports use four-digit years. Preserve the sensor and operator guard.
const EARLIEST_ADMIN_EVENT = Date.parse("1000-01-01T00:00:00+04:00");

/** The message for a text longer than its limit, or null. The value is expected to be trimmed already. */
export function tooLong(label: string, value: string | null | undefined, max: number): string | null {
  return value && value.length > max ? `${label} ən çoxu ${max} simvol ola bilər` : null;
}

const PHONE_CHARS = /^[+(]?[0-9(][0-9 ()\-./,;]*$/;

/**
 * A phone number as people write it: «+994 50 123 45 67», «050-123-45-67», two numbers divided by «/». Letters are refused.
 * The value is expected to be trimmed already; empty means «no phone» and is fine.
 */
export function phoneProblem(label: string, value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length > FIELD_MAX.phone) return tooLong(label, value, FIELD_MAX.phone);
  const digits = value.replace(/\D/g, "").length;
  if (!PHONE_CHARS.test(value) || digits < 7 || digits > 20) return `${label} düzgün deyil (yalnız rəqəm, +, boşluq və tire)`;
  return null;
}

/** The moment must be a real date inside the sensible range; the message for a bad one, or null. */
export function timeProblem(label: string, value: Date | null | undefined, now: number = Date.now(), historical = false): string | null {
  if (!value) return null;
  const t = value.getTime();
  if (Number.isNaN(t) || t < (historical ? EARLIEST_ADMIN_EVENT : EARLIEST_TIME.getTime())) return `${label} düzgün deyil`;
  if (t > now + FUTURE_TOLERANCE_MS) return `${label} gələcəkdə ola bilməz`;
  return null;
}
