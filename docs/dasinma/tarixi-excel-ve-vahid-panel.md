# Daşınma — tarixi Excel və vahid panel

Bu təlimat Daşınma şöbəsində bir reysin üç mənbədən (boşaltma çeki, tarixi
Excel, podratçı hesabatı) tanınmasını və yalnız bir dəfə sayılmasını izah
edir. Agent real faylları idxal etmir və canlı bazaya toxunmur: faylları
Admin və ya Super Admin dərc olunmuş paneldə özü yükləyir.

## Ekranlar

Daşınma › «Mənbələr» qrupu (yalnız Admin və Super Admin görür):

- **Tarixi Excel idxalı** — sistemdən əvvəl aparılmış uçotun `.xlsx` faylları.
- **Yoxlama** — başqa mənbədən artıq məlum ola biləcək sətirlər. Yanında
  gözləyən sətirlərin sayı göstərilir.

«Çeklər», «Növbələr», «Ümumi baxış» və «Detallı hesabatlar» artıq çekləri
yox, **əməliyyatları** göstərir: hər əməliyyatın yanında onun hansı
mənbələrdən məlum olduğu yazılır. Sətrə kliklədikdə əməliyyatın bütün mənbə
sətirləri (fayl, vərəq, sətir nömrəsi, mənbədə yazılan dəyərlər) açılır.

Süzgəclər: dövr, maşın nömrəsi, məntəqə, daşıma növü, layihə, podratçı,
mənbə. Adlar mənbədə yazıldığı kimi müqayisə olunur — iki yazılış iki ayrı
addır, birləşdirilmir. Yalnız maşın nömrəsi boşluq, tire və hərf ölçüsünə
baxmadan tapılır.

## Tarixi faylın idxalı

1. Faylı seçin. Eyni fayl ikinci dəfə qəbul edilmir.
2. Hər vərəq üçün yoxlayın: vərəq seçilibmi, başlıq sətri, sütunların nə
   olduğu. Reys vərəqində tanınan sütunlar: tarix, saat, növbə, layihə,
   məntəqə, maşının nömrəsi, sürücü, daşıma növü, podratçı, miqdar, vahid,
   çek nömrəsi, reys sayı, operator, qeyd. **Tarix sütunu mütləqdir.**
3. Vərəqdə vahid sütunu yoxdursa, vərəqin vahidini əl ilə yazın (məsələn
   «m³»). Yazılmasa miqdar vahidsiz qalır — vahid heç vaxt təxmin edilmir.
4. «Yoxla» — heç nə yazmır, yalnız nə olacağını göstərir: neçə sətir yeni
   əməliyyat olacaq, neçəsi artıq məlumdur, neçəsi yoxlamaya düşəcək, neçəsi
   xətalıdır.
5. Təsdiqlə emal edin.
6. Xətalı sətirləri düzəldib yenidən emal edə bilərsiniz. Mənbə xanaları
   dəyişmir, düzəliş ayrıca saxlanılır.
7. «Faylı geri çək» — fayl emaldan sonra da geri çəkilə bilər: onun reysləri
   gedir, həmin günlərin qalan mənbələri yenidən tutuşdurulur. «Yoxlama»da
   verilmiş qərarlar saxlanılır — eyni fayl yenidən yüklənəndə ikinci dəfə
   soruşulmur.

«Dövr üzrə cəm» vərəqi reys yaratmır. Cəm «Ümumi baxış»da ayrıca göstərilir,
yanında həmin dövrün əməliyyatlarının eyni vahiddə cəmi durur; ikisi heç
vaxt toplanmır.

Eyni dövr cəmini iki fayl verirsə, o bir dəfə göstərilir; ikinci fayldakı
sətir «təkrar» kimi qalır. Cəmi sayılan fayl geri çəkiləndə, sətri
düzəldiləndə və ya vərəqi başqa ayarla yenidən emal ediləndə cəm o biri
fayldan sayılmağa başlayır — itmir.

İlkin sıfırlama (bir dəfəlik təmiz başlanğıc) Daşınmanın tarixi fayllarına
toxunmur: sətirləri, dövr cəmləri və kənara qoyulmuş sətirlər olduğu kimi
qalır, fayllar yenidən emal olunmur. Sıfırlama çekləri sildiyi üçün yalnız
reyslərin tutuşdurulması yenidən aparılır.

## Bir reys nə vaxt eyni sayılır

Tutuşdurma bir günün bir maşını daxilində aparılır.

| Vəziyyət | Nəticə |
| --- | --- |
| Boşaltma çeki | Həmişə ayrıca əməliyyatdır |
| Excel sətrinin çek nömrəsi həmin günün əməliyyatındakı ilə eynidir, miqdar və reys sayı da eynidir | Eyni əməliyyat — əlavə sayılmır |
| Çek nömrəsi eynidir, miqdar fərqlidir | Yoxlama |
| Çek nömrəsi başqa gündə və ya başqa maşında təkrarlanır | Ayrı əməliyyat — nömrə təkbaşına birləşdirmir |
| Sətrin çek nömrəsini heç bir əməliyyat daşımır | Başqa nömrəli əməliyyatla birləşdirilmir |
| Çek nömrəsi yoxdur, məntəqə, layihə, miqdar, vahid və reys sayı tam eynidir | Eyni əməliyyat (bir sətir — bir əməliyyat) |
| Eyni gün, eyni maşın, dəyərlər fərqlidir | Yoxlama |
| Eyni vərəqin iki eyni sətri | İki ayrı reys — bir-biri ilə birləşdirilmir |
| Maşın nömrəsi yoxdur | Məzmuna görə birləşdirilmir; oxşar əməliyyat varsa yoxlama |
| Podratçı sətri (cəmlənmiş: reys sayı + m³) həmin gün və maşının əməliyyatlarının cəminə bərabərdir | Həmin əməliyyatların mənbəyi olur — əlavə sayılmır |
| Podratçı sətri cəmdən fərqlidir və ya əməliyyatların vahidi kub metr deyil | Yoxlama |
| Podratçı sətrinin tutuşdurulacağı heç nə yoxdur | Ayrıca əməliyyat |
| Eyni podratçının başqa faylında eyni sətir | Bir dəfə sayılır |
| Başqa podratçının həmin gün və maşın üçün sətri | Yoxlama |
| Reys çekdən və ya tarixi sətirdən məlumdur və artıq bir podratçının hesabatında var; ikinci podratçı da eyni rəqəmlə bildirir | Yoxlama — iki podratçı bir reysi qərarsız bölüşmür |

**Yoxlamada gözləyən sətir heç yerdə sayılmır** — nə reys, nə miqdar kimi.

## «Yoxlama» ekranı

Hər sətirdə solda mənbə sətri, sağda onun təkrarlaya biləcəyi əməliyyat(lar)
durur — hər ikisi mənbədə yazıldığı kimi.

- **Eyni əməliyyatdır** — sətir həmin əməliyyatın daha bir mənbəyi olur,
  rəqəmlər dəyişmir. Namizəd bir neçədirsə, hansı olduğu seçilməlidir.
  Podratçının cəmlənmiş sətrində seçim tələb olunmur: o, namizədlərin
  hamısının cəmi sayılır.
- **Ayrı əməliyyatdır** — sətir ayrıca əməliyyat kimi sayılmağa başlayır.

Hər qərar ayrıca təsdiq tələb edir və jurnala yazılır (Super Admin istisna).
Bir neçə sətir seçib toplu qərar vermək olar; bir neçə namizədi olan sətirlər
toplu «eyni» qərarına daxil edilmir.

Qərar verildiyi müqayisəyə aiddir: sətrin özünün və tutuşdurulduğu
əməliyyatların miqdarı, vahidi, layihəsi, məntəqəsi, reys sayı və çek nömrəsi
qərarla birlikdə yadda saxlanılır.

- Çek yenidən çap olunanda və ya eyni fayl yenidən yüklənəndə qərar
  qüvvədə qalır.
- Bu dəyərlərdən biri hər hansı tərəfdə dəyişəndə (məsələn çekin miqdarı
  20-dən 200-ə düzəldilib) və ya namizəd əməliyyatlar dəyişəndə (fayl geri
  çəkilib) əvvəlki qərar tətbiq edilmir — sətir yenidən soruşulur və qərar
  verilənədək sayılmır.
- Qərar yalnız ekranda göstərilən müqayisə üçün yazılır. Siyahı açıq
  qalarkən müqayisə dəyişibsə (çek yenilənib, fayl geri çəkilib), təsdiq
  rədd edilir, heç nə yazılmır və siyahı yenilənir — sətrə yenidən baxıb
  qərar vermək lazımdır.

İki podratçının sətri «eyni əməliyyatdır» qərarı ilə bir reysə bağlananda
reys bir əməliyyat olaraq qalır, «Podratçı» sütununda hər iki ad göstərilir
və podratçı süzgəcində hər birinin öz adı ilə tapılır.

## Podratçı hesabatları

Eyni fayl ikinci dəfə qəbul edilmir. Faylın başqa vərəqlərini əlavə etmək və
ya düzəldilmiş variantı ilə əvəzləmək üçün əvvəlcə köhnə faylı silin, sonra
lazım olan vərəqlərin hamısını seçib yenidən idxal edin. Fayl silinəndə onun
sətirləri sayılmır və həmin günlər yenidən tutuşdurulur.

## Yoxlamanın əhatəsi — 20.11.2026

### Avtomatik testlər

`artifacts/api-server/src/lib/hauling/operations/operations.test.ts` — 26
test, gözlənilən rəqəmlər faylın başlığında əl ilə hesablanıb:

- qaydalar ayrı-ayrılıqda (10 test): eyni vərəqin iki sətri, iki vərəqin
  bir-bir cütləşməsi, təkrarlanan və bir neçə əməliyyatda olan çek nömrəsi,
  nömrəsiz maşın, fərqli yazılış, podratçı sətrinin layihə üzrə bölünməsi,
  kub metr olmayan vahid, iki podratçı, saxlanmış qərar və giriş sırası;
- tam yol ayrıca test bazasında (16 test): 5 çek → tarixi fayl → podratçı
  hesabatı → iki qərar → üst-üstə düşən dövrün ikinci faylı → bir neçə
  namizəddən seçim → faylların geri çəkilməsi → təkrar yükləmə → podratçı
  faylının silinib yenidən idxalı → çekin mənbədə dəyişməsi. Hər addımdan
  sonra əməliyyat sayı, reys sayı, m³ cəmi və gözləyən sətirlərin sayı
  yoxlanılır.

Bu test bir real nöqsanı üzə çıxardı və o düzəldildi: tarixi fayl emal
olunub günlər tutuşdurulduqdan sonra idxal «uğursuz» kimi işarələnirdi.

`artifacts/api-server/src/routes/hauling-imports.test.ts` — 8 test, ekranın
göndərdiyi sorğularla: yükləmə, yoxlama, emal, mənbə sətrinə keçid, geri
çəkmə; Rəhbər əməliyyatları görür, amma nə idxal, nə «Yoxlama» sorğusu göndərə
bilir; operator Daşınmanın heç bir sorğusunu göndərə bilmir.

Tam test dəsti zamanı daha bir nöqsan üzə çıxdı və düzəldildi: idxal «bitdi»
kimi göründüyü anda dərhal göndərilən növbəti sorğu (məsələn «Yoxla») bəzən
«hazırda idxal emal olunur» cavabı alırdı. İndi belə sorğu emalın tam
bitməsini gözləyir.

### İnkişaf mühitindəki real podratçı faylları — 20.11.2026

İnkişaf mühitində əvvəldən yüklənmiş altı real podratçı faylı (92 872 sətir)
yeni qaydalarla tutuşduruldu (459 gün, təxminən 20 saniyə):

| Podratçı | Əməliyyat | Reys | m³ |
| --- | ---: | ---: | ---: |
| DemirYumruq | 144 | 1 117 | 22 864 |
| EL-85 | 648 | 4 623 | 92 993 |
| Elelta | 90 013 | 99 392 | 2 016 963 |
| LuxOil | 1 292 | 9 365 | 189 246 |
| NİHAD RM | 708 | 5 398 | 104 427 |
| Qayıdış 2020 MMC | 66 | 640 | 11 520 |

Rəqəmlər faylların əvvəl əl ilə yoxlanmış cəmləri ilə eynidir. Yeganə fərq
EL-85-dədir (fayl üzrə 649 sətir / 4 624 reys / 93 018 m³): bir sətir
«Yoxlama»da gözləyir — 08.03.2026, maşın 77EJ546 həm EL-85 hesabatında
(sətir 338: 1 reys, 25 m³), həm DemirYumruq hesabatında (sətir 96: 7 reys,
175 m³) var. Qərarı Admin verir.

Oktyabr 2026 üzrə «Çeklər» və «Ümumi baxış» ekranlarının göstərdiyi rəqəm
(1 236 sətir, 9 065 reys, 182 047 m³) podratçı sətirlərinin birbaşa cəmi ilə
eynidir. Ekranlar masaüstü və telefon enində baxıldı: «Çeklər», əməliyyatın
mənbə sətirləri pəncərəsi, «Ümumi baxış», «Yoxlama», «Tarixi Excel idxalı»,
«Növbələr».

Bu altı fayl barmaq izi saxlanmazdan əvvəl yüklənib, ona görə onlardan biri
yenidən yüklənsə rədd edilmir; lakin eyni podratçının eyni sətri başqa faylda
təkrarlananda yenə bir dəfə sayılır.

### İkinci baxışda tapılan dörd hal — 20.11.2026

Kod baxışı dörd halı üzə çıxardı; dördü də düzəldildi və hər biri üçün əl
ilə hesablanmış test əlavə olundu (`operations.test.ts`, 33 test):

1. Reys çekdən məlum olanda iki podratçının eyni rəqəmli sətirləri ona
   səssizcə bağlanırdı. İndi ikinci podratçının sətri «Yoxlama»ya düşür.
2. Verilmiş qərar namizədin dəyərləri dəyişəndən sonra da tətbiq olunurdu.
   İndi qərar yalnız verildiyi müqayisəyə aiddir.
3. İki faylın verdiyi eyni dövr cəmi sayılan fayl geri çəkiləndə itirdi.
   İndi o biri fayldan sayılır.
4. İlkin sıfırlama Daşınma fayllarının sətir nəticələrini və dövr cəmlərini
   silir, faylları isə yenidən emal etmirdi. İndi onlara toxunmur.

İkinci baxış daha iki hal göstərdi; onlar da düzəldildi və testlə
qorunur:

5. Açıq qalmış «Yoxlama» ekranından köhnə müqayisə üçün qərar vermək
   mümkün idi. İndi hər sətir göstərildiyi müqayisənin nişanı ilə göndərilir;
   müqayisə dəyişibsə, qərar rədd edilir.
6. İki podratçı qərarla bir reysə bağlananda reys yalnız birinin adı ilə
   süzülürdü. İndi hər iki podratçının süzgəcində görünür, ümumi cəmdə isə
   bir dəfə sayılır.

Üçüncü baxış 6-cı düzəlişin yarımçıq olduğunu göstərdi: düzəlişdən **əvvəl**
qərarla bölüşdürülmüş reys bazada yalnız bir podratçının adı ilə yazılmışdı
və yeni versiya işə düşəndə yenə yalnız o adla tapılırdı. İndi server hər
işə düşəndə əməliyyatın podratçı siyahısını onun mənbə sətirləri ilə
tutuşdurur: siyahıda mənbələrdəki podratçılardan biri çatmırsa, artıq ad
varsa və ya ekranda göstərilən ad siyahı ilə düz gəlmirsə, həmin gün yenidən
hesablanır. Yoxlama bazada saxlanmış vəziyyətə baxır — əvvəl yarımçıq
doldurulmuş siyahı da tapılır, düzəldiləcək heç nə olmayanda isə heç nə
dəyişmir. Bunun üçün ayrıca test əlavə olundu (`operations.test.ts` indi 34
testdir): köhnə vəziyyətdə yazılmış reys işə düşmədən sonra hər iki
podratçının süzgəcində və seçim siyahısında görünür, ayın cəmində isə bir
dəfə sayılır. İnkişaf bazasındakı 92 871 əməliyyatın heç birində fərq
tapılmadı; yoxlama orada təxminən 0,2 saniyə çəkir və arxa planda gedir.

### Yoxlanılmayanlar

- Tərəzi şöbəsinin tarixi idxalında 3-cü halın oxşarı qalır: yalnız dövr
  cəmi verən emal edilmiş fayl silinərsə, başqa fayldakı eyni cəm «təkrar»
  kimi qalır və göstərilmir. Bu tapşırıqda düzəldilməyib.

- Real tarixi Excel faylları ilə sınaq aparılmayıb: belə fayl hələ
  yüklənməyib. Tarixi idxalın ekran addımları (fayl seçimi, vərəq
  uyğunluğu, ilkin baxış) brauzerdə real faylla keçilməyib — yalnız
  sorğu səviyyəsində yoxlanılıb.
- «Yoxlama»da qərarın verilməsi brauzerdə klik edilərək sınanmayıb (real
  sətrin qərarı Adminə aiddir); qərarın nəticəsi testlərlə yoxlanılıb.
- Boşaltma məlumatının canlı qəbulu aparılmayıb
  (`docs/dasinma/canli-qebul.md`), ona görə real çeklərlə tutuşdurma
  yoxlanılmayıb.
- Çox böyük fayllarda (yüz minlərlə sətir) sürət ölçülməyib.
