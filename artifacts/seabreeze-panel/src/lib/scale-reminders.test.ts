import { test } from "node:test";
import assert from "node:assert/strict";
import type { WeightFrame } from "@workspace/scale";
import { emptyScale, reminderAfter, startReminders } from "./scale-reminders";

test("operator alarm schedule and cleanup", context => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const observed: [string, number][] = [];
  const end = startReminders(cue => observed.push([cue, Date.now()]));
  context.mock.timers.tick(4_999);
  assert.deepEqual(observed, []);
  for (const delay of [1, 5_000, 10_000, 15_000, 15_000]) context.mock.timers.tick(delay);
  end();
  context.mock.timers.tick(90_000);
  assert.deepEqual(observed, [["tone", 5000], ["speak", 10000], ["dialog", 20000], ["speak", 35000], ["speak", 50000]]);
  assert.deepEqual(reminderAfter(50011), { at: 65000, cue: "speak" });
});

test("throttled tabs resume at one relevant cue", context => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const seen: string[] = [];
  const end = startReminders(cue => seen.push(cue));
  context.mock.timers.tick(38733);
  assert.deepEqual(seen, ["dialog"]);
  context.mock.timers.tick(11267);
  assert.deepEqual(seen, ["dialog", "speak"]);
  end();
});

test("only a stable empty weighbridge signals departure", () => {
  const zero: WeightFrame = {
    type: "weight", format: "cas22", stable: true, mode: "gross", hold: false,
    zero: true, tare: false, deviceId: 0, unit: "kg", milli: 0, weightKg: 0, text: "       0",
  };
  assert.equal(emptyScale(zero, 25300), true);
  assert.equal(emptyScale({ ...zero, weightKg: 10 }, 25300), true);
  assert.equal(emptyScale({ ...zero, weightKg: 200 }, 25300), false);
  assert.equal(emptyScale({ ...zero, stable: false }, 25300), false);
  assert.equal(emptyScale({ ...zero, hold: true }, 25300), false);
  assert.equal(emptyScale({ ...zero, mode: "net" }, 25300), false);
  assert.equal(emptyScale(null, 25300), false);
});
