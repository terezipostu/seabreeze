import assert from "node:assert/strict";
import test from "node:test";
import { CONSTRUCTION_PROJECTS } from "./construction";
import { constructionNumbers, scaleProjectName } from "./construction-names";

test("a single project number survives case, missing words and old ticket spellings", () => {
  for (const [id, ...names] of [
    [2, "Casino", " KAZİNO ", "Royale", "Royale Cas", "Royal Casino", "Royale Casnio", "Halfmoon Casino"],
    [3, "Venetian", "Venetian Harb"],
    [17, "Dream Liner"],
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
  assert.equal(CONSTRUCTION_PROJECTS[32], "CaspiMayr");
  assert.equal(constructionNumbers.get("miami residence (seabreeze construction)"), 20);
  assert.equal(scaleProjectName("Miami Residence (SeaBreeze Construction)"), "Miami Residence (SeaBreeze Construction)");
});

test("no ambiguous fragments, changed numbers or contractor names enter leadership totals", () => {
  const contractors = [
    "Nur Development", "Villa 204", "Elie Saab", "Park Lane", "Blue Waters", "Deluxe Residence", "Evrascon", "Park Line",
    "Ali Beton", "Rein Construction", "Raffle Group", "Arabian Ranches", "Avangard Construction", "Arya Development MMC",
    "Premium Residence", "Riviera Residence", "Neo City", "Allsides", "Nəsirov Ramazan", "Nobu Otel", "KE İnşaat Monaco",
    "Swiss Hotel", "Miami Residence", "Alqi Group", "Three Residence",
  ];
  for (const name of [...contractors, "Rixos", "Marina", "Park Residence", "Prime", "Halfmoon", "Villa", "Sky",
    "Parking 1", "Prime Residence 20", "Casino Tower", "Villa 204 Casino", "Park Residence 45", ""]) {
    assert.equal(scaleProjectName(name), name);
    assert.equal(constructionNumbers.has(name.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e")
      .normalize("NFD").replace(/\p{M}/gu, "")), false, name);
  }
  assert.equal(CONSTRUCTION_PROJECTS.length, 72);
  for (const name of CONSTRUCTION_PROJECTS) {
    assert.equal(scaleProjectName(name), name === "Halfmoon Casino" ? "Royale Casino" : name);
  }
});
