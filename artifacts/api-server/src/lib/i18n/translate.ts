/**
 * The server's wording in the language of the request.
 *
 * Every text of the server is written in Azerbaijani where it is made, and it
 * stays Azerbaijani wherever it is kept: the journal, the history of a record,
 * the reasons an import stored, a printed receipt, an Excel file, a message of
 * the bot. Only on the way out to the panel is a text looked up in the Russian
 * catalogue (ru.ts) — by the Azerbaijani wording itself:
 *
 *   1. the whole text is an entry;
 *   2. the text is a template with its values put in («Yük №15»);
 *   3. the text is several sentences, each of them — or a few of them
 *      together — 1 or 2.
 *
 * A text the catalogue does not know goes out as it is; of several sentences
 * the unknown ones stay Azerbaijani and the rest are translated.
 */
import { RU } from "./ru";

export type Lang = "az" | "ru";
export const LANGS: readonly Lang[] = ["az", "ru"];

export function asLang(value: unknown): Lang | null {
  return value === "az" || value === "ru" ? value : null;
}

/** A longer text is not wording of the server. */
const MAX_LENGTH = 2000;
/** How deep a value inside a value is still looked up. */
const MAX_DEPTH = 4;
/** How many sentences one entry may hold together; the whole text is always tried as one as well. */
const MAX_GROUP = 6;
const CACHE_LIMIT = 5000;
const SENTENCE_BREAK = ". ";

const KEY_SLOT = /\{(\d+)\}/g;
const TARGET_SLOT = /\{([~*]?)(\d+)(?:\|([^{}]*))?\}/g;
/** «3-cü», «12-ci»: what stands before the suffix is always a number. */
const ORDINAL_SUFFIX = /^-(ci|cı|cu|cü)(?![\p{L}\p{N}])/u;
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Slot = {
  /** The number in the braces. */
  index: number;
  /** Written between quotes in the key: the value is taken as it is up to the closing quote. */
  quoted: boolean;
};

type Template = {
  key: string;
  target: string;
  pattern: RegExp;
  /** One per capture group, in order. */
  slots: Slot[];
  /** The longest piece of fixed text: a text without it cannot be this template. */
  anchor: string;
  /** How much fixed text there is: the more, the surer the match. */
  weight: number;
};

function compile(key: string, target: string): Template {
  const slots: Slot[] = [];
  let source = "^";
  let anchor = "";
  let weight = 0;
  let last = 0;
  const fixed = (text: string): void => {
    source += escapeRegExp(text);
    weight += text.length;
    if (text.length > anchor.length) anchor = text;
  };
  for (const m of key.matchAll(KEY_SLOT)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    fixed(key.slice(last, at));
    const index = Number(m[1]);
    const seen = slots.findIndex((s) => s.index === index);
    if (seen >= 0) source += `\\${seen + 1}`;
    else {
      const before = key[at - 1];
      const after = key[end];
      slots.push({ index, quoted: (before === "«" && after === "»") || (before === '"' && after === '"') });
      source += ORDINAL_SUFFIX.test(key.slice(end)) ? "(\\d+)" : "(.*?)";
    }
    last = end;
  }
  fixed(key.slice(last));
  return { key, target, pattern: new RegExp(`${source}$`, "su"), slots, anchor, weight };
}

/** The form of a Russian word that goes with a number: 1 строка, 2 строки, 5 строк. */
export function pluralForm(value: string, forms: readonly string[]): string {
  const many = forms[2] ?? forms[forms.length - 1] ?? "";
  const digits = value.replace(/[\s\u00a0\u202f]/g, "");
  if (!/^\d+$/.test(digits)) return many;
  const lastTwo = Number(digits.slice(-2));
  const last = lastTwo % 10;
  if (last === 1 && lastTwo !== 11) return forms[0] ?? many;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return forms[1] ?? many;
  return many;
}

/** A text worded anew. `full` — no part of it that the server wrote stayed as it was. */
type Hit = { text: string; full: boolean };
/** What one request for a text has already looked up: whole texts, and texts as one entry. */
type Memo = { texts: Map<string, Hit | null>; units: Map<string, Hit | null> };
const newMemo = (): Memo => ({ texts: new Map(), units: new Map() });

class Wording {
  private readonly names = new Map<string, string>();
  private readonly templates: Template[] = [];

  constructor(
    entries: Iterable<readonly [string, string]>,
    /** Where a value inside a template is looked up; this catalogue itself when not given. */
    private readonly inner?: Wording,
  ) {
    for (const [key, target] of entries) {
      if (/\{\d+\}/.test(key)) this.templates.push(compile(key, target));
      else this.names.set(key, target);
    }
    this.templates.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /** The text when the whole of it is an entry without values; a full stop at the end may differ. */
  name(text: string): string | null {
    const direct = this.names.get(text);
    if (direct !== undefined) return direct;
    if (text.endsWith(".")) {
      const bare = this.names.get(text.slice(0, -1));
      return bare === undefined ? null : `${bare}.`;
    }
    const stopped = this.names.get(`${text}.`);
    return stopped === undefined ? null : stopped.replace(/\.$/, "");
  }

  /** The text when the whole of it is one entry, with values or without. */
  unit(text: string, depth = 0, memo: Memo = newMemo()): Hit | null {
    const exact = this.name(text);
    if (exact !== null) return { text: exact, full: true };
    const seen = memo.units.get(text);
    if (seen !== undefined) return seen;
    const hit = this.fill(text, depth, memo);
    memo.units.set(text, hit);
    return hit;
  }

  /** Any text: one entry, or sentences that are entries. Null when nothing of it is known. */
  text(text: string, depth = 0, memo: Memo = newMemo()): Hit | null {
    if (!text || text.length > MAX_LENGTH || depth > MAX_DEPTH) return null;
    const seen = memo.texts.get(text);
    if (seen !== undefined) return seen;
    const hit = this.sentences(text, depth, memo);
    memo.texts.set(text, hit);
    return hit;
  }

  /**
   * The sentences of a text are grouped so that as little as possible stays
   * as it was. A group is one entry: a sentence, or several that one entry
   * holds together. Of two groupings that leave the same, the finer one wins —
   * a template must not swallow the sentence before it as its value.
   */
  private sentences(text: string, depth: number, memo: Memo): Hit | null {
    const exact = this.name(text);
    if (exact !== null) return { text: exact, full: true };
    const parts = text.split(SENTENCE_BREAK);
    const n = parts.length;
    if (n === 1) return this.unit(text, depth, memo);

    // Cost of a group: 0 when known, 1 a sentence when known in part, 2 for a sentence left as it is.
    type Cut = { cost: number; groups: number; from: number; hit: Hit | null };
    const best: Cut[] = [{ cost: 0, groups: 0, from: 0, hit: null }];
    for (let end = 1; end <= n; end++) {
      let pick: Cut | null = null;
      const consider = (from: number): void => {
        const size = end - from;
        const hit = this.unit(parts.slice(from, end).join(SENTENCE_BREAK), depth, memo);
        if (!hit && size > 1) return;
        const before = best[from]!;
        const cost = before.cost + (hit ? (hit.full ? 0 : size) : 2);
        const groups = before.groups + 1;
        if (!pick || cost < pick.cost || (cost === pick.cost && groups > pick.groups)) pick = { cost, groups, from, hit };
      };
      if (end === n && n > MAX_GROUP) consider(0);
      for (let from = Math.max(0, end - MAX_GROUP); from < end; from++) consider(from);
      best.push(pick!);
    }
    const whole = best[n]!;
    if (whole.cost >= 2 * n) return null;
    const pieces: string[] = [];
    for (let end = n; end > 0; ) {
      const cut = best[end]!;
      pieces.unshift(cut.hit?.text ?? parts[cut.from]!);
      end = cut.from;
    }
    return { text: pieces.join(SENTENCE_BREAK), full: whole.cost === 0 };
  }

  /** The text as a template with its values; a full stop at the end may differ from the entry's. */
  private fill(text: string, depth: number, memo: Memo): Hit | null {
    const tryOn = (candidate: string): Hit | null => {
      let partial: Hit | null = null;
      for (const t of this.templates) {
        if (!candidate.includes(t.anchor)) continue;
        const m = t.pattern.exec(candidate);
        if (!m) continue;
        const hit = this.render(t, m, depth, memo);
        if (hit.full) return hit;
        partial ??= hit;
      }
      return partial;
    };
    const direct = tryOn(text);
    if (direct?.full) return direct;
    const stopped = text.endsWith(".");
    const other = tryOn(stopped ? text.slice(0, -1) : `${text}.`);
    const restored = other && { text: stopped ? `${other.text}.` : other.text.replace(/\.$/, ""), full: other.full };
    if (restored?.full) return restored;
    return direct ?? restored;
  }

  private render(t: Template, m: RegExpExecArray, depth: number, own: Memo): Hit {
    const lookup = this.inner ?? this;
    // what another catalogue looked up is not this one's
    const memo = this.inner ? newMemo() : own;
    let full = true;
    /** A value that runs over a quote or over a sentence took in more than it stands for. */
    const asData = (value: string, quoted: boolean): string => {
      if (quoted ? /[«»"]/.test(value) : value.includes(SENTENCE_BREAK)) full = false;
      return value;
    };
    const text = t.target.replace(TARGET_SLOT, (_all, mode: string, number: string, forms: string | undefined) => {
      const at = t.slots.findIndex((s) => s.index === Number(number));
      const value = (at < 0 ? undefined : m[at + 1]) ?? "";
      const quoted = at >= 0 && t.slots[at]!.quoted;
      if (forms !== undefined) return pluralForm(value, forms.split("|"));
      if (mode === "~") {
        const hit = lookup.text(value, depth + 1, memo);
        if (!hit) return asData(value, quoted);
        if (!hit.full) full = false;
        return hit.text;
      }
      if (mode === "*") {
        const hit = lookup.list(value, depth + 1, memo);
        if (!hit.full) full = false;
        return hit.text;
      }
      return asData(value, quoted);
    });
    return { text, full };
  }

  /** A list of wording: «a; b; c» or «a, b, c», each item looked up on its own. */
  private list(value: string, depth: number, memo: Memo): Hit {
    let best: { text: string; known: number; total: number } | null = null;
    for (const separator of ["; ", ", ", null]) {
      if (separator !== null && !value.includes(separator)) continue;
      const items = separator === null ? [value] : value.split(separator);
      const hits = items.map((item) => this.item(item, depth, memo));
      const text = hits.map((hit, i) => hit?.text ?? items[i]!).join(separator ?? "");
      if (hits.every((hit) => hit?.full)) return { text, full: true };
      const known = hits.filter(Boolean).length;
      if (!best || known * best.total > best.known * items.length) best = { text, known, total: items.length };
    }
    return best && best.known > 0 ? { text: best.text, full: false } : { text: value, full: !value.includes(SENTENCE_BREAK) };
  }

  /** One item of a list. «name — what is said of it» is looked up side by side. */
  private item(item: string, depth: number, memo: Memo): Hit | null {
    const exact = this.name(item);
    if (exact !== null) return { text: exact, full: true };
    const dash = item.indexOf(" — ");
    if (dash >= 0) {
      const sides = [item.slice(0, dash), item.slice(dash + 3)];
      const hits = sides.map((side) => this.text(side, depth, memo));
      if (hits.some(Boolean))
        return {
          text: hits.map((hit, i) => hit?.text ?? sides[i]!).join(" — "),
          full: hits.every((hit, i) => (hit ? hit.full : !sides[i]!.includes(SENTENCE_BREAK))),
        };
    }
    return this.text(item, depth, memo);
  }
}

const CATALOGUE = new Wording(Object.entries(RU));
const cache = new Map<string, string>();

/** Any wording of the server: a name, a message with its values, several sentences. */
export function translate(text: string, lang: Lang): string {
  if (lang === "az" || !text) return text;
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  const worded = CATALOGUE.text(text)?.text ?? text;
  if (text.length <= MAX_LENGTH) {
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(text, worded);
  }
  return worded;
}

/** A name the server gives — a role, a type, a status, a column: translated only when the whole text is that name. */
export function translateName(text: string, lang: Lang): string {
  return lang === "az" || !text ? text : (CATALOGUE.name(text) ?? text);
}

function subset(keys: readonly string[]): Wording {
  return new Wording(
    [...new Set(keys)].map((key) => {
      const target = RU[key];
      if (target === undefined) throw new Error(`No Russian wording for «${key}»`);
      return [key, target] as const;
    }),
    CATALOGUE,
  );
}

/**
 * For a field that mostly carries what a person or a source wrote and only now
 * and then a word of the server («Göstərilməyib» among company names): the text
 * is translated when the whole of it is one of the given entries, and left
 * alone otherwise.
 */
export function vocabulary(keys: readonly string[]): (text: string, lang: Lang) => string {
  const words = subset(keys);
  return (text, lang) => {
    if (lang === "az" || !text || text.length > MAX_LENGTH) return text;
    const hit = words.unit(text);
    return hit?.full ? hit.text : text;
  };
}

/** The same for a text that only starts with a word of the server: «Noyabr 2026 (01.11 – 15.11)». */
export function leadingWord(keys: readonly string[]): (text: string, lang: Lang) => string {
  const words = subset(keys);
  return (text, lang) => {
    if (lang === "az" || !text) return text;
    const space = text.indexOf(" ");
    const first = space < 0 ? text : text.slice(0, space);
    const worded = words.name(first);
    return worded === null ? text : worded + text.slice(first.length);
  };
}
