# Kompüterdə işə salmaq (VS Code + Supabase)

Bu təlimat layihəni Windows kompüterdə, Supabase bazası ilə işə salmaq üçündür.

## Nə işləyir, nə işləmir

- İşləyir: panel, giriş, çəki qeydləri, hesabatlar, Excel və başqa panel ekranları.
- [WhatsApp botu və telefonda açılan sənədlər](docs/whatsapp/komputer.md) üçün ayrıca giriş və lokal yaddaş qurmaq mümkündür. 1C bağlantısı ayrıca sazlanır.
- Verilənlər Replit-dən köçmür. Supabase bazası boş başlayır.

## 1. Bir dəfəlik hazırlıq

1. **Node.js** (22 və ya yuxarı, LTS) quraşdırın: https://nodejs.org
2. VS Code-da yeni terminal açın (**Terminal → New Terminal**) və yazın:
   ```
   npm install -g pnpm
   ```
3. Zip-i çıxarın və qovluğu VS Code-da açın (**File → Open Folder**).
4. Terminalda layihə qovluğunda:
   ```
   pnpm install
   ```
   Bu bir neçə dəqiqə çəkə bilər.

## 2. Supabase bazası

1. Supabase-də layihə yaradın.
2. **Connect** düyməsindən **Session pooler** ünvanını götürün (port `5432`). `6543` portunu (Transaction pooler) seçməyin.
3. Layihə qovluğunda `.env.local.example` faylını kopyalayıb adını `.env` edin.
4. `.env` faylında `DATABASE_URL` sətrinə Supabase ünvanını yazın (parolu öz parolunuzla əvəz edin). SSL xətası çıxsa, ünvanın sonunda `?sslmode=no-verify` qalsın.
5. `SESSION_SECRET` sətrinə istənilən uzun təsadüfi mətn yazın.

## 3. Cədvəlləri yaratmaq (bir dəfə)

```
pnpm local:setup
```

Sual çıxsa, cədvəllərin yaradılmasını təsdiqləyin.

## 4. İşə salmaq

```
pnpm local:dev
```

Brauzerdə açın: http://localhost:5173

Dayandırmaq üçün terminalda `Ctrl + C` basın.

## İlk giriş

Baza boş olduğu üçün server ilk dəfə başlayanda ilkin hesabları (`superadmin`, `admin`, `rehber` və s.) özü yaradır. Onların parolları **yalnız bir dəfə**, `pnpm local:dev` işlədiyi terminalda, `====` xətləri arasında çap olunur. Həmin parolları saxlayın, sonra göstərilmir.

## Tez-tez rast gəlinən xətalar

- `self-signed certificate`: `DATABASE_URL` sonuna `?sslmode=no-verify` əlavə edin.
- `ENOTFOUND` və ya `ETIMEDOUT` (baza tapılmır): birbaşa ünvanın əvəzinə **Session pooler** ünvanından istifadə edin.
- `EADDRINUSE` (port məşğuldur): `.env` faylına `API_PORT=8090` və `PANEL_PORT=5174` yazın.
- `Use pnpm instead`: `npm install` yox, `pnpm install` yazın.
