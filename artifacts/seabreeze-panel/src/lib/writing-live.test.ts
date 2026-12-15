import { test } from "node:test";
import assert from "node:assert/strict";
import { templateIndex } from "./registration-template-search";
import { advise, liveCorrection, mappedWritingKind } from "./writing";

test("live input keeps trailing separators, the caret and text after it", () => {
  assert.deepEqual(liveCorrection("project", "Kazino", 6), { value: "Royale Casino", caret: 13 });
  assert.deepEqual(liveCorrection("text", "masin ", 6), { value: "Maşın ", caret: 6 });
  assert.deepEqual(liveCorrection("text", "mashin  geldi", 7), { value: "Maşın  geldi", caret: 6 });
  assert.deepEqual(liveCorrection("text", "masin geldi\n", 12), { value: "Maşın gəldi\n", caret: 12 });
  assert.equal(liveCorrection("project", "Business Distric", 16), undefined);
  assert.equal(liveCorrection("text", "masin geldi", 3), undefined);
  assert.equal(liveCorrection("project", "park residence", 14), undefined);
  assert.equal(liveCorrection("text", "", 0), undefined);
});
test("free text covers departments, Azerbaijani agreement, case and typos", () => {
  for (const [raw, corrected] of [
    ["mASHin eraziye daxil oldu", "Maşın əraziyə daxil oldu"],
    ["bu gun 3 mashinlar eraziye daxil oldular", "Bu gün 3 maşın əraziyə daxil oldu"],
    ["bIr nece suruculer gozleyir", "Bir neçə sürücü gözləyir"],
    ["iki senedler teqdim edildi", "İki sənəd təqdim edildi"],
    ["zehmet olmasa senedi yoxlayin", "Zəhmət olmasa, sənədi yoxlayın"],
    ["masni eraziye daxil oldu", "Maşın əraziyə daxil oldu"],
    ["yuk anbarda tehvil verildi", "Yük anbarda təhvil verildi"],
    ["surucu senedi teqdim etmedi", "Sürücü sənədi təqdim etmədi"],
    ["texnikanin temiri basa catdi", "Texnikanın təmiri başa çatdı"],
    ["yuk  bosaldilmadi, 3 masinlar gozleyir", "Yük boşaldılmadı, 3 maşın gözləyir"],
    ["gonderilen senedler imzalanmayib", "Göndərilən sənədlər imzalanmayıb"],
    ["sened tehvil verildii", "Sənəd təhvil verildi"],
    ["icaze verilmedi", "İcazə verilmədi"],
    ["saat 14:20, 18 m³, 90-AA-001", "Saat 14:20, 18 m³, 90-AA-001"],
  ] as const) {
    assert.equal(advise("text", raw).value, corrected, raw);
    assert.equal(advise("text", corrected).value, corrected, corrected);
  }
  assert.equal(advise("person", "iLQar əLiYev").value, "İlqar Əliyev");
  assert.equal(advise("company", "seabreeze construction").value, "SeaBreeze Construction");
});
test("mixed searches preserve codes, menu spelling uses only visible choices and import fields follow the mapping", () => {
  const menu = templateIndex(["Qeydlər", "Gündəlik icmal", "Hesabatlar"], [], "projects");
  assert.equal(advise("option", "hesabatlra", menu).value, "Hesabatlar");
  assert.equal(advise("option", "Kazino", menu).value, "Kazino");
  assert.equal(advise("query", "Kazino").value, "Royale Casino");
  assert.equal(advise("query", "cinqil").value, "Çınqıl");
  for (const code of ["A-222", "10-AA-123", "45,9", "Q-123", "ABCD", "12:20", "AZ0012", "AA/BB", "10 AA 123", "test@mail.az"]) {
    assert.equal(advise("query", code).value, code, code);
  }
  for (const key of ["documentNo", "plateNumber", "driverPhone", "receiptNo", "quantity", "order1cNo", "weight", "unknown"]) {
    assert.equal(mappedWritingKind(key), undefined, key);
  }
  assert.equal(mappedWritingKind("point"), "place");
  assert.equal(mappedWritingKind("transportType"), "material");
  assert.equal(mappedWritingKind("project"), "project");
  assert.equal(mappedWritingKind("note"), "text");
});

test("notes normalize uppercase words, agreement and common inflections without removing negation or codes", () => {
  for (const [input, expected] of [
    ["MASIN ERAZIYE DAXIL OLDU", "Maşın əraziyə daxil oldu"],
    ["BU GUN YUK TEHVIL VERILDI", "Bu gün yük təhvil verildi"],
    ["bugun 4 neferler ishe gelmedi", "Bu gün 4 nəfər işə gəlmədi"],
    ["2 masinlar gelmeyibler", "2 maşın gəlməyib"],
    ["5 yuk mashinlari gelib", "5 yük maşını gəlib"],
    ["isciler nobveye gelmedi", "İşçilər növbəyə gəlmədi"],
    ["senedi yoxladim, icaze vermedim", "Sənədi yoxladım, icazə vermədim"],
    ["surucu senedin nomresini sehv yazib", "Sürücü sənədin nömrəsini səhv yazıb"],
    ["men bu gun ise gelmedim", "Mən bu gün işə gəlmədim"],
    ["mashin eraziye dacil oldu", "Maşın əraziyə daxil oldu"],
    ["CAS CI-200A, AZN, MMC, 90-AA-012", "CAS CI-200A, AZN, MMC, 90-AA-012"],
  ] as const) {
    assert.equal(advise("text", input).value, expected, input);
    assert.equal(advise("text", expected).value, expected, expected);
  }
  assert.equal(advise("material", "qirmizi kerpic").value, "Qırmızı kərpic");
  assert.equal(advise("company", "seabreeze construction mmc").value, "SeaBreeze Construction MMC");
});
