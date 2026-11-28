import { test } from "node:test";
import assert from "node:assert/strict";
import { isLang } from "../i18n";
import { languageAtSignIn, languageOfOpenSession, PICK_VALID_MS, readUnsaved, writeUnsaved } from "./language-rules";

const base = { current: "az" as const, now: 1_000_000, picked: null, userId: 12, unsaved: null, account: "az" as const };
test("a fresh sign-in choice wins, but a stale or future choice does not", () => {
  for (const age of [0, PICK_VALID_MS]) {
    assert.deepEqual(languageAtSignIn({ ...base, picked: { lang: "ru", at: base.now - age } }), { show: "ru", save: true });
  }
  for (const age of [-1, PICK_VALID_MS + 1]) {
    assert.deepEqual(languageAtSignIn({ ...base, picked: { lang: "ru", at: base.now - age } }), { show: "az", save: false });
  }
});
test("an unconfirmed choice belongs only to its own account", () => {
  for (const decide of [languageAtSignIn, languageOfOpenSession]) {
    assert.deepEqual(decide({ ...base, unsaved: { userId: 12, lang: "ru" } }), { show: "ru", save: true });
    assert.deepEqual(decide({ ...base, unsaved: { userId: 13, lang: "ru" } }), { show: "az", save: false });
    assert.deepEqual(decide({ ...base, account: undefined, current: "ru" }), { show: "ru", save: false });
    assert.deepEqual(decide({ ...base, account: "ru", unsaved: { userId: 12, lang: "ru" } }), { show: "ru", save: false });
  }
  assert.deepEqual(languageAtSignIn({ ...base, picked: { lang: "az", at: base.now }, unsaved: { userId: 12, lang: "ru" } }), { show: "az", save: false });
});
test("browser encoding accepts only valid identities and the two supported languages", () => {
  assert.deepEqual(readUnsaved(writeUnsaved({ userId: 12, lang: "ru" }), isLang), { userId: 12, lang: "ru" });
  for (const raw of [null, undefined, "", "0:ru", "-1:ru", "1.5:ru", "12:en", "12:RU", "ru", "12:ru:az"]) {
    assert.equal(readUnsaved(raw, isLang), null, String(raw));
  }
});
