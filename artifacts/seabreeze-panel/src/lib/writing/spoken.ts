import type { SearchEntry } from "../registration-template-search";
import { latin } from "./features";

// Compare complete tokens, including all building numbers. The output
// always comes from the actual catalogue and never from the sound key.
const equivalents = new Map<string, string>();
const descriptors = new Set(["residence", "residential", "apartments", "district", "harbour", "business"]);
const typos = new Map<string, string | null>();
function propose(word: string, name: string) {
  const prior = typos.get(word);
  typos.set(word, prior === undefined || prior === name ? name : null);
}
for (const line of [
  "business biznes biznesse bizness busines", "district distrikt distric",
  "residence rezidens rezidans residens rezidence rezidense rezidenc",
  "residential rezidensial rezidensiyal", "apartments apartaments apartamentler",
  "miami mayami miyami maiami", "venetian venesian venesiyan", "line layn lain",
  "prime praym praim", "beach bic bich", "club klub", "white vayt vait",
  "garden qarden gardin", "halfmoon halfmun", "royale royal", "casino kazino kazina",
  "sky skay skai", "village villic villac", "city siti", "center sentr senter",
  "house haus", "dream drim", "liner layner", "light layt", "fitness fitnes",
  "villas villalar", "pool pul", "food fud", "court kort", "bay bey",
  "hotel otel", "harbour harbor harboru", "mall mol", "rixos riksos",
  "sacman sakman shakman shacman saxman saqman", "kamaz kamas",
  "hyundai hunday hundai hyunday", "caterpillar katerpilar katerpillar",
  "liebherr libher libherr", "mitsubishi mitsubisi",
]) {
  const tokens = line.split(" ");
  const name = tokens[0]!;
  for (const token of tokens) {
    if (token !== name || descriptors.has(name)) equivalents.set(token, name);
    // Precompute only one internal omission or neighbour swap in longer
    // descriptors. Never fuzzy-match a project head or a building number.
    if (!descriptors.has(name) || token.length < 7) continue;
    for (let i = 2; i < token.length - 1; i++) {
      const prefix = token.slice(0, i), rest = token.slice(i + 1);
      propose(prefix + rest, name);
      if (rest.length > 1) propose(prefix + rest[0]! + token[i]! + rest.slice(1), name);
    }
  }
}
for (const [token, name] of typos) if (name && !equivalents.has(token)) equivalents.set(token, name);

// Split joined words only at a known phonetic ending. Match the entire
// reconstructed name (including its number) against the directory.
const combined = new RegExp("^([a-z]{3,}?)(" + [...equivalents.keys()].filter(k => k.length >= 4).join("|") + ")$", "u");

export function spoken(search: string) {
  const value = search.replace(/([a-z])(\d+)$/u, "$1 $2").split(" ").map(word => {
    const direct = equivalents.get(word);
    if (direct) return latin(direct);
    const joined = combined.exec(word);
    if (!joined) return latin(word);
    const [, head, tail] = joined;
    return latin((equivalents.get(head!) ?? head) + " " + equivalents.get(tail!));
  }).join(" ");
  return value.replace(/\bdream liner\b/gu, "dreamliner");
}

const indexes = new WeakMap<readonly SearchEntry[], Map<string, string[]>>();
export function spokenMatches(key: string, rows: readonly SearchEntry[]) {
  let index = indexes.get(rows);
  if (!index) {
    index = new Map();
    for (const row of rows) {
      const k = spoken(row.search);
      const list = index.get(k);
      if (list) list.push(row.value);
      else index.set(k, [row.value]);
    }
    indexes.set(rows, index);
  }
  return index.get(key);
}

// Group whole words, keeping repeated words and leaving numbers and codes
// out of reordering. An unordered match can only be offered for review.
const reordered = new WeakMap<readonly SearchEntry[], Map<string, SearchEntry[]>>();
function wordKey(name: string) {
  if (!/^\p{L}+(?: \p{L}+){1,4}$/u.test(name)) return;
  return name.split(" ").sort().join(" ");
}
export function reorderedProjects(heard: string, rows: readonly SearchEntry[]) {
  const key = wordKey(heard);
  if (!key) return [];
  let index = reordered.get(rows);
  if (!index) {
    index = new Map();
    for (const row of rows) {
      const group = wordKey(spoken(row.search));
      if (!group) continue;
      const matches = index.get(group);
      if (matches) matches.push(row);
      else index.set(group, [row]);
    }
    reordered.set(rows, index);
  }
  return index.get(key)?.filter(row => spoken(row.search) !== heard).map(row => row.value) ?? [];
}
