import { CONSTRUCTION_PROJECTS } from "./construction";

// Names explicitly known to describe the same site. Keep the list numbers
// stable even though tickets for Halfmoon Casino belong to Royale Casino.
export const SCALE_PROJECT_ALIASES = [
  ["Royale Casino", "Halfmoon Casino", "Halfmoon Kazino", "Kazino", "Casino", "Royal Casino", "Royal Kazino",
    "Royale Kazino", "Halfmun Kazino", "RoyaleCasino", "RoyalCasino"],
  ["CaspiMayr", "Caspi Mayer", "Caspian Mayer", "Caspi Mayr", "Caspian Mayr", "CaspiMayer", "CaspianMayer"],
  ["Business District", "Busines District", "Biznes Distrikt", "Biznes District", "Business Distrikt"],
  ["Monte-Carlo", "Monte Carlo"],
  ["Dreamliner", "Dream Liner"],
] as const;

// The bare Miami Residence is also a contractor project. Keep the ownership
// qualifier when an operator selects the construction site.
export const SCALE_CONSTRUCTION_NAMES = CONSTRUCTION_PROJECTS.map(name =>
  name === "Miami Residence" ? "Miami Residence (SeaBreeze Construction)" : name);

// Mirror this key in construction-dashboard.ts. In particular, preserve
// every number, separator and qualifier on names shared by multiple sites.
function key(name: string) {
  return name.trim().replace(/\s+/gu, " ").toLocaleLowerCase("az")
    .replaceAll("ı", "i").replaceAll("ə", "e").replace(/[–—]/gu, "-")
    .normalize("NFD").replace(/\p{M}/gu, "");
}

function buildIndex() {
  const exact = new Map<string, number>();
  const candidates = new Map<string, number | null>();
  const names = SCALE_CONSTRUCTION_NAMES.map((name, index) => ({ name, id: index + 1 }));
  for (const { name, id } of names) exact.set(key(name), id);
  for (const [official, ...aliases] of SCALE_PROJECT_ALIASES) {
    const id = exact.get(key(official))!;
    for (const alias of aliases) exact.set(key(alias), id);
  }
  const propose = (label: string, id: number) => {
    const previous = candidates.get(label);
    candidates.set(label, previous === undefined || previous === id ? id : null);
  };
  // Accept a distinctive first word or a longer unfinished name. Compare
  // against the complete list, including the numbered and qualified sites.
  const labels = [...exact.keys()];
  for (const { name } of names) {
    const label = key(name);
    const id = exact.get(label)!;
    if (!/^[a-z]+(?: [a-z]+)*$/u.test(label) || label.length < 7) continue;
    const first = label.split(" ")[0]!;
    for (let n = Math.max(6, first.length); n < label.length; n++) {
      const partial = label.slice(0, n);
      if (partial.endsWith(" ") || labels.some(other => other.startsWith(partial) && exact.get(other) !== id)) continue;
      propose(partial, id);
    }
    // A missing letter or adjacent swap, but never a missing number,
    // missing word or competing interpretation. No approximate SQL joins.
    for (let i = 0; i < label.length; i++) {
      const here = label[i]!;
      if (here === " ") continue;
      const left = label.slice(0, i), right = label.slice(i + 1);
      if (!((!left || left.endsWith(" ")) && (!right || right.startsWith(" ")))) propose(left + right, id);
      if (right && right[0] !== " " && right[0] !== here) propose(left + right[0] + here + right.slice(1), id);
    }
  }
  // Known short forms not implied by a prefix of the official spelling.
  propose("royal", exact.get("royale casino")!);
  propose("caspi", exact.get("caspimayr")!);
  for (const [label, id] of candidates) if (id && !exact.has(label)) exact.set(label, id);
  return exact;
}

// One key always maps to at most one list number, even if several rules
// recognized it. The API uses this same map to group unmodified old tickets.
export const constructionNumbers: ReadonlyMap<string, number> = buildIndex();

export function scaleProjectName(input: string) {
  const id = constructionNumbers.get(key(input));
  return id ? SCALE_CONSTRUCTION_NAMES[id - 1]! : input;
}
