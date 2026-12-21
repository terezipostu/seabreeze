import { templateIndex, type SearchEntry } from "../registration-template-search";
import { distance, fold } from "./features";
import { companyNames } from "./vocabulary";

// English trade names are often entered phonetically with an Azerbaijani
// keyboard. Use a signature only for comparisons, never as a stored name.
const sounds = new Map([
  ["baki", "baku"], ["still", "steel"], ["stil", "steel"], ["steell", "steel"],
  ["stel", "steel"], ["steal", "steel"], ["logistik", "logistics"],
  ["qrup", "group"], ["grup", "group"], ["qroup", "group"], ["grupp", "group"],
  ["konstraksn", "construction"], ["konstraksan", "construction"], ["konstruksn", "construction"],
  ["servis", "service"], ["logistika", "logistics"], ["logistiks", "logistics"],
  ["briz", "breeze"], ["si", "sea"], ["sibriz", "seabreeze"], ["seabriz", "seabreeze"],
  ["konstrakshn", "construction"], ["konstrakshan", "construction"], ["konstraksion", "construction"],
]);
const legal = /^(mmc|asc|qsc|ltd|llc|inc|ojsc|cjsc|jsc)$/u;
const company = /^(?:company|conpany|cmpany|compny|comany|copmany|comapny|compnay|compayn|compani|kompani|kampani|kompaniya|co)$/u;
type Name = { value: string; key: string; form: string; company: boolean };
type Bucket = { rows: SearchEntry[]; stems?: Map<string, Name[]> };
type Index = Map<string, Bucket>;
const sound = (word: string) => sounds.get(word.replace(/([a-z])\1{2,}/gu, "$1$1")) ?? word;
export const legalForm = (key: string) => {
  const word = key.split(" ").at(-1) ?? "";
  return legal.test(word) ? word : "";
};
export function companySuffix(word: string) {
  const label = fold(word).replace(/[.,;:!?]+$/u, "");
  return legal.test(label) || company.test(label);
}
const indexes = new WeakMap<readonly SearchEntry[], Index>();
const defaults = templateIndex(companyNames, [], "senders");

// Reconstruct only complete trade-name endings. The first word must
// still match a real catalogue bucket, and the full spelling wins ties.
const combined = /^([a-z]{3,}?)(steel|still|stil|stel|logistics|logistika|construction|konstraksn|invest)(company|compny)?$/u;
function parse(value: string, search = fold(value)) {
  const label = search.replace(/["'“”«».,()]/gu, "").replace(/\s+/gu, " ").trim();
  const tokens = label.replace(combined, "$1 $2 $3").trim().split(" ");
  const form = legal.test(tokens.at(-1)!) ? tokens.pop()! : "";
  const hasCompany = company.test(tokens.at(-1) ?? "");
  if (hasCompany) tokens.pop();
  const stem = tokens.map(sound).join(" ").replace(/^sea breeze(?= |$)/u, "seabreeze");
  return { stem, key: label, form, company: hasCompany, value };
}

// Reuse the folded search keys. On large directories only parse names
// sharing a first word with what the user typed. Release each index with
// its original directory when the form or signed-in user changes.
function headKey(search: string) {
  const space = search.indexOf(" ");
  const word = sound((space < 0 ? search : search.slice(0, space)).replace(/["'“”«».,()]/gu, ""));
  const first = sound(combined.exec(word)?.[1] ?? word);
  return first === "seabreeze" ? "sea" : first;
}

function index(rows: readonly SearchEntry[]) {
  const cached = indexes.get(rows);
  if (cached) return cached;
  const map: Index = new Map();
  for (const row of rows) {
    if (/\d/u.test(row.search)) continue;
    const first = headKey(row.search);
    const bucket = map.get(first);
    if (bucket) bucket.rows.push(row);
    else map.set(first, { rows: [row] });
  }
  indexes.set(rows, map);
  return map;
}

function lookup(rows: readonly SearchEntry[], stem: string, approximate = false) {
  const bucket = index(rows).get(headKey(stem));
  if (!bucket) return;
  if (!bucket.stems) {
    bucket.stems = new Map();
    for (const row of bucket.rows) {
      const entry = parse(row.value, row.search);
      const list = bucket.stems.get(entry.stem);
      if (list) list.push(entry);
      else bucket.stems.set(entry.stem, [entry]);
    }
  }
  const same = bucket.stems.get(stem);
  if (same || !approximate || stem.length < 10) return same;
  // Only consider a single typo in the last long word. Avoid expanding
  // a half-typed prefix or altering the first (identifying) word.
  const split = stem.lastIndexOf(" ") + 1;
  if (!split || stem.length - split < 5) return;
  const prefix = stem.slice(0, split);
  const end = stem.slice(split);
  const matches: Name[] = [];
  for (const [key, list] of bucket.stems) {
    if (!key.startsWith(prefix) || key.lastIndexOf(" ") !== split - 1) continue;
    const tail = key.slice(split);
    if (tail.startsWith(end) || tail[0] !== end[0] || tail.at(-1) !== end.at(-1)) continue;
    if (end.length === tail.length && [...end].sort().join("") !== [...tail].sort().join("")) continue;
    if (distance(end, tail, 1) === 1) matches.push(...list);
  }
  return matches.length ? matches : undefined;
}

// Probe only the neighboring spelling buckets. Even in a large directory
// the number of probes is bounded by the length of the first word.
function swappedHead(rows: readonly SearchEntry[], stem: string) {
  const space = stem.indexOf(" ");
  if (!rows.length || space < 4 || space > 24 || stem.length - space < 5) return;
  const matches = new Set<Name>();
  for (let i = 0; i < space - 1; i++) {
    if (stem[i] === stem[i + 1]) continue;
    const swapped = stem.slice(0, i) + stem[i + 1] + stem[i] + stem.slice(i + 2);
    for (const entry of lookup(rows, swapped) ?? []) matches.add(entry);
  }
  return matches.size ? [...matches] : undefined;
}

export function companyHead(head: string, rows: readonly SearchEntry[]) {
  const token = headKey(head);
  return index(defaults).has(token) || (rows.length > 0 && index(rows).has(token));
}

/** Prefer the field's authorized directory over built-in terms, including
 * its actual spelling and legal suffix. Never guess between legal entities. */
export function resolveCompany(input: string, rows: readonly SearchEntry[] = defaults, approximate = false) {
  if (/\d/u.test(input)) return;
  const query = parse(input);
  if (query.stem.length < 5 || !/^[a-z0-9 -]+$/u.test(query.stem)) return;
  const entries = lookup(rows, query.stem) ?? lookup(defaults, query.stem)
    ?? (approximate ? lookup(rows, query.stem, true) ?? swappedHead(rows, query.stem) : undefined);
  if (!entries) return;
  const exact = entries.filter(e => e.key === query.key);
  const possible = exact.length ? exact : entries.filter(e =>
    (!query.form || query.form === e.form) && (!query.company || e.company));
  if (!possible.length) return;
  if (possible.length > 1) {
    const same = possible.find(e => e.value === input);
    return same ? { value: input, suggestions: [] } :
      { value: input, suggestions: possible.slice(0, 3).map(e => e.value) };
  }
  const candidate = possible[0]!;
  // A short, single word should not expand into a whole legal name.
  if (!exact.length && !query.stem.includes(" ") && !query.form && !query.company && query.stem.length < 8) return;
  return { value: candidate.value, suggestions: [] };
}
