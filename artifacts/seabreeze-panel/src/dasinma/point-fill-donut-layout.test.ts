import { test } from "node:test";
import assert from "node:assert/strict";
import { fillDonutSegments, fillDonutLabel } from "./point-fill-donut-layout";

test("donut uses actual volumes, keeps every nonzero point, and closes the full circle", () => {
  const segments = fillDonutSegments([{ key: "p", name: "Parking1", volume: 450 }, { key: "a", name: "Aypara", volume: 270 }, { key: "b", name: "Ada1", volume: 180 }, { key: "z", name: "Zero", volume: 0 }]);
  assert.deepEqual(segments.map(s => s.share), [.5, .3, .2]);
  assert.equal(segments[0]!.start, -Math.PI / 2);
  assert.equal(segments[2]!.end, Math.PI * 1.5);
  assert.equal(new Set(segments.map(s => s.color)).size, 3);
  assert.ok(segments.every(s => fillDonutLabel(s.start, s.end, s.name, `${s.volume} m³`, `${s.share * 100}%`)));
});

test("single point occupies the full donut; tiny segments retain their true share and use a legend", () => {
  const only = fillDonutSegments([{ key: "a", name: "Aypara", volume: 100 }])[0]!;
  assert.equal(only.share, 1);
  assert.ok(fillDonutLabel(only.start, only.end, only.name, "100 m³", "100%"));
  const [, tiny] = fillDonutSegments([{ key: "a", name: "Aypara", volume: 999 }, { key: "b", name: "Uzun məntəqə adı", volume: 1 }]);
  assert.equal(tiny!.share, .001);
  assert.equal(fillDonutLabel(tiny!.start, tiny!.end, tiny!.name, "1 m³", "0,1%"), null);
  assert.deepEqual(fillDonutSegments([]), []);
});
