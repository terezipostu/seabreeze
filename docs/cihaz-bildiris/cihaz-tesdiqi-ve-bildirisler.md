# «Cihaz təsdiqi» və təkmilləşdirmə bildirişləri

Bu təlimat v2.6 tələblərinin 9-cu və 10-cu bölmələrini izah edir: nə
göstərilir, hansı qayda ilə işləyir, nə yoxlanılıb və nə yoxlanılmayıb.
Agent canlı bazaya toxunmur və heç nə dərc etmir; dərc ayrıca istifadəçi
qərarıdır.

## Kim nəyi görür

| Bölmə | Kim görür |
| --- | --- |
| «İstifadəçilər» formasında «Cihaz təsdiqi» açarı | Admin, Super Admin |
| Tərəzi → İdarəetmə → «Cihaz üzrə giriş sorğuları» | Admin, Super Admin |
| Tərəzi → İdarəetmə → «Bildirişlər» | Admin, Super Admin |
| Adın yanındakı mavi təsdiq nişanı | Hər kəs (profil bloku, profil kartı, «İstifadəçilər» siyahısı) |
| Bildiriş zolağı | Hər kəs — daxil olmamış şəxs də (giriş səhifəsində) |

İcazə hər sorğuda serverdə yoxlanılır.

## Cihaz təsdiqi

### «Cihaz» nədir

Cihaz dedikdə **bir brauzer** nəzərdə tutulur. Eyni kompüterdə başqa
brauzer (Chrome əvəzinə Edge), gizli pəncərə və ya sayt məlumatı
(«cookie») təmizlənmiş brauzer **yeni cihaz** sayılır və yenidən təsdiq
istəyir. Server hər brauzerə uzunmüddətli kimlik verir; onu səhifədəki
skriptlər oxuya bilmir və o, heç bir ekranda göstərilmir. İnsanlar onun
əvəzinə qısa **cihaz identifikatorunu** görür (`XXXX-XXXX-XXXX`).

### Açarı açmaq

«İstifadəçilər» → profil → «Cihaz təsdiqi» → «Yadda saxla».

- Yadda saxlanan anda həmin profilin **bütün açıq sessiyaları bağlanır**
  (o hesabla işləyən hər kəs çıxarılır) və cihaz siyahısı boşalır.
- Bundan sonrakı **ilk uğurlu giriş** cihazı profilə bağlayır — təsdiq
  tələb olunmur. Ona görə açarı açandan sonra istifadəçi öz iş
  kompüterindən dərhal daxil olmalıdır.
- Öz hesabınız üçün açsanız, sessiyanız bağlanır; yenidən daxil
  olduğunuz ilk cihaz profilinizə bağlanır.
- Yeni hesab yaradılarkən açarı əvvəlcədən açmaq olur.
- **Super Admin hesabı cihaz təsdiqinə bağlanmır** ki, texniki sahib
  sistemdən kənarda qalmasın.

Açar açıq olan və ən azı bir təsdiqlənmiş cihazı olan profilin adının
yanında mavi nişan görünür.

### Tanınmayan cihazdan giriş

Düzgün ad və şifrə ilə, lakin profilə bağlanmamış brauzerdən giriş
panelə buraxılmır. İstifadəçi «Bu cihaz təsdiq gözləyir» ekranını görür:
profilin adı, cihaz identifikatoru və (istəyə görə) «Məkanı paylaş»
düyməsi.

- Ekran qərarı özü yoxlayır (10 saniyədən bir). Admin təsdiqləyən kimi
  «Cihaz təsdiqləndi» yazısı çıxır və istifadəçi şifrəsi ilə daxil olur.
- Eyni cihazdan təkrar cəhdlər **yeni sorğu yaratmır** — yalnız cəhd sayı
  artır.
- Yanlış şifrə adi xəta mesajını verir və heç bir sorğu yaratmır.
- Profilin əvvəlki təsdiqlənmiş cihazları bu müddətdə işləməyə davam
  edir.

### Sorğuya baxmaq və qərar vermək

Tərəzi → İdarəetmə → «Cihaz üzrə giriş sorğuları». Menyuda gözləyən
sorğuların sayı görünür (30 saniyədən bir yenilənir). Üç bölmə var:
«Gözləmədə», «Təsdiqlənmiş», «Bloklanmış».

Hər sorğuda: profilin adı və identifikatoru, cəhdin tarixi və saatı,
cəhd sayı, IP ünvanı, cihaz identifikatoru, cihazın növü və modeli,
əməliyyat sistemi, brauzer və versiyası, IP-yə görə təxmini şəhər və
ölkə. Koordinatlar və «Xəritədə aç» keçidi **yalnız istifadəçi məkanını
paylaşıbsa** görünür.

| Düymə | Nə edir |
| --- | --- |
| «Təsdiq edirəm» | Cihaz profilin təsdiqlənmiş cihazlarına əlavə olunur. Digər cihazlara və açıq sessiyalara toxunulmur. |
| «Rədd edirəm» | Cihazın bu profilə girişi müddətsiz bloklanır; sonrakı cəhdlər avtomatik rədd olunur. |
| «Bloku qaldır» | Cihaz bloklanmışlar siyahısından çıxır; ondan növbəti cəhd yeni sorğu kimi gəlir. |

**Məsləhət:** təsdiqdən əvvəl istifadəçiyə zəng edib ekranındakı cihaz
identifikatorunu soruşun və sorğudakı ilə müqayisə edin. Şəhər, cihaz
modeli və brauzer yalnız köməkçi məlumatdır.

### Bir profil — bir neçə cihaz

Profilin iki, üç və daha çox təsdiqlənmiş cihazı ola bilər; hər cihazın
öz sessiyası var. Yeni cihazın təsdiqi, ondan giriş və ya bir cihazdan
çıxış digərlərinə təsir etmir. İcazə yalnız giriş anında deyil, **hər
sorğuda** yoxlanılır: sessiya açıldığı brauzerdən gəlməli və həmin
brauzer hələ də təsdiqlənmiş olmalıdır.

### Açarı bağlamaq

Yadda saxlananda profilin cihaz siyahısı (təsdiqlənmiş və bloklanmış)
**silinir**, hesaba yenidən istənilən cihazdan daxil olmaq mümkün olur.
Açıq sessiyalar bağlanmır. Açarı yenidən açsanız, hər şey boş
siyahıdan başlayır.

### İtirilmiş və ya oğurlanmış cihaz

Siyahıdan tək bir təsdiqlənmiş cihazı çıxarmaq hələ mümkün deyil. Belə
halda ardıcıllıq:

1. «İstifadəçilər»də hesabı **deaktiv edin** — bütün cihazlardakı
   sessiyalar dərhal bağlanır.
2. **Şifrəni sıfırlayın** (brauzer köhnə şifrəni yadda saxlamış ola
   bilər).
3. «Cihaz təsdiqi»ni bağlayıb yadda saxlayın, sonra yenidən açıb yadda
   saxlayın — siyahı boşalır.
4. Hesabı aktivləşdirin və yeni şifrəni istifadəçiyə verin. Onun ilk
   girişi öz cihazını bağlayacaq; qalan cihazlar yenidən təsdiq
   istəyəcək.

Şifrənin sıfırlanması təklikdə açıq sessiyaları bağlamır (sessiya 30
günədək etibarlıdır) — buna görə birinci addım vacibdir. Hər iki
məsələ üçün ayrıca qaralama tapşırıq var: tək cihazın çıxarılması və
şifrə dəyişəndə sessiyaların bağlanması.

### Sorğudakı məlumat haradan gəlir və nə qədər dəqiqdir

- **IP ünvanı** hostinqin proksi zəncirindən götürülür: sağdan birinci
  daxili olmayan ünvan (istifadəçi bu ünvanı saxtalaşdıra bilmir).
  İnkişaf mühitində (ön baxış) ünvan daxilidir, ona görə şəhər və ölkə
  orada «müəyyən edilmədi» göstərilir. **Dərcdən sonra bir dəfə
  yoxlanmalıdır:** sorğuda öz real IP ünvanınız və şəhəriniz görünürmü.
- **Şəhər və ölkə** serverdəki oflayn bazadan təyin olunur (DB-IP «IP to
  City Lite», CC BY 4.0 — ekranda mənbəyə keçid var). IP ünvanı heç bir
  kənar xidmətə göndərilmir. Baza hər dərcdə yenilənir (5 həftədən köhnə
  olduqda). Bu, **təxmini** məlumatdır: mobil internetdə çox vaxt
  operatorun mərkəzi şəhəri, VPN-də isə VPN-in yeri göstərilir.
- **Cihazın növü, modeli, sistem və brauzer** brauzerin özü haqqında
  dediyidir. Android-də Chrome və Edge telefonun real modelini verir;
  iPhone həmişə sadəcə «iPhone» kimi görünür; brauzer əlavə məlumat
  vermədikdə Windows «10/11», Mac isə versiyasız göstərilir. Firefox və
  Safari daha az məlumat verir.
- **Koordinatlar** yalnız istifadəçi «Məkanı paylaş»ı basıb brauzerdə
  icazə verdikdə əlavə olunur. Koordinat küçə ünvanına çevrilmir — kənar
  ünvan xidmətinə sorğu getmir, yalnız xəritə keçidi verilir. İş
  mühitinin ön baxış pəncərəsində brauzer məkan icazəsini verməyə bilər;
  paneli ayrıca vərəqdə açmaq lazımdır.

### Fəaliyyət jurnalı

Jurnala yazılır: cihazın ilk girişlə bağlanması, yeni sorğu, təsdiq,
rədd, blokun qaldırılması, açarın açılıb-bağlanması. Super Adminin
qərarları heç yerdə iz buraxmır (qərar verənin adı da yazılmır).
Jurnalın «Əməliyyat» sütunu hələlik kodla göstərilir (ayrıca qaralama
tapşırıq var).

## Bildirişlər

Tərəzi → İdarəetmə → «Bildirişlər».

### Yaratmaq

İşlərin başlama və bitmə tarix-saatı (Bakı vaxtı ilə) daxil edilir və
yayım seçilir: «Dərhal yayımla» və ya «Seçilmiş vaxtda yayımla».

- Bitmə vaxtı başlamadan sonra və gələcəkdə olmalıdır.
- Yayım vaxtı işlərin bitməsindən əvvəl olmalıdır; artıq keçmiş yayım
  vaxtı «dərhal» deməkdir.
- **Eyni vaxtda yalnız bir açıq bildiriş ola bilər.** Yenisi üçün
  əvvəlkini ləğv edin və ya işləri bitirin.
- Bildirişin mətni sərbəst yazılmır: zolaqdakı iki mətn tələbdə
  göstərildiyi kimi sabitdir.

### Mərhələlər

| Mərhələ | İstifadəçilər nə görür | Admin nə edə bilir |
| --- | --- | --- |
| Yayımlanmayıb | Heç nə | «Ləğv et» |
| Əvvəlcədən xəbər | Zolaq: «Təkmilləşdirmə işlərinin başlama vaxtı: … Bu müddətdə sayta giriş açıq qalacaq.» | «Ləğv et» |
| İşlər gedir | Zolaq: «Proqramın təkmilləşdirilməsi ilə bağlı yaranan müvəqqəti narahatlığa görə üzr istəyirik.» | «İşləri bitir» |
| Bitib / Ləğv edilib | Heç nə | — (bildiriş «Əvvəlki bildirişlər»də qalır) |

Mərhələ serverdə saat taymeri ilə deyil, hər sorğu anında üç vaxtdan
hesablanır — server yatsa belə, mərhələ düzgün olur. Sərhəd anı
həmin anda başlayan mərhələyə aiddir.

**İşlər zamanı giriş və bütün ekranlar adi qaydada işləyir.** Bildiriş
girişi bağlamır və «baxım» səhifəsi göstərmir.

### Zolaq

- **Harada:** giriş səhifəsində, şöbə seçimi pəncərəsində və Tərəzi,
  Daşınma, Nəqliyyat şöbələrinin bütün səhifələrində (başlığın altında).
  «TV ekranı»nda və çap olunan vərəqlərdə zolaq yoxdur.
- **Görünüş:** Sea Breeze loqosu və mətn; işlər gedərkən üzərindən
  yüngül parıltı keçir. Cihazında «hərəkəti azalt» tənzimləməsi açıq
  olanlarda animasiya söndürülür.
- **Heç nəyi örtmür:** zolaq səhifənin axınında yer tutur, giriş
  düyməsini, menyunu və telefon görünüşündə naviqasiyanı bağlamır,
  səhifə sürüşdürüləndə onunla birlikdə gedir.
- **Özü dəyişir:** başlama vaxtı çatanda xəbər mətni üzrxahlıq mətninə
  çevrilir, bitmə vaxtı çatanda zolaq gizlənir — səhifə yenilənmədən,
  təxminən yarım saniyə ərzində, serverlə bağlantı olmasa belə (vaxt
  serverin saatı ilə sayılır, kompüterin saatı səhv olsa da sürüşmür).
- **Yeni bildiriş, ləğv və «İşləri bitir»** Adminin öz ekranında dərhal,
  başqalarının açıq ekranlarında ən geci 30 saniyəyə görünür.

### Əvvəlki bildirişlər

Cədvəl: işlərin vaxtı, yayım vaxtı, yaradan, nəticə («Bitmə vaxtı
çatıb», «… bitirib», «… ləğv edib»). Sətirlər silinmir. Super Adminin
adı yazılmır. Bildirişin yaradılması, ləğvi və işlərin bitirilməsi
fəaliyyət jurnalına düşür (Super Admin istisna olmaqla).

## Yoxlamanın əhatəsi — 20.11.2026

### Avtomatik testlər

Hər fayl öz ayrıca sınaq bazasında işləyir; inkişaf bazasına toxunmur.

- `artifacts/api-server/src/routes/devices.test.ts` — 22 test: bağlanmamış
  profilin istənilən brauzerdən girişi; açarın sessiyaları bağlaması;
  ilk girişin cihazı bağlaması; tanınmayan brauzerin sessiya almaması və
  neçə dəfə cəhd etsə də bir sorğu qalması; gözləmə ekranının yalnız öz
  brauzeri barədə məlumat alması; koordinatların yalnız göndəriləndə
  saxlanması; üç brauzerdə eyni vaxtda iş, dördüncünün gözləməsi; bir
  brauzerdən çıxışın digərlərinə təsir etməməsi; sessiyanın yalnız
  açıldığı brauzerdə işləməsi; icazənin hər sorğuda yoxlanması; rədd,
  blok və blokun qaldırılması; açarın bağlanıb yenidən açılması; hesabın
  deaktiv edilməsi; Super Admin istisnası; eyni anda iki brauzerin
  «birinci» sayılmaması; yalnız Admin və Super Adminin qərar verə
  bilməsi.
- `artifacts/api-server/src/routes/notices.test.ts` — 20 test: mərhələ
  sərhədləri (Bakı vaxtı), əl ilə bitirmə və ləğv, dərhal və planlı
  yayım, daxil olmamış şəxsin yalnız mərhələni və iki vaxtı görməsi, bir
  açıq bildiriş qaydası (eyni anda iki yaddasaxlama daxil olmaqla), hər
  addımın yalnız öz mərhələsində icazəli olması, qəbul edilməyən vaxtlar,
  jurnal mətnləri, icazələr.
- IP ünvanı, oflayn şəhər bazası və brauzer məlumatının oxunması:
  `src/lib/client-ip.test.ts` (9), `geo.test.ts` (4), `mmdb.test.ts` (22),
  `user-agent.test.ts` (8).
- Panel: `src/lib/device.test.ts` (10) və `src/lib/notice.test.ts` (20) —
  koordinat və xəritə keçidi, zolağın saat hesabı, forma qaydaları, Bakı
  vaxtının çevrilməsi.

Bütün testlər: 563 (server 419, panel 127, indikator kitabxanası 17) —
xəta yoxdur.

### Ekran sınağı (inkişaf mühiti)

Dörd ayrı brauzer profili ilə (iki kompüter eni, iki telefon eni —
390 px), müvəqqəti yoxlama hesabları ilə. Hesablar sonra sessiyaları,
cihaz və bildiriş sətirləri və jurnal qeydləri ilə birlikdə silinib;
bazadakı saylar sınaqdan əvvəlki ilə eynidir.

- Cihazlar: gözləmə ekranının öz-özünə «təsdiqləndi»yə keçməsi və giriş;
  birinci cihazın işləməyə davam etməsi; telefondan gələn sorğu kartı;
  rədd → telefonda blok ekranı, təkrar cəhdin rədd olunması; blokun
  qaldırılması → yeni sorğu; açarın bağlanması; öz hesabında açarın
  açılması; mavi nişan üç yerdə; Super Admin rolunda açarın
  gizlənməsi.
- Bildirişlər: formanın rədd etdiyi hallar, təsdiq pəncərəsi, planlı
  bildiriş, ləğv; zolaq giriş səhifəsində, seçim pəncərəsində və üç
  şöbənin səhifələrində; xəbərin üzrxahlığa səhifə yenilənmədən keçməsi
  (dörd brauzerin hamısında); «İşləri bitir»; vaxtla bitmə; yeni
  bildirişin açıq ekranlarda özü görünməsi; «Əvvəlki bildirişlər».
- Hər iki ekran kompüter və telefon enində: səhifə yana daşmır, zolaq
  heç nəyi örtmür, brauzer konsolunda xəta yoxdur.

### Yoxlanılmayanlar

- **Dərc olunmuş versiya:** real IP ünvanı, şəhər və ölkə (ön baxışda
  ünvan daxilidir). Dərcdən sonra bir sorğu ilə yoxlanmalıdır.
- **Real telefon:** model, sistem və «Məkanı paylaş» yalnız brauzerdə
  telefon rejimi və sınaq koordinatı ilə yoxlanılıb.
- Bu ekranlar dərc olunmuş versiyada yalnız növbəti dərcdən sonra
  görünəcək.

### Bilinən məhdudiyyətlər

- «Əvvəlki bildirişlər» cədvəli telefonda kartın içində yana sürüşür.
- Tarix-saat xanalarının yazılış forması cihazın öz tənzimləməsindən
  asılıdır (bəzi cihazlarda ay/gün sırası fərqli görünür); saxlanan
  vaxt hər halda Bakı vaxtıdır.
- Jurnalda yeni əməliyyatların adı kodla görünür (`device.approve`,
  `notice.create` və s.); mətn hissəsi Azərbaycan dilindədir.

## Əhatəyə daxil olmayanlar

- Əlavə giriş təsdiqi (SMS və ya tətbiq kodu) və panelin şirkət
  serverinə köçürülməsi — tələbdə sonrakı mərhələyə saxlanılıb.
- Tək bir təsdiqlənmiş cihazın siyahıdan çıxarılması (yuxarıdakı
  «İtirilmiş cihaz» ardıcıllığına baxın).
- Bildirişin paneldən kənar kanallarla (WhatsApp, e-poçt, SMS)
  göndərilməsi.
- Koordinatların küçə ünvanına çevrilməsi.
- İşlər zamanı girişin bağlanması və ya «baxım rejimi» səhifəsi.
