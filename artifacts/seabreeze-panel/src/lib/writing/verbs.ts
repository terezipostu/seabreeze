import { fold } from "./features";

// Each row is a single tense and polarity, in mən / sən / o / biz / siz / onlar
// order. Agreement only selects a different column of the very same row.
type Row = [string, string, string, string, string, string];
type Form = { value: string; row?: Row };
const forms = new Map<string, Form | null>();
const variants = new Map<string, Form | null>();
const pending = new Map<string, string[]>();
const stems = new Map([["et", "ed"], ["get", "ged"], ["boşalt", "boşald"]]);
const roots = `
qaytar yüklə boşalt boşaldıl dəyişdir olun edil et get götür yoxlan çatdır göstəril imzalan alın apar
yazıl istə bil gecik gözlə yoxla ol başla qurtar gəl ver çat gətir burax göndər göstər qayıt al aparıl
bit saxla imzala işlə yaz gir çıx giril çıxar çıxarıl keç keçir keçiril dur dayan saxlan qal gör bax
de bildir düşün soruş hazırla hazırlan təsdiqlə təsdiqlən göndəril gözlən yoxlanıl
veril yüklən gətiril götürül başladıl qayıdıl çək çəkil hesabla hesablan aç açıl bağla bağlan
oxu öyrən danış dinlə düzəlt düzəldil sil silin seç seçil yarat yaradıl çatdırıl say sayıl
təkrarla təkrarlan gecikdir tamamla tamamlan dəyiş dəyişdiril yenilə yenilən
yetir bölün çatış daşı daşın yerləşdir yerləşdiril bildiril at yat otur qalx tap tapıl
baxıl soruşul ödən ödə inan axtar yolla yazdır gözət sür düş köçür köçürül
`.trim().split(/\s+/u);

// Index only roots at startup. Generate the paradigm when a word with a
// matching prefix actually occurs, never for arbitrary user-entered text.
for (const root of new Set(roots)) {
  const head = fold(stems.has(root) ? root.slice(0, -1) : root);
  const list = pending.get(head) ?? [];
  list.push(root);
  pending.set(head, list);
}

function put(map: Map<string, Form | null>, word: string, form: Form) {
  const key = fold(word);
  const old = map.get(key);
  if (old === undefined || old?.value !== form.value) map.set(key, old === undefined ? form : null);
}
function word(value: string) {
  put(forms, value, { value });
}
function row(values: Row) {
  for (const value of values) {
    if (value) put(forms, value, { value, row: values });
  }
}
function variant(input: string, value: string) {
  put(variants, input, forms.get(fold(value)) ?? { value });
}

function build(root: string) {
  const last = root.match(/[aıoueəiöü]/gu)!.at(-1)!;
  const front = "eəiöü".includes(last);
  const a = front ? "ə" : "a";
  const i = "aı".includes(last) ? "ı" : "eəi".includes(last) ? "i" : "ou".includes(last) ? "u" : "ü";
  const plural = "l" + a + "r";
  const k = front ? "k" : "q";
  const stem = (stems.get(root) ?? root) + (root.endsWith(last) ? "y" : "");
  const neg = root + "m" + a;
  const pastI = front ? "i" : "ı";

  for (const negative of [false, true]) {
    const base = negative ? neg : root;
    const vowel = negative ? pastI : i;
    const link = negative ? neg + "y" : stem;
    const past = base + "d" + vowel;
    row([past + "m", past + "n", past, past + k, past + "n" + vowel + "z", past + plural]);
    const present = (negative ? root + "m" : stem) + i + "r";
    const perfect = base + "m" + vowel + "ş";
    for (const [form, v] of [[present, i], [perfect, vowel]] as const) {
      const second = form === perfect ? form.slice(0, -1) : form;
      row([form + a + "m", second + "s" + a + "n", form, form + v + k,
        second + "s" + v + "n" + v + "z", form + plural]);
    }
    variant(perfect.slice(0, -1) + "s" + vowel + "z", perfect.slice(0, -1) + "s" + vowel + "n" + vowel + "z");
    const formal = perfect + "d" + vowel + "r";
    const perfectRow = forms.get(fold(perfect))?.row;
    if (perfectRow) put(forms, formal, { value: formal, row: perfectRow });
    const reported = link + vowel + "b";
    // -ıb can also introduce another verb. Never change it to a finite
    // first-person form just because a pronoun occurs earlier in the clause.
    row(["", "", reported, "", "", reported + plural]);
    word(reported + "s" + a + "n");
    word(reported + "s" + vowel + "n" + vowel + "z");
    const future = link + a + "c" + a;
    const softened = future + (front ? "y" : "ğ");
    row([softened + a + "m", future + k + "s" + a + "n", future + k, softened + pastI + k,
      future + k + "s" + pastI + "n" + pastI + "z", future + k + plural]);
    variant(future + "m", softened + a + "m");
    const indefinite = negative ? neg + "z" : stem + a + "r";
    const first = negative ? neg + "r" : indefinite;
    row([first + a + "m", indefinite + "s" + a + "n", indefinite, first + pastI + k,
      indefinite + "s" + pastI + "n" + pastI + "z", indefinite + plural]);
    // Participles retain their possessor. They are not finite predicates.
    for (const [part, v] of [[past + (front ? "y" : "ğ"), vowel], [softened, pastI]] as const) {
      for (const end of ["m", "n", "", "m" + v + "z", "n" + v + "z"]) word(part + v + end);
    }
    const must = base + "m" + a + "l" + pastI;
    const obligation: Row = [must + "y" + a + "m", must + "s" + a + "n", must + "d" + pastI + "r",
      must + "y" + pastI + k, must + "s" + pastI + "n" + pastI + "z", must + "d" + pastI + "r" + plural];
    row(obligation);
    put(forms, must + plural, { value: must + plural, row: obligation });
    const infinitive = base + "m" + a;
    word(infinitive + k);
    for (const ending of [a, pastI, pastI + "m", pastI + "n", pastI + "m" + pastI + "z", pastI + "n" + pastI + "z"]) {
      word(infinitive + (front ? "y" : "ğ") + ending);
    }
    for (const conditional of [base, past, reported, present, future + k, perfect]) word(conditional + "s" + a);
    word(link + a + "n");
    word(link + a + "nd" + a);
    word(link + vowel + "n");
    word(base + "s" + vowel + "n");
    word(link + a + "s" + pastI + "n" + pastI + "z");
    word(link + a + k);
    word(link + vowel + "m");
    if (negative) {
      for (const ending of ["", plural]) {
        for (const v of ["i", "u"]) variant(root + "m" + v + "y" + v + "b" + ending, reported + ending);
      }
    }
  }
}

export function verb(key: string) {
  if (key.length < 4 || key.length > 30) return;
  for (let n = 1; n <= Math.min(12, key.length - 1); n++) {
    const prefix = key.slice(0, n);
    const roots = pending.get(prefix);
    if (!roots) continue;
    pending.delete(prefix);
    for (const root of roots) build(root);
  }
  return forms.has(key) ? forms.get(key) ?? undefined : variants.get(key) ?? undefined;
}
