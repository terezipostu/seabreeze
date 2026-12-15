import { fold, latin } from "./features";

// Match only complete inflected forms. Never invent a verb ending, change
// the tense or strip a negative suffix to make a word fit a dictionary.
const nouns = `
tapşırıq yer söz kömək yardım tələb həll sual cavab izah izahat xidmət
sürücü maşın işçi operator mühəndis mütəxəssis əməkdaş əmək haqq rəhbər müdir
bölmə şöbə iş vəzifə növbə mühasib əməkdaşlıq məlumat xidmət fəaliyyət icazə
müraciət rəhbərlik məsuliyyət əlaqə telefon nömrə ünvan ad soyad ata vəsiqə şəxs
sahə məntəqə ərazi anbar küçə şəhər qəsəbə kənd rayon bina qapı yol tərəf
sənəd sənədləşmə çıxış giriş qeyd qeydiyyat düzəliş dəyişiklik çatışmazlıq təsdiq
qaimə akt sifariş müqavilə şirkət təşkilat müəssisə podratçı mal təchizatçı müştəri
satıcı alıcı işarə təhvil təslim vəsait avadanlıq təmir işıq xəta səhv səbəb
yoxlama təklif nəticə sistem yazı düzəltmə xəbərdarlıq mühafizə nəzarət qayda siyahı
məhsul yük daşınma tikinti obyekt material texnika çəki avtonəqliyyat vasitə miqdar
tərəzi qəbz layihə reys göstərici nümunə məsələ dəyər ödəniş sürət hündürlük uzunluq
qutu dəst kisə metraj ton saat tarix müddət gecikmə daş qum dəmir çınqıl
`.trim().split(/\s+/u);

const words = `
salam necəsən necəsiniz təşəkkür sağ olun sabahınız xeyir axşamınız hörmətlə
bunu necə harada kimə niyə sizə sizin sizi sizdən bizim bizə bizdən mənim mənə məndən burada orada bizimlə
lazım bilmirəm bilirəm bilmədim bilmədik biləcəyəm bilməyəcəyəm
gələ gəlmək gedə getmək edə yaza yazmaq gömrük riayət yerinə yetirildi
verilən tapşırılan verilmiş adım deyilmişdir verdim verildi yazdığım düzgünlük
çünki artıq hazır hələlik heç hər hansı ümumiyyətlə mümkün lazımdır lazımi
açıq bağlı uyğun düzgün düzgünlük digər mövcud mövcuddur xüsusi ümumi məsul
vaxtında normal mümkün deyil çox zəif zəifdir güclü yaxşı vəziyyətdə həll
istifadəçi işçilər işində xidməti xidmətdə xidmətləri daimi dərhal təcili
şəxsi nəqliyyat təmin təhlükəsizlik qaydasında qüsurlu nasaz əlavə təkrar
aşağı yuxarı görülüb görülməyib çatışmır çatışmayan tamamlanıb tamamlanmayıb
baş başa davam bitib bitməyib görülməsi aparılmadı aparıldı aparılmayıb
aparılıb aparılır aparılsın aparılmalıdır aparılacaq göndərilməlidir yoxlanmalıdır
gözləyir gözləyirlər gözlədilər gözləyirdilər gəlirlər gedirlər gəliblər
verəsiniz yoxlayasınız edəsiniz göndərəsiniz verilməyən verilməlidir alınmalıdır
yazmağa yazmaq etmək lazımdır olunur düzəltmək dəyişmək icazəsiz tələb
tərəfindən göndərən qəbul edən göndərilmiş göndərilməyən göndərilən göndərilməyib
qarşısında içəridə içində çöldə xaricində önündə əvəzinə əvvəlcə sonra həmin
hazırdır buraxılsın buraxılmasın yoxlayın edin zəhmət olmasa edin diqqət
ədəd qədər ayrıca birbaşa qalır düzgünlük düzgün yazılış qırılmış xırdalanmış
səhvən düzəlişlər həqiqətən
qırmızı ağ qara sarı yaşıl göy təmiz çirkli kiçik böyük ağır yüngül
armatur daşın plastik polad dəmir metal profil boru sement qum beton çınqıl daş
tikilmiş söküntü fəhlə baş nəzarətçi növbətçi maşinist müavin
`.trim().split(/\s+/u);
const locations = ["Bakı", "Nardaran", "Sumqayıt", "Abşeron", "Bilgəh", "Sabunçu", "Mərdəkan", "Şüvəlan", "Buzovna", "Azərbaycan"];
const soft: Record<string, string> = {
  avadanlıq: "avadanlığ", tapşırıq: "tapşırığ", işıq: "işığ", əmək: "əməy", haqq: "haqq", rəhbərlik: "rəhbərliy",
  dəyişiklik: "dəyişikliy", çatışmazlıq: "çatışmazlığ", hündürlük: "hündürlüy", uzunluq: "uzunluğ",
};
const forms = new Map<string, string | null>();
function add(word: string) {
  const key = fold(word);
  const old = forms.get(key);
  forms.set(key, old === undefined || old === word ? word : null);
}

// Accept a wrong case vowel only for an otherwise complete known noun.
// Keep variants separate so a genuine spelling always takes precedence.
const variants = new Map<string, string | null>();
function addVariant(typed: string, target: string) {
  const key = fold(typed);
  const old = variants.get(key);
  variants.set(key, old === undefined || old === target ? target : null);
}

function nounForms(base: string) {
  const vowel = base.match(/[aıoueəiöü]/gu)?.at(-1);
  if (!vowel) return;
  const a = "aıou".includes(vowel) ? "a" : "ə";
  const i = "aı".includes(vowel) ? "ı" : "eəi".includes(vowel) ? "i" : "ou".includes(vowel) ? "u" : "ü";
  const ending = base.endsWith(vowel);
  const stem = soft[base] ?? base;
  if (base.length >= 4) {
    const other = a === "a" ? "ə" : "a";
    const dative = stem + (ending ? "y" : "");
    addVariant(dative + other, dative + a);
    for (const end of ["", "n"]) {
      const target = base + "d" + a + end;
      addVariant(base + "d" + other + end, target);
      if (/[çfhkpsşt]$/u.test(base)) addVariant(base + "t" + a + end, target);
    }
  }
  const possessive = stem + (ending ? "s" : "") + i;
  for (const form of [base, stem + (ending ? "y" : "") + a, stem + (ending ? "n" : "") + i,
    stem + (ending ? "n" : "") + i + "n", base + "d" + a, base + "d" + a + "n",
    base + (ending ? "yl" : "l") + a, possessive, possessive + "n" + a, possessive + "n" + i,
    possessive + "n" + i + "n", possessive + "nd" + a, possessive + "nd" + a + "n"]) add(form);
  // Locative with a third-person predicate: ərazidədir, qaydasındadır.
  const copula = a === "ə" ? "dir" : "dır";
  add(base + "d" + a + copula);
  add(possessive + "nd" + a + copula);
  return "l" + a + "r";
}

let initialized = false;
function prepare() {
  if (initialized) return;
  initialized = true;
  for (const base of nouns) {
    const plural = nounForms(base);
    if (plural) nounForms(base + plural);
  }
  for (const base of locations) nounForms(base);
  for (const word of words) add(word);
  for (const root of ["qaytar", "yüklə", "boşalt", "boşaldıl", "dəyişdir", "olun", "edil", "et", "get",
    "götür", "yoxlan", "çatdır", "göstəril", "imzalan", "alın", "apar", "yazıl", "istə", "bil", "gecik", "gözlə", "yoxla", "ol", "başla", "qurtar", "gəl", "ver", "çat", "gətir",
    "burax", "göndər", "göstər", "qayıt", "al", "aparıl", "bit", "saxla", "imzala", "işlə", "yaz"]) {
    const last = root.match(/[aıoueəiöü]/gu)!.at(-1)!;
    const front = "eəiöü".includes(last);
    const past = "aı".includes(last) ? "dı" : "ieə".includes(last) ? "di" : "ou".includes(last) ? "du" : "dü";
    const i = past.slice(1);
    // Process positive and negative forms independently, including
    // the colloquial -miyib spelling. Never infer or drop the negation.
    const stem = root === "get" ? "ged" : root === "et" ? "ed" : root === "boşalt" ? "boşald" : root;
    const positive = stem + (/[aıoueəiöü]$/u.test(root) ? "y" : "") + i + "b";
    const negative = root + (front ? "məyib" : "mayıb");
    for (const ending of ["", front ? "lər" : "lar"]) {
      add(positive + ending);
      add(negative + ending);
      addVariant(root + "miyib" + ending, negative + ending);
    }
    for (const ending of ["", "d" + i + "r", front ? "əm" : "am", front ? "ik" : "ıq"]) {
      add(root + "m" + i + "ş" + ending);
      add(root + (front ? "məmiş" : "mamış") + ending);
    }
    for (const ending of ["", "m", "n", front ? "k" : "q", front ? "lər" : "lar"]) {
      add(root + past + ending);
      add(root + (front ? "mədi" : "madı") + ending);
    }
  }
}

// A repeated letter or missing doubled consonant is accepted only if it
// points to one whole known word. Correctly spelled words win first.
const doubles = new Map<string, string | null>();
export function indexDoubledLetters(vocabulary: readonly string[]) {
  for (const word of vocabulary) {
    const key = fold(word);
    if (key.length < 6 || !/([a-z])\1/u.test(key)) continue;
    const single = key.replace(/([a-z])\1/gu, "$1");
    const old = doubles.get(single);
    doubles.set(single, old === undefined || old === word ? word : null);
  }
}

export function inflection(key: string) {
  if (key.length < 3 || key.length > 36) return;
  prepare();
  if (forms.has(key)) return forms.get(key) ?? undefined;
  return doubles.get(key) ?? variants.get(key) ?? undefined;
}

const labels = new Map([["eded", "ədəd"], ["dest", "dəst"], ["kise", "kisə"], ["kiloqram", "kiloqram"],
    ["kilogram", "kiloqram"], ["metr", "metr"], ["kubmetr", "kubmetr"], ["kvadrat metr", "kvadrat metr"]]);
export function unitSpelling(raw: string) {
  return labels.get(latin(fold(raw))) ?? raw;
}
