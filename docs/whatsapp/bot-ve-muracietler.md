# WhatsApp botu və müraciətlər

## Hazır olan hissə və canlı bağlantının fərqi

Paneldə «Bot nömrələri», «Müraciətlər» və «Arxiv sənədləri» hazırdır. Botun söhbət ardıcıllığı Meta Cloud API bildirişləri ilə işləyir və yerli sınaq serverinə qarşı yoxlanılır.

**Real WhatsApp nömrəsi bu layihəyə hələ qoşulmayıb.** Paneldəki «Bot qoşulmayıb» yazısı bunu gizlətmir. «Bot bağlantısı tənzimlənib» yazısı isə yalnız serverdə lazımi parametrlərin olmasını bildirir, Meta ilə canlı qəbul sınağının keçdiyini yox.

Replit kataloqunda WhatsApp Business inteqrasiyası mövcuddur. Hazırkı server bağlantısı Cloud API-yə məxfi parametrlər vasitəsilə müraciət edir. İnteqrasiya qoşulanda onun verdiyi göndəriş və media imkanları ayrıca yoxlanmalıdır; inteqrasiyanın qoşulması öz-özünə Meta-nın daxil olan mesaj bildirişlərini qurmur. Aşağıdakı məxfi parametrlər yolu qurulub və sınaqdan keçib; yoxlanmamış inteqrasiya davranışı barədə vəd verilmir.

## Paneldən istifadə

### 1. Göndərən nömrələri qeydiyyata almaq

Admin və Super Admin Tərəzi → İdarəetmə → **Bot nömrələri** ekranını açır.

1. «Nömrə əlavə et» seçilir.
2. Nömrə, ad, soyad, vəzifə və şirkət doldurulur. Nömrə beynəlxalq formaya çevrilir; məsələn, ölkə kodu və yerli nömrə birlikdə saxlanılır. Ad, soyad və şirkət olduğu kimi qalır.
3. Növ seçilir:
   - **Standart müraciət** — əraziyə giriş və çıxış icazəsi üçün;
   - **Qəbz göndərən operator** — yalnız qəbz arxivi üçün.
4. «Yadda saxla» seçilir. Eyni nömrə ikinci dəfə əlavə edilmir.
5. «Dayandır» nömrənin botdan istifadəsini dayandırır; «Aktivləşdir» yenidən açır. Dayandırma, nömrənin dəyişməsi və ya növün dəyişməsi əvvəlki yarımçıq söhbəti bağlayır. Artıq göndərilmiş müraciətlərin məlumatı dəyişmir.

### 2. Standart müraciət göndərmək

1. Qeydiyyatlı şəxs bota yazır.
2. Bot «Salam, {ad} {soyad}! Müraciətinizin növünü seçin.» yazır. «Əraziyə giriş» və ya «Ərazidən çıxış» seçilir.
3. Bot sənədin şəklini istəyir. Bir və ya bir neçə şəkil göndərilir. Hər fayl ən çoxu **10 MB** ola bilər. Standart müraciətdə sənədin **şəkli** göndərilir, PDF isə qəbz arxivində qəbul edilir.
4. Şəkillər bitəndə «Bitdi» seçilir. Şəkil olmadan mətn addımına keçilmir.
5. Aşağıdakı beş sətirlik şablon doldurulub **bir mesaj** kimi göndərilir:

   ```text
   Layihənin adı:
   Materialın adı:
   Təyinat yeri:
   İstifadə məqsədi:
   Nəqliyyat vasitəsinin dövlət qeydiyyat nişanı:
   ```

6. Son «Bitdi» düyməsi müraciəti panelə göndərir. Bot müraciət nömrəsi ilə təsdiq verir.

Son «Bitdi»yə qədər qaralama paneldə görünmür. Söhbət başlanandan **24 saat** keçibsə, növbəti mesaj söhbəti yenidən başladır. Bu, server həmin vaxt yuxuda olsa da işləyir.

Beş sahə yalnız tanınmış etiketli sətirlərdən götürülür; tanınmayan və ya göndərilməyən məlumat boş qalır. Şəkildəki yazı oxunmur. Mətnin özü dəyişdirilmədən saxlanılır. Mətn yenidən göndərilərsə, son göndərilən mesaj istifadə olunur. Göndərənin ad, soyad, şirkət, vəzifə və nömrəsi son «Bitdi» anındakı qeydiyyatdan götürülür; sonradan qeydiyyatı redaktə etmək köhnə müraciəti dəyişmir.

### 3. Müraciətə qərar vermək

Tərəzi → **Müraciətlər**:

- «Gözləmədə olan müraciətlər»;
- «Təsdiqlənən müraciətlər»;
- «Ləğv edilən müraciətlər».

Nömrə, mətn və göndərən məlumatı ilə axtarış və Bakı tarixinə görə dövr süzgəci var. Müraciətin üzərinə basanda bütün şəkillər, beş sahə, orijinal mətn və göndərən açılır. Şəkli böyütmək və sənədi yükləmək mümkündür.

Yalnız **Admin və Super Admin** gözləyən müraciətdə «Təsdiqlə» və «Ləğv et» seçir. Təsdiq pəncərəsi səhvən qərar verilməsinin qarşısını alır. Bir müraciətə yalnız bir qərar verilir; iki nəfər eyni vaxtda seçsə, birinin qərarı qəbul edilir, digəri artıq qərar verildiyini görür. Digər Tərəzi rolları yalnız baxır.

Qərarın vaxtı və Adminin adı saxlanılır, fəaliyyət jurnalına yazılır. Mövcud qaydaya görə Super Adminin adı və hərəkəti jurnala yazılmır; qərarın statusu və vaxtı qalır. Qərarı geri çevirmək və müraciətçiyə qərar barədə WhatsApp mesajı göndərmək bu hissəyə daxil deyil.

### 4. Qəbzləri arxivə göndərmək

«Qəbz göndərən operator» nömrəsi şəkil və ya PDF göndərir. Hər fayl **10 MB**-dan çox olmamalıdır. Fayl Tərəzi → **Arxiv sənədləri** ekranında «Tərəzi qəbzi» kimi görünür: göndərən, vaxt və varsa faylın altındakı mətnlə.

Bu nömrəyə giriş/çıxış müraciəti menyusu açılmır. Qəbzin arxivə əlavə edilməsi **reys, çəki qeydi və hesabat rəqəmi yaratmır**.

## Canlı bağlantının qurulması

VS Code və Supabase ilə işləyirsinizsə, [kompüter üçün təlimatdan](komputer.md) istifadə edin. Aşağıdakı yerləşdirmə addımları Replit üçündür.

Bu addımlar hesab sahibi ilə birlikdə əsas layihədə aparılır. Heç bir açar, token və ya yoxlama dəyəri söhbətə, ekran şəklinə və ya sənədə yazılmır.

1. Hesab sahibi Meta-da WhatsApp Business hesabını və göndərən telefon nömrəsini hazırlayır. Görünən **SeaBreeze Construction** adını və rəsmi loqonu Meta-da təyin edir. Meta-nın təsdiqi proqram kodundan asılı deyil.
2. Replit-in WhatsApp Business inteqrasiyası qoşulur. Qoşulduqdan sonra onun cari təlimatında göndəriş, media yüklənməsi və daxil olan bildiriş imkanları yoxlanılır. İnteqrasiya yolu ayrıca uyğunlaşdırılmayıbsa, aşağıdakı hazır Cloud API yolu istifadə olunur.
3. Layihənin məxfi parametrlərində bu adlar təyin edilir; **dəyərlər bu sənədə yazılmır**:
   - `WHATSAPP_ACCESS_TOKEN` — lazımi mesajlaşma və media icazələri olan Meta giriş tokeni;
   - `WHATSAPP_APP_SECRET` — webhook imzasını yoxlamaq üçün Meta tətbiq sirri;
   - `WHATSAPP_VERIFY_TOKEN` — webhook qurularkən istifadə olunan təsadüfi yoxlama sirri.
4. `WHATSAPP_API_VERSION` dəstəklənən Graph API versiyasını seçir. `WHATSAPP_PHONE_NUMBER_ID` təyin ediləndə bot yalnız həmin nömrədən göndərir və imzalı bildirişdə başqa `metadata.phone_number_id` gələndə mesaja cavab vermir.
5. Bot sənədləri üçün App Storage hazırlanır. `PRIVATE_OBJECT_DIR` serverə verilmiş olmalıdır. Fayl baytları bazada saxlanılmır. Yaddaş üçün bu iş zamanı real yazma, oxuma və silmə yoxlaması aparılıb.
6. Yayınlanmış tətbiqin **faktiki ünvanı** müəyyən edilir. Ünvanı layihənin adından təxmin etmək olmaz. Meta webhook callback ünvanına həmin domenin `/api/bot/webhook` yolu verilir. Müvəqqəti önizləmə domeni canlı bot ünvanı kimi istifadə edilmir.
7. Meta-da `messages` bildirişlərinə abunəlik açılır. Webhook təsdiqində `WHATSAPP_VERIFY_TOKEN` ilə eyni dəyər təhlükəsiz daxil edilir. GET yoxlaması uğurlu olduqdan sonra Meta POST-ları xam gövdə üzərində `X-Hub-Signature-256` imzası ilə göndərir.
8. Məxfi parametrlərdən sonra əsas layihənin API xidməti yenidən başladılır; yayınlama yalnız hesab sahibinin ayrıca qərarı ilə aparılır.
9. Aşağıdakı canlı qəbul cədvəli doldurulur. Təkcə «bağlantı tənzimlənib» yazısı qəbul sınağını əvəz etmir.

## Canlı qəbul cədvəli

| Yoxlama | Gözlənilən nəticə | Faktiki nəticə |
|---|---|---|
| Qeydiyyatlı standart nömrədən salam | Ad/soyad və iki seçim düyməsi | Yoxlanılmayıb |
| Giriş, iki şəkil, mətn, son «Bitdi» | Bir nömrəli müraciət, iki şəkil, beş sahə və orijinal mətn | Yoxlanılmayıb |
| Çıxış müraciəti | «Ərazidən çıxış» növü qorunur | Yoxlanılmayıb |
| Şəkilsiz «Bitdi» | Eyni şəkil təlimatı, panelə müraciət düşmür | Yoxlanılmayıb |
| Eyni bildirişin təkrar çatdırılması | İkinci sənəd və müraciət yaranmır | Yoxlanılmayıb |
| Qeydiyyatsız/dayandırılmış nömrə | Neytral cavab, məlumat saxlanılmır | Yoxlanılmayıb |
| Qəbz nömrəsindən şəkil və PDF | Yalnız «Arxiv sənədləri», reys/rəqəmlər dəyişmir | Yoxlanılmayıb |
| İcazəsiz açılan sənəd keçidi | Giriş tələb olunur, sənəd açılmır | Yoxlanılmayıb |
| Admin qərarı, ikinci Adminin təkrar qərarı | Bir qərar, ikinci seçim rədd olunur | Yoxlanılmayıb |
| Mobil ekran | Kart, şəkil böyütmə və qərar əlçatandır | Yoxlanılmayıb |

Canlı sınaq zamanı texniki nasazlıq varsa yalnız hadisə vaxtı və xəta kodu paylaşılır; token, telefon nömrələri, imza və webhook gövdəsi paylaşılmır.

## Etibarlılıq və məhdudiyyətlər

- İmza sessiyadan asılı olmadan, JSON ayrılmadan əvvəl **xam baytlar** üzərində yoxlanılır. Yanlış imza ilə heç nə saxlanılmır.
- Mesaj kimliyi və onun nəticəsi eyni tranzaksiyada yazılır. Media yüklənməsində və ya saxlanmasında müvəqqəti xəta baş versə 503 qaytarılır, eyni bildiriş təkrar emal edilə bilər. Faylın açarı deterministikdir, təkrar cəhd artıq ikinci fayl yaratmır.
- Server yatıb oyana bildiyi üçün uğurlu cavab **emal bazaya yazılandan sonra** verilir; HTTP cavabından sonra mütləq işləyəcəyi güman olunan yaddaş növbəsi yoxdur. Böyük faylda şəbəkə gecikməsi cavab müddətini uzada bilər. Meta-nın canlı təkrar çatdırılma davranışı qəbul sınağında yoxlanmalıdır.
- Cavab mesajının göndərilməsi alınmasa texniki jurnalda `bot.reply.failed` hadisəsi qalır; saxlanmış müraciət və söhbət addımı geri qaytarılmır. Hazırda avtomatik təkrar **cavab göndərişi** yoxdur. İstifadəçi eyni addımın təlimatını növbəti mesajla yenidən ala bilər.
- Yarımçıq/vaxtı bitmiş qaralamanın şəkilləri paneldə açılmır. Saxlanma müddəti və avtomatik fiziki təmizləmə siyasəti bu hissəyə daxil deyil; yalnız sona çatmış müraciətlər və qəbzlər paneldə açılır.
- Bot sənədlərinə açıq URL verilmir. Hər baxış/yükləmədə giriş və icazə yoxlanılır. Nə faylın daxili açarı, nə də App Storage-in qısamüddətli imzalı URL-i brauzerə qaytarılır.
- Anbar qaimələri, Mərkəzi Anbar statusları və başqa xüsusi nömrələr bu hissəyə daxil deyil.

## Avtomatik sınaqlar

```sh
pnpm --filter @workspace/api-server exec tsx --test src/routes/bot.test.ts
pnpm run typecheck
pnpm run test
```

Sınaqlar yalnız ayrıca `_bot_test` bazasında işləyir. Yerli Cloud API sınaq serveri `src/test/whatsapp-server.ts` faylındadır: imzalı bildiriş göndərir, sınaq mediasını verir, botun cavablarını toplayır və müvəqqəti nasazlıq yarada bilir. `WHATSAPP_TEST_API_URL` yalnız `NODE_ENV=test` prosesində və yalnız loopback ünvanında qəbul olunur; canlı server üçün ünvan əvəzləməsi deyil.
