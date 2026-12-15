import { CONSTRUCTION_PROJECTS } from "@workspace/scale";
import { templateIndex, type SearchEntry } from "./registration-template-search";
import { distance, features, fold, latin } from "./writing/features";
import { companyNames, materials, places } from "./writing/vocabulary";
import model from "./writing/model.json" with { type: "json" };

export type WritingKind = "project" | "place" | "material" | "company" | "make" | "person" | "text";
type Advice = { value: string; suggestions: string[] };
const result = (value: string, suggestions: string[] = []): Advice => ({ value, suggestions });
const clean = (s: string) => s.trim().replace(/[ \t]+/g, " ");
const firstUpper = (s: string) => s.replace(/^\p{Ll}/u, c => c.toLocaleUpperCase("az"));
const key = (s: string) => fold(s).replace(/[–—]/g, "-");
const aliases = new Map<string, string>();
for (const [official, ...other] of [
  ["Royale Casino", "Halfmoon Casino", "Halfmoon Kazino", "Kazino", "Casino", "Royal Casino", "Royal Kazino", "Royale Kazino"],
  ["CaspiMayr", "Caspi Mayer", "Caspian Mayer", "Caspi Mayr"],
  ["Business District", "Busines District"],
]) {
  for (const name of other) aliases.set(key(name!), official!);
}
export const projectSpelling = (name: string) => aliases.get(key(name)) ?? name;
const variants = [...aliases].map(([search, value]) => ({ search, value }));
const common = {
  project: templateIndex(CONSTRUCTION_PROJECTS.map(projectSpelling), [], "projects"),
  place: templateIndex(places, [], "projects"),
  material: templateIndex(materials, [], "products"),
  company: templateIndex(companyNames, [], "senders"),
  make: [] as SearchEntry[],
};

function probability(a: string, b: string, d: number) {
  const score = features(a, b, d).reduce((v, f, i) => v + f * model.weights[i]!, 0);
  return 1 / (1 + Math.exp(-score));
}

const digits = (s: string) => s.match(/\d+/g)?.join("/") ?? "";
const code = /(?:@|:\/\/|www\.|[\\#]|\b[A-Z]{1,5}[-/]\d+)/iu;

// Score local, authorized catalogue entries at commit time only. Never guess
// missing building numbers, change an identifier, or resolve a tie by list order.
function named(kind: Exclude<WritingKind, "person" | "text">, raw: string, catalog: readonly SearchEntry[]): Advice {
  const input = clean(raw);
  if (!input || input.length > 150 || code.test(input)) return result(raw);
  const q = key(input);
  const project = kind === "project" || kind === "place";
  if (project && aliases.has(q)) return result(aliases.get(q)!);
  const lists = kind === "place" ? [common.place, common.project, catalog, variants]
    : project ? [common.project, catalog, variants] : [common[kind], catalog];
  const matches = new Map<string, number>();
  const alternatives = new Set<string>();
  const number = digits(q);
  const limit = q.length >= 12 ? 2 : 1;
  const translit = latin(q);
  for (const list of lists) {
    for (const row of list) {
      const name = row.value;
      const s = row.search.includes("–") || row.search.includes("—") ? row.search.replace(/[–—]/g, "-") : row.search;
      if (s === q) {
        if (name === input || list !== catalog) return result(project ? projectSpelling(name) : name);
        matches.set(project ? projectSpelling(name) : name, 2);
        continue;
      }
      if (q.length >= 4 && s.startsWith(q + " ") && alternatives.size < 3) alternatives.add(project ? projectSpelling(name) : name);
      if (q.length < 4 || Math.abs(s.length - q.length) > limit + 2 || !s) continue;
      if (number !== digits(s)) continue;
      if (translit !== q && translit === s) {
        const candidate = project ? projectSpelling(name) : name;
        matches.set(candidate, Math.max(1.5, matches.get(candidate) ?? 0));
        continue;
      }
      if (q.length < 5 || Math.abs(s.length - q.length) > limit) continue;
      if (s.slice(0, 2) !== q.slice(0, 2) && s.slice(-2) !== q.slice(-2) && s.slice(2, 5) !== q.slice(2, 5)) continue;
      const d = distance(q, s, limit);
      if (d > limit) continue;
      const candidate = project ? projectSpelling(name) : name;
      matches.set(candidate, Math.max(matches.get(candidate) ?? 0, probability(q, s, d)));
    }
  }
  const ranked = [...matches].sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  if (best && (best[1] >= 1 || (kind !== "company" && kind !== "make" && best[1] >= 0.88))
      && (!ranked[1] || best[1] - ranked[1][1] >= 0.15)) return result(best[0]);
  const choices = [...new Set([...ranked.map(([name]) => name), ...alternatives])].slice(0, 3);
  return result(input, choices);
}

const exact = new Map<string, number[]>();
const groups = new Map<string, number[]>();
const words = model.words;
const pairs: Record<string, number> = model.pairs;
function append(index: Map<string, number[]>, k: string, id: number) {
  const list = index.get(k) ?? [];
  list.push(id);
  index.set(k, list);
}
const spellings = words.map((word, id) => {
  const s = fold(word);
  append(exact, s, id);
  append(groups, s[0] + String(s.length), id);
  return s;
});
const neighbors = (a: number | undefined, b: number | undefined) =>
  a === undefined || b === undefined ? 0 : pairs[a + "." + b] ?? 0;
// Common metathesis in layihə and its inflected forms.
const proseKey = (s: string) => latin(fold(s)).replace(/^lahiye/u, "layihe");
const wordId = (s: string) => exact.get(proseKey(s))?.[0];
const short = new Set(["üçün", "yük", "işçi", "üzrə", "görə", "çıxdı", "gün", "yox", "çox", "səhv", "neçə", "iş", "hələ", "gəldi", "çəki"]);
const negatives = /(?:ma|me)(?:di|yib|yacaq|yecek|mis|yir|yindi|z)$/u;

function spell(word: string, left: number | undefined, right: number | undefined) {
  if (word.length < 2 || word.length > 36) return word;
  const lower = word.toLocaleLowerCase("az");
  const s = proseKey(lower);
  const ids = exact.get(s);
  if (ids?.some(i => words[i] === lower)) {
    if (word === lower || word === firstUpper(lower)) return word;
    // Only normalize known words. Keep short uppercase abbreviations.
    return word.length < 5 && word === word.toLocaleUpperCase("az") ? word : lower;
  }
  const context = (i: number) => neighbors(left, i) + neighbors(i, right);
  let replacement: string | undefined;
  if (ids?.length === 1) {
    const candidate = words[ids[0]!]!;
    if (s.length >= 5 || short.has(candidate) || context(ids[0]!) > 0) replacement = candidate;
  } else if (ids) {
    const order = ids.slice().sort((a, b) => context(b) - context(a));
    if (context(order[0]!) > context(order[1]!)) replacement = words[order[0]!];
  } else if (s.length >= 6 && (left !== undefined || right !== undefined)) {
    // For free prose a near spelling alone is not evidence: also require
    // an attested adjacent word and do not invent a different verb ending.
    const possible: string[] = [];
    for (let len = s.length - 1; len <= s.length + 1; len++) {
      for (const id of groups.get(s[0] + String(len)) ?? []) {
        const target = spellings[id]!;
        if (s.slice(-2) !== target.slice(-2) || context(id) === 0 || distance(s, target, 1) !== 1) continue;
        if (negatives.test(s) !== negatives.test(target) || probability(s, target, 1) < 0.93) continue;
        possible.push(words[id]!);
      }
    }
    if (possible.length === 1) replacement = possible[0];
  }
  if (!replacement) return word;
  if (word === word.toLocaleUpperCase("az") && word.length < 5) return word;
  return word === firstUpper(lower) ? firstUpper(replacement) : replacement;
}

const singular: Record<string, string> = {
  maşınlar: "maşın", nəfərlər: "nəfər", işçilər: "işçi", sürücülər: "sürücü",
  reyslər: "reys", sənədlər: "sənəd", ədədlər: "ədəd", tonlar: "ton", materiallar: "material",
};
const protectedToken = /@|:\/\/|www\.|[\d_#\/\\-]|\p{L}\.\p{L}/iu;
function prose(line: string) {
  const tokens = line.match(/\S+/gu);
  if (!tokens) return line;
  const ids = tokens.map(x => wordId(x.replace(/^\p{P}+|\p{P}+$/gu, "")));
  let start = true;
  const output: string[] = [];
  for (const [i, token] of tokens.entries()) {
    if (protectedToken.test(token)) {
      output.push(token);
      start = false;
      continue;
    }
    const changed = token.replace(/[a-zəçşğıöüİ]+/giu, (word: string, offset: number) => {
      const value = spell(word, ids[i - 1], ids[i + 1]);
      const noun = singular[value.toLocaleLowerCase("az")];
      if (typeof noun === "string" && /^\d+$/u.test(tokens[i - 1] ?? "")) return noun;
      return start && offset === 0 ? firstUpper(value) : value;
    });
    output.push(changed);
    start = /[.!?]$/u.test(token);
  }
  return output.join(" ")
    .replace(/(^| )([Hh])al haz[ıi]rda(?= |[.,!?]|$)/gu, "$1$2azırda")
    .replace(/(^| )([Bb])irne[cç][eə](?= |[.,!?]|$)/gu, "$1$2ir neçə")
    .replace(/(^| )([Hh])e[cç]bir(?= |[.,!?]|$)/gu, "$1$2eç bir");
}

export function advise(kind: WritingKind, raw: string, catalog: readonly SearchEntry[] = []): Advice {
  if (!raw.trim() || raw.length > 4000) return result(raw);
  if (kind === "person") return result(clean(raw).split(" ").map(firstUpper).join(" "));
  if (kind !== "text") return named(kind, raw, catalog);
  const lines = raw.split("\n").map(line => {
    if (/[^\s]*@|:\/\/|www\./iu.test(line)) return line;
    return prose(line.replace(/ +\.([a-zəçşğıöü])/gu, ". $1").replace(/ +([,.!?])/gu, "$1").replace(/([!?])(?=\p{Ll})/gu, "$1 "));
  });
  return result(lines.join("\n"));
}
