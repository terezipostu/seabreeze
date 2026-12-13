import { useSyncExternalStore } from "react";
import type { AzKey } from "./az";

export type TKey = AzKey;

/**
 * Interface languages. Azerbaijani is the default; a key a translation lacks
 * falls back to its Azerbaijani text, so a screen never shows a bare key name.
 * Only the panel's own words follow the language — whatever was entered
 * (names, plates, notes) is shown as it was written.
 */
export type Lang = "az" | "ru";
export const LANGS: readonly Lang[] = ["az", "ru"];
export const DEFAULT_LANG: Lang = "az";

export function isLang(value: unknown): value is Lang {
  return value === "az" || value === "ru";
}

const dicts: Partial<Record<Lang, Record<string, string>>> = {};

async function load(lang: Lang) {
  if (!dicts[lang]) dicts[lang] = lang === "ru" ? (await import("./ru")).ru : (await import("./az")).az;
}

export async function prepareLanguage() {
  try {
    await load(current);
  } catch {
    current = DEFAULT_LANG;
    await load(current);
  }
  reflect();
}

/** The browser remembers the language, so the sign-in page opens in it before anybody is signed in. */
const STORAGE_KEY = "sb.lang";

function readStored(): Lang {
  if (typeof window === "undefined") return DEFAULT_LANG;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isLang(stored) ? stored : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

let current: Lang = readStored();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

/**
 * Which of the three Russian forms a number takes: 1 день, 2 дня, 5 дней.
 * A number with a fraction takes the second one (1,5 дня).
 */
function russianForm(n: number): 0 | 1 | 2 {
  if (!Number.isFinite(n)) return 2;
  if (!Number.isInteger(n)) return 1;
  const lastTwo = Math.abs(n) % 100;
  const last = lastTwo % 10;
  if (lastTwo > 10 && lastTwo < 20) return 2;
  if (last === 1) return 0;
  if (last >= 2 && last <= 4) return 1;
  return 2;
}

/** A value may arrive already formatted («1 234», «1,5»). */
function asNumber(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (value === undefined) return NaN;
  return Number(value.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
}

/** `{n|день|дня|дней}` — the word that agrees with the number passed as `n`. */
const COUNT_FORM = /\{(\w+)\|([^{}|]*)\|([^{}|]*)\|([^{}|]*)\}/g;

export function fill(text: string, vars: Record<string, string | number> | undefined): string {
  let s = text;
  if (s.includes("|")) {
    // A count form whose number was not passed takes the form of «many», never the raw braces.
    s = s.replace(COUNT_FORM, (_whole, name: string, one: string, few: string, many: string) => {
      const value = vars?.[name];
      return [one, few, many][value === undefined ? 2 : russianForm(asNumber(value))]!;
    });
  }
  if (!vars) return s;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export function t(key: TKey, vars?: Record<string, string | number>): string {
  return fill(dicts[current]?.[key] ?? dicts.az?.[key] ?? key, vars);
}

/** Lookup for dynamic keys (enum labels) with fallback to the raw key. */
export function tk(prefix: string, key: string | null | undefined): string {
  if (!key) return "—";
  const full = `${prefix}.${key}`;
  return dicts[current]?.[full] ?? dicts.az?.[full] ?? key;
}

/** True when the current language has its own text for a dynamic key. */
export function hasKey(prefix: string, key: string | null | undefined): boolean {
  return !!key && `${prefix}.${key}` in (dicts[current] ?? {});
}

/** The page itself says which language it is in: the `lang` attribute and the tab title. */
function reflect() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = current;
  document.title = `${t("app.company")} · ${t("app.name")}`;
}

/**
 * Changes the language of the whole panel at once. The screens are drawn anew
 * by whoever follows `useLang()` (the application root re-creates the tree,
 * so no text of the previous language is left on screen).
 */
let generation = 0;
export function cancelPendingLanguage() { generation++; }

export async function setLang(lang: Lang): Promise<boolean> {
  const request = ++generation;
  try { if (!dicts[lang]) await load(lang); }
  catch { return false; } // Keep the visible language when offline.
  if (generation !== request) return false;
  if (lang === current) return true;
  current = lang;
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage unavailable — the choice lasts until the page is closed */
  }
  reflect();
  for (const listener of listeners) listener();
  return true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}
