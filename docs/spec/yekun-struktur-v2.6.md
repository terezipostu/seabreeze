# İdarəetmə paneli — Yekun struktur, versiya 2.6 (18.11.2026)

> Bu fayl istifadəçinin göndərdiyi «SeaBreeze_Yekun_struktur_v2.6» sənədinin mətn nüsxəsidir (cədvəllər daxil). Tələblərin tam mətni: `docs/spec/texniki-tapsiriq-v2.6.txt`.

DOLĞU, DAŞINMA VƏ TƏRƏZİ NƏZARƏTİ DEPARTAMENTİ

İdarəetmə paneli

Yekun struktur

Versiya 2.6 · 18.11.2026. Tarixi Excel uçotunun əməliyyat bölmələrinə keçirilməsi, təsdiqlənmiş cihazlarda paralel iş, Tərəzi forması və Nəqliyyatın demo məlumatlarının təmizlənməsi.

## 1. Sistem bir baxışda

Yekun struktur Daşınma, Tərəzi, Mərkəzi Anbar və Nəqliyyat şöbələrini əhatə edir. Daşınma və Tərəzinin sistemdən əvvəlki Excel uçotu ilkin tarixləri ilə şöbə siyahılarına və hesabatlara daxil edilsin. Yeni çəkilər birbaşa indikatordan alınsın. Mərkəzi Anbar qaiməsi hər iki aidiyyəti şöbədə eyni nömrə ilə izlənilsin. Nəqliyyat ekranları demo məlumatlarından təmizlənsin.

Ünvan və vəziyyət: sbconstruction.replit.app; son nəşr 03.11.2026. 16.11.2026 yoxlamasında tətbiq cavab verir.

Rollar. Mövcud yeddi rol Tərəzi operatoru, Excel operatoru, Audit, Admin, Rəhbər, Üst Rəhbər və Super Admindir. 2.3 versiyasında səkkizinci rol kimi «Anbar müdiri» nəzərdə tutulur. Hesabları Admin yaradır. Giriş hesab adı və parolla edilir.

Şöbə seçimi. Əsas kartların sırası: Daşınma → Tərəzi → Mərkəzi Anbar → Nəqliyyat. Hər kartda yalnız şöbənin adı göstərilsin. İcazəsi olmayan istifadəçinin kartı öz yerində kilidli görünsün. Səkkizxanalı düzülüşdə son dörd yer gələcək şöbələr üçündür.

Dil və vaxt. Mövcud interfeys Azərbaycan dilindədir. Rus və ingilis dillərinin əlavə olunması nəzərdə tutulur. Panel Bakı vaxtı ilə işləyir. Növbələr 08:00–20:00 və 20:00–08:00 aralığındadır.

16.11.2026 tarixli məlumat. İnkişaf bazasında 88 134 audit arxivi qeydi və 6 podratçı üzrə 92 872 sətir, 120 536 reys, 2 438 038 m³ göstərilib.

İstismara başlama qərarı. CAS CI-200A indikatoru faktiki çəkini birbaşa Sea Breeze panelinə ötürəcək. Rəsmi qeyd, qəbz, arxiv və hesabat paneldə aparılacaq. 1C əməliyyat prosesindən və gələcək inteqrasiya planından çıxarılıb. Sahə sınağı 4.5-ci bölmədə təsvir edilib.

## 2. Struktur xəritəsi

| Şöbə və giriş | Ekranlar və əməliyyatlar |
|---|---|
| Giriş və seçim | Loqo və departamentin adı ilə girişdən sonra şöbə seçimi açılsın. Dörd şöbənin kartında yalnız ad göstərilsin. Sağdakı seçim menyusunda da eyni düzülüş tətbiq edilsin. |
| Daşınma / Admin · Rəhbər · Üst Rəhbər · Super Admin | Əməliyyatlar: Panel · Çeklər · Növbələr / Soraqçalar: Boşaltma məntəqələri · Layihələr · Daşıma növləri · Ölçü vahidləri · Peredoklar / Hesabatlar: Ümumi baxış · Detallı hesabatlar (11 növ) / Podratçı hesabatları: Xülasə · Sətirlər · İdxal (Admin və Super Admin) |
| Tərəzi / 4.1-ci bölmədəki yeddi rol | Yeni qeyd: 7 qeyd növü üçün forma / Əsas: Panel · Qeydlər · Anbar müraciətləri · Ərazidəki maşınlar · Düzəliş sorğuları · Maşınlar və sürücülər · Soraqçalar / İdarəetmə: Fəaliyyət jurnalı · Arxiv / Excel idxalı · İstifadəçilər · Tənzimləmələr / Qeydin içində: Qeydin kartı · dəyişiklik tarixçəsi · çıxışın qeydi · qəbz çapı / Hər rol yalnız icazəsi olan ekranları görür (bölmə 4.1) |
| Mərkəzi Anbar / Anbar müdiri | Anbara gələn və anbardan gedən yüklər Tərəzi ilə eyni qeyd nömrəsi və müraciət statusu üzrə göstərilir. Anbar müdiri şöbənin qeydlərinə və sənədlərinə baxır, məlumatları cari statusla birlikdə ixrac edir. Qaydalar 14-cü bölmədədir. |
| Nəqliyyat / Admin · Rəhbər · Üst Rəhbər · Super Admin | Ekranlar: Panel · Texnika parkı · İcarə sifarişləri · İş saatları · Hesabatlar / Məlumatlar faktiki qeydlərdən götürülür. Bütün demo məlumatları təmizlənsin. / Real qeyd yoxdursa, siyahılar boş və say göstəriciləri 0 olsun. |
| Ümumi menyu | Şifrəni dəyiş · Şöbələr · Çıxış et. Dörd şöbənin hər birində «Şöbələr» seçiminin altındakı «Sistem fəaliyyətdədir» yazısı onu müşayiət edən tarix və saatla birlikdə çıxarılsın. |

## 3. Rollar və şöbələrə giriş

| Rol | Kimdir | Daşınma | Tərəzi | Mərkəzi Anbar¹ | Nəqliyyat |
|---|---|---|---|---|---|
| Tərəzi operatoru | Çəkini birbaşa paneldə qəbul edən operator | kilidli | «Tərəzi çəkisi» qeydi yaradır, çıxışı bağlayır, qəbzi çap və təkrar çap edir | — | kilidli |
| Excel operatoru | Sənədli maşınları qeyd edən operator | kilidli | Yalnız 6 sənəd növü: yaradır; çıxış qeydi və «ərazidə» siyahısı yoxdur | — | kilidli |
| Audit | Yoxlama | kilidli | Bütün qeydlər — yalnız baxış, tarixçə, tam Excel ixracı, panel | — | kilidli |
| Rəhbər | Rəhbərlik | baxış + ixrac | Bütün qeydlər — baxış, tarixçə, panel, kartoçkalar | — | açıq |
| Üst Rəhbər | Rəhbərlik (ayrıca rol, hələlik eyni səlahiyyət) | baxış + ixrac | Rəhbərlə eyni | — | açıq |
| Admin | Departamentin rəhbəri | baxış, ixrac, podratçı və tarixi Excel idxalı | Tam idarəetmə: düzəliş, sorğuların təsdiqi, ləğv, soraqçalar, istifadəçilər, idxal, jurnal, tənzimləmələr | — | açıq |
| Super Admin | Texniki sahib (bir hesab) | baxış, ixrac, podratçı və tarixi Excel idxalı | Admin səlahiyyətləri + fiziki silmə və jurnalın idarəsi; soraqça və tənzimləmə ekranı yoxdur; hərəkətləri jurnala yazılmır | — | açıq |
| Anbar müdiri | Qaiməni WhatsApp botuna göndərir | kilidli | kilidli | yalnız baxış və məlumat ixracı | kilidli |

Kilidli kart seçim pəncərəsində öz yerində qalır. İcazələr serverdə yoxlanılır. ¹ Mərkəzi Anbar sütununda «—» bu qərarla həmin rol üçün ayrıca hüquq müəyyən edilmədiyini göstərir. Anbar müdirinin paneldə yeganə açıq şöbəsi Mərkəzi Anbardır. Qaiməni göndərmək üçün qeydiyyatlı WhatsApp nömrəsindən istifadə edir.

## 4. Tərəzi şöbəsi

4.1 Ekranlar — rol üzrə

| Ekran | Tərəzi op. | Excel Op. | Audit | Rəhbər | Üst Rəhbər | Admin | Super Admin |
|---|---|---|---|---|---|---|---|
| Panel | növbə icmalı | növbə icmalı | ✔ | ✔ | ✔ | ✔ | ✔ |
| Yeni qeyd | Tərəzi çəkisi | 6 sənəd növü | — | — | — | ✔ | ✔ |
| Qeydlər | öz növü | öz növləri | ✔ | ✔ | ✔ | ✔ | ✔ |
| Ərazidəki maşınlar | ✔ | — | ✔ | ✔ | ✔ | ✔ | ✔ |
| Düzəliş sorğuları | göndərir | göndərir | — | — | — | təsdiqləyir | təsdiqləyir |
| Maşınlar və sürücülər | əlavə, boşu silmə | əlavə, boşu silmə | — | baxış | baxış | tam | tam |
| Soraqçalar | əlavə, boşu silmə | əlavə, boşu silmə | — | — | — | tam | — |
| Fəaliyyət jurnalı | — | — | — | — | — | baxış | tam idarə |
| Arxiv / Excel idxalı | — | — | — | — | — | ✔ | ✔ |
| İstifadəçilər | — | — | — | — | — | ✔ | ✔ |
| Tənzimləmələr (qəbz) | — | — | — | — | — | ✔ | — |

Panel: bugünkü giriş / çıxış / qeyd sayı, tonnaj (tərəzi və sənəd üzrə ayrı), ərazidəki maşınlar, gözləyən sorğular, son 7 gün, şirkət / layihə / növ üzrə bölgü, ən çox daxil olan material, ən aktiv şirkət və layihə, son qeydlər. Operatorlarda — yalnız öz növbəsinin icmalı. «Boşu silmə» — heç bir qeyddə istifadə olunmayan soraqça elementini və kartoçkanı silmək. Tərəzidə anbar müdirinin qaimə ilə göndərdiyi müraciətlər üçün 14-cü bölmədəki üç status tətbiq edilsin.

4.2 Əməliyyatlar — rol üzrə

| Əməliyyat | Tərəzi op. | Excel Op. | Audit | Rəhbər | Üst Rəhbər | Admin | Super Admin |
|---|---|---|---|---|---|---|---|
| Çıxışın qeydi (ikinci çəki) | ✔ | — | — | — | — | ✔ | ✔ |
| Qəbzin çapı və təkrar çapı | ✔ | — | — | — | — | ✔ | ✔ |
| Qeydi birbaşa düzəltmək | — | — | — | — | — | ✔ | ✔ |
| Ləğv (səbəblə) və bərpa | — | — | — | — | — | ✔ | ✔ |
| Fiziki silmə | — | — | — | — | — | — | ✔ |
| Dəyişiklik tarixçəsinə baxış | — | — | ✔ | ✔ | ✔ | ✔ | ✔ |
| Excel ixracı | son 7 gün | son 7 gün | tam | — | — | tam | tam |
| Soraqça elementini redaktə | — | — | — | — | — | ✔ | — |
| Kartoçkanı redaktə | — | — | — | — | — | ✔ | ✔ |
| Jurnalı gizlətmək / silmək | — | — | — | — | — | — | ✔ |

Operator qeydi özü dəyişmir: düzəliş sorğusu göndərir (sahə, əvvəl → sonra, səbəb), Admin təsdiqləyəndə sistem tətbiq edir. Admin-in hər düzəlişi tarixçədə qalır; iki nəfər eyni qeydi eyni vaxtda dəyişə bilməz (versiya nəzarəti). Super Admin-in hərəkətləri nə jurnala, nə tarixçəyə yazılır; fiziki silmə qeydi, mal sətirlərini, sorğuları və ona aid jurnal sətirlərini izsiz silir.

4.3 Qeyd növləri və axın

| Qeyd növü | Kim yaradır | Axın | Çəki | Siyahıda status |
|---|---|---|---|---|
| Tərəzi çəkisi | Tərəzi operatoru | Girişdə ilk oxunuş qeydə alınır. Çıxışda hər iki çəki mövcud olduqda qeyd tamamlanır. | Brutto və tara indikatordan alınır. Netto = brutto − tara. | Ərazidə → Tamamlanıb |
| Qaimə | Excel operatoru | Bir dəfə qeyd; sənəd № məcburi və unikal (təkrar yazılanda mövcud qeyd göstərilir) | Sənəd üzrə çəki, istəyə bağlı | Qeydə alınıb |
| Akt | Excel operatoru | Bir dəfə qeyd; sənəd № məcburi | Sənəd üzrə çəki, istəyə bağlı | Qeydə alınıb |
| Texnika | Excel operatoru | Texnikanın adı; miqdar dəyişdirilə bilər, vahid «ədəd»; sənəd № yoxdur | yoxdur | Qeydə alınıb |
| Gömrük bəyannaməsi | Excel operatoru | Bir dəfə qeyd; sənəd №, qəbul edən və layihə məcburi | Sənəd üzrə çəki, istəyə bağlı | Qeydə alınıb |
| Giriş deklarasiyası | Excel operatoru | İstiqamət avtomatik «Giriş» | Sənəd üzrə çəki, istəyə bağlı | Qeydə alınıb |
| Buraxılış aktı | Excel operatoru | İstiqamət avtomatik «Çıxış»; çıxış vaxtı məcburi | Sənəd üzrə çəki, istəyə bağlı | Qeydə alınıb |

İstiqamətlər Giriş, Çıxış və Daxilidir. Bir səfərə bir qeyd və lazım olduqda bir neçə mal sətri bağlanır. Admin və Super Admin bütün növləri yarada bilir. «Ərazidəki maşınlar» faktiki açıq tərəzi girişlərini göstərir. Köhnə sətirdə çıxış sahəsinin boş olması avtomatik olaraq maşının hazırda ərazidə olduğunu göstərməsin. Tarixi Excel sətirləri aid olduqları növə və əməliyyatın vəziyyətinə görə təsnif edilir (bölmə 16).

4.4 Sahələr — qeyd növünə görə

M — məcburi · İ — istəyə bağlı · A — avtomatik · — — formada yoxdur. Cədvəl tətbiqin sahə qaydalarından götürülüb.

| Sahə | Tərəzi çəkisi | Qaimə | Akt | Texnika | Gömrük bəy. | Giriş dekl. | Buraxılış aktı |
|---|---|---|---|---|---|---|---|
| İstiqamət | M | M | M | M | M | A=Giriş | A=Çıxış |
| Giriş vaxtı¹ | M | M | M | M | M | M | İ |
| Çıxış vaxtı | İ² | İ | İ | İ | İ | İ | M |
| NV nömrəsi | M | M | M | M | M | M | M |
| NV markası³ | İ | İ | İ | İ | İ | İ | İ |
| Sürücü | M | M | İ | M | M | M | M |
| Göndərən şirkət | M | M | M | M | M | M | M |
| Qəbul edən şirkət | İ | M | İ | İ | M | M | İ |
| Layihə | M | M | İ | İ | M | M | İ |
| Sənəd № | — | M (unikal) | M | — | M | M | M |
| Malın adı | M | M | M | M | M | M | M |
| Miqdar | İ | İ | İ | İ | İ | İ | İ |
| Vahid | A=kq | İ | İ | A=ədəd | İ | İ | İ |
| Tara (kq) | M⁴ | — | — | — | — | — | — |
| Brutto (kq) | M⁴ | — | — | — | — | — | — |
| Netto (kq) | A | — | — | — | — | — | — |
| Sənəd üzrə çəki (kq) | — | İ | İ | — | İ | İ | İ |
| Çəki mənbəyi | A=Tərəzi | A=Sənəd | A=Sənəd | A=Yoxdur | A=Sənəd | A=Sənəd | A=Sənəd |
| Qeyd | İ | İ | İ | İ | İ | İ | İ |
| Sürücü telefonu · Təhvil alan | — | — | — | — | — | — | — |

¹ Giriş vaxtı forma açılanda doldurulur. ² İkinci çəki ilə çıxış qeydə alınır. ³ Marka avtomobil kartından götürülə, əllə yazıla və sağdakı oxla açılan şablon siyahısından seçilə bilər. «Sürücü» sahəsində boşluqdan sonrakı ilk hərf avtomatik böyüsün. ⁴ Girişdə bir, çıxışda hər iki faktiki çəki tələb olunur. Brutto ≥ tara. Təkrar oxunuş ayrıca saxlanılır. Telefon və təhvil alan əməliyyat formalarında göstərilmir. Vahidlər kq, ton, m³, ədəd, palet, kisə, metr, m², litr, dəst, rulon və paçkadır.

Yeni qeyddə «Əli ismayılov» yazıldıqda «Əli İsmayılov» saxlanılsın. Marka üçün parkın hazır siyahısı istifadə edilsin. İlkin şablon nümunələri MAN, Mercedes-Benz və KAMAZ-dır. Seçilən və ya əllə yazılan marka eyni sahədə saxlanılsın.

4.5 İndikatordan birbaşa oxunuş və rəsmi qəbz

> CAS CI-200A indikatoru → Sea Breeze paneli → rəsmi çəki qeydi və qəbz / Tərəzi operatoru postdakı paneldə «Tərəzidən oxu» düyməsi ilə faktiki brutto və ya tara çəkisini qəbul edir. Mənbə qoşulmuş indikatordur (postda COM1). Yeni rəsmi ölçü üçün işlək yerli bağlantı tələb olunur. Əlaqə kəsilərsə operatora xəbərdarlıq göstərilir. Əl ilə yazılan, nümunə və ya sonuncu yadda qalan rəqəm yeni ölçü kimi qəbul edilmir. / İlkin və bütün sonrakı oxunuşlar bir qeydə bağlanır. Hər oxunuşun çəki növü, kq ilə dəyəri, tarix-saatı və operatoru saxlanılır. Təkrar oxunuş əvvəlki dəyərin üzərinə yazılmır. Panel yekun brutto və taranı işarələyir və netto çəkini onların fərqi kimi hesablayır. Qəbz nömrəsindən ilkin ölçüyə, sonrakı oxunuşlara və hesablamada seçilmiş cütə baxmaq mümkündür. / İnternet kəsiləndə yerli indikator işləyirsə, postda yeni qeyd yaradılır və qəbz çap edilir. Bağlantı bərpa olunanda qeyd panelə yalnız bir dəfə ötürülür. «Təkrar çap» eyni qəbz nömrəsini və eyni çəkiləri saxlayır. Hesabatda reys və tonnaj artmır.

4.6 Əvvəlki arxiv və tarixi Excel qeydləri

| Göstərici | 16.11.2026 tarixli əvvəlki vəziyyət |
|---|---|
| Mənbə və dövr | Audit departamentinin Excel arxivi, 01.01.2026 – 30.10.2026; bir idxal sessiyası (02.11.2026) |
| Qeyd sayı | 16.11.2026-da 88 134 sətir «Arxiv (idxal)» statusunda idi. Yeni bölgü qaydası 16-cı bölmədədir. |
| Növ üzrə | Qaimə 62 952 · Tərəzi çəkisi 17 181 · Akt 3 762 · Texnika 1 983 · Təyin edilməyib 1 224 · Giriş deklarasiyası 982 · Gömrük bəyannaməsi 50 |
| Kartoçkalar | 10 580 maşın və 13 657 sürücü kartoçkası (yazılış variantları ayrı kartoçkalardır) |
| Keyfiyyət (idxal hesabatı) | Əvvəlki idxalda sətirlərin təxminən 54 %-də məcburi sahə boş idi. Təxminən 14 min sətirdə qaimə nömrəsi təkrarlanırdı, 406 sətirdə netto fərqlənirdi, iki tarix 2026-dan əvvəl idi. Yeni idxalda fərqlər mənbə sətirinə bağlanaraq yoxlanılır. |
| Aktiv (yeni) qeydlər | 16.11.2026 tarixli inkişaf bazasında yox idi. |

Cədvəl 16.11.2026 tarixli inkişaf bazasının vəziyyətidir. Nəşr bazasının sayı ayrıca yoxlanmalıdır. Yeni qayda üzrə tarixi Excel sətirləri əməliyyat siyahılarına, panelə və hesabatlara ötürülür (bölmə 16).

## 5. Daşınma şöbəsi

5.1 Boşaltma məlumatlarının birbaşa API vasitəsilə alınması

Daşınma şöbəsi istismara qədərki dövr üçün Excel məlumatlarından, cari boşaltmalar üçün yalnız oxunan ADS API v1 mənbəyindən istifadə etsin. Çeklər, növbələr və beş soraqça üçün sorğular 15-ci bölmədədir. Podratçı hesabatları ayrıca saxlanılsın.

| Bölmə | Ekranlar | Məlumat mənbəyi |
|---|---|---|
| Əməliyyatlar | Panel · Çeklər · Növbələr | Tarixi Excel qeydləri və cari ADS məlumatları |
| Soraqçalar (yalnız baxış) | Boşaltma məntəqələri · Layihələr · Daşıma növləri · Ölçü vahidləri · Peredoklar | Beş ADS soraqçası (bölmə 15) |
| Hesabatlar | Ümumi baxış · Detallı hesabatlar: daşıma növü, layihə, məntəqə, növbə (kassa), operator, saat, həftə günü, maşın, sürücü, peredok, boşaltma tarixçəsi — hər biri dövr seçimi və Excel ixracı ilə | Müvafiq Excel və ADS əməliyyatları |

Mənbə. 18.11.2026-da Swagger səhifəsi və OpenAPI 3.1.1 sxemi açıldı. Sxem giriş açarı üçün X-Api-Key sorğu başlığını müəyyənləşdirir. Ölçü vahidləri üzrə açarsız sorğu HTTP 401 cavabı qaytardı. Açarla canlı məlumat oxunuşu ayrıca qəbul sınağıdır.

Avtomatik yenilənmə. ADS çekləri mənbədəki id üzrə yenilənsin, növbələr səhifələrlə alınsın. Təkrar oxunuş və çap reys sayını artırmasın. Xəta vaxtı son düzgün məlumat saxlanılsın. Yenilənmə vaxtı texniki jurnalda saxlanılsın. «Kartlar» və «İnteqrasiya» Daşınma menyusundan və ekranlarından çıxarılsın.

Server bağlantısı. API açarı DASINMA_API_KEY məxfi parametrində saxlanılsın. DASINMA_API_BASE_URL parametrində yerləşdirmə serverindən TLS ilə doğrulanan xidmətin kök ünvanı istifadə edilsin. Açar yalnız həmin xidmətə ötürülsün. Təqdim edilmiş giriş keçidi və yoxlama nəticəsi 15-ci bölmədədir.

5.2 Podratçı hesabatları

Podratçının aylıq «Daşıntı» Excel hesabatı ayrıca saxlanılır. Detal sətirləri üzrə reys və həcm müvafiq dövrdə əsas panelə və hesabatlara da daxil edilir. Ekranlar «Xülasə», süzgəcli və ixrac edilən «Sətirlər» və «İdxal»dır. İdxal Admin və Super Admin üçün açıqdır.

| Podratçı | Sətir | Reys | Həcm (m³) | Dövr (fayldakı tarixlər) |
|---|---|---|---|---|
| Elelta | 90 013 | 99 392 | 2 016 963 | 10.01.2025 – 29.12.2025 |
| LuxOil | 1 292 | 9 365 | 189 246 | 27.09.2026 – 28.10.2026 |
| NİHAD RM | 708 | 5 398 | 104 427 | 17.02.2026 – 23.07.2026 |
| EL-85 | 649 | 4 624 | 93 018 | 12.02.2026 – 12.06.2026 |
| DemirYumruq | 144 | 1 117 | 22 864 | 25.12.2025 – 13.03.2026 |
| Qayıdış 2020 MMC | 66 | 640 | 11 520 | 25.12.2025 – 23.01.2026 |
| Cəmi — 6 fayl | 92 872 | 120 536 | 2 438 038 | 10.01.2025 – 28.10.2026 |

İdxal. Fayl və vərəqlər seçilir, podratçı və sütun uyğunluğu təsdiqlənir. Sistem sətirləri bölüşdürür, nəticə və xətaları göstərir. Təkrarlanan dövrlər bölmə 16 üzrə tutuşdurulur. İdxal geri götürülərsə, ortaq əməliyyat və digər mənbələrin istinadları qorunsun.

Qaydalar. İlkin yazılış və normallaşdırılmış maşın nömrəsi saxlanılır. REYS sütunu yoxdursa, yalnız ayrıca reysi göstərən detal sətri bir reys sayılır. Yanaşı cədvəllər kateqoriya üzrə ayrılır. Cəm və qeyd sətirləri əlavə reys yaratmır. Podratçı hesabatında qiymət uçotu aparılmır.

Rəqəmlər 16.11.2026-da inkişaf bazasından oxunub; nəşr bazası üçün bölmə 11, bənd 7-yə baxın.

## 6. Nəqliyyat şöbəsi

Nəqliyyat şöbəsi layihələr üçün texnikanın icarəyə götürülməsini və öz texnikasının icarəyə verilməsini əhatə edir. Beş mövcud ekrandakı bütün demo qeydləri və onların hesablanmış göstəriciləri təmizlənsin.

| Ekran | Məzmun |
|---|---|
| Panel | Texnika və sifarişlər üzrə ümumi göstəricilər |
| Texnika parkı | Texnikanın siyahısı və vəziyyəti |
| İcarə sifarişləri | «Götürürük» / «veririk»; günlük, həftəlik, aylıq |
| İş saatları | İş saatları və əlavə məsai |
| Hesabatlar | Faktiki qeydlərə əsaslanan icmallar və boş dövr üzrə sıfır göstəriciləri |

Təmizləmə əvvəlcədən doldurulan məlumatları, brauzer sessiyalarındakı nümunələri və bazada varsa demo qeydlərini əhatə etsin. Səhifəni yeniləmək, hesabdan çıxıb daxil olmaq və tətbiqi yenidən başlatmaq demo məlumatı qaytarmasın. Real qeydi olmayan siyahı boş, say göstəricisi 0 olsun. Faktiki qeydlər və şöbə səlahiyyətləri qorunsun.

## 7. Məlumat strukturu

| Şöbə | Cədvəl | Nə saxlayır |
|---|---|---|
| Ümumi | İstifadəçilər · Sessiyalar | Hesab və rol, cihaz üzrə icazə və blok, həmin cihaza aid sessiyalar. Eyni hesabın bir neçə təsdiqlənmiş cihazda aktiv sessiyaları. |
| Ümumi | Fəaliyyət jurnalı | Kim, nə vaxt, hansı əməliyyat, əvvəlki və yeni məlumat; gizli işarəsi (Super Admin istisna) |
| Ümumi | Tənzimləmələr (bir sətir) | Şirkət və departament adı, qəbzin alt yazısı, jurnalın gizli rejimi, idxal sütun uyğunluğu |
| Tərəzi | Qeydlər | Növ, istiqamət, status, giriş və çıxış vaxtı, nəqliyyat vasitəsi, sürücü, göndərən, qəbul edən, layihə, sənəd nömrəsi, seçilmiş brutto və tara, netto, sənəd üzrə çəki, mənbə, qeyd, ləğv səbəbi, versiya, yaradan, idxal sessiyası |
| Tərəzi | Mal sətirləri · Qeydin versiyaları | Bir qeyddə bir neçə mal (ad, miqdar, vahid); hər dəyişiklikdən əvvəlki vəziyyət |
| Tərəzi | İndikator oxunuşları | Hər oxunuşun aid olduğu qeyd, növü, faktiki dəyəri (kq), operatoru və vaxtı. Qəbzin yekun hesablamasında seçilmiş brutto və tara oxunuşlarına istinad. |
| Tərəzi | Maşınlar · Sürücülər | Kartoçkalar: nömrə nişanı, marka, sahib, son sürücü; ad, telefon, şirkət |
| Tərəzi | Şirkətlər · Layihələr · Mallar | Soraqçalar; ölçü vahidləri (12) və qeyd növləri (7) sabit siyahıdır |
| Tərəzi | Düzəliş sorğuları | Qeyd, sahə (əvvəl → sonra), səbəb, sorğu verən, status, baxan |
| Tərəzi və Daşınma | İdxal sessiyaları · sətirləri · xətaları | Fayl, vərəq, sətir, ilkin dəyərlər, əməliyyatın tarixi, sütun uyğunluğu, emal nəticəsi, aid olduğu əməliyyat və mümkün xəta. |
| Daşınma | API-dən alınan monitorinq qeydləri | Çek, növbə və beş soraqçanın qeydləri resurs və mənbə id-si üzrə saxlanılır. Çekdə boşaltma vaxtı, məntəqə, növbə, layihə, daşıma növü, miqdar, vahid və çap sayı izlənilir. Son uğurlu oxunuşun vaxtı və sinxronizasiya tarixçəsi saxlanılır. |
| Daşınma | Podratçı faylları · sətirləri | Tarix, təsdiqlənmiş podratçı adı, fayldakı şirkət adı, layihə, haradan, haraya, NV nömrəsi (+ normallaşdırılmış), reys, həcm, kateqoriya, vərəq, sətir № |
| Mərkəzi Anbar | Yükün vahid qeydi və bağlı sənədlər | Yükün istiqaməti, vahid qeyd nömrəsi, qaimə və göndərilmə vaxtı, bağlı sənədlər, müraciətin cari statusu və dəyişiklik tarixçəsi. Tərəzi və Mərkəzi Anbar eyni qeydə istinad edir. Cari status ixracda da göstərilir. |
| Nəqliyyat | Demo qeydlərinin təmizlənməsi | 16.11.2026 yoxlamasında modul brauzerdə nümunə məlumat göstərirdi. 2.6 tələbi həmin məlumatların bütün mənbələrdən silinməsidir. |

## 8. Texniki əsas və təhlükəsizlik

| Mövzu | Necədir |
|---|---|
| Yerləşmə | Replit, «Autoscale» növü; inkişaf və nəşr bazaları tam ayrıdır (PostgreSQL) |
| Giriş | Hesab adı və parol, seçilmiş profillərdə cihaz təsdiqi. Hər təsdiqli cihaz hesabı eyni anda istifadə edə bilər (bölmə 13). |
| İlkin hesablar | Hər rol üçün bir hesab; parollar hər quraşdırmada təsadüfi yaranır və bir dəfə server jurnalına yazılır — kodda sabit parol yoxdur |
| İcazələr | Hər sorğuda server tərəfində yoxlanılır; ekranda gizlədilən düymə təhlükəsizlik sayılmır |
| Kənar saytlar | API yalnız tətbiqin öz ünvanlarına cavab verir (CORS siyahısı) |
| Jurnal | Yaradılma, dəyişmə, ləğv, giriş, idxal, ixrac, sinxron — Super Admin istisna olmaqla bütün rollar üçün |
| Avtomatik testlər | Qeyd və sahə qaydaları, operator görünüşü, Excel ixracı, arxiv idxalı və daşınma hesabatları üzrə mövcud testlər. Real çəki üzrə qəbul fiziki indikatorla aparılır. |
| Planlaşdırılan işlər | Faktiki çəkinin indikator vasitəsilə qəbulu, oflayn iş, tam ehtiyat nüsxələr, gündəlik icmal, TV rejimi, rus və ingilis dilləri, WhatsApp botu. |

Qeyd: «Autoscale» növündə server sorğu olmayanda dayanır. Gecə işləməli olan tapşırıqlar — ehtiyat nüsxə, gündəlik icmal, avtomatik sinxron — üçün Mərhələ 2-dən əvvəl ya daimi server (Reserved VM), ya da planlı tapşırıq seçilməlidir. Plan v1.5-dəki aylıq xərc təxmini daimi serverə görə hesablanmışdı və indiki yerləşməyə birbaşa uyğun gəlmir; faktiki məbləğ Replit hesabının istifadə səhifəsində görünür.

## 9. Mərhələlər və vəziyyət

| Mərhələ | Əhatə | Vəziyyət |
|---|---|---|
| 0 — Təsdiq və interfeys | Qərarlar 14.1–14.11; üç interfeys variantı; B variantının seçimi | HAZIRDIR — 01.11.2026 |
| 1A — Tərəzi paneli | Giriş və 7 rol · 7 qeyd növü və sahə qaydaları · qeydlər, axtarış, süzgəc · ərazidəki maşınlar · düzəliş sorğuları · ləğv / bərpa · jurnal və versiya nəzarəti · soraqçalar və kartoçkalar · panel · qəbz çapı · Excel ixracı · arxiv idxalı · təhlükəsizlik düzəlişləri · avtomatik testlər. 6 rəy dövrü işlənib (02.11.2026) | QİSMƏN — qeydiyyat və çap funksiyaları mövcuddur. Rəsmi istismar üçün 1B mərhələsində fiziki ölçü sınağı tələb olunur. |
| 1B — Birbaşa çəki və rəsmi işə başlama | CAS CI-200A → panel. Faktiki brutto və tara, oxunuş tarixçəsi, netto və qəbz. Yerli oflayn qeyd, sinxronizasiya və təkrar çap sınağı. | QƏBUL GÖZLƏYİR — fiziki qoşulma və sahə sınağı. |
| 2 — Hesabatlar və fasiləsiz iş | Hesabatlar, TV rejimi, gündəlik icmal, rus və ingilis dilləri. Bakı vaxtı ilə 00:00 və 12:00-da tam ehtiyat nüsxəsi və WhatsApp vasitəsilə təyin edilmiş admin nömrələrinə göndəriş. | GÖZLƏYİR |
| 3 — Sonrakı genişlənmə | Əlavə giriş təsdiqi, şirkət serverinə köçürülmənin qiymətləndirilməsi, yeni şöbələr. | GÖZLƏYİR |
| Əlavə — Şöbə seçimi | Şöbə kartlarında yalnız adlar göstərilir. Sıra: Daşınma → Tərəzi → Mərkəzi Anbar → Nəqliyyat. Şöbə seçiminin altındakı vəziyyət və tarix-saat bloku çıxarılsın. | Seçim pəncərəsi əvvəlki versiyada mövcud idi. Yeni görünüş v2.4 tələbidir. |
| Mərkəzi Anbar | WhatsApp qaiməsi və müraciətin üç ortaq statusu. Anbar müdiri öz şöbəsində baxış və ixrac səlahiyyətinə malikdir. | TƏLƏB — 2.4 versiyasının 14-cü bölməsi. |
| Əlavə — Daşınma: podratçı hesabatları | Podratçı Excel sətirləri və ayrıca hesabat. Tarixi qeydlərin əməliyyat siyahılarına və əsas panelə ötürülməsi bölmə 16 üzrədir. | Əvvəlki idxal 02.11.2026-da aparılıb. Yeni bölgü qəbul sınağı tələb edir. |
| Əlavə — Daşınma: boşaltma monitorinqi | ADS API v1 üzrə yeddi GET sorğusu, təkrarsız yenilənmə və 11 monitorinq hesabatı. | Sxem yoxlanılıb. Açarla oxunuşun qorunan bağlantı üzərindən qəbul sınağı gözlənilir. |
| Əlavə — Nəqliyyat | Beş ekrandakı demo qeydlərinin və nümunələri yenidən dolduran mənbələrin təmizlənməsi. | 2.6 tələbi. Boş görünüş və yenidən giriş sınaqdan keçirilməlidir. |
| Əlavə — Tanıtım filmi | Rəhbərlik üçün 7 dəq 28 san film, tətbiqin real ekranları ilə | HAZIRDIR — 03.11.2026 |

İlkin plana sonradan əlavə olunan işlər və onların tarixləri yuxarıdakı cədvəldə ayrıca göstərilib.

## 10. Qərar protokolu — yekun

| № | Məqam | Yekun qərar | Tarix |
|---|---|---|---|
| 14.1 | Sahələr cədvəli | Bölmə 4.4. Tərəzi oxunuşlarının saxlanması üçün 4.5-ci bölmə tətbiq edilir. | 18.11 |
| 14.2 | Operator bölgüsü | Tərəzi operatoru faktiki çəki qeydlərini, Excel operatoru altı sənəd növü üzrə qeydləri aparır. | 18.11 |
| 14.3 | Rəhbər və Üst Rəhbər | Ayrı rollar, hələlik eyni səlahiyyət | 01.11 |
| 14.4 | Admin düzəlişi | Birbaşa, tarixçə ilə; operator yalnız sorğu ilə | 01.11 |
| 14.5 | Super Admin və jurnal | Hərəkətləri yazılmır; jurnalı gizlədə və silə bilir | 01.11 |
| 14.6 | Super Admin-in silməsi | Bazadan izsiz silinir | 01.11 |
| 14.7 | Oflayn rejim | İndikator işlədikdə yeni qeyd və qəbz çapı yerli rejimdə mümkündür. Sonradan sinxronizasiya bir dəfə aparılır. | 18.11 |
| 14.8 | Rəsmi uçot sistemi | İlk rəsmi qeyddən etibarən yeganə uçot sistemi Sea Breeze panelidir. Çəki birbaşa indikatordan alınır. | 18.11 |
| 14.9 | Mal sətirləri | Bir mal; lazım olsa sətir əlavə olunur | 01.11 |
| 14.10 | Aylıq xərc | AÇIQ — rəhbərliklə razılaşdırılmalıdır; panel 02.11-dən nəşrdədir | — |
| 14.11 | «Ərazidə» siyahısı | Yalnız çıxışı qeyd olunmamış tərəzi qeydləri | 02.11 |
| 14.12 | Operatorun görünürlüyü | Tərəziyə giriş hüququ olan operatorlar yalnız öz qeyd növlərini görür. Şöbəyə girişi olan digər rolların görünüşü 4.1-ci bölmədə müəyyən edilib. | 02.11 |
| 14.13 | Sənəd qeydləri | Birdəfəlik qeydiyyat; çıxış bağlanmır | 02.11 |
| 14.14 | Tərəzi axını | Girişdə ən azı bir faktiki oxunuş, çıxış tamamlananda brutto və tara. Hər oxunuş vaxtı və operatoru ilə ayrıca saxlanılır. | 18.11 |
| 14.15 | Çəki mənbəyi | Rəsmi tərəzi çəkisi yalnız qoşulmuş indikatordan qəbul edilir. Qəbzdə seçilmiş brutto və tara əsasında netto hesablanır. | 18.11 |
| 14.16 | Forma sahələri | Sürücü adında boşluqdan sonra böyük hərf. Marka kartdan, sərbəst mətndən və ya sağdakı oxla açılan şablon siyahısından gəlir. Sürücü telefonu və təhvil alan formada göstərilmir. Miqdar və vahid növə uyğundur. | 18.11 |
| 14.17 | Ekranlara giriş | Audit — jurnal, soraqça və kartoçka yoxdur; Rəhbərlər — soraqça yoxdur; Super Admin — soraqça və tənzimləmə yoxdur | 02.11 |
| 14.18 | Ad | «Dolğu, Daşınma və Tərəzi Nəzarəti Departamenti»; giriş ekranında yalnız loqo və ad | 02.11 |
| 14.19 | Şöbə seçimi pəncərəsi | Kartlarda yalnız adlar və müəyyən edilmiş sıra saxlanılsın. Şöbə seçiminin altındakı vəziyyət və vaxt bloku, sayt üzrə yenilənmə saatı və «Canlı · 30 san.» nişanı çıxarılsın. | 18.11 |
| 14.20 | Şöbələrə giriş | Daşınma və Nəqliyyat hələlik yalnız Admin, Rəhbər, Üst Rəhbər, Super Admin | 02.11 |
| 14.21 | Daşınma — monitorinq | ADS API v1-dən server vasitəsilə yeddi GET sorğusu icra edilsin. «Kartlar» və «İnteqrasiya» ekranları çıxarılsın. Məlumat sahələri 15-ci bölmədədir. | 18.11 |
| 14.22 | Podratçı hesabatları | Podratçının mənbə hesabatı ayrıca saxlanılır. Detal sətirləri əsas paneldə və dövr üzrə hesabatlarda bir dəfə hesablanır. Qiymət uçotu aparılmır. | 02.11 |
| 14.23 | Nəqliyyat | Bütün demo qeydləri və onlardan yaranan göstəricilər silinsin. Faktiki qeydlər qorunsun. Boş səhifə nümunələrlə doldurulmasın. | 18.11 |
| 14.24 | Mərkəzi Anbar | Qaimə və sonrakı proseslər hər iki şöbədə eyni qeyd və cari statusla izlənilsin. Anbar müdiri yalnız Mərkəzi Anbarda baxış və ixrac səlahiyyətinə malikdir. | 18.11 |

## 11. Açıq məsələlər

| № | Məsələ | Niyə vacibdir | Kimdədir |
|---|---|---|---|
| 1 | İndikatorun yerli bağlantısı | Postda real brutto və tara oxunuşlarının panelə düzgün vahidlə ötürülməsi yoxlanacaq. | Texniki məsul və tərəzi operatoru |
| 2 | Aylıq xərc (14.10) | Panel 02.11.2026-dan nəşrdədir, xərc gedir | Siz + rəhbərlik |
| 3 | ADS API-si üzrə canlı oxunuş | Yerləşdirmə serverindən TLS doğrulanan ünvanla açarlı sorğunu və təkrar sinxronizasiyanı yoxla. Bu mühitdə təqdim edilmiş HTTPS ünvanı üzrə sertifikat IP ilə uyğunlaşmadı. | Texniki məsul və ADS administratoru |
| 4 | İstismara qəbul sınağı | İndikatorun ekranı, paneldəki oxunuş və qəbz müqayisə edilir. Oflayn qeyd və təkrar çapdan sonra hesabatda bir reys qalmalıdır. | Tərəzi operatoru və şöbə rəhbəri |
| 5 | Ehtiyat Admin-in adı | Admin işdə olmadıqda sorğular üzrə qərarların davam etməsi təmin edilməlidir. | Siz |
| 6 | Gecə tapşırıqları üçün yerləşmə (bölmə 8) | Ehtiyat nüsxə və gündəlik icmal indiki yerləşmədə etibarlı işləməz | Mərhələ 2-dən əvvəl |
| 7 | Nəşr bazasının yoxlanması | Sıfırlamadan əvvəl nəşr bazasındakı faktiki sayları ayrıca yoxla. 16.11.2026 tarixli inkişaf bazasında 88 134 arxiv qeydi və 92 872 podratçı sətri var idi. | Siz (2 dəqiqə) |

## 12. Versiyalar üzrə əsas dəyişikliklər

Şöbə seçimi. Mərkəzi Anbar üçüncü kartdır. 2.4 versiyasında kartlarda yalnız şöbə adları göstərilir. Dörd şöbədə ümumi menyunun altındakı vəziyyət və vaxt bloku çıxarılır.

Çəkinin qəbulu. 2.1 versiyasında rəsmi iş fiziki indikatorun birbaşa panelə qoşulması ilə başlayır. İlkin və sonrakı oxunuşlar, vaxt və operator hər qeyd üçün saxlanılır.

Audit və jurnal: v1.5-də Audit-in jurnal baxışının bərpası yazılmışdı. Tətbiqdə Audit jurnalı görmür — 02.11.2026 qərarı qüvvədədir.

Tarixi Excel uçotu. 02.11.2026 tarixli ilkin idxal arxiv rejimində aparılmışdı. 2.6 versiyasında keçmiş uçot növünə uyğun əməliyyat cədvəllərinə və hesabatlara daxil edilir (bölmə 16).

Çəki və məlumatın mənşəyi. Yeni faktiki ölçünün mənbəyi «Tərəzi»dir. Sənəd üzrə çəki ayrıca göstərilir. Əvvəlki dövrdən daxil edilən çəkidə «Tarixi Excel idxalı» qeyd olunur. Həmin sətirə süni indikator oxunuşu əlavə edilmir.

Qəbzin təkrar çapı. Səlahiyyətli istifadəçi eyni nömrəli qəbzi yenidən çap edə bilsin. Təkrar çap ayrıca reys və tonnaj yaratmamalıdır.

Mərkəzi Anbar üzrə dəyişiklik. Anbar müdirinin WhatsApp müraciətindəki qaimə, cari status və sonrakı əməliyyatlar Tərəzi və Mərkəzi Anbarda bir qeyd üzrə izlənir. Mərkəzi Anbar ixracına müraciətin cari statusu da daxil edilir.

Daşınma üzrə dəyişiklik. 2.5 versiyasında ADS-in açıq OpenAPI sxemi əsasında çek və növbələrin oxunması, beş soraqça, sahələrin uyğunluğu və real bağlantının qəbul şərtləri dəqiqləşdirilib.

2.6 versiyası. Tarixi Excel məlumatlarının bölgüsü, paralel cihaz sessiyaları, Tərəzi forması, ümumi görünüş və Nəqliyyatın demo qeydləri yenidən müəyyən edilib.

Yerləşmə: v1.5 daimi serverə (Reserved VM) görə yazılmışdı; tətbiq «Autoscale» növündə nəşr olunub.

Qəbul meyarı. Postda bir avtomobilin ilkin və sonrakı faktiki ölçüləri indikatorun ekranı ilə tutuşdurulur. Qəbzdəki netto seçilmiş brutto və taranın fərqinə bərabər olmalıdır. İnternet kəsilib bərpa edildikdə və qəbz təkrar çap olunduqda paneldə həmin səfər üzrə bir qeyd, bir qəbz nömrəsi və bir reys qalmalıdır.

## 13. Panel və WhatsApp botu üzrə tələblər

Hesabatlar və istifadəçi profilləri

«Hesabatlar», «Gündəlik icmal» və «TV ekranı» rejimi yaradılsın. Menyular, düymələr, statuslar və bildirişlər Azərbaycan, rus və ingilis dillərində göstərilsin. Tarixi Excel qeydləri ilkin tarix və növ üzrə əsas panelə və hesabatlara daxil edilsin. Podratçıların ayrıca hesabatı saxlanılsın.

Profil şəkli, ad, soyad, vəzifə və əlaqə nömrəsi profildən götürülsün. Loqonun altında dairəvi şəkil solda, ad və soyad sağda, vəzifə isə növbəti sətirdə görünsün. Nömrəyə toxunanda WhatsApp söhbəti açılsın. Keçidin mümkün olmadığı müəyyən ediləndə telefonun zəng ekranı açılsın. «Zəng et» düyməsi də əlçatan olsun. «Şöbələr» üzərində göstərici saxlananda sağda şöbə kartları açılsın və kart seçilənədək menyudan karta keçmək mümkün olsun. Həm ilkin seçim pəncərəsində, həm də sağ menyuda kartlar belə sıralansın: Daşınma → Tərəzi → Mərkəzi Anbar → Nəqliyyat. Kartların mətn hissəsində yalnız şöbənin adı göstərilsin. Dörd şöbənin hər birində «Şöbələr» seçiminin altındakı «Sistem fəaliyyətdədir» yazısı onu müşayiət edən tarix və saatla birlikdə çıxarılsın.

«16:20:25-də yeniləndi» tipli bütün son yenilənmə yazılarını və «Canlı · 30 san.» nişanını bütün səhifələrdən çıxar. Qaydanı istənilən saat və intervala, hər üç interfeys dilinə, mobil görünüşə və TV rejiminə tətbiq et. Məlumatlar arxa planda yenilənməyə davam etsin. Qəbzin, reysin, ölçünün və müraciətin əməliyyat tarixləri öz sahələrində göstərilsin. Səhifə öz-özünə yeniləndikdə silinmiş yazılar yenidən görünməsin.

WhatsApp botunun profili və müraciətlər

WhatsApp botunun istifadəçilərə görünən adı «SeaBreeze Construction» olsun. Profil şəkli kimi şirkətin rəsmi loqosundan istifadə edilsin.

Standart müraciət hüququ verilmiş nömrələr üçün ad, soyad, vəzifə və şirkət əvvəlcədən qeyd edilsin. Bot göndərəni nömrəsindən tanısın və «Salam, {ad} {soyad}! Müraciətinizin növünü seçin.» mesajını göstərsin. «Əraziyə giriş» və ya «Ərazidən çıxış» seçildikdən sonra istifadəçi sənədin şəklini və varsa mal-materialın və ya maşının əlavə şəkillərini göndərsin. Bütün şəkillər eyni müraciətə əlavə edilsin.

İlk «Bitdi» düyməsindən sonra layihənin adı, materialın adı, təyinat yeri, istifadə məqsədi və maşının dövlət qeydiyyat nişanı daxil edilsin. Son «Bitdi» ilə məlumat, şəkillər və müraciətçinin şirkət və əlaqə məlumatları bir müraciət kimi panelə göndərilsin. Nömrə «Müraciəti yaradan şəxsin əlaqə nömrəsi» sahəsində göstərilsin.

Qəbz göndərmək üçün ayrılmış operator nömrələri botdan yalnız tərəzi qəbzlərini göndərmək üçün istifadə etsin. Bot sənədi panelin «Arxiv sənədləri» bölməsində «Tərəzi qəbzi» kimi saxlasın. Arxivə əlavə olunan qəbz yeni reys və ya çəki qeydi yaratmasın. Anbar müdirinin qeydiyyatlı nömrəsindən gələn yük qaimələri 14-cü bölməyə uyğun olaraq həm Tərəzi, həm də Mərkəzi Anbar şöbəsinə çatdırılsın. Digər xüsusi nömrələrin menyuları ayrıca müəyyənləşdiriləcək.

Standart «Əraziyə giriş» və «Ərazidən çıxış» müraciətləri üçün «Gözləmədə olan müraciətlər», «Təsdiqlənən müraciətlər» və «Ləğv edilən müraciətlər» bölmələri tətbiq olunsun. «Təsdiqlə» və «Ləğv et» düymələri səlahiyyətə uyğun göstərilsin. Anbar müdirinin qaimə ilə göndərdiyi müraciətlər üçün 14-cü bölmədəki statuslar istifadə edilsin.

Təsdiqlənmiş cihazlarda paralel giriş

Seçilmiş profildə ilk uğurlu girişin cihazı yadda saxlanılsın və profilə mavi təsdiq nişanı verilsin. Tanınmayan cihaz üçün «Cihaz üzrə giriş sorğuları» bölməsində gözləyən sorğu yaradılsın. Qəraradək yeni cihaza giriş bağlı qalsın. Profil və cihaz identifikatoru, vaxt, IP ünvanı, əlçatan cihaz məlumatları və təxmini məkan göstərilsin. Koordinat və ünvan yalnız məkan icazəsi verildikdə əlavə edilsin.

Eyni profil üzrə təsdiqlənmiş iki, üç və ya daha çox cihaz eyni anda işləyə bilsin. Hər cihazın ayrıca sessiyası olsun. Yeni cihazın təsdiqi, həmin cihazdan giriş və ya bir cihazdan çıxış digər təsdiqlənmiş cihazların açıq sessiyalarına təsir etməsin. Rədd edilmiş cihazın bu profilə girişi müddətsiz bloklansın. Admin bloku qaldırdıqda növbəti giriş yeni təsdiq sorğusu yaratsın. İcazələr serverdə hesab və cihaz üzrə saxlanılsın.

Məlumatların sıfırlanması və fasiləsiz iş

İlk keçiddə ehtiyat nüsxəsi yaradılsın. Daşınma və Tərəzi üzrə ilkin sıfırlamadan sonra tarixi Excel məlumatları yüklənib əməliyyat bölmələrinə bölüşdürülsün. Nəqliyyatda bütün demo məlumatları təmizlənsin. Hər gün Bakı vaxtı ilə 00:00-da və 12:00-da baza, sənədlər və bərpa faylları tam nüsxəyə daxil edilsin və WhatsApp botu ilə təyin edilmiş admin nömrələrinə göndərilsin.

Admin təkmilləşdirmənin tarix və saatını əvvəlcədən bildirə, bildirişi dərhal və ya planlı göndərə bilsin. İşlər zamanı giriş açıq qalsın. Sea Breeze loqosu ilə yüngül animasiyalı zolaqda «Proqramın təkmilləşdirilməsi ilə bağlı yaranan müvəqqəti narahatlığa görə üzr istəyirik.» yazılsın. Zolaq menyunu örtməsin və işlər bitdikdə avtomatik gizlənsin.

## 14. Mərkəzi Anbar şöbəsi

Mərkəzi Anbara aid hər bir proses, o cümlədən gələn və gedən yüklərin qaimələri və sonrakı sənədlər eyni qeyd nömrəsi ilə həm Tərəzi, həm də Mərkəzi Anbarda görünsün. Anbar müdirinin bot vasitəsilə göndərdiyi müraciətin cari statusu hər iki şöbə üçün vahid olsun.

Qaimənin WhatsApp vasitəsilə göndərilməsi

Anbar müdiri qeydiyyatlı WhatsApp nömrəsindən yükün qaiməsini bota bir dəfə göndərsin. Bot qaiməni qəbul edən kimi onu hər iki şöbəyə yönləndirsin. Yükün istiqaməti «Anbara gələn yük» və ya «Anbardan gedən yük» kimi göstərilsin. İstiqamət dəqiqləşdirilməlidirsə, müdir onu botda həmin qaimə üzrə seçə bilsin. Qaimə daxil olanda hər iki şöbədə ilkin status «Gözləmədə olan müraciət» olsun.

| Hadisə | Paneldə nəticə |
|---|---|
| Anbara gələn yük | Qaimə hər iki şöbədə anbara gələn yük kimi, eyni qeyd nömrəsi ilə görünsün. |
| Anbardan gedən yük | Qaimə hər iki şöbədə anbardan gedən yük kimi, eyni qeyd nömrəsi ilə görünsün. |
| Əlaqəli əməliyyat və ya sənəd | Proses hansı şöbədə başlayırsa başlasın, Tərəzi qeydi, qəbz, əlavə sənəd və ya vəziyyət dəyişikliyi müvafiq yükə avtomatik bağlansın və hər iki şöbədə görünsün. |
| Təkrar ötürmə | Bot və ya sistem eyni göndərişi təkrar emal etdikdə hər iki şöbədə əvvəlki qeyd nömrəsi saxlanılsın. Bir yükün iki şöbədə görünməsi reys sayını artırmasın. |

Müraciətin hər iki şöbədə göstərilən statusu

| Cari status | Hər iki şöbədə göstərilmə qaydası |
|---|---|
| Gözləmədə olan müraciət | Anbar müdirinin bota göndərdiyi yeni müraciət bu statusla açılsın. |
| Təsdiqdə olan müraciət | Tərəzi şöbəsində müraciət təsdiq üçün baxışa götürüldükdə eyni status Mərkəzi Anbarda avtomatik görünsün. |
| Ləğv edilmiş müraciət | Səlahiyyətli istifadəçi Tərəzidə müraciəti ləğv etdikdə o, hər iki şöbədə ləğv edilmiş müraciətlər arasında göstərilsin. |

Anbar müdirinin panel səlahiyyətləri

Anbar müdiri yalnız Mərkəzi Anbar şöbəsini aça bilsin. O, qaimələrə, bağlı sənədlərə, cari statusa və tarixçəyə baxa, məlumatları cari statusla birlikdə ixrac edə bilsin. Müraciət hər şöbədə yalnız öz cari statusuna uyğun siyahıda görünsün. Tərəzidə səlahiyyətli istifadəçinin dəyişdirdiyi status Mərkəzi Anbarda avtomatik əks olunsun. Anbar müdirinin səlahiyyətləri serverdə baxış və ixracla məhdudlaşdırılsın.

İş nümunəsi

Anbar müdiri anbardan göndəriləcək boru yükünün qaiməsini bota göndərir. Hər iki şöbə eyni nömrəli müraciəti «Gözləmədə olan müraciət» kimi görür. Tərəzidə müraciət təsdiq üçün baxışa götürüləndə müdir öz şöbəsində «Təsdiqdə olan müraciət» statusunu görür. Ləğv qərarı verildikdə hər iki ekranda və anbar ixracında «Ləğv edilmiş müraciət» göstərilir.

## 15. Daşınma şöbəsinin ADS məlumat mənbələri

ADS API v1 sxemində doqquz GET əməliyyatı var. Daşınma üçün aşağıdakı yeddi sorğu istifadə edilsin. Nəqliyyat vasitəsi, sürücü və ox növü barədə məlumat çekin tərkibində gəlir.

| Ekran | GET sorğusunun yolu | İstifadə olunan əsas sahələr |
|---|---|---|
| Çeklər | /api/v1/receipts | id, receiptNumber, unloadedAt, quantity, unit |
| Növbələr | /api/v1/shifts | rows içində id, number, receiptCount, totals |
| Boşaltma məntəqələri | /api/v1/points | id, name, address, status |
| Layihələr | /api/v1/projects | id, name, goodsTypeId, status |
| Daşıma növləri | /api/v1/goods-types | id, name, unitId, unit, pointIds |
| Ölçü vahidləri | /api/v1/units | id, name, status |
| Peredoklar (ox növləri) | /api/v1/axle-types | id, name, quantity, status |

Çeklərin və növbələrin işlənməsi

Çeklərin cavabı siyahıdır. Sxemdə bu sorğu üçün tarix süzgəci və səhifələmə parametri göstərilmir. Hesabat dövrü faktiki boşaltma vaxtı olan unloadedAt üzrə seçilsin. receiptNumber çek nömrəsi, printCount çap sayıdır. Eyni id yenidən gəldikdə mövcud çek yenilənsin. Miqdarlar ölçü vahidinə görə ayrıca hesablansın.

Növbələr üçün from, to, pointId, status, page və pageSize parametrləri var. İlk səhifənin nömrəsi 1-dir. Hər səhifə üçün standart hədd 100 qeyddir. Qeydlər rows siyahısında, ümumi say total sahəsində gəlir. Növbə üzrə yekunlar totals siyahısında vahid və miqdarla göstərilir.

Bağlantının yoxlama nəticəsi

Təqdim edilən əsas ünvan https://161.97.82.97, /Account/Login yolu isə istifadəçi portalının giriş səhifəsidir. Sxemdə server üçün HTTP ünvanı göstərilir. Yoxlama mühitində HTTPS sertifikatı verilən IP ilə uyğun gəlmədi. Açarla canlı sınaq üçün yerləşdirmə serverindən sertifikatı doğrulanan ADS ünvanı lazımdır.

Qəbul zamanı X-Api-Key başlığı ilə əvvəl ölçü vahidləri, sonra bir səhifəlik növbə oxunsun. Mənbədəki bir çek paneldə id, receiptNumber, unloadedAt, quantity və unit üzrə tutuşdurulsun. İkinci sinxronizasiya eyni çeki və reysi təkrarlamamalıdır.

18.11.2026 tarixində yoxlanılmış ADS API v1-in OpenAPI sxemi

## 16. Tarixi Excel məlumatlarının əməliyyat uçotuna keçirilməsi

Sistemin qurulmasından əvvəl Tərəzi və Daşınmada aparılan bütün uçot Excel fayllarından ilkin əməliyyat tarixi ilə qəbul edilsin. İstifadəçi əsas paneldən və şöbənin siyahısından əməliyyatın detalına keçə bilsin. Fayl və idxal jurnalı mənşənin izlənilməsi üçün saxlanılsın.

İdxalın ardıcıllığı

İlkin təmizləmədən əvvəl ehtiyat nüsxəsi çıxarılsın və əvvəl arxivə yüklənmiş real sətirlərin mənbə məlumatları qorunsun. Səlahiyyətli istifadəçi faylı, vərəqləri və sütunların uyğunluğunu yoxlasın. Təsdiqdən sonra etibarlı sətirlər avtomatik bölüşdürülsün. Hər sətir üçün fayl, vərəq, sətir nömrəsi, ilkin dəyərlər və əməliyyata istinad saxlanılsın. Xətalı sətirlər səbəbi ilə göstərilsin və düzəlişdən sonra yenidən işlənə bilsin.

| Mənbədəki məlumat | Paneldə təyinatı |
|---|---|
| Tərəzi çəkisi və qəbz | Tarixi çəki qeydi, mövcud qəbz, «Qeydlər» və dövr üzrə tonnaj. Brutto, tara, netto, vahid, qəbz nömrəsi və tarix mənbədə olduğu həcmdə saxlanılır. |
| Tərəzi sənədləri | Qaimə, akt, texnika, gömrük bəyannaməsi, giriş deklarasiyası və buraxılış aktı öz qeyd növünə düşür. Mərkəzi Anbarla bağlı qaimə hər iki şöbədə eyni qeyddən açılır. |
| Daşınma reysi və boşaltma | Reys və varsa çek müvafiq siyahıda görünür. Mənbədə göstərilən növbə, layihə, məntəqə, maşın, miqdar və vahid əlaqələndirilir. Panel və detallı hesabatlar bu qeydləri oxuyur. |
| Podratçı hesabatının sətri | Podratçının ayrıca hesabatına və «Sətirlər» siyahısına düşür. Reys və həcm seçilmiş podratçı, layihə və dövr üzrə əsas paneldə də nəzərə alınır. Eyni daşınma bir dəfə sayılır. |

Əsas panel və süzgəclər

Tarixi və cari qeydlər eyni tarix, maşın, layihə, şirkət, podratçı və qeyd növü süzgəclərinə tabe olsun. İcazə verilən qeyd seçilmiş dövr üzrə əsas paneldə, şöbənin siyahısında, gündəlik icmalda, hesabatda və Excel ixracında görünsün. Çəki və həcm öz ölçü vahidində hesablansın.

Mənbələrin tutuşdurulması

Tarixi çəkidə «Tarixi Excel idxalı» mənbəyi və ilkin qəbz nömrəsi saxlanılsın. Sənədlə təsdiqlənən çəki, indikatordan faktiki oxunuş və tarixi Excel dəyəri ayırd edilsin. Eyni əməliyyat bir neçə vərəqdə, podratçı hesabatında və ya ADS-də gəlirsə, etibarlı identifikator və mənbə məlumatları ilə tutuşdurulsun. Tək qaimə nömrəsi əsasında ayrı reyslər birləşdirilməsin. Şübhəli uyğunluq yoxlamaya göndərilsin.

Detal sətirləri olan faylda cəm sətri ikinci dəfə hesablanmasın. Yalnız dövr üzrə cəm təqdim olunubsa, mənbədəki ümumi miqdar həmin dövrün hesabatına daxil edilsin. Ayrı-ayrı reys və qəbz yaratmaq üçün təsdiqli detal tələb olunur.

Qəbul sınağı

Əvvəlki dövrdən bir tərəzi qeydi və bir daşınma reysi seçilsin. Mənbədəki tarix, nömrə, reys sayı, çəki və ya həcm əsas panel, şöbə siyahısı və ixracla tutuşdurulsun. Təkrar idxal və ADS sinxronizasiyasından sonra həmin reys bir dəfə sayılsın.
