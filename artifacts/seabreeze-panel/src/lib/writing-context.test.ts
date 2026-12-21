import test from "node:test";
import assert from "node:assert/strict";
import { templateIndex } from "./registration-template-search";
import { advise, liveCorrection } from "./writing";

test("distinguish the conjunction isə from işə and defer ambiguous fragments while typing", () => {
  for (const [input, expected] of [
    ["işçi isə işə getdi", "İşçi isə işə getdi"],
    ["surucu ise gelmedi,masin ise erazidedir", "Sürücü işə gəlmədi, maşın isə ərazidədir"],
    ["men ise bu gun ise gelmedim", "Mən isə bu gün işə gəlmədim"],
    ["maşın isə məntəqədədir", "Maşın isə məntəqədədir"],
    ["sürücü isə gəlmədi", "Sürücü isə gəlmədi"],
    ["gece ise 1 masin geldi", "Gecə isə 1 maşın gəldi"],
  ] as const) {
    assert.equal(advise("text", input).value, expected, input);
    assert.equal(advise("text", expected).value, expected);
  }
  assert.equal(liveCorrection("text", "Maşın ise ", 10), undefined);
});

test("repair missing word boundaries in notes, including negated verbs, counts and punctuation", () => {
  for (const [input, expected] of [
    ["surucuya melumat verildi", "Sürücüyə məlumat verildi"],
    ["masin eraziya daxil oldu", "Maşın əraziyə daxil oldu"],
    ["senedler sirketden geldi", "Sənədlər şirkətdən gəldi"],
    ["surucu senedi teqdimetmedi", "Sürücü sənədi təqdim etmədi"],
    ["yukmasini eraziye daxilolmadi", "Yük maşını əraziyə daxil olmadı"],
    ["bu gun 3masinlar eraziye daxil oldular", "Bu gün 3 maşın əraziyə daxil oldu"],
    ["masin geldi.yuk bosaldildi", "Maşın gəldi. Yük boşaldıldı"],
    ["surucu senedi teqdim edib,amma icaze verilmeyib", "Sürücü sənədi təqdim edib, amma icazə verilməyib"],
    ["yuk qebulolunmadi,surucuye geri qaytarildi", "Yük qəbul olunmadı, sürücüyə geri qaytarıldı"],
    ["12,5 ton qum,3 masin", "12,5 ton qum, 3 maşın"],
    ["08:15, 12,5 t, 10-AA-123. senedler qaydasindadir", "08:15, 12,5 t, 10-AA-123. Sənədlər qaydasındadır"],
  ] as const) {
    for (const kind of ["text", "query"] as const) {
      assert.equal(advise(kind, input).value, expected, input);
      assert.equal(advise(kind, expected).value, expected);
    }
  }
  const raw = "masin geldi.yuk bosaldildi \n10-AA-123";
  const fixed = liveCorrection("text", raw, raw.indexOf("\n"));
  assert.equal(fixed?.value, "Maşın gəldi. Yük boşaldıldı \n10-AA-123");
  assert.equal(fixed?.caret, fixed?.value.indexOf("\n"));
});

test("preserve files, links, decimals, times, units and identifiers", () => {
  for (const token of ["info@example.az", "https://example.com/masin?test=a,b", "masin.xlsx", "10-AA-123",
    "12.05.2026", "11:50", "3M", "18m³", "3masin-12", "B-124", "12,5", "12.7", "v2.1.3", "M-400"]) {
    assert.equal(advise("text", token).value, token, token);
  }
});

test("common omitted spaces and internal company typos retain the field's registered legal name", () => {
  const rows = templateIndex(["BAKU STEEL COMPANY MMC", "Orion Logistics MMC", "Vega Logistics ASC",
    "Vega Logistics MMC", "Baku Construction MMC"], [], "senders");
  for (const kind of ["company", "query", "text"] as const) {
    for (const input of ["baku stel", "baku steel compny", "bakustill", "bakusteelcompany", "baKi stil"]) {
      assert.equal(advise(kind, input, rows).value, "BAKU STEEL COMPANY MMC", input);
    }
    assert.equal(advise(kind, "orion logistcs", rows).value, "Orion Logistics MMC");
    assert.equal(advise(kind, "Baku Steel Company ASC", rows).value, "Baku Steel Company ASC");
    const ambiguous = advise(kind, "vega logistcs", rows);
    assert.equal(ambiguous.value, "vega logistcs");
    assert.deepEqual(ambiguous.suggestions.sort(), ["Vega Logistics ASC", "Vega Logistics MMC"]);
  }
  assert.equal(advise("company", "Baku", rows).value, "Baku");
  assert.equal(advise("company", "Bakustill", templateIndex(["Bakustill", "Baku Steel Company MMC"], [], "senders")).value, "Bakustill");
});

test("combined spoken project names use the active directory and never invent building numbers", () => {
  const rows = templateIndex(["Vega Residence 5", "Vega Residence 3"], [], "projects");
  for (const kind of ["project", "place", "query"] as const) {
    for (const [input, expected] of [
      ["parkrezidens4", "Park Residence 4"], ["vegarezidens5", "Vega Residence 5"],
      ["vega rezidens5", "Vega Residence 5"], ["biznesdistrikt", "Business District"],
      ["halfmun kazino", "Halfmoon Casino"], ["parkrezidens6", "parkrezidens6"],
      ["vegarezidens", "vegarezidens"], ["vegarezidens35", "vegarezidens35"],
    ] as const) assert.equal(advise(kind, input, rows).value, expected, kind + " " + input);
  }
});

test("support construction materials outside of the registration screen", () => {
  for (const kind of ["material", "query", "text"] as const) {
    for (const [input, expected] of [
      ["baglayici meftil", "Bağlayıcı məftil"], ["keramik plite", "Keramik plitə"],
      ["kafel yapisdiricisi", "Kafel yapışdırıcısı"], ["qazbeton blok", "Qazbeton blok"],
      ["montaj kopuyu", "Montaj köpüyü"],
    ] as const) assert.equal(advise(kind, input).value, expected, input);
  }
});

test("keep an undone prefix and correct subsequent writing with a stable caret", () => {
  const prefix = "Kazino";
  const raw = "Kazino ucun yuk geldi ";
  const expected = "Kazino üçün yük gəldi ";
  assert.deepEqual(liveCorrection("text", raw, raw.length, [], prefix), { value: expected, caret: expected.length });
  assert.equal(advise("text", raw, [], prefix).value, expected.trimEnd());
  assert.equal(advise("text", "Kazino. masin geldi", [], prefix).value, "Kazino. Maşın gəldi");
  assert.equal(advise("text", "Kazino\nsurucu geldi", [], prefix).value, "Kazino\nSürücü gəldi");
  assert.equal(advise("text", "Kazino", [], prefix).value, prefix);
  assert.equal(advise("project", "Kazino ", [], prefix).value, "Kazino ");
  assert.equal(advise("text", "kazino ucun", [], prefix).value, "Royale Casino üçün");
  assert.equal(advise("text", "Kazino ucun").value, "Royale Casino üçün");
});

test("recognize complete names and case in notes without treating partial identifiers as names", () => {
  for (const [input, expected] of [
    ["bakustill ucun yuk geldi", "Baku Steel Company üçün yük gəldi"],
    ["biznesdistrikt ucun yuk geldi", "Business District üçün yük gəldi"],
    ["parkrezidens4 ucun masin geldi", "Park Residence 4 üçün maşın gəldi"],
    ["parkrezidens6 ucun masin geldi", "parkrezidens6 üçün maşın gəldi"],
    ["SURUCU ISE GELMEDI, MASIN ISE ERAZIDEDIR", "Sürücü işə gəlmədi, maşın isə ərazidədir"],
    ["MƏN İSƏ İŞƏ GETDİM", "Mən isə işə getdim"],
    ["sənədin nömrəsi CAB-1234", "Sənədin nömrəsi CAB-1234"],
  ] as const) assert.equal(advise("text", input).value, expected, input);
});

test("restore the right verb ending without changing negation or number", () => {
  for (const [input, expected] of [
    ["surucu senedleri teqdim etmiyib", "Sürücü sənədləri təqdim etməyib"],
    ["surucu senedi duzgun yazmayib", "Sürücü sənədi düzgün yazmayıb"],
    ["operatorlar melumati gondermiyibler", "Operatorlar məlumatı göndərməyiblər"],
    ["is tam baslamiyib", "İş tam başlamayıb"],
    ["surucu hele gelmiyib", "Sürücü hələ gəlməyib"],
    ["yuk bosaldilmayib", "Yük boşaldılmayıb"],
    ["surucu anbara gedib", "Sürücü anbara gedib"],
    ["masin eraziden cixib", "Maşın ərazidən çıxıb"],
    ["yuk teslim edilmiyib", "Yük təslim edilməyib"],
    ["senedi gondermisem", "Sənədi göndərmişəm"],
    ["sehven senedi qaytarmisam", "Səhvən sənədi qaytarmışam"],
  ] as const) {
    assert.equal(advise("text", input).value, expected, input);
    assert.equal(advise("text", expected).value, expected);
  }
});

test("multi-word materials keep sentence case and technical abbreviations", () => {
  for (const [input, expected] of [
    ["baglayici meftil geldi", "Bağlayıcı məftil gəldi"],
    ["yuk masininda montaj kopuyu var", "Yük maşınında montaj köpüyü var"],
    ["3 eded kafel yapisdiricisi geldi", "3 ədəd kafel yapışdırıcısı gəldi"],
    ["anbara pvc boru ve osb lovhe geldi", "Anbara PVC boru və OSB lövhə gəldi"],
    ["3 eded keramik plite,2 eded beton blok", "3 ədəd keramik plitə, 2 ədəd beton blok"],
  ] as const) assert.equal(advise("text", input).value, expected, input);
});

test("one transposition in a company head requires a complete unambiguous remainder", () => {
  const rows = templateIndex(["BAKU STEEL COMPANY MMC", "Orion Logistics MMC", "Sera Logistics ASC", "Srae Logistics MMC"], [], "senders");
  for (const [input, expected] of [
    ["baku steel cmpany", "BAKU STEEL COMPANY MMC"], ["bkau steel", "BAKU STEEL COMPANY MMC"],
    ["oroin logistics", "Orion Logistics MMC"], ["oroin", "oroin"], ["Orion", "Orion"],
    ["bkau steel asc", "Bkau steel ASC"], ["oroin logis", "oroin logis"],
  ] as const) assert.equal(advise("company", input, rows).value, expected, input);
  const ambiguous = advise("company", "srea logistics", rows);
  assert.equal(ambiguous.value, "srea logistics");
  assert.deepEqual(ambiguous.suggestions.sort(), ["Sera Logistics ASC", "Srae Logistics MMC"]);
});
