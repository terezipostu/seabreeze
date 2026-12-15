// Regenerate in scripts/ with node --import tsx dev/train-writing.ts.
// Synthetic edits only. Never reads operational data, notes or personal names.
import { writeFileSync } from "node:fs";
import { CONSTRUCTION_PROJECTS } from "../../lib/scale/src/construction";
import { az } from "../../artifacts/seabreeze-panel/src/i18n/az";
import { distance, features, fold } from "../../artifacts/seabreeze-panel/src/lib/writing/features";
import { terms, materials, places } from "../../artifacts/seabreeze-panel/src/lib/writing/vocabulary";

const vocabulary = [...new Set([...terms, ...materials, ...places, ...CONSTRUCTION_PROJECTS].map(fold))].filter(x => x.length >= 5);
let seed = 7341;
const rand = (max: number) => ((seed = (1664525 * seed + 1013904223) >>> 0) >>> 3) % max;
function noise(word: string) {
  const i = rand(word.length - 1), a = word.slice(0, i), b = word.slice(i + 1);
  const letter = "aeioursnltm"[rand(11)]!;
  return [a + b, a + letter + word.slice(i), a + letter + b, a + b[0] + word[i] + b.slice(1)][rand(4)]!;
}

// A logistic pair classifier estimates whether two strings describe the same term.
// Include closely related but different words as hard negatives.
const samples: { x: number[]; y: number }[] = [];
function sample(a: string, b: string, y: number) {
  if (a !== b) samples.push({ x: features(a, b, distance(a, b, Math.max(a.length, b.length))), y });
}
for (const word of vocabulary) {
  const others = vocabulary.filter(w => w !== word && Math.abs(w.length - word.length) <= 3);
  const near = others.map(w => ({ w, d: distance(w, word, 5) })).sort((a, b) => a.d - b.d);
  for (let n = 0; n < 12; n++) {
    const typo = noise(word);
    sample(word.length >= 10 && n % 2 ? noise(typo) : typo, word, 1);
    const other = near[n % Math.min(5, near.length)]?.w;
    if (other) sample(n % 2 ? other : noise(other), word, 0);
  }
}
const weights = features("", "", 0).map(() => 0);
for (let epoch = 0; epoch < 110; epoch++) {
  for (let i = samples.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [samples[i], samples[j]] = [samples[j]!, samples[i]!];
  }
  for (const { x, y } of samples) {
    const p = 1 / (1 + Math.exp(-x.reduce((s, v, k) => s + v * weights[k]!, 0)));
    for (let k = 0; k < weights.length; k++) weights[k]! += 0.035 / (1 + epoch / 15) * (y - p) * x[k]!;
  }
}

// Adjacent word counts from the Azerbaijani panel and representative notes.
// Only retain recurring words or words from the reviewed domain vocabulary.
const examples = [
  "işçi işə getdi", "sürücü işə gecikdi", "işçi işə başladı", "sürücü isə sənədi təqdim etmədi",
  "maşın isə ərazidədir", "gecə isə bir maşın gəldi", "mən isə bu gün işə gələ bilmədim",
  "yük maşını əraziyə daxil olmadı", "yük maşını növbə gözləyir", "sürücü sənədi imzalamadı",
  "yük qəbul olunmadı", "yük sürücüyə geri qaytarıldı", "sənədlər təqdim edilməyib",
  "nəqliyyat vasitəsinin qeydiyyat nişanı", "sürücü əraziyə daxil olmaq istəyir",
  "sürücü sənədi təqdim edib", "sənədlər qaydasındadır", "sənədlər geri qaytarıldı",
  "maşın əraziyə daxil olmayıb", "maşın əraziyə daxil olub", "yük təhvil verilməyib",
  "sənədlər təhvil verilmədi", "sənəd qəbul edilib", "yük qəbul olunub", "çəki qeyd olunmayıb",
  "bu gün işə gəlmədi", "mən bu gün işə gəlmədim", "sürücü işə gəldi", "işçilər növbəyə gəlmədi",
  "təhlükəsizlik texnikası", "maşın əraziyə daxil olmadı", "yük maşını gəlib", "yük maşınları ərazidədir",
  "sürücü sənədin nömrəsini səhv yazıb", "operator icazə vermədi", "məsələ həll olundu",
  "icazə verilmədi", "sənəd təhvil verildi", "sənədlər təqdim edildi", "yük anbarda təhvil verildi",
  "texnikanın təmiri başa çatdı", "texnika nasaz vəziyyətdədir", "texnika işlək vəziyyətdədir",
  "sənədlər imzalanmayıb", "zəhmət olmasa sənədi yoxlayın", "göndərilən sənədlər təqdim edildi",
  "bir neçə maşın gəldi", "bir neçə sürücü gözləyir", "nəqliyyat vasitəsi ərazidən çıxdı",
  "gündüz növbəsində qeyd edilib", "podratçı şirkət tərəfindən göndərilib", "gecə növbəsində qeyd olunub",
  "məlumat üçün bildirirəm ki", "xahiş edirəm ki", "sürücü sənədi təqdim etdi", "icazə verildi",
  "maşın əraziyə daxil oldu", "yük maşını ərazidən çıxdı", "yük boşaldıldı", "sürücü sənədi təqdim etmədi",
  "sənəd təqdim edildi", "layihə üçün maşın gəldi", "layihə üzrə material gətirildi", "yeni sənəd yoxdur",
  "maşın nömrəsi səhv yazılıb", "qeydiyyat nömrəsi səhv qeyd edilib", "tərəzi çəkisi səhv göstərilib",
  "yük maşını tərəzidə çəkildi", "maşın hələ ərazidədir", "qaimə nömrəsi düzgün yazılmayıb",
  "maşının çəkisi yoxlanıldı", "yük anbara təhvil verildi", "yük qəbul edilmədi", "işçi əraziyə daxil olub",
  "material mərkəzi anbara göndərildi", "xahiş edirəm düzəliş edilsin", "nəqliyyat vasitəsi əraziyə buraxıldı",
  "sürücü növbədə gözləyir", "yük yoxlanıldı", "yük qəbul edildi", "tərəzi qəbzi təqdim olunmayıb",
];
const sentences = [...Object.values(az), ...examples].map(line => line.toLocaleLowerCase("az").match(/[a-zəçşğıöü]+/gu) ?? []);
const counts = new Map<string, number>();
for (const line of sentences) for (const word of line) counts.set(word, (counts.get(word) ?? 0) + 1);
// Expand the word index with attested work vocabulary and inflected verbs.
// Store full forms so selecting the right diacritics never changes tense or polarity.
const extra = `
isə amma geri qaytarıldı nişanı imzalamadı istəyir gələ getdi gecikdi başladı
mən sən biz siz bu ki gün dünən bazar ertəsi səhər axşam axşamı günorta gecikmə haqqında
şirkətindən şirkətinə şirkətində şirkətdən şirkətə şirkətdə şirkətinin göndərişi ilə göndərilib
növbəyə növbədən növbəni işə işdə işdən işin işçisi işçiləri işçilərin maşınlar maşını maşınları sürücüyə vəsiqə vəsiqəsi
qırmızı ağ qara yaşıl sarı mavi böyük kiçik xırda təmiz qarışıq yaş quru tikinti təmir dəmir polad
qumu çınqılı sementi materialın torpağın armaturun kub metr min ədəd ədədi üzərində qalıb qalan
təhlükəsizlik texnikası qaydaları ilə bağlı uyğun deyil həll olundu çatıb lazımdır qeydiyyatçı
gəlməyib gəlməyiblər getməyib getməyiblər çıxmayıblar gəlib gəliblər gedib gediblər çıxıb çıxıblar
olublar olmayıblar olmadılar gəlmədilər getdilər getmədilər çıxmadılar daxil işıq gecikib
yazıb edilib edib verib gətirib aparıb alıb imzalayıb yoxlayıb görüb deyib bildirib ödəyib
`.trim().split(/\s+/u);
for (const [stem, suffix] of [
  ["yaz", "dı"], ["al", "dı"], ["burax", "dı"], ["apar", "dı"], ["ol", "du"], ["çıx", "dı"],
  ["ver", "di"], ["et", "di"], ["gəl", "di"], ["get", "di"], ["gətir", "di"], ["gör", "dü"],
  ["yoxla", "dı"], ["işlə", "di"], ["imzala", "dı"], ["ödə", "di"], ["ölç", "dü"], ["saxla", "dı"],
] as const) {
  const front = suffix === "di" || suffix === "dü";
  for (const base of [stem + suffix, stem + (front ? "mədi" : "madı")]) {
    extra.push(base, base + "m", base + "n", base + (front ? "k" : "q"), base + (front ? "lər" : "lar"));
  }
}
const words = [...new Set([...terms, ...extra, ...materials.map(x => x.toLocaleLowerCase("az")).filter(x => !x.includes(" ")),
  ...[...counts].filter(([word, count]) => word.length >= 5 && count >= 3 && /[əçşğıöü]/u.test(word)).map(([word]) => word)])].sort();
const ids = new Map(words.map((w, i) => [w, i]));
const pairs = new Map<string, number>();
for (const line of sentences) for (let i = 1; i < line.length; i++) {
  const a = ids.get(line[i - 1]!), b = ids.get(line[i]!);
  if (a === undefined || b === undefined) continue;
  const pair = a + "." + b;
  pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
}
const model = { weights: weights.map(x => +x.toFixed(6)), words, pairs: Object.fromEntries(pairs) };
writeFileSync(new URL("../../artifacts/seabreeze-panel/src/lib/writing/model.json", import.meta.url), JSON.stringify(model) + "\n");
console.log({ pairs: pairs.size, vocabulary: words.length, samples: samples.length, weights: model.weights });
