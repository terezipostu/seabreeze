/** Search only the labels provided by the already permission-filtered shell. */
export type SearchItem = { href: string; label: string };

export function matchLabel(label: string, query: string, locale: "az" | "ru"): [string, string, string] | null {
  const needle = query.trim().toLocaleLowerCase(locale);
  if (!needle) return null;
  const start = label.toLocaleLowerCase(locale).indexOf(needle);
  if (start < 0) return null;
  return [label.slice(0, start), label.slice(start, start + needle.length), label.slice(start + needle.length)];
}

export function menuMatches(items: readonly SearchItem[], query: string, locale: "az" | "ru") {
  return items.flatMap(item => {
    const parts = matchLabel(item.label, query, locale);
    return parts ? [{ ...item, parts }] : [];
  }).slice(0, 8);
}
