import assert from "node:assert/strict";
import test from "node:test";
import { CONSTRUCTION_PROJECTS } from "./construction";
import { constructionNumbers, scaleProjectName, SCALE_PROJECT_ALIASES } from "./construction-names";

test("a single project number survives case, missing words and old ticket spellings", () => {
  for (const [id, ...names] of [
    [2, "Casino", " KAZİNO ", "Royale", "Royale Cas", "Royal Casino", "Royale Casnio"],
    [3, "Venetian", "Venetian Harb"],
    [7, "Halfmoon Casino", "Halfmoon Kazino", "Halfmun Kazino"],
    [15, "SKY LİNE", "Sky   Line", " Sky\u00a0Line ", "sky-line", "Sky – Line", "Skyline"],
    [17, "Dream Liner"],
    [20, "miami residens", "Miami Residence", "Miami Residence (SeaBreeze Construction)"],
    [33, "Caspi Mayer", "Caspian Mayer", "caspi   mayr", "Caspi", "CASPİMAYR"],
    [59, "Monte Carlo"],
    [63, "busines district", "Business Dis", "Business Distrcit"],
  ] as const) {
    for (const input of names) {
      const name = scaleProjectName(input);
      assert.equal(name, CONSTRUCTION_PROJECTS[id - 1], input);
      assert.equal(scaleProjectName(name), name);
    }
  }
  assert.equal(CONSTRUCTION_PROJECTS[32], "Caspian Mayr");
  assert.equal(constructionNumbers.get("miami residence (seabreeze construction)"), 20);
});

test("no ambiguous fragments, changed numbers or contractor names enter leadership totals", () => {
  const contractors = [
    "Nur Development", "Villa 204", "Elie Saab", "Park Lane", "Blue Waters", "Deluxe Residence", "Evrascon", "Park Line",
    "Ali Beton", "Rein Construction", "Raffle Group", "Arabian Ranches", "Avangard Construction", "Arya Development MMC",
    "Premium Residence", "Riviera Residence", "Neo City", "Allsides", "Nəsirov Ramazan", "Nobu Otel", "KE İnşaat Monaco",
    "Swiss Hotel", "Miami Residence (İnvest)", "Alqi Group", "Three Residence", "Skyline 2", "Sky Line MMC",
  ];
  for (const name of [...contractors, "Rixos", "Marina", "Park Residence", "Prime", "Halfmoon", "Villa", "Sky",
    "Parking 1", "Prime Residence 20", "Casino Tower", "Villa 204 Casino", "Park Residence 45", ""]) {
    assert.equal(scaleProjectName(name), name);
    assert.equal(constructionNumbers.has(name.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e")
      .normalize("NFD").replace(/\p{M}/gu, "")), false, name);
  }
});

test("all approved spellings stay distinct and aliases point at a single canonical name", () => {
  assert.equal(CONSTRUCTION_PROJECTS.length, 72);
  assert.equal(new Set(constructionNumbers.values()).size, 72);
  for (const [i, name] of CONSTRUCTION_PROJECTS.entries()) {
    const key = name.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e")
      .replace(/[–—]/gu, "-").normalize("NFD").replace(/\p{M}/gu, "");
    assert.equal(constructionNumbers.get(key), i + 1, name);
    assert.equal(scaleProjectName(name), name);
  }
  for (const [canonical, ...others] of SCALE_PROJECT_ALIASES) {
    for (const alias of others) assert.equal(scaleProjectName(alias), canonical);
  }
});
