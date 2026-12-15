# WhatsApp botunu kompüterdə işlətmək

Panel və API Windows kompüterində işləyir. Məlumat bazası mövcud Supabase-də qalır. Botun yeni faylları lokal diskdə saxlanır. Kompüter sönəndə, yuxu rejiminə keçəndə, internet və ya tunel kəsiləndə Meta bu ünvana çata bilməz.

## 1. Hazırlıq

VS Code-da `seabreeze-main` qovluğunu açın. Aşağıdakı əmrlər PowerShell və mövcud `.cache\sb-panel.cjs` başladıcısı üçündür. Panel işləyirsə, onun terminalında `stop` yazıb dayandığını gözləyin. Əvvəlcə yeni versiyanı hazırlayın. Bu addım botu işə salmır.

```powershell
git fetch --no-tags origin refs/heads/independent-system:refs/remotes/origin/independent-system
if ($LASTEXITCODE -eq 0) { node .\.cache\sb-panel.cjs prepare }
```

Xəta çıxarsa, davam etməyin. Növbəti əmrlərdə layihənin kök qovluğunda qalın. Mövcud `.env`, `DATABASE_URL` və `SESSION_SECRET` dəyərlərini qoruyun. Sınaq keçidi üçün [cloudflared](https://developers.cloudflare.com/tunnel/downloads/) quraşdırın.

```powershell
winget install --id Cloudflare.cloudflared --exact --source winget
```

VS Code-u yenidən açıb `cloudflared --version` yazın.

## 2. Yalnız bot üçün müvəqqəti ünvan

[Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) sınaq üçündür. Domen və Cloudflare hesabı tələb etmir. Sorğular Cloudflare üzərindən keçir. Şirkətin məxfi məlumatlarını sınaq üçün istifadə etməyin.

Birinci terminalda 8787 portunun boş olduğunu yoxlayın. Onu başqa proqram tutubsa, tuneli açmayın. 5173 və 8080 portlarını tunelə qoşmayın.

```powershell
if (Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue) {
    Write-Warning "8787 portu tutulub."
} else {
    cloudflared tunnel --url http://127.0.0.1:8787
}
```

Terminaldakı `https://…trycloudflare.com` ünvanını götürün və terminalı açıq saxlayın. API başlayana qədər ünvanda xəta görünə bilər. Tunel yenidən qurulanda ünvan dəyişə bilər. Hər dəfə yeni ünvanı həm `.env`, həm də Meta-da yeniləyin. Əvvəlki ünvanla göndərilən keçidlər də işləməyə bilər.

## 3. İkinci terminal və məxfi parametrlər

Əsas qovluqdakı `.env` faylında hər parametr üçün bir sətir saxlayın. Açarları, tam ekranı və imzalı sənəd keçidlərini paylaşmayın. Nümunədəki ünvanı öz tunelinizin ünvanı ilə əvəz edin.

```dotenv
SEABREEZE_BOT_PORT=8787
PUBLIC_APP_URL=https://sizin-unvaniniz.trycloudflare.com
LOCAL_STORAGE_DIR=./local-data
```

Mövcud fayl qovluğunuz varsa, onu saxlayın. Nisbi yol API-nin işlədiyi `artifacts/api-server` qovluğundan hesablanır. `PRIVATE_OBJECT_DIR` yalnız Replit yaddaşı üçündür. Diskdəki `local-data` qovluğunu ayrıca ehtiyat nüsxəyə daxil edin.

| Parametr | Dəyər |
| --- | --- |
| `WHATSAPP_PHONE_NUMBER_ID` | Əsas Meta tətbiqində **Production setup → Register your WhatsApp phone number** altında məhz yeni nömrənin **Phone Number ID** dəyəri. Telefon nömrəsi, App ID və Messaging Account ID burada işləmir. |
| `WHATSAPP_APP_SECRET` | Eyni tətbiqin **App settings → Basic → App secret** dəyəri |
| `WHATSAPP_ACCESS_TOKEN` | Həmin tətbiq və yeni WhatsApp hesabında mesaj göndərməyə icazəsi olan sistem istifadəçisinin giriş tokeni |
| `WHATSAPP_VERIFY_TOKEN` | Yalnız sizin bildiyiniz təsadüfi yoxlama dəyəri. Meta-da **Verify token** xanasına da eynisini yazın. |

İkinci terminalda formatı yoxlayın. Bu əmr Meta ilə əlaqə saxlamır, bazaya yazmır və tokenlərin həqiqiliyini təsdiqləmir.

```powershell
$v = (Get-Content .\.cache\sb-terminal-version -Raw).Trim().Substring(0,12)
node ".\.cache\sb-$v\local\run.mjs" bot-check --installed
```

## 4. Başlatma və yoxlama

**Vacib.** Əsas API başlayanda qeydiyyatlı bot kontaktlarını seçilmiş nömrə ID-sinə bağlayır və növbədəki bildirişləri göndərə bilər. Əvvəlcə hesabı, nömrə ID-sini və gözləyən bildirişləri yoxlayın. Eyni bazaya qoşulmuş ikinci bot nüsxəsini işlətməyin. Sınaq məlumatları üçün ayrılmış bazadan və sınaq hesabından istifadə edin.

```powershell
node .\.cache\sb-panel.cjs start
```

1. `WhatsApp üçün lokal port hazırdır` və API-nin başladığını göstərən yazını gözləyin. Brauzerdə tunelin kök ünvanı və `/api/auth/me` üçün 404 normaldır. `/api/bot/webhook` ünvanında təsdiq parametrləri olmadan 403 gözlənilir. 502 olarsa tunelin portunu və API-ni yoxlayın.
2. Meta tətbiqində **Use cases → Connect on WhatsApp → Step 2. Production setup → Configure Webhooks** bölməsini açın. Tətbiqin cari ünvanını dəyişməzdən əvvəl əvvəlki konfiqurasiyanı təhlükəsiz saxlayın. Yalnız nəzarətinizdə olan ünvanı istifadə edin. Sınaq bağlantısını sınaq tətbiqində yoxlayın.
3. **Callback URL** üçün yoxlama əmrinin çap etdiyi ünvanı, **Verify token** üçün müvafiq lokal dəyəri yazın. **Verify and save** seçin. **Webhook fields → messages** və doğru WhatsApp hesabı üzrə **Subscribe webhooks** aktiv olmalıdır.
4. Real iş üçün [sabit HTTPS ünvanı](https://developers.cloudflare.com/tunnel/get-started/) hazırlayın. Kompüter saxlanıla bilər. Ünvanı yeniləyin, botu yenidən başladın və əsas tətbiqdə təsdiqi təkrarlayın. Meta-nın **Publish** tələblərini tamamlayın. Nəşr edilməyən tətbiqdə paneldən göndərilən test real mesajın çatdığını sübut etmir.
5. İcazəli başqa telefondan bota yazın. Cavabın yeni nömrədən gəlməsini, formanın açılmasını, bir müraciətin bir dəfə görünməsini və imzalı PDF keçidini yoxlayın. Təsdiq almadan köhnə nömrələri silməyin.

Sınağı bitirəndə əvvəl tuneli `Ctrl+C` ilə bağlayın, sonra panel terminalında `stop` yazın. Sonrakı açılışda bot portunu söndürmək üçün `SEABREEZE_BOT_PORT` sətrini şərhə çevirin. Bu, ayrıca girişi bağlayır. API-də qalan aktiv WhatsApp açarları ilə göndərmə prosesi yenə işləyə bilər.

## 5. Meta sınağında POST sorğusu 403 alarsa

Server başladıqdan sonra panelin işlədiyi terminalda `bot-test` yazıb Enter basın. Bu əmri yalnız bot portu açıq olanda panel qəbul edir. Yoxlama işə salınanda oxunmuş parametrlərdən istifadə edir. `.env` dəyişibsə, paneli yenidən başladın.

- `LOCAL=200` o deməkdir ki, kompüterdəki bot portundan keçən, lokal açarla imzalanmış boş bildirişi API qəbul edib. Yoxlama tuneldən keçmir, mesaj göndərmir və müraciət yaratmır.
- `META=OK` o deməkdir ki, Meta giriş tokeni və [appsecret_proof](https://developers.facebook.com/docs/graph-api/guides/secure-requests/) ilə göndərilən oxu sorğusuna gözlənilən nömrə ID-sini qaytarıb. Bu nəticə Meta-dan daxil olan bildirişin imzasını ayrıca təsdiqləmir.
- `DUPLICATE_APP_SECRET` görünürsə, `.env` faylında yalnız bir aktiv `WHATSAPP_APP_SECRET` sətri saxlayın. `CHECK_APP_SECRET` zamanı açarın həmin giriş tokeninin tətbiqinə aid olduğunu və yanında əlavə mətn olmadığını yoxlayın.

Sonra Meta-da **Configure Webhooks → messages → Test → Incoming Message → Send to server** seçin. Məhz bu düymədən sonra yaranan yeni `POST` sorğusuna baxın. `403` olarsa, `bot.webhook.rejected` hadisəsindəki `reason` sahəsi səbəbi ayırd etməyə kömək edir.

| Səbəb | Nəyi yoxlamalı |
| --- | --- |
| `raw_body_missing` | API-yə JSON məzmunu ilkin baytlar şəklində çatmayıb. Məzmun növünü və serverdə sorğunun oxunma ardıcıllığını yoxlayın. |
| `signature_missing` | `X-Hub-Signature-256` başlığı boşdur və ya çatmayıb. Göndərən tərəfi və tuneldə başlığın ötürülməsini yoxlayın. |
| `signature_format` | Başlığın formatı yanlışdır. Təkrarlanan başlıq və ya dəyişdirilmiş imza olub-olmadığını yoxlayın. |
| `signature_mismatch` | İmza alınan baytlarla və işləyən serverin açarı ilə uyğun gəlmir. Testi göndərən tətbiqi, həmin tətbiqin App secret dəyərini və sorğunun dəyişmədən ötürüldüyünü yoxlayın. |

İmza yoxlamasını aktiv saxlayın. Yalnız nəticə kodlarını paylaşın. Nümunə fərqli nömrə ID-si ilə gələndə düzgün imza üçün `200` qaytarıla bilər və bot cavab mesajı göndərmir.
