/**
 * City and country of an address. The labels are checked always; facts about
 * real addresses only where the city database is on the machine (it is
 * downloaded at build time and is not part of the repository).
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { cityLabel, countryName, geoAvailable, lookupPlace } from "./geo";

const GEO = await geoAvailable();

describe("labels", () => {
  test("a country is named in Azerbaijani", () => {
    assert.equal(countryName("AZ"), "Azərbaycan");
    assert.equal(countryName("az"), "Azərbaycan");
    assert.equal(countryName("TR"), "Türkiyə");
    assert.equal(countryName("RU"), "Rusiya");
    assert.equal(countryName("GE"), "Gürcüstan");
    assert.equal(countryName("DE"), "Almaniya");
    assert.equal(countryName("X"), "X", "something that is not a code is shown as it is");
    assert.equal(countryName(null), null);
    assert.equal(countryName(""), null);
  });

  test("a city keeps the database's spelling, with two repairs", () => {
    assert.equal(cityLabel("Baku", "AZ"), "Bakı");
    assert.equal(cityLabel("Baku (Yasamal)", "AZ"), "Bakı (Yasamal)");
    assert.equal(cityLabel("Baku", "US"), "Baku", "only the capital of Azerbaijan is renamed");
    assert.equal(cityLabel("Bakuriani", "GE"), "Bakuriani");
    // The database writes «ə» with a look-alike letter (U+01DD); the real one (U+0259) is put back.
    assert.equal(cityLabel("Bilg\u01DDh", "AZ"), "Bilg\u0259h");
    assert.equal(cityLabel("\u018Eli Bayraml\u0131", "AZ"), "\u018Fli Bayraml\u0131");
    assert.equal(cityLabel("Mountain View", "US"), "Mountain View");
    assert.equal(cityLabel(null, "AZ"), null);
    assert.equal(cityLabel("", "AZ"), null);
  });
});

describe("looking an address up", () => {
  test("an address that is not a public one is never looked up", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "100.64.0.1", "::1", "fe80::1", "0.0.0.0", "bakı", "", null, undefined]) {
      assert.equal(await lookupPlace(ip), null, String(ip));
    }
  });

  test("real addresses are placed in their country", { skip: !GEO }, async () => {
    const baku = await lookupPlace("94.20.0.1");
    assert.equal(baku?.countryCode, "AZ");
    assert.equal(typeof baku?.city, "string");
    assert.equal((await lookupPlace("8.8.8.8"))?.countryCode, "US");
    // The same address wrapped in IPv6, as a dual-stack socket reports it.
    assert.deepEqual(await lookupPlace("::ffff:94.20.0.1"), baku);
  });
});
