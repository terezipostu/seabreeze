/*
 * The notice strip and the «Bildirişlər» form, with times worked out by hand.
 *
 * Works are planned for the night of 21 November 2026, 00:30 – 02:00 Baku
 * time. Baku is UTC+04:00 the whole year, so that is 20 November 20:30 – 22:00
 * UTC.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { bakuInputFromMs, bakuInputToIso, MAX_TIMER_MS, readNoticeForm, serverNowMs, stripViewAt, timerDelayMs, type NoticeForm, type StripNotice } from "./notice";

const START = "2026-11-20T20:30:00.000Z"; // 21.11.2026 00:30 in Baku
const END = "2026-11-20T22:00:00.000Z"; // 21.11.2026 02:00 in Baku
const at = (iso: string) => Date.parse(iso);

describe("Baku wall time of a date-and-time field", () => {
  test("00:30 in Baku is 20:30 of the previous day in UTC", () => {
    assert.equal(bakuInputToIso("2026-11-21T00:30"), START);
    assert.equal(bakuInputToIso("2026-11-21T02:00"), END);
  });

  test("midday stays on the same day: 12:00 Baku = 08:00 UTC", () => {
    assert.equal(bakuInputToIso("2026-06-15T12:00"), "2026-06-15T08:00:00.000Z");
  });

  test("seconds added by the field are left out", () => {
    assert.equal(bakuInputToIso("2026-11-21T00:30:45"), START);
  });

  test("an empty field, a date without a time and a date that does not exist give nothing", () => {
    assert.equal(bakuInputToIso(""), null);
    assert.equal(bakuInputToIso("2026-11-21"), null);
    assert.equal(bakuInputToIso("2026-02-31T10:00"), null);
    assert.equal(bakuInputToIso("2026-11-21T25:00"), null);
  });

  test("an instant is shown back as the Baku wall time it was typed in", () => {
    assert.equal(bakuInputFromMs(at(START)), "2026-11-21T00:30");
    assert.equal(bakuInputFromMs(at("2026-12-31T20:05:59.000Z")), "2027-01-01T00:05");
  });
});

describe("what the strip shows", () => {
  const announced: StripNotice = { phase: "announced", startsAt: START, endsAt: END };

  test("before the works: the announcement, next change at their start", () => {
    assert.deepEqual(stripViewAt(announced, at("2026-11-20T20:29:59.999Z")), { phase: "announced", startsAt: START, nextChangeMs: at(START) });
  });

  test("the start instant already belongs to the works", () => {
    assert.deepEqual(stripViewAt(announced, at(START)), { phase: "active", startsAt: START, nextChangeMs: at(END) });
  });

  test("the last millisecond of the works still shows the apology; the end instant shows nothing", () => {
    assert.equal(stripViewAt(announced, at("2026-11-20T21:59:59.999Z"))?.phase, "active");
    assert.equal(stripViewAt(announced, at(END)), null);
    assert.equal(stripViewAt(announced, at("2026-11-21T09:00:00.000Z")), null);
  });

  test("a stage does not go back: «active» from the server stays although the clock here is 2 s behind the start", () => {
    const active: StripNotice = { phase: "active", startsAt: START, endsAt: END };
    assert.equal(stripViewAt(active, at("2026-11-20T20:29:58.000Z"))?.phase, "active");
  });

  test("no notice, or times that cannot be read, show nothing", () => {
    assert.equal(stripViewAt(null, at(START)), null);
    assert.equal(stripViewAt(undefined, at(START)), null);
    assert.equal(stripViewAt({ phase: "announced", startsAt: "", endsAt: END }, at(START)), null);
  });
});

describe("the clock between two answers of the server", () => {
  test("a computer whose clock is 10 minutes fast still changes stage on time", () => {
    // The server answered at 20:29:30; this computer believed it was 20:39:30 then. 45 s later here …
    const received = at("2026-11-20T20:39:30.000Z");
    const now = serverNowMs("2026-11-20T20:29:30.000Z", received, received + 45_000);
    // … it is 20:30:15 on the server: the works have begun 15 s ago.
    assert.equal(now, at("2026-11-20T20:30:15.000Z"));
    assert.equal(stripViewAt({ phase: "announced", startsAt: START, endsAt: END }, now)?.phase, "active");
  });

  test("the timer fires just after the boundary and never waits longer than an hour", () => {
    // 12,5 s before the start: 12 500 ms + 300 ms of slack.
    assert.equal(timerDelayMs(at(START), at(START) - 12_500), 12_800);
    // The boundary has passed already: only the slack.
    assert.equal(timerDelayMs(at(START), at(START) + 5_000), 300);
    // Three days ahead: one hour, then the strip arms the timer again.
    assert.equal(timerDelayMs(at(START), at(START) - 3 * 24 * 3600_000), MAX_TIMER_MS);
    assert.equal(MAX_TIMER_MS, 3_600_000);
  });
});

describe("the «Bildirişlər» form", () => {
  // «Now» of every case: 20.11.2026 18:00 in Baku = 14:00 UTC.
  const NOW = at("2026-11-20T14:00:00.000Z");
  const form = (over: Partial<NoticeForm> = {}): NoticeForm => ({ startsAt: "2026-11-21T00:30", endsAt: "2026-11-21T02:00", publishMode: "now", publishAt: "", ...over });

  test("sent at once: both times as instants, no sending time", () => {
    assert.deepEqual(readNoticeForm(form(), NOW), { ok: true, times: { startsAt: START, endsAt: END, publishAt: null } });
  });

  test("sent later: 20.11.2026 22:00 Baku = 18:00 UTC", () => {
    assert.deepEqual(readNoticeForm(form({ publishMode: "later", publishAt: "2026-11-20T22:00" }), NOW), {
      ok: true,
      times: { startsAt: START, endsAt: END, publishAt: "2026-11-20T18:00:00.000Z" },
    });
  });

  test("a sending time kept from before is not sent with «at once»", () => {
    const read = readNoticeForm(form({ publishMode: "now", publishAt: "2026-11-20T22:00" }), NOW);
    assert.equal(read.ok && read.times.publishAt, null);
  });

  test("both times are needed", () => {
    assert.deepEqual(readNoticeForm(form({ startsAt: "" }), NOW), { ok: false, problem: { field: "startsAt", reason: "required" } });
    assert.deepEqual(readNoticeForm(form({ endsAt: "" }), NOW), { ok: false, problem: { field: "endsAt", reason: "required" } });
  });

  test("the end comes after the start — the same minute is not enough", () => {
    assert.deepEqual(readNoticeForm(form({ endsAt: "2026-11-21T00:30" }), NOW), { ok: false, problem: { field: "endsAt", reason: "endBeforeStart" } });
    assert.deepEqual(readNoticeForm(form({ endsAt: "2026-11-20T23:00" }), NOW), { ok: false, problem: { field: "endsAt", reason: "endBeforeStart" } });
  });

  test("works that are over already cannot be announced; works under way can", () => {
    // 16:00 – 17:30 Baku, now 18:00: over.
    assert.deepEqual(readNoticeForm(form({ startsAt: "2026-11-20T16:00", endsAt: "2026-11-20T17:30" }), NOW), { ok: false, problem: { field: "endsAt", reason: "endPast" } });
    // 17:00 – 19:00 Baku, now 18:00: under way.
    assert.equal(readNoticeForm(form({ startsAt: "2026-11-20T17:00", endsAt: "2026-11-20T19:00" }), NOW).ok, true);
  });

  test("a chosen sending time must be filled in and come before the end", () => {
    assert.deepEqual(readNoticeForm(form({ publishMode: "later" }), NOW), { ok: false, problem: { field: "publishAt", reason: "publishRequired" } });
    assert.deepEqual(readNoticeForm(form({ publishMode: "later", publishAt: "2026-11-21T02:00" }), NOW), { ok: false, problem: { field: "publishAt", reason: "publishAfterEnd" } });
    // One minute before the end is still in time.
    assert.equal(readNoticeForm(form({ publishMode: "later", publishAt: "2026-11-21T01:59" }), NOW).ok, true);
  });

  test("a sending time that has passed is left to the server, which sends at once", () => {
    // 17:00 Baku is an hour before «now».
    const read = readNoticeForm(form({ publishMode: "later", publishAt: "2026-11-20T17:00" }), NOW);
    assert.deepEqual(read, { ok: true, times: { startsAt: START, endsAt: END, publishAt: "2026-11-20T13:00:00.000Z" } });
  });
});
