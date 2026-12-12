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
