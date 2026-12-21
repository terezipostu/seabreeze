import assert from "node:assert/strict";
import { test } from "node:test";
import { matchLabel, menuMatches } from "./menu-search";

test("AZ and RU case-aware highlighting", () => {
  assert.deepEqual(matchLabel("İstifadəçilər", "ist", "az"), ["", "İst", "ifadəçilər"]);
  assert.deepEqual(matchLabel("Mərkəzi Anbar", " anbar ", "az"), ["Mərkəzi ", "Anbar", ""]);
  assert.deepEqual(matchLabel("Отчёты", "ОТЧ", "ru"), ["", "Отч", "ёты"]);
  assert.equal(matchLabel("Anbar", "  ", "az"), null);
  assert.equal(matchLabel("Anbar", "Tərəzi", "az"), null);
});
test("only supplied visible menu items, bounded results, literal search", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ href: "/" + i, label: "Hesabat " + i }));
  assert.equal(menuMatches(items, "hesabat", "az").length, 8);
  assert.deepEqual(menuMatches(items, "istifadəçilər", "az"), []);
  assert.deepEqual(menuMatches(items, ".*", "az"), []);
});

test("keyboard spelling keeps the original Azerbaijani and Russian labels", () => {
  assert.deepEqual(matchLabel("Müraciətlər", "muraciet", "az"), ["", "Müraciət", "lər"]);
  assert.deepEqual(matchLabel("İstifadəçilər", "ISTIFADECI", "az"), ["", "İstifadəçi", "lər"]);
  assert.deepEqual(matchLabel("Ərazidəki maşınlar", "masin", "az"), ["Ərazidəki ", "maşın", "lar"]);
  assert.deepEqual(matchLabel("Gündəlik icmal", "Gu\u0308n", "az"), ["", "Gün", "dəlik icmal"]);
  assert.deepEqual(matchLabel("Отчёты", "отчеты", "ru"), ["", "Отчёты", ""]);
});

test("exact and prefix matches remain reachable even after eight partial matches", () => {
  const labels = [...Array.from({ length: 9 }, (_, i) => i + " hesabat"), "Hesabatlar", "Hesabat"];
  const items = labels.map((label, i) => ({ label, href: "/" + i }));
  assert.deepEqual(menuMatches(items, "hesabat", "az").map(m => m.href),
    ["/10", "/9", "/0", "/1", "/2", "/3", "/4", "/5"]);
  assert.deepEqual(menuMatches(items, " ", "az"), []);
});

test("menu ranking matches a full stable search across mixed labels without leaking old permissions", () => {
  const labels = ["Gündəlik hesabat", "HESABAT", "Hesabatlar", "Hesabat", "Sənədlər", "Мои отчёты", "Отчёт"];
  const items = Array.from({ length: 210 }, (_, i) => ({ href: "/" + i, label: labels[i % labels.length]! }));
  for (const [locale, query] of [["az", " hesabat "], ["ru", "отчет"], ["az", "Gu\u0308n"], ["az", "sened"]] as const) {
    const rank = (s: string[]) => s[0] ? 2 : s[2] ? 1 : 0;
    const expected = items.flatMap(item => {
      const parts = matchLabel(item.label, query, locale);
      return parts ? [{ ...item, parts }] : [];
    }).sort((a, b) => rank(a.parts) - rank(b.parts)).slice(0, 8);
    assert.deepEqual(menuMatches(items, query, locale), expected);
    assert.deepEqual(menuMatches([], query, locale), []);
  }
});
