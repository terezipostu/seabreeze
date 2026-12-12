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
  const start = searchKey(label, locale).indexOf(needle);
  if (start < 0) return null;
  return [label.slice(0, start), label.slice(start, start + needle.length), label.slice(start + needle.length)];
}

export function menuMatches(items: readonly SearchItem[], query: string, locale: Locale) {
  if (!query.trim()) return [];
  const results = items.flatMap(item => {
    const parts = matchLabel(item.label, query, locale);
    return parts ? [{ ...item, parts }] : [];
  });
  // Put exact and prefix matches first, preserving menu order inside each group.
  const rank = (parts: string[]) => parts[0] ? 2 : parts[2] ? 1 : 0;
  return results.sort((a, b) => rank(a.parts) - rank(b.parts)).slice(0, 8);
}
