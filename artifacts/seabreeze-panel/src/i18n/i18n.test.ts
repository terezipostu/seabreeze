import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { az } from "./az";
import { ru } from "./ru";
import { part1 } from "./ru/part1";
import { part2 } from "./ru/part2";
import { part3 } from "./ru/part3";
import { part4 } from "./ru/part4";
import { part5 } from "./ru/part5";
import { DEFAULT_LANG, LANGS, setLang, t, tk } from ".";
import { tAz, tkAz } from "./printed";

const vars = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?:\|[^{}]*)?\}/g)].map((m) => m[1]))].sort();
test("AZ and RU have the same complete keys without duplicates, empty text or forbidden names", () => {
  const keys = [part1, part2, part3, part4, part5].flatMap(Object.keys);
  assert.equal(keys.length, new Set(keys).size);
  assert.deepEqual(Object.keys(ru).sort(), Object.keys(az).sort());
  for (const key of Object.keys(az) as (keyof typeof az)[]) {
    const text = ru[key];
    assert.ok(text.trim(), key);
    // These labels stand beside their count; AZ needs no agreement, RU does.
    const expectedVars = key === "daily.open.onSite" || key === "daily.open.pending" ? ["n"] : vars(az[key]);
    assert.deepEqual(vars(text), expectedVars, key);
    for (const m of text.matchAll(/\{(\w+)\|([^{}]+)\}/g)) assert.equal(m[2]!.split("|").length, 3, key);
    assert.ok(!/[{}]/.test(text.replace(/\{\w+(?:\|[^{}]*)?\}/g, "")), key);
    // The language's own name is intentionally written in its own alphabet.
    if (key !== "lang.name.az") assert.ok(!/[əƏıİöÖüÜşŞçÇğĞ]/.test(text.replace(/«[^»]*»/g, "")), key);
    for (const s of [text, az[key]]) assert.ok(!/tərəzi postu|весовой пост|\bADS\b|\bАДС\b|1[CС]/iu.test(s), key);
  }
});
test("a language change loads the requested dictionary and keeps printed documents in Azerbaijani", async () => {
  assert.equal(DEFAULT_LANG, "az");
  assert.deepEqual(LANGS, ["az", "ru"]);
  try {
    await setLang("ru");
    assert.equal(t("month.11"), "Ноябрь");
    assert.equal(tAz("month.11"), "Noyabr");
    assert.equal(tk("month", "11"), "Ноябрь");
    assert.equal(tkAz("month", "11"), "Noyabr");
    for (const [n, expected] of [[1, "1 день"], [2, "2 дня"], [5, "5 дней"], [11, "11 дней"], [21, "21 день"], [1.5, "1.5 дня"]] as const) {
      assert.equal(t("tr.c.days", { n }), expected);
    }
    await setLang("az");
    assert.equal(t("month.11"), "Noyabr");
  } finally {
    await setLang("az");
  }
});

test("no translated text is captured at module load before a user picks the language", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const failures: string[] = [];
  let checked = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "i18n") walk(path); continue; }
      if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path)) continue;
      checked++;
      const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node, inFunction: boolean): void => {
        const inside = inFunction || ts.isFunctionLike(node);
        if (!inside && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["t", "tk", "tAz", "tkAz"].includes(node.expression.text)) {
          failures.push(`${relative(root, path)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
        }
        ts.forEachChild(node, (child) => visit(child, inside));
      };
      visit(source, false);
    }
  };
  walk(root);
  assert.ok(checked > 80);
  assert.deepEqual(failures, [], "build translated arrays inside the component or a function");
});
