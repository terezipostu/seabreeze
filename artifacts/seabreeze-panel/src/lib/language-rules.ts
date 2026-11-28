/**
 * Which language the panel takes when it meets a session, and whether the
 * account has to be told. Kept apart from the browser so that the rules can
 * be checked on their own.
 *
 * The language belongs to the account: it is saved on it and comes back with
 * the session on any computer. The browser remembers the last language only
 * so that the sign-in page opens in it before anybody is signed in.
 */
import type { Lang } from "../i18n";

/** A choice made here that the server has not confirmed yet (made without connection). */
export type Unsaved = { userId: number; lang: Lang };

/** A choice made on the sign-in page, and when. */
export type Picked = { lang: Lang; at: number };

export type Decision = {
  /** The language the panel is shown in from now on. */
  show: Lang;
  /** True when the account on the server still says something else and has to be told. */
  save: boolean;
};

/**
 * How long a choice made on the sign-in page stays the choice of whoever
 * signs in next. The post computers are shared: a language picked by someone
 * who then walked away must not become the next person's.
 */
export const PICK_VALID_MS = 5 * 60_000;

function own(userId: number, unsaved: Unsaved | null): Lang | null {
  return unsaved && unsaved.userId === userId ? unsaved.lang : null;
}

/**
 * Somebody has just signed in on this page. What they picked on the sign-in
 * page a moment ago wins and becomes the account's language; then a choice of
 * theirs that never reached the server; then the account's own language. An
 * answer without a language (a session kept by an earlier version) leaves the
 * panel as it is.
 */
export function languageAtSignIn(a: { current: Lang; now: number; picked: Picked | null; userId: number; unsaved: Unsaved | null; account: Lang | undefined }): Decision {
  const fresh = a.picked && a.now - a.picked.at >= 0 && a.now - a.picked.at <= PICK_VALID_MS ? a.picked.lang : null;
  const chosen = fresh ?? own(a.userId, a.unsaved);
  if (chosen) return { show: chosen, save: chosen !== a.account };
  return { show: a.account ?? a.current, save: false };
}

/**
 * The page meets a session that is already open: one kept on this computer,
 * the server's first answer of this page, or an account another tab signed
 * in. A choice of this user that never reached the server stays; otherwise
 * the account's language is taken. What was picked on the sign-in page is not
 * looked at — nobody signed in here.
 */
export function languageOfOpenSession(a: { current: Lang; userId: number; unsaved: Unsaved | null; account: Lang | undefined }): Decision {
  const chosen = own(a.userId, a.unsaved);
  if (chosen) return { show: chosen, save: chosen !== a.account };
  return { show: a.account ?? a.current, save: false };
}

/** `"12:ru"` ⇄ `{ userId: 12, lang: "ru" }` — how the unconfirmed choice is written in the browser. */
export function writeUnsaved(u: Unsaved): string {
  return `${u.userId}:${u.lang}`;
}

export function readUnsaved(raw: string | null | undefined, isLang: (v: unknown) => v is Lang): Unsaved | null {
  if (!raw) return null;
  const at = raw.indexOf(":");
  if (at <= 0) return null;
  const userId = Number(raw.slice(0, at));
  const lang = raw.slice(at + 1);
  return Number.isInteger(userId) && userId > 0 && isLang(lang) ? { userId, lang } : null;
}
