/** WhatsApp refuses a whole list message when a row title is over 24 characters or the list button over 20: the person then gets no answer at all. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_KIND_CHOICES, CENTRAL_KIND_CHOICES, botGreeting, parseKindChoice, BOT_REQUEST_TYPE_NAMES } from "./bot-messages";

test("every greeting list fits WhatsApp's limits, for ordinary and central staff", () => {
  for (const central of [false, true]) {
    const { list } = botGreeting("Ad", "Soyad", central);
    assert.ok(list && list.button.length <= 20, "list button is at most 20 characters");
    for (const row of list.rows) assert.ok(row.title.length <= 24, `row «${row.title}» is at most 24 characters`);
  }
  for (const row of [...BOT_KIND_CHOICES, ...CENTRAL_KIND_CHOICES]) assert.ok(row.title.length <= 24);
});

test("central staff can tap or type the leadership act by its short or its full name", () => {
  assert.equal(parseKindChoice("leadership_act", true), "leadership_act");
  assert.equal(parseKindChoice("Rəhbərlik buraxılış aktı", true), "leadership_act");
  assert.equal(parseKindChoice(BOT_REQUEST_TYPE_NAMES.leadership_act, true), "leadership_act");
  assert.equal(parseKindChoice(BOT_REQUEST_TYPE_NAMES.leadership_act, false), null);
});
