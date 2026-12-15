import test from "node:test";
import assert from "node:assert/strict";
import { advise, liveCorrection, mappedWritingKind } from "./writing";
import { templateIndex } from "./registration-template-search";

test("spelling and agreement follow human text across departments, not just notes", () => {
  for (const kind of ["text", "company", "place", "material", "project", "make", "query"] as const) {
    for (const [input, expected] of [
      ["qeydiyat", "Qeydiyyat"], ["sirket", "Şirkət"], ["xususi texnika", "Xüsusi texnika"],
      ["surucunun senedleri qaydasinda deyil", "Sürücünün sənədləri qaydasında deyil"],
      ["2 mashinlar eraziye daxil olmadilar", "2 maşın əraziyə daxil olmadı"],
      ["xahis edirem ki, melumatlari yoxlayasiniz", "Xahiş edirəm ki, məlumatları yoxlayasınız"],
    ] as const) {
      assert.equal(advise(kind, input).value, expected, kind + " " + input);
      assert.equal(advise(kind, expected).value, expected, kind + " " + expected);
      assert.equal(liveCorrection(kind, input + " ", input.length + 1)?.value, expected + " ", kind);
    }
  }
});

test("shared language rules handle inflections, incomplete diacritics and repeated letters", () => {
  for (const [input, expected] of [
    ["salam necesen?", "Salam, necəsən?"],
    ["salam, bugun ishe gecikdim", "Salam, bu gün işə gecikdim"],
    ["bu gun 3 eded yuk masinlari geldi", "Bu gün 3 ədəd yük maşını gəldi"],
    ["emekdaslarin senedlerinde sehv var", "Əməkdaşların sənədlərində səhv var"],
    ["sirketlerin muqavileleri imzalanmayib", "Şirkətlərin müqavilələri imzalanmayıb"],
    ["gonderen shirketin unvani deyishdirilib", "Göndərən şirkətin ünvanı dəyişdirilib"],
    ["yazi duzeltme xidmeti cox zeifdir", "Yazı düzəltmə xidməti çox zəifdir"],
    ["yoxlama aparilmadi", "Yoxlama aparılmadı"],
    ["tehvil verilmeyen avadanliqlarin siyahisi", "Təhvil verilməyən avadanlıqların siyahısı"],
    ["mueyyen sebeblere gore gecikme bash verdi", "Müəyyən səbəblərə görə gecikmə baş verdi"],
    ["baki seheri, nardaran qesebesi", "Bakı şəhəri, Nardaran qəsəbəsi"],
    ["iki mashinlar gozleyirler", "İki maşın gözləyir"],
    ["3 masinn eraziye daxil olmadi", "3 maşın əraziyə daxil olmadı"],
    ["90-AA-123, 12,5 t. senedler catismir", "90-AA-123, 12,5 t. Sənədlər çatışmır"],
  ] as const) {
    assert.equal(advise("text", input).value, expected, input);
    assert.equal(advise("text", expected).value, expected, expected);
  }
});

test("spoken spelling works across catalogues while respecting distinct numbers, forms and ambiguous names", () => {
  for (const [kind, input, expected] of [
    ["project", "biznes distrikt", "Business District"], ["place", "praym rezidens 2", "Prime Residence 2"],
    ["query", "park rezidens 4", "Park Residence 4"], ["text", "biznes distrikt ucun yuk geldi", "Business District üçün yük gəldi"],
    ["company", "si briz konstrakshn", "SeaBreeze Construction"], ["company", "baku stil compani", "Baku Steel Company"],
    ["company", "baki stil kompani", "Baku Steel Company"], ["project", "drim layner", "Dreamliner"],
    ["place", "palm bic", "Palm Beach"], ["make", "shakman", "Shacman"],
    ["material", "xirdalanmish dash", "Xırdalanmış daş"],
  ] as const) assert.equal(advise(kind, input).value, expected, kind + " " + input);
  const names = templateIndex(["Vega Residence 4", "Vega Residence 5", "Xəzər Business Park"], [], "projects");
  assert.equal(advise("project", "vega rezidens 5", names).value, "Vega Residence 5");
  assert.equal(advise("project", "xezer biznes park", names).value, "Xəzər Business Park");
  for (const s of ["vega rezidens 6", "park rezidens", "Prime Residence 9", "A-2234", "AZE-123", "12.04.2026", "M-300"]) {
    assert.equal(advise("project", s, names).value, s);
  }
});

test("names, human import labels and unit words have their own rules", () => {
  assert.equal(advise("person", "elnur elcin oglu").value, "Elnur Elcin oğlu");
  assert.equal(advise("person", "leyla eli qizi").value, "Leyla Eli qızı");
  assert.equal(advise("person", "leyla-melek").value, "Leyla-Melek");
  assert.equal(advise("person", "A. Həsənov").value, "A. Həsənov");
  assert.equal(mappedWritingKind("operationTypeLabel"), "text");
  assert.equal(mappedWritingKind("unit"), "unit");
  assert.equal(mappedWritingKind("totalUnit"), "unit");
  assert.equal(advise("unit", "eded").value, "ədəd");
  assert.equal(advise("unit", "dest").value, "dəst");
  for (const unit of ["m³", "12 t", "kq", "kg", "PCS", "m²"]) assert.equal(advise("unit", unit).value, unit);
});

test("automatic coverage recognises dynamic text and search while leaving credentials and IDs private", async () => {
  const { defaultWritingKind } = await import("./writing/fields");
  const plain = { id: "", name: "", type: "text", inputMode: "", autocomplete: "" as const, dataset: {}, getAttribute: () => null };
  assert.equal(defaultWritingKind(plain), "text");
  assert.equal(defaultWritingKind({ ...plain, type: "textarea" }), "text");
  assert.equal(defaultWritingKind({ ...plain, type: "search" }), "query");
  assert.equal(defaultWritingKind({ ...plain, dataset: { writing: "person" } }), undefined);
  assert.equal(defaultWritingKind({ ...plain, dataset: { writingOff: "" } }), undefined);
  for (const testid of ["input-user-username", "input-password", "input-documentNo", "input-plateNumber", "input-record-plate", "input-item-serial-22", "input-item-quantity-2", "input-reset-phrase", "input-wipe-phrase", "input-delete-confirm", "input-return-declaration", "input-phone", "edit-docno", "edit-docweight", "input-cardNo", "accessToken"]) {
    assert.equal(defaultWritingKind({ ...plain, dataset: { testid } }), undefined, testid);
  }
  for (const type of ["password", "date", "number", "tel", "url", "email", "file"]) {
    assert.equal(defaultWritingKind({ ...plain, type }), undefined);
  }
});

test("other fields recognise complete names while still giving the field's own matches priority", () => {
  for (const kind of ["text", "company", "project", "place", "material", "make", "query"] as const) {
    assert.equal(advise(kind, "baku still").value, "Baku Steel Company", kind);
    assert.equal(advise(kind, "biznes distrikt").value, "Business District", kind);
    assert.equal(advise(kind, "praym rezidens 2").value, "Prime Residence 2", kind);
    assert.equal(advise(kind, "yoxlma aparilmayib").value, "Yoxlama aparılmayıb", kind);
  }
  assert.equal(advise("material", "baku still", templateIndex(["Baku Still"], [], "products")).value, "Baku Still");
  assert.equal(advise("person", "baku still").value, "Baku Still");
  assert.equal(advise("company", "Kazino").value, "Kazino");
  assert.equal(advise("text", "palm bic ucun").value, "Palm Beach üçün");
  assert.equal(advise("text", "m³").value, "m³");
  assert.equal(advise("text", "m², 21.50 AZN").value, "m², 21.50 AZN");
});

test("correct internal omissions conservatively and keep grammatical polarity", () => {
  for (const [input, expected] of [
    ["surucu senedi teqdm etmedi", "Sürücü sənədi təqdim etmədi"],
    ["sifars gonderilmedi", "Sifariş göndərilmədi"],
    ["qeydiyyat nomresi sehv yazilmisdir", "Qeydiyyat nömrəsi səhv yazılmışdır"],
    ["bunu sehv yazmisam", "Bunu səhv yazmışam"],
    ["emekdaslarin senedleri qaydasindadir", "Əməkdaşların sənədləri qaydasındadır"],
    ["bu gun mene verilen tapsiriq yerine yetirildi", "Bu gün mənə verilən tapşırıq yerinə yetirildi"],
    ["men bu gun ise gele bilmedim", "Mən bu gün işə gələ bilmədim"],
    ["sirketden helli ile bagli komek istedim", "Şirkətdən həlli ilə bağlı kömək istədim"],
    ["yuk mashini helede gozleyir", "Yük maşını hələ də gözləyir"],
    ["surucu qeyde alinmayib", "Sürücü qeydə alınmayıb"],
    ["icaze verilmedi", "İcazə verilmədi"],
  ] as const) assert.equal(advise("text", input).value, expected, input);
});
