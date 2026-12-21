import { CONSTRUCTION_PROJECTS, SCALE_PROJECT_ALIASES, scaleProjectName } from "@workspace/scale";
import { templateIndex, type SearchEntry } from "./registration-template-search";
import { distance, features, fold, latin } from "./writing/features";
import { indexDoubledLetters, inflection, unitSpelling } from "./writing/azerbaijani";
import { russianNote } from "./writing/russian";
import { grammar } from "./writing/grammar";
import { reorderedProjects, spoken, spokenMatches } from "./writing/spoken";
import { companyHead, companySuffix, legalForm, resolveCompany } from "./writing/company";
import { companyNames, materials, places } from "./writing/vocabulary";
import model from "./writing/model.json" with { type: "json" };

export type WritingKind = "project" | "place" | "material" | "company" | "make" | "person" | "text" | "query" | "option" | "unit";

/** Only mapped human text in the correction form and in editable workbook cells. */
const targets = new Map<string, WritingKind>([
  ["operationTypeLabel", "text"], ["unit", "unit"], ["totalUnit", "unit"],
  ["project", "project"], ["point", "place"], ["productName", "material"], ["transportType", "material"],
  ["senderCompany", "company"], ["receiverCompany", "company"], ["contractor", "company"],
  ["vehicleMake", "make"], ["driver", "person"], ["driverName", "person"], ["operator", "person"],
  ["registrarName", "person"], ["receivedBy", "person"], ["note", "text"], ["totalLabel", "text"],
]);
export const mappedWritingKind = (field: string | undefined) => field ? targets.get(field) : undefined;

type Advice = { value: string; suggestions: string[] };
const result = (value: string, suggestions: string[] = []): Advice => ({ value, suggestions });
const clean = (s: string) => s.trim().replace(/[ \t]+/g, " ");
const firstUpper = (s: string) => s.replace(/^\p{Ll}/u, c => c.toLocaleUpperCase("az"));
const key = (s: string) => fold(s).replace(/[–—]/g, "-");
const aliases = new Map<string, string>();
for (const [official, ...other] of SCALE_PROJECT_ALIASES) {
  for (const name of other) aliases.set(key(name), official!);
}
export const projectSpelling = scaleProjectName;
const variants = [...aliases].map(([search, value]) => ({ search, value }));
const common = {
  project: templateIndex(CONSTRUCTION_PROJECTS.map(projectSpelling), [], "projects"),
  place: templateIndex(places, [], "projects"),
  material: templateIndex(materials, [], "products"),
  company: templateIndex(companyNames, [], "senders"),
  make: templateIndex(["Kamaz", "Shacman", "Mercedes-Benz", "Volvo", "Hyundai", "Caterpillar", "Komatsu", "Liebherr", "Mitsubishi Fuso"], [], "makes"),
  option: [] as SearchEntry[],
};

// The reporting list and its explicitly assigned aliases have priority over
// the glossary. Heuristic partial matches and inferred typos do not.
const officialProjects = new Set([...common.project.map(row => key(row.value)), ...aliases.keys()]);
export const fixedProjectLabel = (raw: string) => officialProjects.has(key(raw));

// Do not query the assistant for the exact spelling of an existing label.
export function settledLabel(kind: WritingKind, raw: string, catalog: readonly SearchEntry[] = []) {
  if (!(kind in common)) return kind !== "unit";
  const q = key(raw);
  return common[kind as keyof typeof common].some(e => e.search === q) ||
    catalog.some(e => e.search === q);
}

/** A model's top pick is not a confidence score. Require independent agreement
 * with a unique, known name. The identifying word, order, and all qualifiers
 * must match; only a small spelling error in the final word is permitted. */
export function checkedSuggestion(kind: WritingKind, raw: string, choices: readonly string[],
    catalog: readonly SearchEntry[] = []) {
  if ((kind !== "project" && kind !== "material" && kind !== "make") || choices.length !== 1 ||
      !/^[\p{L} -]+$/u.test(raw) || settledLabel(kind, raw, catalog)) return;
  const target = choices[0]!;
  if (!settledLabel(kind, target, catalog) || !/^[\p{L} -]+$/u.test(target)) return;
  const heard = (s: string) => kind === "material" ? key(s) : spoken(key(s));
  const a = heard(raw), b = heard(target);
  const split = b.lastIndexOf(" ") + 1;
  if (!split || a.lastIndexOf(" ") + 1 !== split || !a.startsWith(b.slice(0, split))) return;
  const x = a.slice(split), y = b.slice(split);
  if (y.length < 5 || x.length < 4 || x[0] !== y[0] || x.at(-1) !== y.at(-1) || distance(x, y, 1) > 1) return;
  if (x.length === y.length && [...x].sort().join("") !== [...y].sort().join("")) return;
  const canonical = key(target);
  for (const rows of [common[kind], catalog]) {
    for (const row of rows) {
      if (Math.abs(row.search.length - a.length) > 4 || row.search === canonical) continue;
      if (distance(a, heard(row.search), 1) <= 1) return;
    }
  }
  return target;
}

function probability(a: string, b: string, d: number) {
  const score = features(a, b, d).reduce((v, f, i) => v + f * model.weights[i]!, 0);
  return 1 / (1 + Math.exp(-score));
}

const digits = (s: string) => s.match(/\d+/g)?.join("/") ?? "";
const code = /(?:@|:\/\/|www\.|[\\#]|\b[A-Z]{1,5}[-/]\d+)/iu;

// Score local, authorized catalogue entries at commit time only. Never guess
// missing building numbers, change an identifier, or resolve a tie by list order.
function named(kind: Exclude<WritingKind, "person" | "text" | "query" | "unit">, raw: string, catalog: readonly SearchEntry[], checkText = true): Advice {
  const input = clean(raw);
  if (!input || input.length > 150 || code.test(input)) return result(raw);
  const q = key(input);
  if (kind === "project" || kind === "place" || kind === "company") {
    if (q === "merkezi anbar" || q === "merkezianbar") return result("Mərkəzi anbar");
  }
  if (kind === "make" && /^mer[cs]edes[ -]?ben[zs]$/u.test(q)) return result("Mercedes-Benz");
  if (kind === "project") {
    const canonical = scaleProjectName(input);
    if (canonical !== input) return result(canonical);
  }
  if (kind === "company") {
    const company = resolveCompany(input, catalog, true);
    if (company) return company;
  }
  const project = kind === "project" || kind === "place";
  // Places can share a word with a project. Complete fragments only in
  // project fields, and keep the established aliases for named places.
  const spelling = kind === "project" ? projectSpelling : (name: string) => aliases.get(key(name)) ?? name;
  if (project && aliases.has(q)) return result(aliases.get(q)!);
  const lists = kind === "place" ? [common.place, common.project, catalog, variants]
    : project ? [common.project, catalog, variants] : [common[kind], catalog];
  const alternatives = new Set<string>();
  if ((project || kind === "make" || kind === "option") && q.length >= 4) {
    const heard = spoken(q);
    if (heard !== q) {
      // An exact spelling in this field takes precedence over a spoken variant.
      const exact = catalog.filter(row => row.search === q);
      const candidates = new Set(exact.length ? exact.map(e => e.value) :
        lists.flatMap(rows => spokenMatches(heard, rows) ?? []).map(name => project ? spelling(name) : name));
      if (candidates.size === 1) return result([...candidates][0]!);
      if (candidates.size > 1) return result(input, [...candidates].slice(0, 3));
      // A phonetic prefix can identify a family, not an individual site.
      // Offer matching sites without assigning a building number.
      if (project) {
        for (const row of common.project) {
          if (row.search.startsWith(heard + " ")) alternatives.add(row.value);
          if (alternatives.size === 3) break;
        }
      }
    }
  }
  const matches = new Map<string, number>();
  const number = digits(q);
  const form = kind === "company" || kind === "option" ? legalForm(q) : "";
  const limit = q.length >= 12 ? 2 : 1;
  const translit = latin(q);
  for (const list of lists) {
    for (const row of list) {
      const name = row.value;
      const s = row.search.includes("–") || row.search.includes("—") ? row.search.replace(/[–—]/g, "-") : row.search;
      if (s === q) {
        if (name === input || list !== catalog) return result(project ? spelling(name) : name);
        matches.set(project ? spelling(name) : name, 2);
        continue;
      }
      if (q.length >= 4 && s.startsWith(q + " ") && alternatives.size < 3) alternatives.add(project ? spelling(name) : name);
      if (q.length < 4 || Math.abs(s.length - q.length) > limit + 2 || !s) continue;
      if (number !== digits(s) || (form && legalForm(s) !== form)) continue;
      if (translit !== q && translit === s) {
        const candidate = project ? spelling(name) : name;
        matches.set(candidate, Math.max(1.5, matches.get(candidate) ?? 0));
        continue;
      }
      if (q.length < 5 || Math.abs(s.length - q.length) > limit) continue;
      if (s.slice(0, 2) !== q.slice(0, 2) && s.slice(-2) !== q.slice(-2) && s.slice(2, 5) !== q.slice(2, 5)) continue;
      const d = distance(q, s, limit);
      if (d > limit) continue;
      const candidate = project ? spelling(name) : name;
      // A one-letter substitution can name a genuinely different site or
      // company (e.g. Palm Reach vs Palm Beach). A swap is less ambiguous.
      const identity = project || kind === "company";
      const sameLetters = s.length === q.length && d === 1 && [...s].sort().join("") === [...q].sort().join("");
      const uncertain = identity && !(d === 1 && (sameLetters || s.length !== q.length && q.length >= 7));
      matches.set(candidate, Math.max(matches.get(candidate) ?? 0, uncertain ? 0.7 : probability(q, s, d)));
    }
  }
  const ranked = [...matches].sort((a, b) => b[1] - a[1]);
  const best = ranked[0];
  if (kind === "project" && (!best || best[1] < 1.5) && q.includes(" ")) {
    const heard = spoken(q);
    const reordered = new Set(lists.flatMap(rows => reorderedProjects(heard, rows)).map(spelling));
    if (reordered.size) return result(input, [...reordered].slice(0, 3));
  }
  const businessName = q.replace(/ (?:mmc|asc|qsc|ltd|llc|inc)$/u, "");
  const threshold = kind === "company" ? (businessName.includes(" ") ? 0.95 : 1)
    : kind === "make" ? 0.96 : 0.88;
  if (best && best[1] >= threshold
      && (!ranked[1] || best[1] - ranked[1][1] >= 0.15)) return result(best[0]);
  const choices = [...new Set([...ranked.map(([name]) => name), ...alternatives])].slice(0, 3);
  if (checkText && !choices.length && !form && kind !== "option" && q.includes(" ")) {
    // Multi-word official names may be entered anywhere. Never resolve
    // an ambiguous short label across unrelated categories.
    const organization = resolveCompany(input);
    if (organization) return organization;
    const complete = phrases.get(q) ?? spokenPhrases.get(spoken(q));
    if (complete) return result(complete);
  }
  // A catalogue narrows entity matches; it must not disable spelling in
  // the rest of the field. Unknown proper names and short codes stay intact.
  if (checkText && !choices.length && kind !== "option" && !form && hasLanguage(input)) {
    return result(prose(input));
  }
  if (!choices.length && kind === "company") {
    const parts = input.match(/^(.+) (mmc|qsc|asc|llc)$/iu);
    if (parts) {
      const base = common.company.find(r => r.search === key(parts[1]!))?.value ?? firstUpper(parts[1]!);
      return result(base + " " + parts[2]!.toUpperCase());
    }
  }
  return result(input, choices);
}

const exact = new Map<string, number[]>();
const groups = new Map<string, number[]>();
const words = model.words;
indexDoubledLetters(words);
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
// Index internal omissions by their unchanged prefix and final letter.
// Ambiguous keys are not repaired by list order.
const omissions = new Map<string, number | null>();
for (const [id, key] of spellings.entries()) {
  if (key.length < 6 || key.length > 22) continue;
  for (let i = 2; i + 1 < key.length; i++) {
    const missing = key.slice(0, i) + key.slice(i + 1);
    if (exact.has(missing)) continue;
    const other = omissions.get(missing);
    omissions.set(missing, other === undefined || other === id ? id : null);
  }
}
const neighbors = (a: number | undefined, b: number | undefined) =>
  a === undefined || b === undefined ? 0 : pairs[a + "." + b] ?? 0;
// Common metathesis in layihə and its inflected forms.
const proseKey = (s: string) => latin(fold(s)).replace(/^lahiye/u, "layihe").replace(/^qayime/u, "qaime");
const wordId = (s: string) => exact.get(proseKey(s))?.[0];
const short = new Set(["qəbz", "aldı", "belə", "baş", "işə", "ədəd", "daş", "yük", "mən", "sən", "üç", "dörd", "beş", "altı", "başa", "saat", "gəlir", "gələ", "geri", "yola", "hər",
  "üçün", "yük", "işçi", "üzrə", "görə", "çıxdı", "gün", "yox", "çox", "səhv", "neçə", "iş", "hələ", "gəldi", "çəki"]);
const ordinary = new Set(["bu", "bir", "iki", "üç", "dörd", "beş", "altı", "yük", "gün", "oldu", "olub", "edib",
  "etdi", "ver", "iş", "işə", "isə", "yol", "qeyd", "saat", "çox", "yox", "yeni", "sən", "mən", "var", "ki", "üçün"]);
function hasLanguage(input: string) {
  const tokens = input.match(/[a-zəçşğıöüİ]+/giu);
  if (!tokens || tokens.length === 0) return false;
  let known = 0;
  for (const token of tokens) {
    const k = proseKey(token);
    if (exact.has(k) || inflection(k) || k === "bugun" || omissions.get(k) != null) known++;
  }
  return known === tokens.length || (known >= 2 && known * 2 >= tokens.length);
}
// Missing spaces are only inferred from unambiguous pairs seen in the
// model. Do not split existing words, arbitrary names or code fragments.
const joinedWords = new Map<string, string | null>();
for (const pair of Object.keys(pairs)) {
  const [a, b] = pair.split(".").map(Number);
  const left = words[a!]!, right = words[b!]!;
  if (!/^(?:daxil|təqdim|təhvil|qəbul|qeyd|yük|icazə|geri|düzəliş|təsdiq)$/u.test(left)) continue;
  const combined = fold(left + right);
  if (combined.length < 8 || exact.has(combined)) continue;
  joinedWords.set(combined, joinedWords.has(combined) ? null : left + " " + right);
}
const negatives = /m[ae](?:di|yib|yacaq|yecek|mis|yir|z)(?:m|n|q|k|lar|ler)?$/u;

function spell(word: string, left: number | undefined, right: number | undefined, next: string | undefined) {
  if (word.length < 2 || word.length > 36) return word;
  const lower = word.toLocaleLowerCase("az");
  const s = proseKey(lower);
  if (s === "ne" && next && word !== "NE") return "nə";
  if (s === "ve" && word !== "VE" && next) return "və";
  if (s === "bugun") return "bu gün";
  if (s === "helede") return "hələ də";
  // Both words fold to "ise". Trust explicit Azerbaijani spelling and
  // avoid locking in a guess when the next word has not been typed yet.
  if (s === "ise" && lower !== "isə" && lower !== "işə") {
    const following = next && proseKey(next);
    const work = /^(?:gel|get|ged|gecik|basla|cix|qayit|qebul|burax|davam|gotur)/u;
    const value = /[ş]|sh/u.test(lower) || (following && work.test(following)) ? "işə"
      : following && (right !== undefined || /^\d/u.test(following) || inflection(following)) ? "isə" : word;
    return word === firstUpper(lower) ? firstUpper(value) : value;
  }
  const ids = exact.get(s);
  if (!ids) {
    const extra = inflection(s) ?? joinedWords.get(s);
    if (extra) return word === firstUpper(lower) ? firstUpper(extra) : extra;
    if (s.length >= 5 && /([a-z])\1$/u.test(s)) {
      const single = s.slice(0, -1);
      const entries = exact.get(single);
      const candidate = entries?.length === 1 ? words[entries[0]!] : inflection(single);
      if (candidate) return word === firstUpper(lower) ? firstUpper(candidate) : candidate;
    }
  }
  if (ids?.some(i => words[i] === lower)) {
    if (word === lower || word === firstUpper(lower)) return word;
    // Only normalize known words. Keep short uppercase abbreviations.
    return word.length < 5 && !ordinary.has(lower) && word === word.toLocaleUpperCase("az") ? word : lower;
  }
  const context = (i: number) => neighbors(left, i) + neighbors(i, right);
  const missing = omissions.get(s);
  if (!ids && missing != null && (s.length >= 6 || context(missing) > 0)) {
    // A transposition at the end of a noun can look like an omitted
    // letter in its inflected form (masni → maşın vs maşını).
    const swapped = exact.get(s.slice(0, -2) + s.at(-1) + s.at(-2));
    if (swapped?.length === 1 && context(swapped[0]!) >= Math.max(1, context(missing))) {
      const fixed = words[swapped[0]!]!;
      return word === firstUpper(lower) ? firstUpper(fixed) : fixed;
    }
    const target = spellings[missing]!;
    const nearby = context(missing) > 0;
    if (negatives.test(s) === negatives.test(target) && probability(s, target, 1) >= (nearby ? 0.88 : 0.92)) {
      const fixed = words[missing]!;
      return word === firstUpper(lower) ? firstUpper(fixed) : fixed;
    }
  }
  let replacement: string | undefined;
  if (ids?.length === 1) {
    const candidate = words[ids[0]!]!;
    if (s.length >= 5 || short.has(candidate) || context(ids[0]!) > 0) replacement = candidate;
  } else if (ids) {
    const order = ids.slice().sort((a, b) => context(b) - context(a));
    if (context(order[0]!) > context(order[1]!)) replacement = words[order[0]!];
  } else if (s.length >= 5) {
    // Require an attested adjacent word for substitutions. A unique
    // internal swap can also be inferred from a longer word alone.
    const possible: string[] = [];
    for (let len = s.length - 1; len <= s.length + 1; len++) {
      for (const id of groups.get(s[0] + String(len)) ?? []) {
        const target = spellings[id]!;
        const adjacent = context(id);
        if (adjacent === 0 && (s.length < 6 || target.length !== s.length || s.slice(-2) !== target.slice(-2))) continue;
        if (distance(s, target, 1) !== 1) continue;
        // A swap or a repeated letter at the end can be repaired without
        // guessing a suffix. A real suffix change can reverse the meaning.
        const repeat = s.length === target.length + 1 && s.endsWith(s.at(-1)!.repeat(2)) && s.slice(0, -1) === target;
        // With exactly one edit, equal lengths and two unequal positions imply a swap.
        const first = s.length === target.length ? [...s].findIndex((c, j) => c !== target[j]) : -1;
        const swap = first >= 0 && s[first] === target[first + 1] && s[first + 1] === target[first];
        if (!adjacent && !swap) continue;
        if (!repeat && !swap && (s.slice(-2) !== target.slice(-2) || (s.length === 5 && adjacent < 2))) continue;
        if (!repeat && (negatives.test(s) !== negatives.test(target) || probability(s, target, 1) < 0.93)) continue;
        possible.push(words[id]!);
      }
    }
    if (possible.length === 1) replacement = possible[0];
  }
  if (!replacement) return word;
  if (word === word.toLocaleUpperCase("az") && word.length < 5 && !ordinary.has(replacement)) return word;
  return word === firstUpper(lower) ? firstUpper(replacement) : replacement;
}

const protectedToken = /[²³]|@|:\/\/|www\.|[\d_#\/\\-]|\p{L}\.\p{L}/iu;
// Recognize complete names within a sentence, consuming the longest match
// first so that "Royale Casino" can never become "Royale Royale Casino".
const phrases = new Map<string, string>();
for (const { search, value } of [...common.project, ...variants, ...common.company]) {
  if (search.includes(" ") || search === "kazino" || search === "casino") phrases.set(search, value);
}
const spokenPhrases = new Map<string, string | null>();
for (const [key, value] of phrases) {
  const sound = spoken(key);
  const old = spokenPhrases.get(sound);
  spokenPhrases.set(sound, old === undefined || old === value ? value : null);
}
const materialPhrases = new Map(common.material
  .filter(row => row.search.includes(" "))
  .map(row => [row.search, row.value.replace(/^\p{Lu}(?=\p{Ll})/u, c => c.toLocaleLowerCase("az"))]));
const phraseHeads = new Set([...phrases.keys(), ...spokenPhrases.keys(), ...materialPhrases.keys()].map(name => name.split(" ")[0]!));
function officialPhrase(tokens: string[], start: number, catalog: readonly SearchEntry[], sentenceStart: boolean) {
  const head = fold(tokens[start]!.replace(/[.,!?;:]+$/u, ""));
  const heard = spoken(head);
  const known = phraseHeads.has(head) || phraseHeads.has(heard) || spokenPhrases.has(heard);
  if (!known && !companyHead(head, catalog)) return;
  if (!/^\p{L}+$/u.test(head) && !known) return;
  for (let length = Math.min(4, tokens.length - start); length > 0; length--) {
    const raw = tokens.slice(start, start + length).join(" ");
    const name = raw.replace(/[.,!?;:]+$/u, "");
    if (protectedToken.test(name) || /[.,!?;:]/u.test(name)) continue;
    // Do not consume only the prefix of a different legal entity.
    const next = tokens[start + length];
    if (next && raw === name && companySuffix(next)) return;
    const organization = length >= 2 || head.length >= 8 ? resolveCompany(name, catalog) : undefined;
    if (organization?.suggestions.length) return;
    const nameKey = key(name);
    const value = aliases.get(nameKey) ?? organization?.value ?? phrases.get(nameKey) ?? spokenPhrases.get(spoken(nameKey));
    if (value) return { length, value: value + raw.slice(name.length) };
    const material = materialPhrases.get(nameKey);
    if (material) return { length, value: (sentenceStart ? firstUpper(material) : material) + raw.slice(name.length) };
  }
  return;
}

const countedWord = /^(?:masin(?:lar)?|reys(?:ler)?|nefer(?:ler)?|eded(?:ler)?|yuk(?:ler)?|sened(?:ler)?|avtomobil(?:ler)?)$/u;
function separateWords(line: string) {
  return line.replace(/\S+/gu, token => {
    if (/[@#\\/_]|www\.|:\/\//iu.test(token)) return token;
    return token
      .replace(/^(\d{1,4})(\p{L}+)(?=[.,;:!?]?$)/u, (raw, n, word) => countedWord.test(proseKey(word)) ? n + " " + word : raw)
      .replace(/(\p{L})([,:;!?])(?=[\p{L}\d])/gu, "$1$2 ")
      .replace(/(\d)([,;!?])(?=\p{L})/gu, "$1$2 ")
      // Keep domain names and filenames intact. A period needs a known
      // word on both sides before we treat it as a missing space.
      .replace(/^(\p{L}{3,})\.(\p{L}{3,})(?=[.,;:!?]?$)/u, (raw, a, b) =>
        wordId(a) !== undefined && wordId(b) !== undefined ? a + ". " + b : raw);
  });
}

const emptyCatalog: readonly SearchEntry[] = [];
function prose(line: string, catalog = emptyCatalog, start = true) {
  const tokens = russianNote(separateWords(line), start).match(/\S+/gu);
  if (!tokens) return line;
  const ids = tokens.map(x => wordId(x.replace(/^\p{P}+|\p{P}+$/gu, "")));
  const output: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (protectedToken.test(token)) {
      // Only an exact, full project key can consume a compact building
      // number. No fuzzy matching or removal of numbers in prose.
      const numbered = /^(\p{L}{5,}\d+)([.,;:!?]*)$/u.exec(token);
      const project = numbered && spokenPhrases.get(spoken(key(numbered[1]!)));
      output.push(project ? project + numbered![2] : token);
      start = /[.!?]$/u.test(token);
      continue;
    }
    const phrase = officialPhrase(tokens, i, catalog, start);
    if (phrase) {
      output.push(phrase.value);
      i += phrase.length - 1;
      start = /[.!?]$/u.test(phrase.value);
      continue;
    }
    const changed = token.replace(/[a-zəçşğıöüİ]+/giu, (word: string, offset: number) => {
      const value = spell(word, ids[i - 1], ids[i + 1], tokens[i + 1]);
      return start && offset === 0 ? firstUpper(value) : value;
    });
    output.push(changed);
    start = /[.!?]$/u.test(token);
  }
  return grammar(output.join(" ")
    .replace(/(^| )([Hh])al haz[ıi]rda(?= |[.,!?]|$)/gu, "$1$2azırda")
    .replace(/(^| )([Bb])irne[cç][eə](?= |[.,!?]|$)/gu, "$1$2ir neçə")
    .replace(/(^| )([Hh])e[cç]bir(?= |[.,!?]|$)/gu, "$1$2eç bir"));
}

export function advise(kind: WritingKind, raw: string, catalog: readonly SearchEntry[] = emptyCatalog, keep = ""): Advice {
  if (raw.length > 4000 || !raw.trim()) return result(raw);
  // Keep an explicitly undone spelling for this edit only. Check the
  // remaining words independently without sending marker text to the form.
  if (keep && raw.startsWith(keep)) {
    const rest = raw.slice(keep.length);
    if (!rest.trim()) return result(raw);
    if (kind === "text" && /^[\s.,;:!?]/u.test(rest)) {
      const separator = rest.match(/^[\s.,;:!?]+/u)![0];
      const start = /[.!?\n]/u.test(separator) || /[.!?]$/u.test(keep);
      const tail = rest.slice(separator.length).split("\n").map((line, i) => prose(line, catalog, start || i > 0));
      return result(keep + separator + tail.join("\n"));
    }
  }
  if (kind === "unit") return result(unitSpelling(raw));
  if (kind === "person") {
    // Identity fields require a complete match. Never guess a person's name.
    if (catalog.length && raw.trim().includes(" ")) {
      const q = key(raw);
      const matches = catalog.filter(entry => entry.search === q);
      if (matches.length === 1) return result(matches[0]!.value);
    }
    const parts = clean(raw).split(" ");
    return result(parts.map((part, i) => {
      if (parts.length >= 3 && i === parts.length - 1) {
        if (proseKey(part) === "oglu") return "oğlu";
        if (proseKey(part) === "qizi") return "qızı";
      }
      if (!/^\p{L}+(?:[-'’]\p{L}+)*$/u.test(part)) return part;
      return part.replace(/\p{L}+/gu, word => {
        const mixed = /\p{Ll}/u.test(word) && /\p{Lu}/u.test(word.slice(1));
        return firstUpper(mixed ? word.toLocaleLowerCase("az") : word);
      });
    }).join(" "));
  }
  if (kind !== "text" && kind !== "query") return named(kind, raw, catalog);
  const input = clean(raw);
  if (kind === "query" && (/^[A-Z]{1,4}$/u.test(input) || /^\S*[@#\\/]\S*$/u.test(input))) return result(raw);

  // Reuse full-name correction in free searches and notes. Ordinary prose
  // still works alongside IDs, dates, e-mail addresses and measurements.
  if (!raw.includes("\n") && input.length <= 150 && /^[\p{L} ][\p{L} ]{3,}(?: ?\d+)?$/u.test(input)) {
    const official = aliases.get(key(input));
    if (official) return result(official);
    const company = resolveCompany(input, catalog, true);
    if (company) return company;
    if (kind === "query" && catalog.length) {
      const scoped = named("option", input, catalog, false);
      if (scoped.suggestions.length || scoped.value !== input || catalog.some(e => e.value === input)) return scoped;
    }
    if (kind === "query" || input.includes(" ") || spoken(key(input)) !== key(input)) {
      for (const source of ["place", "material", "company", "make"] as const) {
        const match = named(source, input, emptyCatalog, false);
        if (match.suggestions.length && kind === "query") return result(raw);
        if (!match.suggestions.length && match.value !== input) return match;
      }
    }
  }
  if (kind === "query" && !separateWords(input).split(" ").some(token => {
    const head = fold(token.replace(/[.,!?;:]+$/u, ""));
    return wordId(head) !== undefined || joinedWords.get(proseKey(head)) || omissions.get(proseKey(head)) != null || inflection(proseKey(head)) || phraseHeads.has(head) || phraseHeads.has(spoken(head)) || companyHead(head, catalog);
  })) return result(raw);
  const lines = raw.split("\n").map(line => {
    const normalized = line.replace(/ +\.([a-zəçşğıöü])/gu, ". $1").replace(/ +([,.!?])/gu, "$1")
      .replace(/(^|\s)([\p{L}]+[!?])(?=\p{Ll})/gu, "$1$2 ");
    return prose(normalized, catalog);
  });
  return result(lines.join("\n"));
}

/** Compute the editable prefix only. Do not consume the separator just typed
 * or move the caret into the remainder of a line during a mid-text edit. */
export function liveCorrection(kind: WritingKind, raw: string, caret: number, catalog: readonly SearchEntry[] = emptyCatalog, keep = "") {
  if (caret <= 0 || caret > raw.length || raw.length > 4000) return;
  if (caret < raw.length && (kind !== "text" || !/\s/u.test(raw[caret - 1]!))) return;
  const prefix = raw.slice(0, caret).trimEnd();
  if (!prefix) return;
  const next = advise(kind, prefix, catalog, keep);
  if (next.suggestions.length || next.value === prefix) return;
  // A pause in the middle of a catalogue name is not a request to finish it.
  if (prefix.length === caret && next.value.length > prefix.length && key(next.value).startsWith(key(prefix))) return;
  const value = next.value + raw.slice(prefix.length);
  return { value, caret: caret + value.length - raw.length };
}
