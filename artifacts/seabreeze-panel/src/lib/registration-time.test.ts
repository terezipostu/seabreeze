import { test } from "node:test";
import assert from "node:assert/strict";
import { registrationClock, registrationInstant, registrationTimeField } from "./registration-time";

const opened = new Date("2026-12-31T19:59:43Z");
const saving = new Date("2026-12-31T20:01:25.325Z");

test("unmodified registration uses the computer clock on save across Baku midnight", () => {
  assert.deepEqual(registrationClock(opened), { date: "2026-12-31", time: "23:59" });
  assert.deepEqual(registrationClock(saving), { date: "2027-01-01", time: "00:01" });
  assert.equal(registrationInstant(null, saving), saving.toISOString());
});

test("one or both edited fields survive a later submission and do not carry into the next trip", () => {
  const current = registrationClock(opened);
  assert.equal(registrationInstant({ ...current, date: "2026-12-14" }, saving), "2026-12-14T19:59:00.000Z");
  assert.equal(registrationInstant({ ...current, time: "00:00" }, saving), "2026-12-30T20:00:00.000Z");
  const edit = { date: "2024-02-29", time: "18:07" };
  assert.equal(registrationInstant(edit, saving), "2024-02-29T14:07:00.000Z");
  assert.equal(registrationInstant(null, saving), saving.toISOString());
});

test("an incomplete or invalid correction never silently falls back to now", () => {
  for (const date of ["", "2026-02-29", "2026-09-31", "2026-13-01", "2026-2-1"])
    assert.equal(registrationInstant({ date, time: "12:30" }, saving), null);
  for (const time of ["", "24:00", "18:60", "20", "12:01:02"])
    assert.equal(registrationInstant({ date: "2026-12-19", time }, saving), null);
});

test("the date goes to only the intended side of each trip", () => {
  for (const direction of ["in", "out", "internal"]) {
    assert.equal(registrationTimeField("scale", direction), "entryAt");
    for (const type of ["invoice", "scale_receipt", "machinery", "customs", "act"])
      assert.equal(registrationTimeField(type, direction), direction === "out" ? "exitAt" : "entryAt");
  }
  assert.equal(registrationTimeField("release_act", "out"), "exitAt");
  assert.equal(registrationTimeField("entry_decl", "in"), "entryAt");
});
