import { verb } from "./verbs";
import { fold, latin } from "./features";

// Match only complete inflected forms. Never invent a verb ending, change
// the tense or strip a negative suffix to make a word fit a dictionary.
const nouns = `
ərizə sorğu icmal əməliyyat bilet hesabat səfər imza çıxarış sənədləşmə əmr vəzifə
izahat qeydiyyatçı vaxt problem cihaz mexanik qrup əməkdaşlıq təlimat müştəri cavabdeh məktub
saxlanma yoxlayıcı qrafik avtomobil göstəriş karxana maşinist mütəxəssis nəticə sürət akt tonnaj
daşıma sərnişin ərazi məkan tikili obyekt məzuniyyət sürücü şofer mexanizm yükdaşıma şöbə
ton alət ünvan xəbərdarlıq ədəd nəfər operator işçi avadanlıq texnika tapşırıq yer
söz kömək yardım tələb həll sual cavab izah xidmət maşın mühəndis əməkdaş
əmək haqq rəhbər müdir bölmə iş növbə mühasib məlumat fəaliyyət icazə müraciət
rəhbərlik məsuliyyət əlaqə telefon nömrə ad soyad ata vəsiqə şəxs sahə məntəqə
anbar küçə şəhər qəsəbə kənd rayon bina qapı yol tərəf sənəd çıxış
giriş qeyd qeydiyyat düzəliş dəyişiklik çatışmazlıq təsdiq qaimə sifariş müqavilə şirkət təşkilat
müəssisə podratçı mal təchizatçı satıcı alıcı işarə təhvil təslim vəsait təmir işıq
xəta səhv səbəb yoxlama təklif sistem yazı düzəltmə mühafizə nəzarət qayda siyahı
məhsul yük daşınma tikinti material çəki avtonəqliyyat vasitə miqdar tərəzi qəbz layihə
reys göstərici nümunə məsələ dəyər ödəniş hündürlük uzunluq qutu dəst kisə metraj
saat tarix müddət gecikmə daş qum dəmir çınqıl
`.trim().split(/\s+/u);

const words = `
səni sənə sizi mənə məni sizinlə səninlə mənimlə onlarla özüm özünüz özümüz əlaqədar barədə belə vaxt
lakin amma dəqiq əgər təəssüf əlbəttə məncə xüsusilə məsələn beləliklə ümumiyyətlə həmçinin səbəbindən
mümkündürsə lazımdırsa mümkündür hazırdırsa yoxdursa varsa düzgündürsə tam düzgündür lazımdır həqiqətən
bəlkə yəni sənin onun məndə səndə bizdə sizdə məndən səndən bizimlə bizim sizin onlar onların özüm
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
const objects = new Set<string>();
const plurals = new Map<string, string>();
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

// Construct possessive forms on demand, for singular and plural nouns.
type Possessive = { value: string; row: string[] };
const owners = new Map<string, Possessive | null>();
const pending = new Map<string, (() => void)[]>();
function registerOwner(stem: string, ending: boolean, a: string, i: string) {
  const key = fold(stem);
  const tasks = pending.get(key) ?? [];
  tasks.push(() => {
    const base = stem + (ending ? "" : i);
    for (const suffix of ["", a, i, i + "n", "d" + a, "d" + a + "n", "l" + a]) {
      const row = ["m", "n", "m" + i + "z", "n" + i + "z"].map(end => base + end + suffix);
      for (const value of row) {
        const k = fold(value);
        const old = owners.get(k);
        if (old === undefined) owners.set(k, { value, row });
        else if (old?.value !== value) owners.set(k, null);
      }
    }
  });
  pending.set(key, tasks);
}

function possessiveForm(key: string) {
  for (let n = Math.max(2, key.length - 7); n < key.length; n++) {
    const prefix = key.slice(0, n);
    const tasks = pending.get(prefix);
    if (!tasks) continue;
    pending.delete(prefix);
    for (const build of tasks) build();
  }
  return owners.get(key);
}

const pronouns = ["mənim", "sənin", "bizim", "sizin"];
export function agreeOwner(pronoun: string, noun: string) {
  const owner = pronouns.indexOf(pronoun);
  if (owner < 0) return;
  prepare();
  const match = possessiveForm(fold(noun));
  // -ın/-in can mark the genitive without a second-person possessor.
  if (!match || match.value === match.row[1]) return;
  return match.row[owner];
}

export function isObject(word: string) {
  prepare();
  return objects.has(word);
}

export function singularNoun(plural: string) {
  prepare();
  return plurals.get(plural);
}

function nounForms(base: string) {
  const vowel = base.match(/[aıoueəiöü]/gu)?.at(-1);
  if (!vowel) return;
  const a = "aıou".includes(vowel) ? "a" : "ə";
  const i = "aı".includes(vowel) ? "ı" : "eəi".includes(vowel) ? "i" : "ou".includes(vowel) ? "u" : "ü";
  const ending = base.endsWith(vowel);
  const stem = soft[base] ?? base;
  registerOwner(stem, ending, a, i);
  objects.add(stem + (ending ? "n" : "") + i);
  objects.add(stem + (ending ? "s" : "") + i + "n" + i);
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
    if (plural) {
      plurals.set(base + plural, base);
      nounForms(base + plural);
    }
  }
  for (const base of locations) nounForms(base);
  for (const word of words) add(word);
  addVariant("necəsiz", "necəsiniz");
  add("mümkünsə");
  for (const phrase of ["heç vaxt", "heç kim", "heç nə", "hər hansı", "hər şey", "hər kəs", "hər bir", "bir az"]) {
    addVariant(phrase.replace(" ", ""), phrase);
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

const auxiliaries = new Map([
  ["qebul", "qəbul"], ["teqdim", "təqdim"], ["tesdiq", "təsdiq"], ["qeyd", "qeyd"],
  ["tehvil", "təhvil"], ["icaze", "icazə"], ["daxil", "daxil"], ["imtina", "imtina"],
]);
function compound(key: string) {
  if (key.length < 8) return;
  const joined = /^(qebul|teqdim|tesdiq|qeyd|tehvil|icaze|daxil|imtina)((?:ed|et|ol|ver|al).+)$/u.exec(key);
  if (joined) {
    const form = verb(joined[2]!);
    if (form) return auxiliaries.get(joined[1]!) + " " + form.value;
  }
  if (key.endsWith("ki")) {
    const form = verb(key.slice(0, -2));
    if (form?.row && /^(?:bil|bildir|iste|de|gor|dusun|yaz|sorus)/u.test(key)) return form.value + " ki";
  }
  return;
}

export function inflection(key: string) {
  if (key.length < 3 || key.length > 36) return;
  prepare();
  if (forms.has(key)) return forms.get(key) ?? undefined;
  return possessiveForm(key)?.value ?? verb(key)?.value ?? doubles.get(key) ?? variants.get(key) ?? compound(key);
}

const labels = new Map([["eded", "ədəd"], ["dest", "dəst"], ["kise", "kisə"], ["kiloqram", "kiloqram"],
    ["kilogram", "kiloqram"], ["metr", "metr"], ["kubmetr", "kubmetr"], ["kvadrat metr", "kvadrat metr"]]);
export function unitSpelling(raw: string) {
  return labels.get(latin(fold(raw))) ?? raw;
}
