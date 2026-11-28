# Tərəzi — «Hesabatlar», «Gündəlik icmal» və «TV ekranı»

Bu təlimat v2.6 tələblərinin hesabatlara aid hissəsini izah edir: nə
göstərilir, rəqəmlər hansı qayda ilə sayılır, nə yoxlanılıb və nə
yoxlanılmayıb. Agent canlı bazaya toxunmur və heç nə dərc etmir; dərc
ayrıca istifadəçi qərarıdır.

## Kim nəyi görür

| Bölmə | Kim görür |
| --- | --- |
| «Hesabatlar» | Audit, Rəhbər, Üst Rəhbər, Admin, Super Admin. Operatorlarda bu bölmə yoxdur. |
| Hesabatın Excel faylı | Audit, Admin, Super Admin (əvvəlki ixrac qaydası). Rəhbər və Üst Rəhbər hesabatı oxuyur, fayl götürmür. |
| «Gündəlik icmal» və «TV ekranı» — Tərəzi bloku | «Hesabatlar»ı görənlər. |
| «Gündəlik icmal» və «TV ekranı» — Daşınma bloku | Daşınmaya girişi olanlar: Admin, Rəhbər, Üst Rəhbər, Super Admin. Audit yalnız Tərəzini görür. |

İcazə hər sorğuda serverdə yoxlanılır: icazəsi olmayan şöbənin rəqəmləri
brauzerə göndərilmir.

## Hesabatlar

Tərəzi menyusunda «Hesabatlar». Yuxarıda dövr (bu gün, dünən, bu həftə, bu
ay, keçən ay, bu il, tarix aralığı) və süzgəclər: qeyd növü, istiqamət,
şirkət, layihə, material, NV nömrəsi. Şirkət, layihə və material axtarışla
seçilir — ən azı iki hərf yazın. Seçimlər səhifənin ünvanında saxlanılır:
ünvanı köçürüb göndərsəniz, qarşı tərəf (icazəsi varsa) eyni hesabatı görür.

| Hesabat | Sətir nədir |
| --- | --- |
| Dövr üzrə icmal | Gün, həftə və ya ay. Həftə bazar ertəsindən başlayır; dövrün kənarındakı həftə və ay dövrün sərhədində kəsilir. |
| Şirkət üzrə | Göndərən şirkətin adı — qeyddə yazıldığı kimi. |
| Layihə üzrə | Layihənin adı — qeyddə yazıldığı kimi. |
| Material üzrə tonnaj | Malın adı və ölçü vahidi. |
| Operator üzrə | Qeydi paneldə yaradan şəxs. Əvvəlki uçotdan götürülmüş qeydlər heç kimin adına yazılmır — onlar ayrıca «Tarixi Excel idxalı» sətridir. |
| Təkrarlanan qaimə nömrələri | Eyni nömrə ilə ən azı iki qaimə. |
| Uyğunsuzluqlar | Bir qeyd və onun uyğunsuzluğu. Klik qeydin kartını açır. |

### Sayma qaydaları

- **Üç çəki ayrı sütundadır və bir-biri ilə toplanmır:** tərəzi çəkisi
  (indikatordan alınıb), sənəd üzrə çəki (paneldə sənəddən yazılıb), tarixi
  Excel çəkisi (əvvəlki uçotdan). Hesabatlarda çəki kiloqramla, yuvarlaqlaşdırılmadan
  göstərilir.
- **Miqdar yalnız eyni ölçü vahidi daxilində cəmlənir.** «Material üzrə»
  hesabatında «Cəmi» sətrində miqdar yoxdur; vahidlər üzrə cəm cədvəlin
  altındadır.
- **Ləğv edilmiş qeydlər heç bir saya və cəmə daxil deyil.** Onların sayı
  ayrıca «Ləğv edilib» sütunundadır; rəqəmə klik həmin qeydləri açır.
- **Adlar birləşdirilmir.** İki cür yazılmış ad iki ayrı sətirdir. Adı
  yazılmamış qeydlər «Göstərilməyib» sətrindədir — buna görə şirkət, layihə
  və operator hesabatlarının cəmi dövr hesabatının cəminə bərabərdir.
- **Qeyd giriş gününə, çıxış isə çıxış gününə yazılır.** Gecəyarısından
  əvvəl girib sonra çıxan maşın əvvəlki günün girişi, növbəti günün
  çıxışıdır. Paneldəki kartlar və «Son 7 gün» qrafiki eyni qayda ilə sayır.
- **Bir reys bir dəfə sayılır.** Qəbzin təkrar çapı, oflayn qeydin təkrar
  göndərilməsi və eyni faylın təkrar idxalı heç bir rəqəmi artırmır.
- **Material üzrə çəki uydurulmur.** Qeydin bir mal sətri varsa, çəki həmin
  mala yazılır. Bir neçə mal varsa, çəki yalnız hər malın öz sənəd çəkisi
  yazıldıqda və onların cəmi qeydin çəkisinə bərabər olduqda bölünür. Qalan
  çəki heç bir sətrə yazılmır; nə qədər olduğu cədvəlin altındakı izahda
  göstərilir.
- **Təkrarlanan qaimə nömrələri:** ləğv edilməmiş qaimələr hərf
  böyüklüyünə baxmadan müqayisə olunur. Nömrə bütün tarix üzrə ən azı iki
  dəfə və seçilmiş dövrdə ən azı bir dəfə rast gəlməlidir. «Fərqli göndərən»
  sütunu həmin qeydlərdə neçə fərqli göndərən adının yazıldığını göstərir:
  1 olduqda eyni göndərənin eyni nömrəsi təkrarlanıb.
- **Uyğunsuzluqlar üç növdür:** «Çıxışı qeyd edilməyib» (paneldə açılmış,
  çıxışı yazılmamış tərəzi girişi), «Netto fərqi» (Brutto − Tara ilə Netto
  arasında 0,5 kq-dan çox fərq), «Məcburi sahə boşdur» (tarixi Excel
  sətrində həmin qeyd növü üçün məcburi sahə boşdur). İstiqamət yoxlanmır:
  əvvəlki uçotda o, demək olar ki, heç bir sətirdə yazılmayıb və hər sətir
  uyğunsuzluq kimi çıxardı. Hansı sahənin neçə sətirdə boş qaldığı izahda
  yazılır.

### Sətirdən qeydlərə keçid

Sətrə klik «Qeydlər» siyahısını həmin sətrin saydığı qeydlərlə açır: dövr
və süzgəclər eynidir, siyahıdakı say hesabatdakı rəqəmə bərabərdir. Öz
xanası olmayan süzgəclər siyahının üstündə «Hesabatdan gələn filtr» nişanı
kimi görünür; nişanı bağlamaq həmin süzgəci götürür. Sətrin süzgəcini
server qurur — siyahı və hesabat eyni şərtdən oxuyur.

### Excel faylı

«Excel ixrac» ekrandakı cədvəli bütün sətirləri ilə (səhifələrə bölmədən)
və eyni «Cəmi» sətri ilə verir. Faylın başlığında hesabatın adı, dövr və
seçilmiş süzgəclər yazılır. Fayl götürülməsi fəaliyyət jurnalına düşür.

## Gündəlik icmal

Hər iki şöbənin menyusunda «Gündəlik icmal». Açıldığı şöbənin bloku birinci
gəlir.

- **Əməliyyat günü** 08:00-da başlayır və növbəti gün 08:00-da bitir (Bakı
  vaxtı). Gündüz növbəsi 08:00–20:00, gecə növbəsi 20:00–08:00. Saat 07:59
  hələ əvvəlki günün gecə növbəsidir.
- Tarix seçilməyibsə cari əməliyyat günü göstərilir və 08:00-da ekran özü
  növbəti günə keçir.
- **Tərəzi bloku:** növbələr üzrə qeyd, giriş, çıxış, üç çəki və ləğv
  edilənlər; qeyd növləri üzrə bölgü.
- **«Vaxtı göstərilməyən» sətri:** saatı yazılmamış qeydi (əvvəlki uçotdan
  götürülmüş sətirlər) növbəyə aid etmək olmur. Onlar həmin təqvim gününün
  ayrıca sətrindədir və günün cəminə daxildir.
- **«Açıq məsələlər»** — ərazidəki maşınlar və baxılmağı gözləyən düzəliş
  sorğuları. Bu, seçilmiş günün yox, hazırkı vəziyyətdir.
- **Daşınma bloku:** reys sayı, reys edən maşın sayı, ölçü vahidi üzrə
  miqdar; növbə, məntəqə, layihə və podratçı üzrə bölgü. Boşaltma saatı
  olmayan əməliyyat növbəyə bölünmür. Hazırda bazadakı bütün Daşınma
  əməliyyatları belədir (tarixi fayllar və podratçı hesabatları saat
  vermir); canlı oxunuş işə düşəndə növbə bölgüsü özü dolacaq.
- **Çap:** «Çap / PDF» brauzerin çap pəncərəsini açır. Kağızda menyu və
  düymələr yoxdur; başlıqda şirkətin adı və hazırlanma vaxtı var. PDF
  lazımdırsa, çap pəncərəsində «PDF kimi saxla» seçilir.

## TV ekranı

«Gündəlik icmal»dakı və Paneldəki «TV ekranı» düyməsi ilə açılır. Menyu
yoxdur, rəqəmlər iridir, çəkilər tonla göstərilir.

- **Səhifələr:** hər şöbə üçün «Bu gün» və «Son 7 gün». Yalnız daxil olmuş
  hesabın girə bildiyi şöbələr göstərilir. Səhifə 12 saniyədən bir dəyişir;
  ← və → düymələri ilə əl ilə də keçmək olur.
- **Yenilənmə:** rəqəmlər dəqiqədə bir arxa planda oxunur. Serverlə
  bağlantı kəsilsə, son alınmış rəqəmlər ekranda qalır və kiçik qeyd çıxır.
  Ekranda saat, «yeniləndi» və «canlı» yazısı yoxdur — yalnız məlumatın
  tarixi.
- **Çıxış:** Esc, klik və ya ekrana toxunuş TV-nin açıldığı səhifəyə
  qaytarır. Siçan tərpənməyəndə göstərici və düymələr gizlənir.

### Televizorda quraşdırma

1. Brauzer: Chrome və ya Edge-in cari versiyası.
2. Paneldə daxil olun, «TV ekranı»nı açın, «Tam ekran»ı basın. Brauzer tam
   ekranı yalnız klikdən sonra verir — səhifə onu özü aça bilməz.
3. Televizorun və ya kompüterin öz yuxu rejimini söndürün. Panel ekranın
   sönməməsini brauzerdən xahiş edir, amma bunu hər cihaz yerinə yetirmir.
4. Televizorda **yalnız baxış hüququ olan hesabla** daxil olun (məsələn,
   Rəhbər rolunda ayrıca hesab). Esc tam panelə qaytarır — Admin hesabı ilə
   açıq qalan televizor hər kəsə Admin hüququ verər.
5. **Hər dərcdən sonra TV səhifəsini bir dəfə yenidən açın.** Açıq qalan
   səhifə özü yenilənmir və köhnə versiyanı göstərməyə davam edir.
6. TV açıq qaldıqca server yatmır (dəqiqədə bir sorğu gəlir). Bu, hostinq
   xərcinə təsir edir: ekran lazım olmayanda səhifəni bağlayın.

## Yoxlamanın əhatəsi — 20.11.2026

### Avtomatik testlər

`artifacts/api-server/src/lib/reports/reports.test.ts` — 28 test, öz ayrıca
sınaq bazasında. Rəqəmlər əl ilə hesablanmış kiçik dəstdən gəlir: 7 tərəzi
qeydi, 5 sənəd qeydi, əvvəlki uçotdan 11 sətir və Daşınmanın sınaq dəsti.
Yoxlanılır:

- yeddi hesabatın hər birinin sətirləri və cəmi; həftə və ayın dövrün
  sərhədində kəsilməsi;
- hesabat sətrinin süzgəci ilə «Qeydlər» siyahısının eyni sayı verməsi;
- Panelin eyni dövr üçün eyni rəqəmləri göstərməsi;
- qəbzin təkrar çapının heç bir rəqəmi dəyişməməsi; ləğv edilmiş qeydin
  cəmdən kənarda qalması;
- Excel faylının ekrandakı cədvəl və cəmlə eyni olması, fayl götürülməsinin
  jurnala yazılması;
- gündəlik icmalda növbə sərhədləri (07:59, 08:00, 19:59, 20:00,
  gecəyarısı) və saatsız sətirlər;
- TV rəqəmləri və hər kəsin yalnız girə bildiyi şöbəni görməsi;
- icazələr: daxil olmayan şəxs və operatorlar rədd edilir; Rəhbər oxuyur,
  fayl götürmür; Audit fayl götürür, Daşınmanı görmür.

Bütün testlər: 448 (server 334, panel 97, indikator kitabxanası 17) — xəta
yoxdur.

### Ekran sınağı (inkişaf mühiti)

Müvəqqəti yoxlama hesabı ilə (sonra jurnal sətirləri ilə birlikdə silinib;
bazadakı say sınaqdan əvvəlki ilə eynidir):

- «Hesabatlar»ın yeddi növü 1366 px və telefon enində (390 px): cədvəl
  kartın içində sürüşür, səhifə yana daşmır;
- sətirdən «Qeydlər»ə keçid, nişanlar və say; «Ləğv edilib» keçidi;
  şirkət axtarışı ilə süzgəc; Excel faylının alınması;
- «Gündəlik icmal» hər iki şöbədən, tarix dəyişimi, çap görünüşü;
- TV ekranı 1920×1080, 1080×1920 və 390×844 ölçüdə, bütün səhifələr;
  göstəricinin gizlənməsi; Esc və kliklə geri qayıtma.

İnkişaf bazasındakı real həcmdə (86 769 qeyd) bütün 2026-cı il üçün cavab
vaxtı: ən yavaşı «Material üzrə tonnaj» ≈0,6 saniyə və «Uyğunsuzluqlar»
≈0,45 saniyə, qalanları 0,1–0,25 saniyə. Şirkət axtarışı əvvəl 1–1,5
saniyə çəkirdi (hər ad üçün bütün qeydlər oxunurdu); qəbul edən şirkət
sütununa indeks əlavə olunandan sonra 0,03–0,1 saniyədir.

### Yoxlanılmayanlar

- Real televizor və ya divar ekranı: yalnız brauzerdə həmin ölçülərdə
  baxılıb. Saatlarla açıq qalma sınanmayıb.
- Real printerdə çap: yalnız brauzerin çap görünüşü yoxlanılıb.
- Daşınmanın canlı məlumatı ilə növbə bölgüsü — canlı qəbul hələ
  aparılmayıb (`docs/dasinma/canli-qebul.md`).
- Dərc olunmuş versiya: bu ekranlar yalnız növbəti dərcdən sonra orada
  görünəcək.

## Əhatəyə daxil olmayanlar

- İcmalın avtomatik göndərilməsi: server sorğu olmayanda yatır, saatla
  işləyən göndəriş etibarlı olmazdı.
- Hesabatların PDF ixracı (çap pəncərəsindən PDF saxlamaq olur); qiymət və
  məbləğ hesabatları.
- Mərkəzi Anbar və Nəqliyyat üzrə hesabatlar; rus və ingilis dilləri.
- Daşınmanın «Ümumi baxış»ı və 11 detallı hesabatı dəyişməyib.
