import type { Unit } from "@workspace/db";
import { FIELD_MAX } from "./field-limits";
import { parseUnit } from "./imports/parse";
import { UNIT_LABELS } from "./meta";

export type CargoGoods = {
  name: string; quantity: number | null; unit: Unit | null; unitText: string | null;
};
type Result = { parts: CargoGoods[]; note?: string } | { review: string } | null;
export const goodsKey = (name: string) => name.normalize("NFC").toLocaleLowerCase("az").trim().replace(/\s+/g, " ");

// No bare numbers. Sizes, grades, fractions, item codes and model suffixes
// are part of a product name. Only a measured amount on a boundary qualifies.
const unitPattern = /(?:kub\s*metr|kvadrat\s+metr|kub\.?m|kv\.?m|kv\s+m|kv\/m|k\/m|kub|m[²³23]|ədəd|eded|əd|ed|шт|pcs|palet|pallet|paddon|poddon|k[iİ]s[əe]|sack|metr|mtr|mt|l[iİ]tr|ltr|lt|dəst|dest|set|rulon|roll|paçka|packa|pack|kq|kg|кг|ton|tn|qutu|bağlama|baglama|cüt|cut|b[iİ]don|vedrə|vedre|balon|boçka|torba|konteyner|t|т|m|l)/.source;
const amount = "(\\d+(?:[.,]\\d+)?)\\s*(" + unitPattern + ")\\.?(?![\\p{L}\\d²³])";
const trailing = new RegExp("(?:\\s+|\\s*[-–—:=]\\s*|\\s*\\(\\s*)" + amount + "\\s*\\)?$", "iu");
const leading = new RegExp("^" + amount + "(?:\\s+|\\s*[-–—:]\\s*)", "iu");
const inside = new RegExp("(?:^|\\s|[:=(])" + amount, "iu");
const adjacent = new RegExp("(\\S\\s+" + amount + ")\\s+(?=\\p{L}[^,;|+\\n]*?\\s+" + amount + ")", "giu");

function extract(text: string): CargoGoods | string {
  const end = trailing.exec(text);
  const start = leading.exec(text);
  const found = end ?? start;
  if (!found) {
    if (inside.test(text)) return "embedded_measure";
    return { name: text, quantity: null, unit: null, unitText: null };
  }
  const name = (end ? text.slice(0, end.index) : text.slice(found[0].length)).trim();
  if (!name || !/\p{L}/u.test(name) || inside.test(name) || /[\d\s][xх×*]\s*$/iu.test(name)
    || /[-–—+:=,/]$/.test(name) || /\d\s*[-–—]\s*\d/.test(found[0]) || (end && /\d$/.test(name) && /^[-–—]/.test(found[0]))) return "uncertain_measure";
  const number = found[1]!;
  if (/^\d{1,3}[.,]\d{3}$/.test(number) && !number.startsWith("0") ||
      (end && /(?:^|\s)\d{1,3}$/.test(name) && /^\d{3}$/.test(number))) return "number_format";
  const quantity = Number(number.replace(",", "."));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9) return "number_range";
  const unitText = found[2]!;
  return { name, quantity, unitText, unit: parseUnit(unitText) };
}
function unitKey(g: CargoGoods) {
  return g.unit || (g.unitText && (parseUnit(g.unitText) || goodsKey(g.unitText))) || null;
}
function total(g: CargoGoods) {
  return [g.quantity, g.unitText || (g.unit && UNIT_LABELS[g.unit])].filter(v => v != null).join(" ");
}

/** A null result is an ordinary line. A review result never edits the source.
 * Even the original combined quantity must not be attributed to one item. */
export function splitCargoGoods(source: CargoGoods, known: (name: string) => boolean): Result {
  const raw = source.name.trim();
  if (!raw) return null;
  if (/^(?:konteyner|kran|avtokran|qüllə kran[ıi]?)\s+\d+(?:[.,]\d+)?\s*(?:m|metr|t|ton)$/iu.test(raw)) return null;
  if (raw.length > 1000) return { review: "oversize" };
  const normalized = raw.replace(adjacent, "$1;");
  const words = normalized.split(/\s+(?:və|ve)\s+|\s+\/\s+|[;|+\n•]|(?<!\d),|,(?!\d)/iu).map(s => s.trim());
  if (words.some(s => !s)) return { review: "separator" };
  if (words.length > 30) return { review: "too_many" };
  const parts: CargoGoods[] = [];
  for (const word of words) {
    const p = extract(word);
    if (typeof p === "string") return { review: p };
    if (p.name.length > FIELD_MAX.name || !/\p{L}/u.test(p.name) || /\([^)]*$|^[^(]*\)/u.test(p.name)) {
      return words.length > 1 || p.quantity !== null ? { review: "specification" } : null;
    }
    parts.push(p);
  }
  const measured = parts.filter(p => p.quantity !== null);
  if (parts.length === 1 && !measured.length) return null;
  const sourceUnit = unitKey(source);
  if (source.unit && source.unitText && parseUnit(source.unitText) !== source.unit) return { review: "source_unit" };
  if (measured.some(p => (parts.length > 1 || source.quantity === null) &&
      (p.unit === "m" || p.unit === "l" || p.unit === "kg") &&
      /(?:^|\s)(?:boru|profil|şlanq|kabel|balon|bidon|qab|vedrə|çəllək|bak|kisə|boya|çəki|rulon|çən|kanistr|qutu|su)(?:$|\s)/iu.test(p.name))) {
    return { review: "size_or_amount" };
  }
  if (parts.length === 1) {
    const p = parts[0]!;
    if ((source.quantity !== null && source.quantity !== p.quantity) || (sourceUnit && sourceUnit !== unitKey(p))) {
      return { review: "source_conflict" };
    }
    p.unitText = source.unitText || p.unitText;
    return { parts };
  }

  const first = parts[0]!;
  const sharedExample = parts.length === 2 && goodsKey(first.name) === "taxta" && goodsKey(parts[1]!.name) === "reyka";
  // Soft separators can be part of a product's specification. Require
  // separate catalog evidence if not confirmed by amounts on every item.
  if (measured.length < parts.length && !sharedExample && !parts.every(p => known(p.name)) &&
      !(/^[^,;+|\n•]+(?:[;|\n•][^,;+|\n•]+)+$/.test(normalized) && parts.every(p => /^\p{L}[\p{L}\s-]*$/u.test(p.name)))) {
    return { review: "unconfirmed_list" };
  }
  const final = parts[parts.length - 1]!;
  if (measured.length === 1 && final.quantity !== null) {
    if ((source.quantity !== null && source.quantity !== final.quantity) || (sourceUnit && sourceUnit !== unitKey(final))) {
      return { review: "shared_conflict" };
    }
    const group = total(final);
    final.quantity = null; final.unitText = null; final.unit = null;
    return { parts, note: "Ümumi miqdar (" + parts.map(p => p.name).join(", ") + ") — " + group };
  }
  if (source.quantity !== null || sourceUnit) {
    if (measured.some(p => sourceUnit && unitKey(p) !== sourceUnit)) return { review: "mixed_units" };
    if (measured.length === parts.length && source.quantity !== null) {
      if (new Set(measured.map(unitKey)).size !== 1 ||
          Math.abs(measured.reduce((sum, p) => sum + p.quantity!, 0) - source.quantity) > 1e-8) return { review: "sum_conflict" };
    } else if (measured.length && measured.length !== parts.length) {
      return { review: "partial_total" };
    } else if (!measured.length) {
      return { parts, note: (source.quantity === null ? "Ümumi vahid" : "Ümumi miqdar") +
        " (" + parts.map(p => p.name).join(", ") + ") — " + total(source) };
    }
  }
  return { parts };
}
