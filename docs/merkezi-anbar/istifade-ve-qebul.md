# Mərkəzi Anbar — istifadə və qəbul qaydası

## Kim nə edir?

- Admin «İstifadəçilər»də **Anbar müdiri** rolunda hesab yaradır. Hazır anbar hesabı və sabit şifrə yoxdur.
- Anbar müdiri yalnız **Mərkəzi Anbar** şöbəsini açır, yüklərə baxır və Excel faylı endirir. Qeyd, status və əlaqələri dəyişə bilməz.
- Admin və Super Admin yüklərlə **Tərəzi → Anbar müraciətləri** ekranından, eyni zamanda **Mərkəzi Anbar** şöbəsindən (şöbələr pəncərəsindəki kartdan) işləyir; orada «Təsdiq et» / «Ləğv et» düymələri də var. Digər rolların girişi dəyişməyib.
- Tərəzinin digər rolları müraciətləri oxuyur. Operator yükü yalnız yeni qeyd yaradarkən seçir; saxlanmış qeydin əlaqəsini yalnız Admin və Super Admin dəyişir.
- Anbar müdiri yalnız yükə bağlanan sənədləri görür; ümumi Tərəzi qeydlərini, digər şöbələri, başqa şəxslərin profil kartlarını və anbarla əlaqəsiz bot sənədlərini aça bilmir. Öz profili və şifrə dəyişməsi işləyir.

## Qaimədən yükə

1. Admin «Bot nömrələri»ndə müdirin nömrəsini **Anbar müdiri** növü ilə qeyd edir. Paneldəki hesab və bot nömrəsi ayrı-ayrı yaradılır.
2. Müdir işlək WhatsApp botuna qaimənin şəklini və ya PDF sənədini göndərir. Hər fayl ən çoxu 10 MB ola bilər.
3. İlk səhifə gələn kimi bir yük və vahid yük nömrəsi yaranır. İstiqamət hələ seçilməsə də hər iki şöbədə görünür.
4. İstiqamət seçilənədək son səhifədən 24 saat ərzində gələn əlavə səhifələr həmin yükə qoşulur. Müdir bütün səhifələri göndərdikdən sonra **Anbara gələn yük** və ya **Anbardan gedən yük** düyməsini seçir.
5. Bot yük nömrəsi və istiqamətlə təsdiqləyir. İstiqamət seçildikdən sonra göndərilən yeni qaimə ayrıca yük açır. Başqa göndərənin yükünün istiqaməti dəyişdirilə bilməz.
6. WhatsApp eyni mesajı yenidən çatdırsa, ikinci yük və ikinci səhifə yaranmır.

Fayllar App Storage-da saxlanılır. Bot qoşulmayıbsa və ya fayl saxlanması qurulmayıbsa, canlı göndəriş qəbulunun işlədiyini hesab etmək olmaz.

## Siyahılar və qərarlar

| Siyahı | Mənası | İcazəli növbəti addım |
|---|---|---|
| Gözləmədə olan müraciətlər | Botdan gələn yeni qaimə | Təsdiq et və ya ləğv et |
| Təsdiqdə olan müraciətlər | Admin təsdiq edib | Ləğv et |
| Ləğv edilmiş müraciətlər | Müraciət ləğv edilib | Yeni keçid yoxdur |
| Paneldə açılan yüklər | Tərəzi qeydinə əlaqə qurularkən açılıb | Müraciət statusu yoxdur |

Qərar təsdiq pəncərəsi ilə verilir. Yük hər iki şöbədə yalnız cari siyahısında qalır; ləğvin geri qaytarılması yoxdur. Ləğv edilmiş yükə yeni qeyd bağlanmır, əvvəlki əlaqələr isə itmir. Status barədə WhatsApp bildirişi göndərilmir.

## Qəbz və sənədlərin əlaqəsi

- Yeni Tərəzi qeydində «Mərkəzi Anbar yükü» bölməsi: əlaqəsiz saxla, mövcud yük seç və ya istiqaməti göstərərək yeni yük aç.
- Saxlanmış qeydin kartında Admin və Super Admin əlaqəni qura, başqa yükə keçirə və ayıra bilir.
- Hər Tərəzi qeydi ən çoxu bir yükə bağlıdır. Bir yükə bir neçə sənəd bağlana bilər.
- Yükün kartı bağlı qeydin öz məlumatını göstərir: qəbz nömrəsi, brutto, tara, netto, vaxt, sənəd nömrəsi və sənəd çəkisi. İkinci tərəzi qeydi və ya çəki surəti yaradılmır.
- Tərəzi operatoru Tərəzi qeydlərini, Excel operatoru sənəd qeydlərini öz səlahiyyəti daxilində görür; Anbar müdiri yükə bağlı bütün növləri görür.
- İnternet sonradan bərpa ediləndə əvvəl seçilmiş yük artıq ləğv olunubsa, gecikmiş tərəzi qeydi itmir: əlaqəsiz saxlanılır və səbəb jurnala yazılır. Eyni gecikmiş əməliyyat təkrar çatanda ikinci qeyd yaranmır.
- Başqa hesabın ekranındakı dəyişikliklər açıq siyahı və kartda 30 saniyəlik arxa plan oxunuşu ilə görünür. Ekranda yenilənmə saatı və «canlı» yazısı yoxdur.

## Süzgəclər və Excel

Yükləri cari siyahı, istiqamət, açılma dövrü və yük nömrəsi ilə daraltmaq olur. Excel eyni süzgəclərə uyğun yükləri və onların həmin andakı statusunu verir:

- **Yüklər** — nömrə, istiqamət, cari status, tarixlər, göndərən və sənəd sayları;
- **Bağlı sənədlər** — yalnız seçilmiş yüklərə bağlı Tərəzi qeydləri və qəbz/çəki məlumatı.

Əlaqəsiz Tərəzi qeydləri bu fayla düşmür. Yükü bağlamaq, ayırmaq və ya müraciəti ləğv etmək hesabatdakı reys sayını və tonnajı dəyişmir. Super Adminin addımları jurnala və yükün tarixçəsinə yazılmır, kimliyi göstərilmir.

## Yoxlama

Avtomatik yoxlamalar ayrılmış `_cargo_test` bazasında real sorğular və imzalı sınaq bildirişləri ilə aparılır:

- yeni rolun bütün qeydiyyatlı sorğular üzrə giriş sərhədi;
- iki səhifəli gələn qaimə, gedən qaimə, vahid nömrə, istiqamət və təkrar çatdırılma;
- qəbz və sənədin kartda görünməsi, statuslar, süzgəclər və Excel-in faktiki xanaları;
- icazəsiz qərar/əlaqə dəyişikliyinin rəddi, səhv əlaqənin əvvəlkini silməməsi;
- əlaqələndirmə və status qərarlarının hesabatlara təsir etməməsi;
- Super Admin izinin olmaması, gecikmiş oflayn əməliyyat və təkrar çatdırılma.

Canlı qəbul üçün istifadəçinin WhatsApp Business bağlantısı və App Storage hazır olduqdan sonra real müdir nömrəsindən iki qaimə göndərilməli, yuxarıdakı addımlar hər iki şöbədə təsdiqlənməlidir. Avtomatik sınaq canlı WhatsApp qəbulunun əvəzi deyil.

### 21.11.2026 yoxlama nəticəsi

- Tam tip yoxlaması keçdi.
- 583 avtomatik yoxlama keçdi: serverdə 439, paneldə 127, indikator paketində 17; uğursuz yoxlama yoxdur.
- Anbarın 9 qəbul ssenarisi ayrıca test bazasında keçdi. Bu ssenarilərdən biri qeydiyyatlı bütün sorğuları müdir rolunda gəzərək icazələri yoxlayır.
- 1280 × 720 və 390 × 844 ölçülərində müvəqqəti hesablarla şöbə kilidləri, saxlanmış sənədin yükə bağlanması, yenidən açıldıqda əlaqənin qalması, yük kartı, baxış və ləğv təsdiqləri, digər hesabda cari status, telefon süzgəcləri və Excel endirilməsi yoxlanıldı.
- Sınaq qeydləri və hesabları silindi; bütün cədvəllərin sətir sayı, son kimlikləri və nömrə ardıcıllıqları başlanğıc vəziyyətlə müqayisə edildi və uyğun gəldi.
- Xırda görünüş qeydi: telefonda uzun status siyahısı üfüqi sürüşdürülür. Başqa şöbə seçilmiş halda qadağan olunmuş ünvanı əl ilə açmaq giriş vermir; bəzi ünvanlarda ümumi «səhifə tapılmadı» göstərilir.
- Önizləmə xidmətləri yenidən başladıldı. Dərc və istehsal bazasında əməliyyat aparılmadı.

## İlkin sıfırlama ilə münasibət

Mövcud birdəfəlik sıfırlama Tərəzi və Daşınma üçündür. Anbar qaimələri və bot faylları silinmir; silinən Tərəzi qeydlərinin yükə əlaqələri həmin qeydlərlə birlikdə silinir. Sıfırlama genişləndirilməyib və istehsal bazasında agent tərəfindən icra edilmir.
