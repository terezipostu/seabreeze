import { test } from "node:test";
import assert from "node:assert/strict";
import { hourlyIntensity, hourLabel } from "./point-hourly-intensity-layout";

test("day and night groups partition all sixteen hours with a common maximum", () => {
  const sample = [2,5,8,12,9,6,18,24,16,11,8,5,3,2,1,0];
  const data = hourlyIntensity([{ hourlyTrips: [...Array(8).fill(0), ...sample] }]);
  const [day, night] = data.shifts;
  assert.equal(day!.key, "day");
  assert.equal(night!.key, "night");
  assert.equal(day!.rows.length, 10);
  assert.equal(night!.rows.length, 6);
  assert.equal(day!.rows[0]!.hour, 8);
  assert.equal(day!.rows[9]!.hour, 17);
  assert.equal(night!.rows[0]!.hour, 18);
  assert.equal(night!.rows[5]!.hour, 23);
  assert.equal(day!.total, 111);
  assert.equal(night!.total, 19);
  assert.equal(data.max, 24);
  assert.equal(data.peak, 15);
  assert.equal(hourLabel(24), "00:00");
});

test("selected points aggregate, midnight hours outside shifts are excluded, zero data has no peak", () => {
  const first = Array(24).fill(0);
  const second = Array(24).fill(0);
  first[7] = 90; first[17] = 8; first[18] = 4;
  second[18] = 7; second[23] = 2;
  const data = hourlyIntensity([{ hourlyTrips: first }, { hourlyTrips: second }]);
  assert.equal(data.shifts[0]!.total, 8);
  assert.equal(data.shifts[1]!.total, 13);
  assert.equal(data.peak, 18);
  assert.equal(data.max, 11);
  const empty = hourlyIntensity([]);
  assert.equal(empty.max, 0);
  assert.equal(empty.peak, undefined);
  assert.ok(empty.shifts.every(s => s.total === 0));
});
