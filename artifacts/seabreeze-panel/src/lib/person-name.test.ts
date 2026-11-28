import { test } from "node:test";
import assert from "node:assert/strict";
import { capitaliseTyped } from "./person-name";

/** Types `text` at the end of the field one key at a time, the way an operator does. */
function typeAtEnd(text: string, start = ""): string {
  let value = start;
  for (const ch of text) {
    const next = value + ch;
    value = capitaliseTyped(value, next, next.length);
  }
  return value;
}

test("the example of the specification: «Əli ismayılov» → «Əli İsmayılov»", () => {
  assert.equal(typeAtEnd("Əli ismayılov"), "Əli İsmayılov");
});

test("i becomes İ and ı becomes I — the dotted and the dotless letter never swap", () => {
  assert.equal(typeAtEnd("ilqar ibrahimov"), "İlqar İbrahimov");
  assert.equal(typeAtEnd("ışıq ılğım"), "Işıq Ilğım");
  assert.equal(capitaliseTyped("Əli ", "Əli i", 5), "Əli İ");
  assert.equal(capitaliseTyped("Əli ", "Əli ı", 5), "Əli I");
  assert.equal(capitaliseTyped("", "i", 1), "İ");
  assert.equal(capitaliseTyped("", "ı", 1), "I");
});

test("the other letters of the Azerbaijani alphabet", () => {
  assert.equal(typeAtEnd("əli şahin çingiz ğ ö ü"), "Əli Şahin Çingiz Ğ Ö Ü");
  assert.equal(typeAtEnd("rauf həsənov"), "Rauf Həsənov");
});

test("letters inside a word stay as typed", () => {
  assert.equal(typeAtEnd("əLİ iSMAYILOV"), "ƏLİ İSMAYILOV");
  assert.equal(typeAtEnd("mcDonald"), "McDonald");
  assert.equal(typeAtEnd("Kamran İsmayılov"), "Kamran İsmayılov");
});

test("a word starts only at the beginning and after a space", () => {
  assert.equal(typeAtEnd("əli-həsən"), "Əli-həsən");
  assert.equal(typeAtEnd("o'brayen"), "O'brayen");
  assert.equal(typeAtEnd("2-ci sürücü"), "2-ci Sürücü");
  assert.equal(typeAtEnd("a  b"), "A  B");
});

test("the text keeps its length, so the cursor does not move", () => {
  const cases: [string, string, number][] = [
    ["", "i", 1],
    ["Əli ", "Əli i", 5],
    ["Əli smayılov", "Əli ismayılov", 5],
    ["", "ß", 1],
    ["x ", "x ß", 3],
    ["", "  əli   ismayılov  ", 19],
  ];
  for (const [prev, next, caret] of cases) assert.equal(capitaliseTyped(prev, next, caret).length, next.length, next);
  assert.equal(capitaliseTyped("", "ß", 1), "ß");
});

test("typing in the middle of the text changes only the typed letter", () => {
  // «i» typed before «smayılov»
  assert.equal(capitaliseTyped("Əli smayılov", "Əli ismayılov", 5), "Əli İsmayılov");
  // a letter typed inside a word
  assert.equal(capitaliseTyped("Əli İsmaylov", "Əli İsmayılov", 10), "Əli İsmayılov");
  // a space typed in front of an existing word does not rewrite that word
  assert.equal(capitaliseTyped("əliismayılov", "əli ismayılov", 4), "əli ismayılov");
});

test("text that was already in the field is never rewritten", () => {
  // a name from the vehicle card, written in lower case; the operator adds a word
  assert.equal(typeAtEnd(" oğlu", "rauf həsənov"), "rauf həsənov Oğlu");
  // … or types in front of it
  assert.equal(capitaliseTyped("rauf həsənov", "a rauf həsənov", 2), "A rauf həsənov");
  // deleting changes nothing
  assert.equal(capitaliseTyped("rauf həsənov", "rauf həsəno", 11), "rauf həsəno");
  assert.equal(capitaliseTyped("rauf həsənov", "raufhəsənov", 4), "raufhəsənov");
  assert.equal(capitaliseTyped("rauf həsənov", "", 0), "");
  // an unchanged text stays unchanged
  assert.equal(capitaliseTyped("rauf həsənov", "rauf həsənov", 12), "rauf həsənov");
});

test("the cursor tells which of two equal letters is the new one", () => {
  // "a a" + «a» typed right after the space
  assert.equal(capitaliseTyped("a a", "a aa", 3), "a Aa");
  // "a a" + «a» typed at the very end
  assert.equal(capitaliseTyped("a a", "a aa", 4), "a aa");
});

test("a pasted name: every word of the pasted text", () => {
  assert.equal(capitaliseTyped("", "əli ismayılov", 13), "Əli İsmayılov");
  assert.equal(capitaliseTyped("Rauf ", "Rauf əli ismayılov", 18), "Rauf Əli İsmayılov");
  // a selection replaced by pasted text
  assert.equal(capitaliseTyped("Rauf XXX Həsənov", "Rauf ilqar oğlu Həsənov", 15), "Rauf İlqar Oğlu Həsənov");
});

test("without a cursor position the changed part is found by comparing the texts", () => {
  assert.equal(capitaliseTyped("Əli ", "Əli i"), "Əli İ");
  assert.equal(capitaliseTyped("Əli smayılov", "Əli ismayılov"), "Əli İsmayılov");
  assert.equal(capitaliseTyped("rauf həsənov", "rauf həsənov oğlu"), "rauf həsənov Oğlu");
  // a cursor position that does not fit the texts is ignored
  assert.equal(capitaliseTyped("Əli ", "Əli i", 99), "Əli İ");
  assert.equal(capitaliseTyped("Əli smayılov", "Əli ismayılov", 2), "Əli İsmayılov");
});
