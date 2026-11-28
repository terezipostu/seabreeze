# Tərəzi — tarixi Excel və birdəfəlik keçid

Bu təlimat inkişaf və canlı mühiti bir-birindən ayırır. Agent canlı bazada
sıfırlama və ya real məlumat idxalı icra etmir. Dərc ayrıca istifadəçi qərarıdır.

Daşınma şöbəsinin tarixi Excel faylları və üç mənbənin tutuşdurulması ayrıca
təlimatdadır: `docs/dasinma/tarixi-excel-ve-vahid-panel.md`.

## Mövcud idxal ekranı

Admin və Super Admin «Arxiv / Excel idxalı» bölməsində:

1. `.xlsx` faylını seçir. Orijinal fayl dəyişdirilmədən saxlanılır. Eyni fayl
   yenidən yüklənərsə əvvəlki idxalı açmaq təklif olunur.
2. Hər vərəqi açıb seçimi, başlıq sətrini, sütun uyğunluğunu, qeyd növlərini
   və çəki vahidini yoxlayır. Hər dəyişdirilmiş vərəqin uyğunluğunu saxlayır.
   Başlıq sətri dəyişibsə saxladıqdan sonra yeni sütunları yenidən yoxlayır.
3. «Yoxla» ilə ilkin baxış alır. Bu addım əməliyyat qeydi yaratmır.
   Yaranacaq qeydlər, xətalar, təkrarlar, yoxlamaya ayrılacaq sətirlər,
   cəmlər və qeyd sətirləri ayrıca göstərilir.
4. Nəticəni yoxladıqdan sonra idxalı ayrıca təsdiqləyir. Prosesin faizi
   göstərilir. Server dayansa, saxlanmış sətirlərdən davam etdirilir.
5. «Xətalı sətirlər»də dəyərləri düzəldib həmin sətri yenidən emal edir.
   Mənbə xanaları toxunulmaz qalır, düzəlişlər ayrıca göstərilir.
6. «Yoxlama»da mümkün uyğun qeydi açıb müqayisə edir. «Eyni əməliyyatdır»
   yeni tonnaj yaratmır; «Ayrı əməliyyatdır» ayrıca qeyd yaradır. Hər iki
   qərar ayrıca təsdiq tələb edir.

«Dövr üzrə cəmlər» vərəqi ayrıca əməliyyatlar yaratmır. Cəmlər vahidləri ilə
ayrıca göstərilir, detal tonnajına əlavə edilmir. Mənbədə olmayan məlumat
uydurulmur. Təkrar qaimə nömrəsi təkbaşına ayrı reysləri birləşdirmir.

## İlkin sıfırlama — yalnız Super Admin

**Risk:** köhnə idxal ilə yanaşı operatorların yaratdığı bütün əməliyyat
qeydləri və Daşınmanın boşaltma çekləri/növbələri də silinir. Bu, yalnız
sınaq qeydlərini təmizləmək düyməsi deyil.

1. Rəhbərliyin açıq razılığını alın. Bütün post kompüterlərini onlayn edin;
   «Gözləyən qeydlər»də göndərilməmiş əməliyyat saxlamayın.
2. Platformada canlı bazanın bərpa imkanını yoxlayın. Ekrandakı bərpa nöqtəsi
   işarəsi avtomatik yoxlama deyil — sizin yoxladığınızı təsdiqləyir.
3. «Arxiv / Excel idxalı»nın sonundakı «İlkin sıfırlama»nı açın. Silinəcək
   və saxlanılacaq məlumatların saylarını yoxlayın.
4. Tam Excel ixracını yükləyin, faylı ayrıca təhlükəsiz yerdə saxlayıb açın.
   Bu fayl tam verilənlər bazası nüsxəsi deyil; platformanın bərpasını əvəz
   etmir. İxracdan sonra məlumat dəyişərsə yenidən ixrac tələb olunur.
5. İki təsdiq işarəsini seçin, ekrandakı təsdiq sözünü daxil edin və son
   xəbərdarlığı oxuyub ayrıca təsdiqləyin. Aktiv idxal varsa əvvəlcə onun
   bitməsini gözləyin.
6. Cari əməliyyatlar bir tranzaksiyada silinir. Mənbə sətirləri, idxal faylları,
   düzəlişlər, hesablar, kartoçkalar, istifadə olunan soraqçalar, jurnal və
   podratçı hesabatları saxlanılır. İşlənmiş mənbə sətirləri yenidən emala
   verilir; xətaları və yoxlama siyahısını izləyin.
7. Bütün post kompüterlərində paneli onlayn açın. Qəbz nömrəsi sayğacı geri
   çəkilmir; ayrılmış oflayn nömrə blokları qorunur, istifadə edilmiş nömrələr
   yenidən paylanmır. Sıfırlamadan əvvəl qalmış əməliyyatların xəbərdarlıqlarını
   ayrıca yoxlayın.

Əməliyyat ikinci dəfə işləmir. Sıfırlamadan sonra yaranan yeni qeydləri
yenidən silmək üçün bu düymədən istifadə edilə bilməz.

## Yoxlama nümunəsi

Əvvəlki bir günü seçin. Bir tərəzi çəkisini və bir qaiməni mənbədə tapın.
«Qeydlər»də eyni tarix, nömrə, çəki və malı yoxlayın; kartdakı «Mənbə»
bölməsini və icazəli Excel ixracını tutuşdurun. Əməliyyatın ilkin tarixi boş
olmadıqca idxal günü onun əvəzinə göstərilməməlidir. Tarixi, çıxışı boş tərəzi
qeydi «Ərazidəki maşınlar»a daxil olmamalıdır. Paneldə dövrü seçin:
indikator, sənəd və tarixi Excel çəkiləri ayrı göstərilir.

Tarixi çapda «Tarixi Excel idxalı» işarəsi və mənbənin qəbz nömrəsi göstərilir;
yeni rəsmi qəbz nömrəsi və süni indikator oxunuşu yaradılmır.

## Yoxlamanın əhatəsi — 20.11.2026

### Avtomatik testlər

- 345 test keçir: 231 server, 97 brauzerin yerli məntiqi, 17 indikator parseri.
  Tam TypeScript yoxlaması keçir.
- Ekranın göndərdiyi sorğularla ayrıca yoxlanılıb: növ uyğunluğu sonradan
  seçiləndə «Yoxla» nə göstərirsə, «İdxalı başlat» da onu yaradır və heç bir
  qeyd ikinci dəfə yaranmır; tarixi qeydin yalnız qeydi (və ya başqa sahəsi)
  düzəldiləndə mənbədəki ölçü vahidi olduğu kimi qalır və Excel ixracında
  görünür.
- Excel üçün 20 idxal testi və çoxvərəqli oxumanın fasilələrlə davam etməsi
  ayrıca yoxlanılıb.
- Sıfırlama üçün 10 test yalnız ayrılmış `_test` bazalarında işləyir.
  Qorunma şərtləri: ilkin şərtlər, faktiki ixrac, köhnəlmiş ixracın rəddi,
  mənbələrin qorunması, təkrarın rəddi. Əl ilə hesablanmış kiçik baza üzrə:
  nəyin silinib nəyin qaldığının sayları, ixracın məzmunu, istifadə olunmayan
  nümunə soraqça adlarının silinməsi, post kompüterlərinin sərf etdiyi qəbz
  nömrələri, v2.6-dan əvvəlki idxalın yeni qayda ilə yenidən emalı və ixrac
  faylı tam çatan kimi ekranın onu tanıması.

### Real arxiv üzrə sınaq (inkişaf mühiti)

İnkişaf bazasının ayrıca surətində, sonra isə inkişaf (ilkin baxış) bazasının
özündə Super Admin ekranından icra olunub. Mənbə: 02.11.2026-da yüklənmiş
88 134 sətirlik arxiv.

| Göstərici | Nəticə |
| --- | --- |
| Tam Excel ixracı | 15,0 saniyə, 23,5 MB |
| Sıfırlama | 8,3 saniyə |
| Qorunmuş sətirlərin yenidən emalı | 38,2 saniyə |
| Yaranan qeydlər | 86 769 |
| «Xətalı sətirlər» | 1 365 |
| «Yoxlama»ya düşən sətirlər | 0 |
| Təkrar sayılan sətirlər | 0 |

«Xətalı sətirlər»in səbəbləri: əməliyyat növü boşdur — 993; növ tanınmır
(«Bilet», «Arkoz», «CMR» və s.) — 231; nömrə oxunmur — 75; çəki mənfidir — 42;
tərəzi çəkisində çəki yoxdur — 24. Bu sətirlər silinməyib: Admin növü və ya
dəyəri düzəldəndə yalnız həmin sətir qeydə çevrilir.

Xəbərdarlıqla yaranan qeydlər: mənbədəki Netto Brutto − Tara ilə üst-üstə
düşmür — 406 (mənbədəki rəqəm saxlanılıb); çıxış saatı oxunmur — 36;
Netto hesablanıb — 9; giriş saatı oxunmur — 4; malsız miqdar — 3.

Tutuşdurma: yaranan qeydlərin Netto cəmi 835 672 325 kq-dır. Bu, köhnə arxiv
qeydlərinin cəmindən (840 298 088 kq) xətalı sətirlərə düşən 4 625 763 kq
çıxılmaqla tam eynidir; Brutto və Tara cəmləri də eyni qayda ilə düz gəlir.
Qeydlərin tarixləri 01.01.2026 – 30.10.2026 aralığındadır. Çıxışı boş olan
5 548 tarixi tərəzi qeydindən heç biri «Ərazidəki maşınlar»da görünmür.
Qəbz nömrəsi sayğacı dəyişməyib, jurnala yazı əlavə olunmayıb.

### Ekran sınağı (inkişaf mühiti, masaüstü)

Daxil olunmuş Super Admin hesabı ilə yoxlanılıb: sıfırlama ekranının sayları,
ixrac, iki təsdiq, təsdiq sözü və son xəbərdarlıq; sıfırlamadan sonrakı
nəticə; «Xətalı sətirlər» və «Sətri düzəlt» pəncərəsi; «Qeydlər»də «Mənşə»
süzgəci; qeyd kartında «Mənbə» bölməsi; Paneldə 01.10.2026 – 30.10.2026 dövrü
(7 882 qeyd, tarixi Excel çəkisi 73 349 654,18 kq, indikator və sənəd çəkiləri
ayrıca). Sınaq hesabı sonra silinib.

### Yoxlanılmayanlar

- Dərc olunmuş (canlı) bazada sıfırlama **icra edilməyib** — onu yalnız
  Super Admin, rəhbərliyin razılığı ilə, yuxarıdakı addımlarla edir.
- Mobil ekranda sıfırlama və idxal ekranı ayrıca sınaqdan keçirilməyib.
- İnkişaf bazasında sıfırlama artıq icra olunub, ona görə oradakı ekran
  «icra olunub» vəziyyətini göstərir; düymə orada yenidən işləmir.
- 3 nömrəli (02.11.2026) idxalın orijinal faylı və vərəq adı o vaxt
  saxlanmayıb. Sətirlərin ilkin dəyərləri tamdır; faylın özünü idxalın
  içindəki «Faylı əlavə et» ilə əlavə etmək olar.
