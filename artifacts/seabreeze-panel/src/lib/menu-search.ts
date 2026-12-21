/** Search only the labels provided by the already permission-filtered shell. */
export type SearchItem = { href: string; label: string };
type Locale = "az" | "ru";

// Keep each letter one character wide so the highlight uses the original spelling.
function searchKey(text: string, locale: Locale): string {
  const lower = text.toLocaleLowerCase(locale);
  if (locale === "ru") return lower.replaceAll("ё", "е");
  return lower.replaceAll("ı", "i").replaceAll("ə", "e").replaceAll("ç", "c")
    .replaceAll("ğ", "g").replaceAll("ö", "o").replaceAll("ş", "s").replaceAll("ü", "u");
}

export function matchLabel(label: string, query: string, locale: Locale): [string, string, string] | null {
  const needle = searchKey(query.trim().normalize("NFC"), locale);
  if (!needle) return null;
  return highlight(label, needle, locale);
}

function highlight(label: string, needle: string, locale: Locale): [string, string, string] | null {
  const start = searchKey(label, locale).indexOf(needle);
  if (start < 0) return null;
  return [label.slice(0, start), label.slice(start, start + needle.length), label.slice(start + needle.length)];
}

export function menuMatches(items: readonly SearchItem[], query: string, locale: Locale) {
  const needle = searchKey(query.trim().normalize("NFC"), locale);
  if (!needle) return [];
  type Match = SearchItem & { parts: [string, string, string] };
  const exact: Match[] = [], prefix: Match[] = [], other: Match[] = [];
  // Keep menu order within each group. Even after eight partial results
  // later exact matches must win. Only normalize this keystroke once.
  for (const item of items) {
    const parts = highlight(item.label, needle, locale);
    if (!parts) continue;
    const group = parts[0] ? other : parts[2] ? prefix : exact;
    if (group.length < 8) group.push({ ...item, parts });
    if (exact.length === 8) break;
  }
  return exact.concat(prefix, other).slice(0, 8);
}
