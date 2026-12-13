import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtD, fmtDT, fmtTime, fromLocalInput, toLocalInput } from "./baku-time";

test("tables and the date picker agree at midnight and across year boundaries", () => {
  const instant = "2026-12-31T20:04:29.123Z";
  assert.equal(fmtDT(instant), "01.01.2027 00:04");
  assert.equal(fmtD("2026-12-31T19:59:59Z"), "31.12.2026");
  assert.equal(fmtTime(instant), "00:04");
  assert.equal(toLocalInput(new Date(instant)), "2027-01-01T00:04");
  assert.equal(fromLocalInput(toLocalInput(instant)), "2026-12-31T20:04:00.000Z");
});

test("Baku dates keep leap days, explicit offsets and empty values", () => {
  assert.equal(fmtD("2024-02-29"), "29.02.2024");
  assert.equal(fmtDT("2024-02-29T10:32:00+04:00"), "29.02.2024 10:32");
  assert.equal(fmtDT("2026-03-08T00:30Z"), "08.03.2026 04:30");
  for (const format of [fmtD, fmtDT, fmtTime]) {
    assert.equal(format(null), "—");
    assert.equal(format("bad date"), "bad date");
  }
  assert.equal(toLocalInput(new Date(NaN)), "");
  assert.equal(fromLocalInput(""), null);
});
