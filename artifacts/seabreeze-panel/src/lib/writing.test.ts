import { CONSTRUCTION_PROJECTS } from "@workspace/scale";
import { test } from "node:test";
import assert from "node:assert/strict";
import { advise, type WritingKind } from "./writing";
import { templateIndex } from "./registration-template-search";

const fix = (kind: WritingKind, value: string) => advise(kind, value).value;
test("project spelling, historical labels and short names resolve to one official spelling", () => {
  for (const input of ["Kazino", "KAZİNO", "casino", "royal kazino", "Halfmoon Casino", "HALFMOON KAZINO", "RoyalE  casnio"]) {
    assert.equal(fix("project", input), "Royale Casino", input);
  }
  assert.equal(fix("project", "business distrcit"), "Business District");
  assert.equal(fix("project", "caspian mayer"), "CaspiMayr");
  assert.equal(fix("project", "venetian harbur mall"), "Venetian Harbour Mall");
  assert.equal(fix("project", "agdam rayonu, eyvazxanbeyli"), "Ağdam rayonu, Eyvazxanbəyli");
  assert.equal(fix("project", "park residnce 4"), "Park Residence 4");
  assert.equal(fix("project", "Halfmoon Branded Apartments"), "Halfmoon Branded Apartments");
});
test("the matcher works on a new department catalogue and abstains on ambiguity", () => {
  const terms = templateIndex(["Çınqıl", "Gil qarışığı", "Alüminium profil", "Metal boru 20", "Metal boru 25"], [], "products");
  assert.equal(advise("material", "alumnium profil", terms).value, "Alüminium profil");
  assert.equal(advise("material", "gil qarisigi", terms).value, "Gil qarışığı");
  assert.equal(advise("material", "Metal boru 22", terms).value, "Metal boru 22");
  const choices = advise("project", "Park Residence");
  assert.equal(choices.value, "Park Residence");
  assert.ok(choices.suggestions.includes("Park Residence 4"));
  for (const s of ["Villa 38", "Prime Residence 3", "Rixos", "Park", "Yeni bina", "A-03/15", "Dəniz MMC"]) {
    assert.equal(fix("project", s), s);
  }
  const similar = templateIndex(["Marina Saray", "Marina Suray"], [], "projects");
  assert.equal(advise("project", "Marina Seray", similar).value, "Marina Seray");
  assert.equal(advise("project", "Marina Saray", similar).value, "Marina Saray");
  assert.equal(fix("company", "Kazino"), "Kazino");
  assert.equal(fix("material", "cinqil"), "Çınqıl");
  assert.equal(fix("person", "ilqar  əliyev"), "İlqar Əliyev");
  assert.equal(fix("person", "Əli RƏHİMOV"), "Əli RƏHİMOV");
});
test("Azerbaijani notes use context, protect identifiers, preserve denials and keep line breaks", () => {
  assert.equal(fix("text", "masin eraziye daxil oldu"), "Maşın əraziyə daxil oldu");
  assert.equal(fix("text", "layihe ucun  3 masinlar geldi"), "Layihə üçün 3 maşın gəldi");
  assert.equal(fix("text", "surucu senedi teqdim etmedi"), "Sürücü sənədi təqdim etmədi");
  assert.equal(fix("text", "yuk  bosaldildi .yeni sened yoxdur"), "Yük boşaldıldı. Yeni sənəd yoxdur");
  assert.equal(fix("text", "hal hazirda 2 neferler gozleyir"), "Hazırda 2 nəfər gözləyir");
  assert.equal(fix("text", "masin daxil oldu\nyuk yoxlanildi"), "Maşın daxil oldu\nYük yoxlanıldı");
  for (const s of ["AB-15 / 01.03.2026 08:00 10-AA-123 0,45 m³", "info@example.az", "https://example.az/qeyd?v=1", "Yük qəbul edilmədi", "CAS CI-200A", "Тестовая запись"]) {
    assert.equal(fix("text", s), s);
  }
});

test("correct casing and common spelling across the panel without rewriting codes or quantities", () => {
  for (const [a, b] of [
    ["mAŞIn tEReziye daxIl oldu", "Maşın tərəziyə daxil oldu"],
    ["lahiyeye yuk gonderildi", "Layihəyə yük göndərildi"],
    ["hecbir mashin gelmeyib", "Heç bir maşın gəlməyib"],
    ["birnece masin geldi", "Bir neçə maşın gəldi"],
    ["masin yuk getirmedi", "Maşın yük gətirmədi"],
    ["bu gun surucu iceri girmedi", "Bu gün sürücü içəri girmədi"],
    ["maşınlar əraziyə daxil oldu. 3 reyslər", "Maşınlar əraziyə daxil oldu. 3 reys"],
    ["anbara 10 ton sement getirildi", "Anbara 10 ton sement gətirildi"],
    ["masin.csv", "masin.csv"],
    ["Yük 2.45 t, M-300 08:45", "Yük 2.45 t, M-300 08:45"],
    ["ad.aliyev@example.com", "ad.aliyev@example.com"],
    ["example.az", "example.az"],
  ] as const) {
    assert.equal(fix("text", a), b);
    assert.equal(fix("text", b), b);
  }
  assert.equal(fix("project", "halfmon casino"), "Royale Casino");
  assert.equal(fix("project", "kaznio"), "Royale Casino");
  assert.equal(fix("project", "royal casion"), "Royale Casino");
  assert.equal(fix("material", "SEMENT"), "Sement");
  assert.equal(fix("project", "Park Residence 45"), "Park Residence 45");
  assert.equal(fix("project", "Parking 3"), "Parking 3");
});

test("leave the operator in control of new, close or conflicting catalogue entries", () => {
  const local = templateIndex(["Kazım MMC", "Example MMC"], [], "senders");
  assert.equal(advise("company", "example mmc", local).value, "Example MMC");
  assert.equal(advise("company", "Exampel MMC", local).value, "Exampel MMC");
  assert.deepEqual(advise("company", "Exampel MMC", local).suggestions, ["Example MMC"]);
  assert.equal(advise("project", "Orion Plaza", templateIndex(["Orion Plaza"], [], "projects")).value, "Orion Plaza");
  const multiple = templateIndex(["Üst bina", "Ust bina"], [], "projects");
  assert.equal(advise("project", "ust bina", multiple).value, "ust bina");
  assert.equal(advise("project", "Üst bina", multiple).value, "Üst bina");
  const original = "masin ".repeat(1000);
  assert.equal(fix("text", original), original);
});

test("known projects stay distinct and the classifier handles unseen catalogue names", () => {
  for (const name of CONSTRUCTION_PROJECTS) {
    assert.equal(fix("project", name), name === "Halfmoon Casino" ? "Royale Casino" : name);
  }
  const names = ["Orion Plaza", "Terrace Garden", "Green Star Residence", "Sky Blue Villas", "Sea Star Village",
    "Dəniz Yaşayış Kompleksi", "Qaradağ tikinti sahəsi", "Gəncə Business House", "Təmir emalatxanası",
    "Quba Park", "Vista Apartments", "Marina Business Park"];
  const index = templateIndex(names, [], "projects");
  for (const name of names) {
    for (let i = 0; i + 1 < name.length; i++) {
      if (!/^\p{L}{2}$/u.test(name.slice(i, i + 2)) || name[i] === name[i + 1]) continue;
      const swapped = name.slice(0, i) + name[i + 1] + name[i] + name.slice(i + 2);
      assert.equal(advise("project", swapped, index).value, name, swapped);
    }
  }
});
