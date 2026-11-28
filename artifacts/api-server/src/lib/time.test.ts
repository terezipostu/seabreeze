import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { addDays, bakuDateString, bakuDayEnd, bakuDayStart, bakuHour, formatBakuDateTime, isValidDateString, parseBakuDateTime, shiftWindow } from "./time";

describe("Baku (UTC+4) day boundaries", () => {
  test("a Baku calendar day starts at 20:00 UTC of the previous day", () => {
    assert.equal(bakuDayStart("2026-03-10").toISOString(), "2026-03-09T20:00:00.000Z");
    assert.equal(bakuDayEnd("2026-03-10").toISOString(), "2026-03-10T20:00:00.000Z");
  });

  test("instants on either side of Baku midnight fall on different days", () => {
    assert.equal(bakuDateString(new Date("2026-03-10T19:59:59Z")), "2026-03-10");
    assert.equal(bakuDateString(new Date("2026-03-10T20:00:00Z")), "2026-03-11");
    assert.equal(bakuDateString(new Date("2026-03-10T23:59:00+04:00")), "2026-03-10");
    assert.equal(bakuDateString(new Date("2026-03-11T00:00:00+04:00")), "2026-03-11");
  });

  test("the local hour is the Baku hour, not the UTC one", () => {
    assert.equal(bakuHour(new Date("2026-03-10T19:59:00Z")), 23);
    assert.equal(bakuHour(new Date("2026-03-10T20:00:00Z")), 0);
  });

  test("addDays walks calendar days across month ends", () => {
    assert.equal(addDays("2026-03-09", 2), "2026-03-11");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  });

  test("isValidDateString only accepts YYYY-MM-DD", () => {
    assert.equal(isValidDateString("2026-03-10"), true);
    assert.equal(isValidDateString("10.03.2026"), false);
    assert.equal(isValidDateString("2026-13-40"), false);
    assert.equal(isValidDateString(undefined), false);
  });

  test("formatting and parsing round-trip in Baku time", () => {
    assert.equal(formatBakuDateTime(new Date("2026-03-10T19:59:00Z")), "10.03.2026 23:59");
    assert.equal(parseBakuDateTime("10.03.2026 23:59")?.toISOString(), "2026-03-10T19:59:00.000Z");
    assert.equal(parseBakuDateTime("2026-03-11 00:00")?.toISOString(), "2026-03-10T20:00:00.000Z");
    assert.equal(parseBakuDateTime("2026-03-11T00:00:00+04:00")?.toISOString(), "2026-03-10T20:00:00.000Z");
  });

  test("shift windows: 08–20 day, 20–08 night (Baku)", () => {
    const day = shiftWindow(new Date("2026-03-10T08:00:00+04:00"));
    assert.equal(day.start.toISOString(), "2026-03-10T04:00:00.000Z");
    assert.equal(day.end.toISOString(), "2026-03-10T16:00:00.000Z");
    const night = shiftWindow(new Date("2026-03-10T23:30:00+04:00"));
    assert.equal(night.start.toISOString(), "2026-03-10T16:00:00.000Z");
    assert.equal(night.end.toISOString(), "2026-03-11T04:00:00.000Z");
    const early = shiftWindow(new Date("2026-03-11T02:00:00+04:00"));
    assert.equal(early.start.toISOString(), "2026-03-10T16:00:00.000Z");
    assert.equal(early.end.toISOString(), "2026-03-11T04:00:00.000Z");
  });
});
