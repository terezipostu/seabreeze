import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { filterOptions } from "./filter-options";

const all = h("option", { value: "" }, "Hamısı");

test("filter defaults to all and preserves numeric, disabled and multi-part option labels", () => {
  const state = filterOptions([
    all, null, false, h("span", {}, "ignored"),
    [h("option", { value: 0, disabled: true }, "Məntəqə ", 0), h("option", {}, "Yol")],
  ], []);
  assert.deepEqual(state.options.map(o => [o.value, o.text, o.disabled]),
    [["", "Hamısı", false], ["0", "Məntəqə 0", true], ["Yol", "Yol", false]]);
  assert.equal(state.selected, 0);
  assert.equal(state.summary, "Hamısı");
  assert.equal(state.longest, "Məntəqə 0");
  assert.deepEqual([...state.checked], [""]);
});

test("filter refresh retains missing selections and uses list order for the summary", () => {
  const selected = Object.freeze(["Laçın", "Şuşa", "Bakı"]);
  const items = [all, h("option", {}, "Bakı"), h("option", {}, "Şuşa")];
  const first = filterOptions(items, selected);
  assert.equal(first.selected, 1);
  assert.equal(first.current?.value, "Bakı");
  assert.equal(first.summary, "Bakı, Şuşa, Laçın");
  assert.equal(first.options.at(-1)?.text, "Laçın");
  const refresh = filterOptions([h("option", { value: "Laçın" }, "Laçın şəhəri"), ...items], selected);
  assert.equal(refresh.summary, "Laçın şəhəri, Bakı, Şuşa");
  assert.equal(refresh.options.length, 4);
  assert.equal(refresh.longest, "Laçın şəhəri");
  assert.equal(filterOptions([], []).selected, -1);
});

test("large filters keep the selected label as width hint on a length tie", () => {
  const items = Array.from({ length: 5000 }, (_, i) => h("option", { value: i }, "X" + String(i).padStart(4, "0")));
  const state = filterOptions(items, ["4999"]);
  assert.equal(state.options.length, 5000);
  assert.equal(state.selected, 4999);
  assert.equal(state.longest, "X4999");
  assert.equal(state.summary, "X4999");
});
