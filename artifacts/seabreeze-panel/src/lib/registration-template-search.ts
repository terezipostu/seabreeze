import { SCALE_CONSTRUCTION_NAMES, SCALE_PROJECT_ALIASES, scaleProjectName } from "@workspace/scale";

export type TemplateKind = "products" | "projects" | "senders" | "receivers" | "makes" | "plates";
export type TemplateLists = Record<TemplateKind, string[]>;
export const TEMPLATE_KINDS: readonly TemplateKind[] = ["products", "projects", "senders", "receivers", "makes", "plates"];
const clean = (s: string) => s.trim().replace(/\s+/g, " ");
const nameKey = (s: string) => clean(s).toLocaleLowerCase("az");
const plateKey = (s: string) => s.toUpperCase().replace(/[\s\-_.]/g, "").replace(/İ/g, "I");
const fold = (s: string) => nameKey(s).replace(/ı/g, "i").replace(/ə/g, "e").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export type SearchEntry = { value: string; search: string };

/** Keep the full catalogue and imported spellings searchable. An operator
 * can select a construction project even before its first ticket exists. */
export function scaleProjectIndex(catalog: readonly { name: string; isActive: boolean }[], templates: readonly string[]) {
  const active = catalog.filter(c => c.isActive).map(c => c.name);
  const key = (name: string) => nameKey(scaleProjectName(name));
  const inactive = new Set(catalog.filter(c => !c.isActive).map(c => key(c.name)));
  // A merged spelling can be inactive while the surviving site is active.
  for (const name of active) inactive.delete(key(name));
  const aliases = SCALE_PROJECT_ALIASES.flatMap(([, ...others]) => others);
  const extra = [...templates, ...SCALE_CONSTRUCTION_NAMES, ...aliases];
  return templateIndex(active, inactive.size ? extra.filter(name => !inactive.has(key(name))) : extra, "projects");
}

export function scaleProjectMatches(index: readonly SearchEntry[], value: string) {
  return [...new Set(matchTemplates(index, value, "projects").map(scaleProjectName))];
}

/** Existing catalog spelling wins on duplicates. Source strings are not
 * transliterated or rewritten; only the search key is accent-insensitive. */
export function templateIndex(existing: readonly string[], templates: readonly string[], kind: TemplateKind): SearchEntry[] {
  const key = kind === "plates" ? plateKey : nameKey;
  const search = kind === "plates" ? plateKey : fold;
  const seen = new Set<string>();
  const out: SearchEntry[] = [];
  for (const raw of [...existing, ...templates]) {
    const value = raw.trim(), k = key(value);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push({ value, search: search(value) });
  }
  return out;
}

/** The entire uploaded list is searchable. Only up to 30 matches enter DOM. */
export function matchTemplates(index: readonly SearchEntry[], value: string, kind: TemplateKind, limit = 30): string[] {
  const q = kind === "plates" ? plateKey(value) : fold(value);
  const exact: string[] = [], starts: string[] = [], contains: string[] = [];
  for (const row of index) {
    if (row.search === q) exact.push(row.value);
    else if (row.search.startsWith(q)) { if (starts.length < limit) starts.push(row.value); }
    else if (row.search.includes(q) && contains.length < limit) contains.push(row.value);
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}
