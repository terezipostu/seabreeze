/*
 * Coordinates of a sign-in request and the map link, with a point in Baku
 * (Fountain Square, about 40.3711° N, 49.8371° E) and one in the southern and
 * western hemispheres to make sure a minus sign survives.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fmtAccuracy, fmtCoords, groupByProfile, mapUrl, nameWithVersion, placeLabel } from "./device";

describe("shared coordinates", () => {
  test("latitude first, five decimals, a dot as the decimal sign", () => {
    assert.equal(fmtCoords(40.3711234567, 49.8371), "40.37112, 49.83710");
  });

  test("southern and western points keep their minus", () => {
    assert.equal(fmtCoords(-33.86882, -70.66927), "-33.86882, -70.66927");
  });

  test("the map link carries the same point, comma encoded", () => {
    assert.equal(mapUrl(40.3711234567, 49.8371), "https://www.google.com/maps/search/?api=1&query=40.37112%2C49.83710");
    assert.equal(mapUrl(-33.86882, -70.66927), "https://www.google.com/maps/search/?api=1&query=-33.86882%2C-70.66927");
  });

  test("the radius is whole metres, at least one; none when the browser gave none", () => {
    assert.equal(fmtAccuracy(24.6), 25);
    assert.equal(fmtAccuracy(0.2), 1);
    assert.equal(fmtAccuracy(1250), 1250);
    assert.equal(fmtAccuracy(null), null);
    assert.equal(fmtAccuracy(undefined), null);
    assert.equal(fmtAccuracy(Number.NaN), null);
  });
});

describe("name with version", () => {
  test("both, one, or neither", () => {
    assert.equal(nameWithVersion("Chrome", "142"), "Chrome 142");
    assert.equal(nameWithVersion("macOS", null), "macOS");
    assert.equal(nameWithVersion(null, "17.4"), "17.4");
    assert.equal(nameWithVersion(null, null), null);
    assert.equal(nameWithVersion(" ", ""), null);
  });
});

describe("approximate place", () => {
  test("city and country, the country alone, or nothing", () => {
    assert.equal(placeLabel("Bakı", "Azərbaycan"), "Bakı, Azərbaycan");
    assert.equal(placeLabel(null, "Azərbaycan"), "Azərbaycan");
    assert.equal(placeLabel(null, null), null);
    assert.equal(placeLabel("", " "), null);
  });
});

describe("devices grouped by profile", () => {
  const leyla = { id: 7, fullName: "Leyla Əliyeva" };
  const murad = { id: 3, fullName: "Murad Həsənov" };

  test("profiles keep the order they came in, each with its own devices in order", () => {
    const groups = groupByProfile([
      { id: 11, user: leyla },
      { id: 12, user: leyla },
      { id: 20, user: murad },
    ]);
    assert.deepEqual(groups.map((g) => [g.user.fullName, g.devices.map((d) => d.id)]), [
      ["Leyla Əliyeva", [11, 12]],
      ["Murad Həsənov", [20]],
    ]);
  });

  test("a profile whose devices do not come one after another is still one group", () => {
    const groups = groupByProfile([
      { id: 11, user: leyla },
      { id: 20, user: murad },
      { id: 12, user: leyla },
    ]);
    assert.deepEqual(groups.map((g) => [g.user.id, g.devices.map((d) => d.id)]), [
      [7, [11, 12]],
      [3, [20]],
    ]);
  });

  test("two people with the same name are two groups", () => {
    const namesake = { id: 9, fullName: "Leyla Əliyeva" };
    assert.equal(groupByProfile([{ id: 1, user: leyla }, { id: 2, user: namesake }]).length, 2);
  });

  test("no devices, no groups", () => {
    assert.deepEqual(groupByProfile([]), []);
  });
});
