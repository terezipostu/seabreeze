/*
 * Every Azerbaijani text the server can answer the panel with has a Russian
 * wording — or stands on the list of what stays Azerbaijani, with the reason.
 *
 * The server words its answers in Azerbaijani and they are looked up in the
 * Russian catalogue by that very wording. So a text that is written or
 * reworded in the code and not in the catalogue is not an error anywhere: it
 * simply goes out Azerbaijani to somebody reading Russian. This test reads the
 * source of the server and finds such a text the day it is written.
 *
 * What counts as wording:
 *   - a text with an Azerbaijani letter (ə ı ö ü ş ç ğ, İ);
 *   - whatever is given to an error of the server (`new HttpError(…)` and its
 *     kin) or stands in an `error:` field, with or without such a letter.
 *   - a name in one of the tables of names (`…_LABELS`, `…_TITLES`), with or
 *     without such a letter: «Audit», «Akt», «ton».
 * What does not:
 *   - the summary of a journal row and the header of an Excel column (the
 *     journal and the exports stay Azerbaijani);
 *   - what is written to the server's own log;
 *   - the files that only make an Excel file, the first accounts, or a message
 *     of the bot. There only the errors the code throws are looked at, since
 *     the panel shows those — and the two lists of the first reset's screen.
 * A template is compared with its values replaced by {0}, {1} … — exactly as
 * the catalogue writes it.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { RU } from "./ru";
import { AZ_ONLY } from "./az-only";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const AZ_LETTER = /[əƏıİöÖüÜşŞçÇğĞ]/;

/** Files whose Azerbaijani wording never reaches the panel as JSON; only their errors are looked at. */
const NOT_FOR_THE_PANEL =
  /^(lib\/(excel|cargo-excel|seed|form-lists|bot-[a-z]+|initial-reset)\.ts|lib\/reports\/excel\.ts|lib\/hauling\/(excel|contractor-excel)\.ts|lib\/imports\/report\.ts|routes\/bot-webhook\.ts)$/;

/** In those files, the tables whose names the panel does show: what the first reset removes and what it keeps. */
const SHOWN_ALL_THE_SAME = new Set(["REMOVE_LABELS", "KEEP_LABELS"]);

const TABLE_OF_NAMES = /_(LABELS|TITLES)$/;
/** A unit of measure that is written the same in both languages. */
const SAME_IN_RUSSIAN = new Set(["m³", "m²"]);

/**
 * Wording the code puts together from parts, or writes inside a database
 * query: it is in the catalogue as the whole text and is not a text of the
 * source as such.
 */
const PUT_TOGETHER = [
  // lib/hauling/queries.ts — the row of trips without a time, named by the query itself
  "Saatı göstərilməyib",
  // lib/reports/scale.ts — «tərəzi çəkisindən» + the weight
  "tərəzi çəkisindən {0} kq",
  "sənəd üzrə çəkidən {0} kq",
  "tarixi Excel çəkisindən {0} kq",
  // routes/offline.ts, routes/records.ts — the opening words + the fields the form got wrong
  "Göndərilən məlumat düzgün deyil: {0}",
  "Forma məlumatları düzgün deyil: {0}",
  // lib/imports/sessions.ts — the sheet (its name, or its number when it has none) + what its mapping lacks
  "«{0}»: tarix sütunu seçilməyib",
  "{0}-ci vərəq: tarix sütunu seçilməyib",
  "«{0}»: əməliyyat növü sütunu və ya bütün vərəq üçün növ seçilməyib",
  "{0}-ci vərəq: əməliyyat növü sütunu və ya bütün vərəq üçün növ seçilməyib",
  "«{0}»: cəm sütunu seçilməyib",
  "{0}-ci vərəq: cəm sütunu seçilməyib",
  "«{0}»: dövr sütunu seçilməyib",
  "{0}-ci vərəq: dövr sütunu seçilməyib",
];

/** Values of an `error:` field that are marks for the code, not words for a person. */
const MARKS = new Set(["errors", "abandoned", "unknown"]);

const ERROR_CLASS = /^new (HttpError|HaulingError|ImportStop|WorkbookError|RowError|ContractError)$/;

type Found = {
  file: string;
  line: number;
  text: string;
  /** Given to an error of the server. */
  thrown: boolean;
  /** Thrown, or the `error` of an answer. */
  message: boolean;
  /** The table of names it stands in, if any. */
  table: string | null;
  context: string;
};

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      // the test helpers, and the catalogue itself
      if (path === join(SRC, "test") || path === join(SRC, "lib", "i18n")) continue;
      sourceFiles(path, out);
    } else if (path.endsWith(".ts") && !path.endsWith(".test.ts") && !path.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** What a text is used for: the nearest thing around it that is not mere wrapping. */
function contextOf(node: ts.Node): string {
  let p: ts.Node | undefined = node.parent;
  const passesThrough = (n: ts.Node): boolean =>
    ts.isParenthesizedExpression(n) ||
    ts.isConditionalExpression(n) ||
    ts.isAsExpression(n) ||
    ts.isNonNullExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    // `a ?? b`, `a || b`, and a text joined of parts with `+`
    (ts.isBinaryExpression(n) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.PlusToken].includes(n.operatorToken.kind));
  while (p && passesThrough(p)) p = p.parent;
  if (!p) return "top";
  if (ts.isNewExpression(p)) return `new ${p.expression.getText()}`;
  if (ts.isCallExpression(p)) return `call ${p.expression.getText()}`;
  if (ts.isPropertyAssignment(p)) return `prop ${p.name.getText()}`;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return "import";
  if (ts.isLiteralTypeNode(p)) return "type";
  if (ts.isTaggedTemplateExpression(p)) return `tag ${p.tag.getText()}`;
  return "other";
}

/** The table of names a text is a value of: `const ROLE_LABELS = { audit: "Audit" }`. */
function tableOf(node: ts.Node): string | null {
  if (!ts.isPropertyAssignment(node.parent)) return null;
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return TABLE_OF_NAMES.test(p.name.text) ? p.name.text : null;
    if (ts.isFunctionLike(p)) return null;
  }
  return null;
}

function literalsOf(path: string): Found[] {
  const file = relative(SRC, path).replace(/\\/g, "/");
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: Found[] = [];
  const visit = (node: ts.Node): void => {
    let text: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((span, i) => `{${i}}${span.literal.text}`).join("");
    if (text !== null) {
      const context = contextOf(node);
      const skipped =
        context === "import" ||
        context === "type" ||
        context.startsWith("tag sql") ||
        /^prop (header|summary)$/.test(context) ||
        /^call (logger|req\.log|log)\./.test(context);
      if (!skipped) {
        const thrown = ERROR_CLASS.test(context);
        const table = tableOf(node);
        // `error:` inside a table of names is the name of an outcome, not what a failed request says
        const message = thrown || (context === "prop error" && table === null);
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        found.push({ file, line, text, thrown, message, table, context });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const known = (text: string): boolean => text in RU || text in AZ_ONLY;

/** Whether a text of the source is wording the panel may be answered with. */
function forThePanel(x: Found): boolean {
  if (x.message && MARKS.has(x.text)) return false;
  if (NOT_FOR_THE_PANEL.test(x.file)) return x.thrown || (x.table !== null && SHOWN_ALL_THE_SAME.has(x.table));
  return x.message || x.table !== null || AZ_LETTER.test(x.text);
}

describe("the server's Azerbaijani wording and the Russian catalogue", () => {
  const all = sourceFiles(SRC).flatMap(literalsOf);
  const where = (x: Found): string => `${x.file}:${x.line} [${x.table ?? x.context}] ${JSON.stringify(x.text)}`;

  test("the source is really read: hundreds of texts, in dozens of files", () => {
    const worded = all.filter((x) => AZ_LETTER.test(x.text));
    assert.ok(worded.length > 800, `only ${worded.length} Azerbaijani texts found`);
    assert.ok(new Set(worded.map((x) => x.file)).size > 40);
    // a text everybody knows is found where it stands, and as a message
    const login = all.find((x) => x.text === "Giriş tələb olunur");
    assert.ok(login && login.message, "«Giriş tələb olunur» is found as a message");
    // a template is read with its values numbered
    assert.ok(all.some((x) => x.text === "Fayl çox böyükdür: {0} sətir (ən çox {1})" && x.thrown));
    // a name without an Azerbaijani letter is found by the table it stands in
    assert.ok(all.some((x) => x.text === "Rəhbər" && x.table === "ROLE_LABELS"));
    // the summary of a journal row is not looked at, however it is put together
    assert.ok(!all.some((x) => x.text.startsWith("Təkmilləşdirmə bildirişi yaradıldı")));
  });

  test("every text the panel may be answered with is in the catalogue or on the Azerbaijani-only list", () => {
    const missing = all.filter((x) => forThePanel(x) && !known(x.text) && !(x.table !== null && SAME_IN_RUSSIAN.has(x.text))).map(where);
    assert.deepEqual(missing, [], "add the Russian wording to lib/i18n/ru.ts (or the text and its reason to az-only.ts)");
  });

  test("the tables of names are among what is looked at: a dozen tables, a hundred names", () => {
    const names = all.filter((x) => x.table !== null && forThePanel(x));
    const tables = new Set(names.map((x) => `${x.file}:${x.table}`));
    assert.ok(tables.size >= 20, `tables: ${[...tables].join(", ")}`);
    assert.ok(names.length >= 200, `names: ${names.length}`);
    for (const table of SHOWN_ALL_THE_SAME) assert.ok(tables.has(`lib/initial-reset.ts:${table}`), table);
  });

  test("neither list holds wording the code no longer writes", () => {
    const written = new Set(all.map((x) => x.text));
    assert.deepEqual(
      PUT_TOGETHER.filter((key) => !(key in RU) || written.has(key)),
      [],
      "a text put together from parts is in the catalogue and is not a text of the source",
    );
    const expected = new Set([...written, ...PUT_TOGETHER]);
    assert.deepEqual(
      [...Object.keys(RU), ...Object.keys(AZ_ONLY)].filter((key) => !expected.has(key)),
      [],
      "a text that was reworded in the code leaves its old wording behind: remove it",
    );
  });

  test("a text is either translated or kept Azerbaijani, never both", () => {
    assert.deepEqual(
      Object.keys(AZ_ONLY).filter((key) => key in RU),
      [],
    );
  });
});
