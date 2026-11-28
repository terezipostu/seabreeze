import { test } from "node:test";
import assert from "node:assert/strict";
import { placeDropdown, LIST_MAX_HEIGHT } from "./dropdown-placement";

// Android (360×800) and iPhone (390×844) screens, with and without the keyboard.
const screen = (w: number, h: number) => ({ top: 0, bottom: h, left: 0, right: w });
const field = (top: number, left = 16, width = 328) => ({ top, bottom: top + 42, left, width });

test("room below: opens downward at full height under the input", () => {
  const p = placeDropdown(field(200), screen(360, 800));
  assert.equal(p.up, false);
  assert.equal(p.top, 200 + 42 + 4);
  assert.equal(p.maxHeight, LIST_MAX_HEIGHT);
});

test("keyboard up (only 330 px visible), input low on the screen: opens upward and stays on the screen", () => {
  const visible = screen(390, 330);
  const input = field(250);
  const p = placeDropdown(input, visible);
  assert.equal(p.up, true);
  assert.equal(p.top, 250 - 4); // translated up by its own height by the page
  assert.ok(p.top - p.maxHeight >= visible.top + 8, "the top edge is on the screen");
});

test("little room on both sides: the larger side is used and the list is shortened to fit it", () => {
  const visible = screen(360, 300);
  const p = placeDropdown(field(120), visible); // below 300-162-12 = 126, above 120-12 = 108
  assert.equal(p.up, false);
  assert.ok(p.top + p.maxHeight <= visible.bottom - 8 + 1);
  const q = placeDropdown(field(150), visible); // below 96, above 138
  assert.equal(q.up, true);
  assert.ok(q.top - q.maxHeight >= 8);
});

test("a short list (two people) needs little room and stays below", () => {
  const p = placeDropdown(field(500), screen(360, 640), 80); // below: 640-542-12 = 86 ≥ 80
  assert.equal(p.up, false);
});

test("never wider than the screen and never outside its sides", () => {
  const wide = placeDropdown({ top: 100, bottom: 142, left: -20, width: 500 }, screen(360, 800));
  assert.ok(wide.left >= 8 && wide.left + wide.width <= 360 - 8);
  const shifted = placeDropdown({ top: 100, bottom: 142, left: 300, width: 328 }, screen(360, 800));
  assert.ok(shifted.left + shifted.width <= 360 - 8);
});

test("a zoomed or scrolled visual viewport is respected", () => {
  const p = placeDropdown(field(600), { top: 400, bottom: 700, left: 0, right: 360 });
  assert.equal(p.up, true);
  assert.ok(p.top - p.maxHeight >= 400 + 8);
});
