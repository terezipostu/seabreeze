/**
 * Text clean-up shared by the record forms, the catalogs and the historical
 * Excel import. No dependencies, so the pure parsers can use it without
 * opening the database.
 */

export function normalizePlate(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/[^A-Z0-9ƏÖÜĞIİŞÇ]/g, "")
    .replace(/İ/g, "I");
}

/** Trims and collapses whitespace; an empty result is `null`. The spelling itself is never changed. */
export function cleanName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = raw.replace(/\s+/g, " ").trim();
  return s.length ? s : null;
}
