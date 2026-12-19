import assert from "node:assert/strict";
import { test } from "node:test";
import { ignorePlateKey, registrationPlate } from "./registration-plate";

test("Backspace and space leave the plate alone, Delete and navigation still work", () => {
  for (const key of ["Backspace", " "]) assert.equal(ignorePlateKey(key), true);
  for (const key of ["Delete", "ArrowLeft", "ArrowRight", "Tab", "Enter", "5", "-"]) {
    assert.equal(ignorePlateKey(key), false);
  }
});

test("typing, pasting and picking a template preserve separators but never insert whitespace", () => {
  assert.equal(registrationPlate(" 10 - ab - 123 "), "10-AB-123");
  assert.equal(registrationPlate("10\tab\u00a0123\n"), "10AB123");
  assert.equal(registrationPlate("77-AB-001"), "77-AB-001");
  assert.equal(registrationPlate(""), "");
});
