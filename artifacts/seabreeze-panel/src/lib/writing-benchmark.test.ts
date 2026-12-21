import test from "node:test";
import assert from "node:assert/strict";
import { CONSTRUCTION_PROJECTS } from "@workspace/scale";
import { advise, settledLabel, type WritingKind } from "./writing";
import { WritingSession } from "./writing/hybrid";

// Regression corpus, not a claim about production accuracy. Only synthetic
// entries and the 72 approved spellings. No operator history or remote requests.
type Row = { kind: WritingKind; raw: string; expected: string };
const cases: Row[] = [];
const add = (kind: WritingKind, raw: string, expected = raw) => cases.push({ kind, raw, expected });
const keyboard = (s: string) => s.toLocaleLowerCase("az").replaceAll("ə", "e")
  .replaceAll("ı", "i").normalize("NFD").replace(/\p{M}/gu, "");
for (const name of CONSTRUCTION_PROJECTS) {
  add("project", name);
  if (keyboard(name) !== name) add("project", keyboard(name), name);
}
for (const name of [
  "Metal profil", "PVC boru", "Keramik plitə", "Montaj köpüyü", "Qırmadaş", "Beton mikser", "Kafel yapışdırıcısı",
  "Taxta", "Çınqıl daşı", "Alçıpan", "Elektrik kabeli", "Bağlayıcı məftil", "Mərmər", "Faner", "Sement", "Torpaq",
  "Dolğu materialı", "Asfalt", "Armatur", "Suvaq qarışığı", "Qazbeton blok", "Metal boru", "Qırmızı kərpic",
  "Yuyulmuş qum", "Plastik boru", "Çınqıllı qum", "Beton blok", "Dəmir", "Şüşə", "Mineral yun",
]) add("material", keyboard(name), name);
for (const [raw, value] of [
  ["miami residens", "Miami Residence"], ["sky line", "Skyline"], ["sky-line", "Skyline"], ["caspian mayer", "Caspian Mayr"],
  ["biznes distrikt", "Business District"], ["kazino", "Royale Casino"], ["royal kazİno", "Royale Casino"],
  ["halfmun kazino", "Halfmoon Casino"], ["layt haus 2", "Light House 2"], ["Drim layner", "Dreamliner"],
  ["palm bic", "Palm Beach"], ["park rezidens 4", "Park Residence 4"], ["venetian harbor mol", "Venetian Harbour Mall"],
  ["riksos otel", "Rixos Hotel"], ["qarden rezidens", "Garden Residence"], ["praym rezidens 2", "Prime Residence 2"],
]) add("project", raw, value);
for (const [raw, value] of [
  ["Baku still", "Baku Steel Company"], ["baki stil kompani", "Baku Steel Company"], ["bakustill", "Baku Steel Company"],
  ["seabreeze construction", "SeaBreeze Construction"], ["si briz konstrakshn", "SeaBreeze Construction"],
  ["merkezi anbar", "Mərkəzi anbar"], ["NARDARAN INVEST", "Nardaran Invest"],
]) add("company", raw, value);
for (const [raw, value] of [
  ["mersedes bens", "Mercedes-Benz"], ["mercedes benz", "Mercedes-Benz"], ["shakman", "Shacman"],
  ["liebehrr", "Liebherr"], ["volvo", "Volvo"], ["kamas", "Kamaz"],
]) add("make", raw, value);
for (const first of ["İlkin", "Əli", "Səid", "Vüqar", "Rüstəm", "Hüseyn", "Nadir", "Elçin"]) {
  for (const surname of ["Əliyev", "Məmmədov", "Həsənli", "Bəylərov"]) {
    const person = first + " " + surname;
    add("person", person.toLocaleLowerCase("az").replace(" ", "  "), person);
  }
}
for (const [raw, expected] of [
  ["masin", "Maşın"], ["surucu", "Sürücü"], ["texnika", "Texnika"], ["avtomobil", "Avtomobil"],
]) for (const [tail, result] of [
  ["eraziye daxil oldu", "əraziyə daxil oldu"], ["eraziye daxil olmadi", "əraziyə daxil olmadı"],
  ["ise gelmedi", "işə gəlmədi"], ["hele gelmeyib", "hələ gəlməyib"],
  ["gozleyir", "gözləyir"], ["geri qayitdi", "geri qayıtdı"], ["tereziden kecdi", "tərəzidən keçdi"],
  ["eraziden cixdi", "ərazidən çıxdı"], ["eraziden cixmadi", "ərazidən çıxmadı"],
]) add("text", raw + " " + tail, expected + " " + result);
for (const [raw, expected] of [
  ["sened", "Sənəd"], ["qebz", "Qəbz"], ["qayime", "Qaimə"], ["yuk", "Yük"],
  ["avadanliq", "Avadanlıq"], ["material", "Material"],
]) for (const [tail, result] of [
  ["qebul edildi", "qəbul edildi"], ["qebul edilmedi", "qəbul edilmədi"],
  ["yoxlanildi", "yoxlanıldı"], ["tehvil verildi", "təhvil verildi"],
  ["gonderildi", "göndərildi"], ["geri qaytarildi", "geri qaytarıldı"],
  ["teqdim edilmedi", "təqdim edilmədi"], ["catismir", "çatışmır"],
]) add("text", raw + " " + tail, expected + " " + result);
for (const [quantifier, correct] of [["iki", "İki"], ["bir nece", "Bir neçə"], ["uc", "Üç"], ["dord", "Dörd"]]) {
  for (const [phrase, normalized] of [
    ["mashinlar geldi", "maşın gəldi"], ["reysler", "reys"], ["texnikalar", "texnika"],
    ["neferler gozleyir", "nəfər gözləyir"], ["suruculer", "sürücü"], ["senedler", "sənəd"],
    ["qeydler", "qeyd"], ["isciler", "işçi"], ["avtomobiller", "avtomobil"],
  ]) add("text", quantifier + " " + phrase, correct + " " + normalized);
}
for (const [vehicle, name] of [["машына", "Машина"], ["мошина", "Машина"]]) {
  for (const [phrase, fixed] of [
    ["вьехала на територию", "въехала на территорию"], ["выехала с територии", "выехала с территории"],
    ["ожыдает разгрузку", "ожидает разгрузку"], ["взвешенна", "взвешена"],
    ["не взвешенна", "не взвешена"], ["прибыл", "прибыла"], ["въехал", "въехала"],
    ["прибылаа на склад", "прибыла на склад"], ["выехал", "выехала"],
  ]) add("text", vehicle + " " + phrase, name + " " + fixed);
}
for (const [word, name] of [
  ["регестрация", "Регистрация"], ["праверка", "Проверка"], ["разгруска", "Разгрузка"],
  ["погруска", "Погрузка"], ["даставка", "Доставка"], ["заяка", "Заявка"],
]) for (const [phrase, fixed] of [
  ["завершенна", "завершена"], ["не завершенна", "не завершена"], ["требуеться", "требуется"],
  ["не требуеться", "не требуется"], ["севодня", "сегодня"], ["пока не завершена", "пока не завершена"],
]) add("text", word + " " + phrase, name + " " + fixed);
for (const [word, name] of [
  ["дакументы", "Документы"], ["наклодная", "Накладная"], ["номмер", "Номер"],
  ["територию", "территорию"], ["матерьялы", "материалы"], ["автомабиль", "Автомобиль"],
  ["прицеп", "Прицеп"], ["бетон", "Бетон"], ["щебень", "Щебень"],
]) {
  const object = name.toLowerCase();
  add("text", "пожалуста проверте " + word, "Пожалуйста, проверьте " + object);
  add("text", "проверте " + word, "Проверьте " + object);
  add("text", "Проверьте " + object);
}
for (const value of [
  "A-203", "10-AA-001", "07:59", "01.03.2026", "18 m³", "1.05 t", "37 650 kq", "35,1", "01/03", "B-001",
  "M-400", "AZ123AE", "CX-200", "CAS CI-200A", "90-AA-123", "12,5 t", "20 т", "07.11.2026 19:30", "Q-22/1",
  "support@example.org", "https://example.org/x", "example.xls", "A1-B2-C3", "M-100/5",
]) {
  add("text", value);
  add("text", "Yük qəbul edilmədi, " + value);
  add("text", "Груз не принят, " + value);
}
for (const raw of [
  "Park Residence", "Park Residence 45", "Palm Reach", "White Rose", "Garden Avenue", "Blue Towers", "Omega Center",
  "Star Industrial", "Caspian Holdings", "White Residence 2", "Seaside Villas", "Bright House 2", "Prime Residence 9",
  "Parking 13", "Dream Residence", "Skyline Apartments", "Garden Paradise", "Villa 204", "Rixos", "Orion Plaza",
]) add("project", raw);
for (const raw of [
  "Baku Steep Company", "Baku Steel Company ASC", "Nardaran İnşaat", "Orion Holding", "Naxçıvan ASC", "AZ-025",
  "Sea Stone MMC", "Xəzər Ltd.", "Qala Building", "Vista Metal MMC", "Əsas Group", "Modul Pay", "Fenix LLC", "K-22 MMC",
]) add("company", raw);

test("local spelling regression corpus with privacy, latency and error counts", async () => {
  let apiRequests = 0;
  const offline = new WritingSession(async () => { apiRequests++; throw new Error("Unexpected network"); }, () => false);
  const unique = new Set(cases.map(c => c.raw));
  assert.equal(unique.size, cases.length, "Duplicate input");
  assert.ok(cases.length >= 500);
  const times: number[] = [];
  const failures: Row[] = [];
  let corrected = 0, missed = 0, wrong = 0, unchanged = 0, falsePositives = 0;
  for (const row of cases) {
    const { kind, raw, expected } = row;
    const start = performance.now();
    const decision = advise(kind, raw);
    if (raw === decision.value && !decision.suggestions.length && !settledLabel(kind, raw)) {
      if (!offline.lookup(kind, raw, true)) void offline.suggest(kind, raw);
    }
    times.push(performance.now() - start);
    if (decision.value !== expected) {
      if (expected === raw) falsePositives++;
      else if (decision.value === raw) missed++;
      else wrong++;
      failures.push(row);
    } else if (expected === raw) unchanged++;
    else corrected++;
  }
  offline.close();
  times.sort((a, b) => a - b);
  console.log("Writing regression", JSON.stringify({
    unique: unique.size, cyrillic: cases.filter(c => /[а-яё]/iu.test(c.raw)).length, corrected, unchanged, wrong,
    missed, falsePositives, apiRequests, totalMs: +times.reduce((a, b) => a + b, 0).toFixed(2),
    p95Ms: +times[Math.floor(times.length * .95)].toFixed(3),
  }));
  for (const c of failures) console.log(c.raw + " -> " + advise(c.kind, c.raw).value + " (expected " + c.expected + ")");
  assert.equal(apiRequests, 0);
  assert.equal(falsePositives + wrong, 0);
  assert.ok(corrected >= (corrected + missed) * .95);
});

test("same corpus with an enabled assistant and empty glossary, measured via local mock only", async () => {
  // The panel backend may answer a lookup locally. These are not model calls,
  // Cloudflare usage figures or charges. Two passes simulate revisiting fields.
  const requests = new Set<string>();
  let calls = 0;
  const pilot = new WritingSession(async <T>(path: string, _signal: AbortSignal, data?: unknown) => {
    if (path.endsWith("/dictionary")) return { enabled: true, external: true, entries: [] } as T;
    assert.equal(path, "/api/writing/suggest");
    const { kind, original } = data as { kind: WritingKind; original: string };
    assert.ok(["make", "material", "project"].includes(kind));
    calls++;
    requests.add(kind + ":" + original);
    return { source: "local", suggestions: [] } as T;
  }, () => true);
  await pilot.refresh();
  for (let pass = 0; pass < 2; pass++) {
    for (const { kind, raw } of cases) {
      const { value, suggestions } = advise(kind, raw);
      if (raw !== value || suggestions.length || settledLabel(kind, raw) || pilot.lookup(kind, raw, true)) continue;
      await pilot.suggest(kind, raw);
    }
    assert.equal(calls, requests.size, "No duplicate lookups while cached");
  }
  pilot.close();
  assert.ok(calls > 0 && calls < cases.length);
  console.log("Writing simulated panel lookups", JSON.stringify({ cases: cases.length, passes: 2, calls, realNetwork: 0 }));
});
