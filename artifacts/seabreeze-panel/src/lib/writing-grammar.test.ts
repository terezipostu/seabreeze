import test from "node:test";
import assert from "node:assert/strict";
import { fold } from "./writing/features";
import { advise, liveCorrection } from "./writing";

function examples(rows: [string, string][]) {
  for (const [input, expected] of rows) {
    const actual = advise("text", input).value;
    assert.equal(actual, expected, input);
    assert.equal(advise("text", actual).value, expected, "rechecking " + expected);
  }
}

test("a single explicit subject controls person and number, preserving tense and negation", () => {
  examples([
    ["men senedi yoxladi", "Mən sənədi yoxladım"],
    ["biz bu gun ise geldim", "Biz bu gün işə gəldik"],
    ["sen senedi imzaladim", "Sən sənədi imzaladın"],
    ["siz eraziye daxil oldun", "Siz əraziyə daxil oldunuz"],
    ["men ise gelmeyecek", "Mən işə gəlməyəcəyəm"],
    ["biz senedi gondermemisem", "Biz sənədi göndərməmişik"],
    ["biz yukleri qebul edirem", "Biz yükləri qəbul edirik"],
    ["men bu gun islemirik", "Mən bu gün işləmirəm"],
    ["siz sabah senedi gondereceksen", "Siz sabah sənədi göndərəcəksiniz"],
    ["biz icaze vermemelidir", "Biz icazə verməməliyik"],
    ["men bu gun ise gede bilmir", "Mən bu gün işə gedə bilmirəm"],
    ["men geldik, siz isə getdim", "Mən gəldim, siz isə getdiniz"],
    ["men senedi yoxladin. biz imza atdim", "Mən sənədi yoxladım. Biz imza atdıq"],
  ]);
});

test("restore inflected forms for requests, reports and future work", () => {
  examples([
    ["senedleri gonderin", "Sənədləri göndərin"],
    ["biz qeydiyyati yoxlayacagiq", "Biz qeydiyyatı yoxlayacağıq"],
    ["biz her gun isleyirik", "Biz hər gün işləyirik"],
    ["biz ise getmeyeceyik", "Biz işə getməyəcəyik"],
    ["tesdiq etmemisiniz", "Təsdiq etməmisiniz"],
    ["icaze verilmemisdir", "İcazə verilməmişdir"],
    ["surucu daxil olmuyub", "Sürücü daxil olmayıb"],
    ["men senedi imzalamaliyam", "Mən sənədi imzalamalıyam"],
    ["masinlarin cekisi yoxlanilmalidir", "Maşınların çəkisi yoxlanılmalıdır"],
    ["menim senedi yoxlamagim lazimdir", "Mənim sənədi yoxlamağım lazımdır"],
    ["men sabah geleceyem", "Mən sabah gələcəyəm"],
    ["sizin ucun bu gun 3 senedler hazirlamisam", "Sizin üçün bu gün 3 sənəd hazırlamışam"],
    ["men size melumat verecem", "Mən sizə məlumat verəcəyəm"],
    ["men ise gelmeyecem", "Mən işə gəlməyəcəyəm"],
  ]);
});

test("possessive forms include case, plural and pronoun agreement", () => {
  examples([
    ["menim senedlerimde sehv var", "Mənim sənədlərimdə səhv var"],
    ["bizim masinlarimiz erazidedir", "Bizim maşınlarımız ərazidədir"],
    ["sizin muracietiniz qebul edildi", "Sizin müraciətiniz qəbul edildi"],
    ["sizin muqavileniz imzalanib", "Sizin müqaviləniz imzalanıb"],
    ["bizim erizemiz tesdiqlenmeyib", "Bizim ərizəmiz təsdiqlənməyib"],
    ["bizim senedim catismir", "Bizim sənədimiz çatışmır"],
    ["menim senedlerimizde sehv var", "Mənim sənədlərimdə səhv var"],
    ["men ucun sened hazirlayin", "Mənim üçün sənəd hazırlayın"],
    ["siz ucun icaze aldim", "Sizin üçün icazə aldım"],
    ["senin tapsirigini yerine yetirdim", "Sənin tapşırığını yerinə yetirdim"],
    ["bizim suruculerimize melumat verildi", "Bizim sürücülərimizə məlumat verildi"],
  ]);
});

test("quantities govern count nouns and unambiguous nonhuman predicates", () => {
  examples([
    ["7 eded qaimeler gonderildiler", "7 ədəd qaimə göndərildi"],
    ["bes nefer isciler geldi", "Beş nəfər işçi gəldi"],
    ["iki yuk masinlari eraziden cixdilar", "İki yük maşını ərazidən çıxdı"],
    ["3 eded texnikalar temire gonderildiler", "3 ədəd texnika təmirə göndərildi"],
    ["dunen uc muqavileler imzalandilar", "Dünən üç müqavilə imzalandı"],
    ["4 senedler teqdim edilmediler", "4 sənəd təqdim edilmədi"],
    ["bir nece sorgular tesdiqlenmeyibler", "Bir neçə sorğu təsdiqlənməyib"],
    ["5 masinlar gozleyirler", "5 maşın gözləyir"],
    ["2 eded yuk masinlari eraziye daxil olmadilar", "2 ədəd yük maşını əraziyə daxil olmadı"],
    ["biz 3 senedler imzaladiq", "Biz 3 sənəd imzaladıq"],
  ]);
});

test("clause boundaries, connectors and introductory phrases", () => {
  examples([
    ["surucu gelmedi cunki icaze verilmeyib", "Sürücü gəlmədi, çünki icazə verilməyib"],
    ["bildirirem ki surucu geldi", "Bildirirəm ki, sürücü gəldi"],
    ["melumat ucun bildiririk ki yuk qebul edilib", "Məlumat üçün bildiririk ki, yük qəbul edilib"],
    ["xahis edirik ki melumatlari deqiq yoxlayasiniz", "Xahiş edirik ki, məlumatları dəqiq yoxlayasınız"],
    ["zehmet olmasa senedleri gonderin", "Zəhmət olmasa, sənədləri göndərin"],
    ["mal geldi lakin sened catismir", "Mal gəldi, lakin sənəd çatışmır"],
    ["surucu senedleri yoxlayib amma imzalamayib", "Sürücü sənədləri yoxlayıb, amma imzalamayıb"],
    ["eger icaze verilibse masin daxil ola biler", "Əgər icazə verilibsə, maşın daxil ola bilər"],
    ["eger mumkundurse mene melumat verin", "Əgər mümkündürsə, mənə məlumat verin"],
    ["teessuf ki hele cavab yoxdur", "Təəssüf ki, hələ cavab yoxdur"],
    ["salam necesiz?", "Salam, necəsiniz?"],
    ["bilmek isteyirem ki niye gecikme var", "Bilmək istəyirəm ki, niyə gecikmə var"],
    ["men dedim ki surucu gelmedi", "Mən dedim ki, sürücü gəlmədi"],
  ]);
});

test("distinguish separate particles, case endings and vowel harmony in questions", () => {
  examples([
    ["men de senedi gonderdim", "Mən də sənədi göndərdim"],
    ["mende ise gedirem", "Mən də işə gedirəm"],
    ["mende sened yoxdur", "Məndə sənəd yoxdur"],
    ["mende 2 eded qaimeler var", "Məndə 2 ədəd qaimə var"],
    ["sened hazirdir mi?", "Sənəd hazırdırmı?"],
    ["masin eraziye daxil oldu mu?", "Maşın əraziyə daxil oldumu?"],
    ["senedi imzaladiniz mi?", "Sənədi imzaladınızmı?"],
    ["gecikme olacaqmi?", "Gecikmə olacaqmı?"],
    ["sorgunu gondermisiniz?", "Sorğunu göndərmisiniz?"],
  ]);
});

test("do not transfer agreement across subjects, quotations, codes or newlines", () => {
  for (const s of [
    "Mən və sən bu gün işə gəldik", "Mən gələndə sürücü getdi", "Mənim işim bitdi",
    "Mən də gəlmək istəyirəm", "Məndə sənəd yoxdur", "Mən sənə dedim ki, sürücü gəlmədi",
    "Biz ikimiz də işə gəldik", "Siz və mən sənədi imzaladıq", "Mən istəyirəm ki, siz də gələsiniz",
    "Mən gördüm ki, sənədlər çatışmır", "Siz sənədi gətirdiniz, mən yoxladım",
    "Mən 10-AA-123 nömrəli maşını gördüm", "Sənəd 12.05.2026 08:30-da qəbul edildi.",
    "90-AA-123 / M-400 12,5 t", "CAS CI-200A", "https://example.org/q?men=geldim",
    "Xahiş edirəm ki, sənədi yoxlayın", "Siz\nSürücü gəldi", "Siz mənə kömək etdiniz",
    "Biz üç sənəd göndərdik", "Bu gün 2 maşın və 3 texnika gəldi", "Bizim sürücülərimiz işləyirlər",
    "Mən sürücü gələndə işdə idim", "Mən «sənədi yoxladın» dedim", "Sizin üçün 2 ton yük gətirildi",
  ]) assert.equal(advise("text", s).value, s, s);
});

test("shared checks apply on live edits, blur and search, leaving identity fields alone", () => {
  const raw = "biz senedi gondermedim";
  for (const kind of ["text", "query", "place", "material", "company", "project", "make"] as const) {
    assert.equal(advise(kind, raw).value, "Biz sənədi göndərmədik", kind);
  }
  assert.equal(advise("option", raw).value, raw);
  assert.equal(advise("person", "men geldim").value, "Men Geldim");
  const s = raw + " \n10-AA-123";
  const value = "Biz sənədi göndərmədik \n10-AA-123";
  assert.deepEqual(liveCorrection("text", s, s.indexOf("\n")), { value, caret: value.indexOf("\n") });
  assert.equal(advise("text", "Kazino ucun 3 qaimeler geldi", [], "Kazino").value, "Kazino üçün 3 qaimə gəldi");
});

test("subject agreement starts again after short time phrases and contrasting clauses", () => {
  examples([
    ["bu gun men senedi yoxladi", "Bu gün mən sənədi yoxladım"],
    ["dunen biz senedi gonderdi", "Dünən biz sənədi göndərdik"],
    ["men gozleyirem amma sen gelmedi", "Mən gözləyirəm, amma sən gəlmədin"],
    ["men senedi aldim lakin siz imzalamadi", "Mən sənədi aldım, lakin siz imzalamadınız"],
    ["biz sizinle elaqe saxlayacagiq", "Biz sizinlə əlaqə saxlayacağıq"],
    ["men sene melumat vererem", "Mən sənə məlumat verərəm"],
    ["biz ise gelmerem", "Biz işə gəlmərik"],
    ["sizin muracietinize baxilib", "Sizin müraciətinizə baxılıb"],
    ["siz erizeni gondermisiz", "Siz ərizəni göndərmisiniz"],
    ["menim gorduyum masin", "Mənim gördüyüm maşın"],
    ["bizim yoxladigimiz senedler", "Bizim yoxladığımız sənədlər"],
    ["sizin imzalayacaginiz muqavile", "Sizin imzalayacağınız müqavilə"],
    ["emekdaslarin getirmediyi senedler", "Əməkdaşların gətirmədiyi sənədlər"],
    ["men biliremki sen geldin", "Mən bilirəm ki, sən gəldin"],
    ["biz qeyd edirik ki hecbir sened yoxdur", "Biz qeyd edirik ki, heç bir sənəd yoxdur"],
    ["biz yukleri qebuletmedik", "Biz yükləri qəbul etmədik"],
    ["sabah senedi teqdimedeceyik", "Sabah sənədi təqdim edəcəyik"],
    ["sorgu tesdiqedilmeyib", "Sorğu təsdiq edilməyib"],
    ["hecvaxt bele olmayib", "Heç vaxt belə olmayıb"],
    ["herhansi bir gecikme yoxdur", "Hər hansı bir gecikmə yoxdur"],
  ]);
});

test("avoid resolving grammatical ambiguity by deleting or inventing a fact", () => {
  for (const s of [
    "Mənim adıma sənəd göndərildi", "Mənim sənədi göndərməyim lazımdır",
    "Mən və siz sənədləri imzaladıq", "Dünən mən və sən bu barədə danışdıq",
    "Mən 3 sənədi gətirdim", "3 sənədi sürücülər gətirdilər", "Biz sənədləri təqdim etməyəcəyik",
    "Sən de görüm, bu sənəd kimindir?", "Siz də gəldiniz", "Bizdə 2 maşın var",
    "Görəsən, mən də gəlim?", "Mənim sürücümün adı", "Sizin müqavilənizin nömrəsi", "Hər şey qaydasındadır",
    "A.B. 01.02.2026", "https://example.com/q?x=15", "12,5 t, 18 m³", "A-10, B-21",
  ]) assert.equal(advise("text", s).value, s, s);
});

test("separate the actor from a counted object and inflect question particles after agreement", () => {
  examples([
    ["Sürücülər 2 sənəd təqdim etdilər", "Sürücülər 2 sənəd təqdim etdilər"],
    ["İşçilər 3 maşın gətirdilər", "İşçilər 3 maşın gətirdilər"],
    ["Biz 3 maşını göndərdik", "Biz 3 maşını göndərdik"],
    ["biz 2 eded senedler imzaladi", "Biz 2 ədəd sənəd imzaladıq"],
    ["sabah 3 yeni qaimeler gonderilecekler", "Sabah 3 yeni qaimə göndəriləcək"],
    ["siz senedi yoxladi mi?", "Siz sənədi yoxladınızmı?"],
    ["siz senedi yoxladimi?", "Siz sənədi yoxladınızmı?"],
    ["sən de işə getdin", "Sən də işə getdin"],
    ["biz aldilar", "Biz aldıq"],
    ["men aldi", "Mən aldım"],
    ["men senedi gondermisdir", "Mən sənədi göndərmişəm"],
    ["biz getirmemelidirler", "Biz gətirməməliyik"],
    ["biz bildirdik ki masin geldi", "Biz bildirdik ki, maşın gəldi"],
    ["siz ne vaxt gedeceksiniz?", "Siz nə vaxt gedəcəksiniz?"],
  ]);
});

// Independent reference spellings, including both sides of vowel harmony.
test("conjugation matrix preserves the original tense and polarity across persons", () => {
  const sentences = `
gəldim gəldin gəldi gəldik gəldiniz gəldilər
getdim getdin getdi getdik getdiniz getdilər
gördüm gördün gördü gördük gördünüz gördülər
oxudum oxudun oxudu oxuduq oxudunuz oxudular
aldım aldın aldı aldıq aldınız aldılar
olmadım olmadın olmadı olmadıq olmadınız olmadılar
görmədim görmədin görmədi görmədik görmədiniz görmədilər
gəlirəm gəlirsən gəlir gəlirik gəlirsiniz gəlirlər
edirəm edirsən edir edirik edirsiniz edirlər
işləyirəm işləyirsən işləyir işləyirik işləyirsiniz işləyirlər
sürürəm sürürsən sürür sürürük sürürsünüz sürürlər
yoxlamıram yoxlamırsan yoxlamır yoxlamırıq yoxlamırsınız yoxlamırlar
görmürəm görmürsən görmür görmürük görmürsünüz görmürlər
gedirəm gedirsən gedir gedirik gedirsiniz gedirlər
yazıram yazırsan yazır yazırıq yazırsınız yazırlar
gedəcəyəm gedəcəksən gedəcək gedəcəyik gedəcəksiniz gedəcəklər
yoxlayacağam yoxlayacaqsan yoxlayacaq yoxlayacağıq yoxlayacaqsınız yoxlayacaqlar
göndərməyəcəyəm göndərməyəcəksən göndərməyəcək göndərməyəcəyik göndərməyəcəksiniz göndərməyəcəklər
olmayacağam olmayacaqsan olmayacaq olmayacağıq olmayacaqsınız olmayacaqlar
gələrəm gələrsən gələr gələrik gələrsiniz gələrlər
getmərəm getməzsən getməz getmərik getməzsiniz getməzlər
yoxlamalıyam yoxlamalısan yoxlamalıdır yoxlamalıyıq yoxlamalısınız yoxlamalılar
gətirməməliyəm gətirməməlisən gətirməməlidir gətirməməliyik gətirməməlisiniz gətirməməlidirlər
almışam almısan almış almışıq almısınız almışlar
gəlmişəm gəlmisən gəlmiş gəlmişik gəlmisiniz gəlmişlər
etməmişəm etməmisən etməmiş etməmişik etməmisiniz etməmişlər
görmüşəm görmüsən görmüş görmüşük görmüsünüz görmüşlər
`.trim().split("\n");
  for (const line of sentences) {
    const forms = line.split(" ");
    for (const [index, subject] of [[0, "Mən"], [1, "Sən"], [3, "Biz"], [4, "Siz"]] as const) {
      for (const modifier of ["", " bu gün", " artıq"]) {
        const prefix = subject + modifier + " ";
        const expected = prefix + forms[index] + ".";
        for (const form of forms) {
          const input = prefix + form + ".";
          for (const raw of [input, fold(input)]) assert.equal(advise("text", raw).value, expected, raw);
        }
      }
    }
  }
});
