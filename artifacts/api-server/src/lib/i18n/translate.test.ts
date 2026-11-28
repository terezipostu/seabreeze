import { test } from "node:test";
import assert from "node:assert/strict";
import { RU } from "./ru";
import { asLang, LANGS, leadingWord, pluralForm, translate, translateName, vocabulary } from "./translate";
import { localize } from "./response";

const slots = (s: string) => [...new Set([...s.matchAll(/\{[~*]?(\d+)(?:\|[^{}]*)?\}/g)].map((m) => m[1]))].sort();
const forbidden = /tərəzi postu|весовой пост|\bADS\b|\bАДС\b|1[CС]/iu;

test("server catalogue: complete placeholders, three count forms, no empty or forbidden wording", () => {
  for (const [key, text] of Object.entries(RU)) {
    assert.ok(text.trim(), key);
    assert.deepEqual(slots(text), slots(key), key);
    for (const m of text.matchAll(/\{\d+\|([^{}]+)\}/g)) assert.equal(m[1]!.split("|").length, 3, key);
    assert.ok(!forbidden.test(text), key);
    assert.ok(!/[əƏıİöÖüÜşŞçÇğĞ]/u.test(text.replace(/«[^»]*»/g, "")), key);
    // «шт.» is an abbreviation, not a sentence-ending full stop.
    if (key !== "ədəd") assert.equal(text.endsWith("."), key.endsWith("."), key);
    if (slots(key).length) assert.ok(key.replace(/\{\d+\}/g, "").replace(/[^\p{L}]/gu, "").length >= 2, key);
  }
});

test("only AZ and RU are supported; Azerbaijani wording passes through unchanged", () => {
  assert.deepEqual(LANGS, ["az", "ru"]);
  for (const value of ["en", "RU", "", null, undefined, 1]) assert.equal(asLang(value), null);
  for (const key of Object.keys(RU)) assert.equal(translate(key, "az"), key);
});

test("whole names, sentences, punctuation, nested values and count forms", () => {
  assert.equal(translate("Giriş tələb olunur", "ru"), "Требуется вход");
  assert.equal(translate("Fayl çox böyükdür: 21 sətir (ən çox 20000)", "ru"), "Файл слишком большой: 21 строка (не более 20000)");
  assert.equal(translateName("Qeyd №5", "ru"), "Qeyd №5");
  assert.equal(translate("Yeni şirkətin öz qeydi", "ru"), "Yeni şirkətin öz qeydi");
  const unknown = "Yeni şirkətin öz qeydi";
  assert.equal(translate(`Giriş tələb olunur. ${unknown}. Giriş tələb olunur`, "ru"), `Требуется вход. ${unknown}. Требуется вход`);
  assert.equal(translate("Giriş tələb olunur.", "ru"), "Требуется вход.");
  assert.equal(translate("x".repeat(2001), "ru"), "x".repeat(2001));
  const forms = ["строка", "строки", "строк"];
  for (const [number, expected] of [["1", "строка"], ["2", "строки"], ["11", "строк"], ["21", "строка"], ["114", "строк"], ["1 002", "строки"], ["abc", "строк"]]) {
    assert.equal(pluralForm(number!, forms), expected);
  }
});

test("a restricted vocabulary never translates entered names or a named source sheet", () => {
  const missing = vocabulary(["Göstərilməyib"]);
  assert.equal(missing("Göstərilməyib", "ru"), "Не указано");
  for (const text of ["Qeyd", "Göstərilməyib şirkəti", "Bakı"]) assert.equal(missing(text, "ru"), text);
  const month = leadingWord(["Noyabr"]);
  assert.equal(month("Noyabr 2026", "ru"), "Ноябрь 2026");
  assert.equal(month("Bakı Noyabr", "ru"), "Bakı Noyabr");
  const sheet = vocabulary(["{0}-ci vərəq"]);
  assert.equal(sheet("2-ci vərəq", "ru"), "Лист 2");
  assert.equal(sheet("Tarix-ci vərəq", "ru"), "Tarix-ci vərəq");
});

test("response boundary: only declared fields change; original data and journal stay untouched", () => {
  const entered = { label: "Qeyd", name: "Giriş", note: "Giriş tələb olunur" };
  const body = { fieldLabel: "Qeyd", entered };
  const result = localize(body, "ru", "POST /correction-requests", 200) as typeof body;
  assert.equal(result.fieldLabel, "Примечание");
  assert.equal(result.entered, entered);
  assert.equal(body.fieldLabel, "Qeyd");
  assert.equal(localize(body, "az", "POST /correction-requests", 200), body);
  assert.equal(localize(body, "ru", "GET /activity", 200), body);
  assert.equal(localize(body, "ru", null, 200), body);
  const failure = { error: "Giriş tələb olunur", fieldLabel: "Qeyd", entered };
  assert.deepEqual(localize(failure, "ru", "POST /correction-requests", 400), { ...failure, error: "Требуется вход" });
});

test("report headings and time buckets translate, entered company names do not", () => {
  const scale = {
    columns: [{ key: "records", label: "Qeyd" }, { key: "documentKg", label: "Sənəd üzrə çəki (kq)" }],
    rows: [{ cells: { bucket: "Noyabr 2026", name: "Qeyd", unit: "kq" } }],
  };
  assert.deepEqual(localize(scale, "ru", "GET /reports/scale", 200), {
    columns: [{ key: "records", label: "Записи" }, { key: "documentKg", label: "Вес по документам (кг)" }],
    rows: [{ cells: { bucket: "Ноябрь 2026", name: "Qeyd", unit: "кг" } }],
  });
  const haul = { kind: "weekday", rows: [{ label: "Bazar ertəsi" }] };
  assert.deepEqual(localize(haul, "ru", "GET /hauling/reports/detail", 200), { kind: "weekday", rows: [{ label: "Понедельник" }] });
  const named = { ...haul, kind: "project" };
  assert.equal(localize(named, "ru", "GET /hauling/reports/detail", 200), named);
  const sheets = { sources: [{ sheetName: "2-ci vərəq" }, { sheetName: "Noyabr" }] };
  assert.deepEqual(localize(sheets, "ru", "GET /hauling/receipts/:id", 200), { sources: [{ sheetName: "Лист 2" }, { sheetName: "Noyabr" }] });
});
