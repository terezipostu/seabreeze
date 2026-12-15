import type { SearchEntry } from "../registration-template-search";
import { latin } from "./features";

// Compare complete tokens, including all building numbers. The output
// always comes from the actual catalogue and never from the sound key.
const equivalents = new Map<string, string>();
for (const line of [
  "business biznes biznesse bizness busines", "district distrikt distric",
  "residence rezidens rezidans residens rezidence rezidense rezidenc",
  "residential rezidensial rezidensiyal", "apartments apartaments apartamentler",
  "prime praym praim", "beach bic bich", "club klub", "white vayt vait",
  "garden qarden gardin", "royale royal", "casino kazino kazina",
  "sky skay skai", "village villic villac", "city siti", "center sentr senter",
  "house haus", "dream drim", "liner layner", "light layt", "fitness fitnes",
  "villas villalar", "pool pul", "food fud", "court kort", "bay bey",
  "hotel otel", "harbour harbor harboru", "mall mol", "rixos riksos",
  "sacman sakman shakman shacman", "kamaz kamas",
]) {
  const [name, ...other] = line.split(" ");
  for (const token of other) equivalents.set(token, name!);
}

export function spoken(search: string) {
  const value = search.split(" ").map(word => latin(equivalents.get(word) ?? word)).join(" ");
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
