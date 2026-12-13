/**
 * The interface language of whoever is at the panel.
 *
 * It is the account's: chosen once, saved on the server and returned with the
 * session on any computer. The browser only remembers the last language so
 * that the sign-in page opens in it. The rules are in `language-rules`; here
 * they meet the browser, the session and the server.
 *
 * The screens are drawn anew by the application root (it follows `useLang()`),
 * and everything the server words — names of roles and types, report titles,
 * reasons — is asked for again in the new language.
 */
import { getGetMeQueryKey, setLanguage, type AuthSession } from "@workspace/api-client-react";
import { getLang, isLang, setLang, cancelPendingLanguage, type Lang } from "@/i18n";
import { queryClient } from "@/lib/query-client";
import { languageAtSignIn, languageOfOpenSession, readUnsaved, writeUnsaved, type Decision, type Picked, type Unsaved } from "@/lib/language-rules";

const ME = getGetMeQueryKey();
const UNSAVED_KEY = "sb.lang.unsaved";

/** An answer older than this was kept on this computer; a newer one came from the server while this page was open. */
const PAGE_OPENED_AT = Date.now();

/** Who the panel shows as signed in, as far as the language is concerned. */
let account: number | null = null;
/** True once the language of `account` was taken from an answer of the server (not from a kept one), or chosen here. */
let settled = false;
/** Chosen on the sign-in page while nobody was signed in. Never written down: a reload forgets it. */
let picked: Picked | null = null;
let sending = false;

function unsaved(): Unsaved | null {
  try {
    return readUnsaved(window.localStorage.getItem(UNSAVED_KEY), isLang);
  } catch {
    return null;
  }
}

function keepUnsaved(u: Unsaved | null): void {
  try {
    if (u) window.localStorage.setItem(UNSAVED_KEY, writeUnsaved(u));
    else window.localStorage.removeItem(UNSAVED_KEY);
  } catch {
    /* storage unavailable — the choice lasts for this page and is sent while it is open */
  }
}

/** A session kept by a version that knew one language has no `language` at all. */
function accountLanguage(session: AuthSession): Lang | undefined {
  const value: unknown = (session.user as { language?: unknown }).language;
  return isLang(value) ? value : undefined;
}

/** The session in memory (and the copy kept on this computer) says the language the panel is shown in. */
function remember(userId: number, lang: Lang): void {
  const state = queryClient.getQueryState<AuthSession>(ME);
  if (!state?.data || state.data.user.id !== userId || accountLanguage(state.data) === lang) return;
  // The answer keeps its age: it is the same answer, and its age tells a kept one from a fresh one.
  queryClient.setQueryData<AuthSession>(ME, { ...state.data, user: { ...state.data.user, language: lang } }, { updatedAt: state.dataUpdatedAt });
}

/**
 * Tells the server the language of the signed-in account. What could not be
 * sent stays written in the browser and goes out when the connection is back
 * or the panel is opened next. One request at a time, the latest choice last.
 */
async function send(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (;;) {
      const u = unsaved();
      if (!u || u.userId !== account) return;
      try {
        await setLanguage({ language: u.lang });
      } catch {
        return;
      }
      const now = unsaved();
      if (!now || (now.userId === u.userId && now.lang === u.lang)) {
        keepUnsaved(null);
        // An answer that was on its way while the language was being saved may say the previous one.
        if (account === u.userId) void queryClient.invalidateQueries({ queryKey: ME });
        return;
      }
      // A newer choice was made while this one was on its way: it goes next.
    }
  } finally {
    sending = false;
  }
}

/** Everything the server worded in the previous language is asked for again. The session itself is not: it was just set. */
function askAgain(): void {
  void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== ME[0] });
}

function apply(decision: Decision, userId: number): void {
  const changed = decision.show !== getLang();
  void setLang(decision.show).then(applied => {
    if (!applied || account !== userId) return;
    keepUnsaved(decision.save ? { userId, lang: decision.show } : null);
    remember(userId, decision.show);
    if (changed) askAgain();
    if (decision.save) void send();
  });
}

/**
 * Somebody has just signed in on this page. Returns the session as the panel
 * keeps it: with the language it is shown in.
 */
export function languageSignedIn(session: AuthSession): AuthSession {
  const userId = session.user.id;
  const decision = languageAtSignIn({ current: getLang(), now: Date.now(), picked, userId, unsaved: unsaved(), account: accountLanguage(session) });
  picked = null;
  account = userId;
  settled = true;
  apply(decision, userId);
  return { ...session, user: { ...session.user, language: decision.show } };
}

/**
 * The session the panel shows, and when its answer came. Called before the
 * screen is painted. The language is taken from a session twice at most: when
 * the page first meets the account, and from the server's first answer of
 * this page when the first one was only a kept copy. An ordinary repeat of
 * the request never changes the language of a screen somebody is working on.
 */
export function languageOfSession(session: AuthSession, answeredAt: number): void {
  const userId = session.user.id;
  const fromServer = answeredAt >= PAGE_OPENED_AT;
  if (account === userId && (settled || !fromServer)) return;
  account = userId;
  settled = fromServer;
  picked = null;
  apply(languageOfOpenSession({ current: getLang(), userId, unsaved: unsaved(), account: accountLanguage(session) }), userId);
}

/** Nobody is signed in any more. The sign-in page stays in the language the panel was in. */
export function languageSignedOut(): void {
  cancelPendingLanguage();
  account = null;
  settled = false;
}

/** The connection is back, or the panel was opened: a choice that never reached the server goes out now. */
export function sendUnsavedLanguage(): void {
  void send();
}

/**
 * The language picker. The screen changes at once. Signed in — the choice is
 * saved on the account; on the sign-in page — it is kept for whoever signs in
 * within the next minutes and becomes their account's language.
 */
export function chooseLanguage(lang: Lang): void {
  if (lang === getLang()) { cancelPendingLanguage(); return; }
  if (account === null) {
    picked = { lang, at: Date.now() };
    void setLang(lang);
    return;
  }
  // A choice made here is final for this page: no answer that was on its way undoes it.
  settled = true;
  apply({ show: lang, save: true }, account);
}
