# SeaBreeze Construction • VM və domen

Bu nümunə bir Linux VM, bir API prosesi və bir HTTPS ünvanı üçündür. Domen nümunəsini öz ünvanınızla əvəz edin. Lokal VS Code quraşdırması ayrıca işləyir. Lokal komandanı VM-də işə salmağa ehtiyac yoxdur.

## 1. Məlumat bazası və köçürmə

- Supabase layihəsinin dəqiq regionunu yoxlayın. VM üçün həmin regionu və ya bazaya gecikməsi ən az olan sınaq regionunu seçin. Bakıdan domenə, VM-dən bazaya gecikmələri ayrı ölçün.
- Supabase Connect bölməsindən davamlı server bağlantısı götürün. Birbaşa bağlantı əlçatandırsa onu seçin. Yalnız IPv4 işləyən VM üçün birbaşa bağlantı əlçatmaz qalarsa Session pooler seçin. İdxal və indeks işləri sessiya müddətli PostgreSQL kilidlərindən istifadə edir. Bu profil Transaction pooler üçün nəzərdə tutulmayıb.
- Bazanın TLS sertifikatını və host adını yoxlayan bağlantı qurun. Lazım gələrsə provayderin CA sertifikatını VM-ə əlavə edin. Bağlantı ünvanını yalnız API xidmətində saxlayın.
- Sınaq üçün ayrıca baza nüsxəsi götürün. Sxemi, indeksləri, fayl əlavələrini, rolları və ehtiyat nüsxədən bərpanı əvvəlcədən yoxlayın. Bu buraxılış sxem dəyişikliyi tələb etmir.
- İlk API startında hesab siyahısı, ilkin məlumatlar, fon sinxronizasiyası və bot işləri başlayır. Boş bazada ilkin parollar server jurnalına çıxa bilər. Jurnallara çıxışı məhdudlaşdırın. Sınaqda real bot və xarici xidmət açarlarından istifadə etməyin.
- Eyni canlı bazaya qoşulan lokal API-ni keçiddən əvvəl dayandırın. Hər iki prosesin fon işlərinin eyni vaxtda başlamasına yol verməyin. Əvvəlki kompüterdəki göndərilməmiş oflayn əməliyyatlar tamamlanmalıdır. Localhost və yeni domen brauzerdə ayrıca saxlanılır.

## 2. Ayrı qovluqda yığım

Node.js 24 və layihəyə uyğun pnpm ilə, yeni buraxılışın kökündə aşağıdakı əmrləri işlədin. Qurulum zamanı layihənin inkişaf asılılıqları da lazımdır.

```sh
pnpm install --frozen-lockfile
node deploy/vm/build.mjs
```

Yığım yeni API və panel fayllarını yaradır. İşlək buraxılışın üzərinə yığmayın. Yığım serveri işə salmır və bazaya dəyişiklik etmir. Vite mühitinə məxfi dəyər verməyin.

## 3. Xidmət və domen

1. Hər buraxılışı ayrıca qovluqda saxlayın. `/srv/seabreeze/current` hazır buraxılışa simvolik keçid olsun. `seabreeze` adlı ayrıca sistem istifadəçisi və qrupu yaradın. API-yə kodu oxumağa və yalnız tətbiq məlumatları qovluğuna yazmağa imkan verin. Caddy-yə panelin `dist/public` qovluğunu oxumaq üçün giriş verin.
2. `api.env.example` faylını VM-də `/etc/seabreeze/api.env` ünvanına köçürün. Faylın sahibi root, rejimi 0600 olsun. Boş sahələri doldurun. Sessiya imzası üçün güclü, məxfi açar seçin və yeniləmə zamanı sabit saxlayın. `PUBLIC_APP_URL`, `CORS_ALLOWED_ORIGINS` və Caddy-dəki domen eyni olmalıdır. Fayl əlavələrini dayanıqlı diskdə `/var/lib/seabreeze/objects` qovluğunda saxlayın və ehtiyat nüsxəyə daxil edin. Mövcud əlavələrin yolunu və bot ünvanlarını ayrıca yoxlayın.
3. `seabreeze.service` nümunəsində Node yolunu `command -v node` ilə müqayisə edin. Xidməti `/etc/systemd/system/` altına yerləşdirib `systemd-analyze verify /etc/systemd/system/seabreeze.service` ilə yoxlayın. Dayandırma zamanı serverə işləri tamamlamaq üçün 135 saniyə ayrılıb.
4. Domenin DNS qeydlərini VM-ə yönəldin. Caddy nümunəsini öz domeninizə uyğunlaşdırın. 80 və 443 portlarını açın. 8080 yalnız VM daxilində işləməlidir. Bu sxem birbaşa Caddy-yə gələn trafik üçündür. Əlavə proksi istifadə edilərsə müştəri IP-si və keş qaydalarını yenidən yoxlayın.
5. Caddy v2 konfiqurasiyasını `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` ilə yoxlayın. Aktiv xidmətlərin yollarını və sertifikatı təsdiqləyin. `systemctl daemon-reload` və `systemctl enable --now seabreeze` ilə ilk startı edin. Caddy-ni uyğun konfiqurasiya ilə başladın və ya yenidən yükləyin.

## 4. Qəbul yoxlaması və geri dönüş

```sh
node deploy/vm/check.mjs https://panel.example.com
```

Yoxlama girişsiz GET sorğuları ilə HTML, JS, sıxılma, oflayn versiya, API keş başlıqları və şöbə ünvanlarını yoxlayır. Çap edilən vaxtlara şəbəkə də daxildir. Sonra sınaq istifadəçisi ilə Azərbaycan və rus dillərində giriş, cihaz təsdiqi, dörd şöbə, canlı dəyişiklik, oflayn açılış və çapı yoxlayın. İlk oflayn quraşdırma tamamlanmadan şəbəkəni ayırmayın.

Yeniləmə zamanı yeni qovluqda yığımı bitirin, işlək API-ni təhlükəsiz dayandırın, `current` keçidini atomik dəyişin və xidməti başladın. Əvvəlki buraxılışı saxlayın. Yoxlama uğursuz olarsa API-ni dayandırıb uyğun əvvəlki buraxılışa qayıdın. Brauzerdə oflayn növbəni silməyin. Köhnə versiyaya qayıtdıqda oflayn yeniləmənin gəlməsini gözləyib səhifəni yenidən açın.

[Supabase bağlantıları](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Regionlar](https://supabase.com/docs/guides/platform/regions) · [Caddy statik faylları](https://caddyserver.com/docs/caddyfile/directives/file_server) · [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
