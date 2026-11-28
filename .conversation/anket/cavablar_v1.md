# SeaBreeze Construction — Tərəzi postu paneli: anket cavabları (v1)

Mənbə: istifadəçinin doldurduğu `SeaBreeze_Terezi_postu_anket.docx` (alınma tarixi: 01.11.2026).
Status işarələri: ✅ cavablanıb · 🟡 qismən / dəqiqləşdirmə lazımdır · ⬜ cavabsız (sonra qeyd ediləcək)

Anketi dolduran: ad / vəzifə / tarix xanaları boş qalıb.

---

## A. Postun iş axını və qeydiyyat qaydaları

| № | Status | Cavab |
|---|---|---|
| A1 | ✅ | Post 7/24. 1-ci növbə 08:00–20:00, 2-ci növbə 20:00–08:00. Hər növbədə 2 operator. 1-ci operator tərəziyə nəzarət edir, 1C ilə işləyir: tərəziyə girən/çıxan yük üçün 1C-də bölmə açır, maşın məlumatlarını yazır, Brutto / Tara klikləyir. 2-ci operator tərəziyə girməyən maşınların fiziki qaimələrini Excel-ə işləyir. |
| A2 | ✅ | 3 ssenari: (1) Maşın girişdə tərəziyə qalxır → 1C-də qeyd + çəki; çıxışda təkrar çəki; tərəzi qəbzi yaradılır, 2 nüsxə çap, möhür, operator + sürücü imzası, arxiv. (2) Maşın tərəziyə qalxmır, girişdə sənəd verir, qeyd aparılır; çıxışda sənəd verilmir. (3) Girişdə nə tərəzi, nə sənəd; çıxışda da tərəzi yox, amma sənəd verir. |
| A3 | ✅ | Operator üzrə rol: **1C operatoru** və **Excel operatoru**. Hər rol özünə uyğun qeydiyyat aparır. Hər operatorun qarşısında ayrıca kompüter. |
| A4 | ✅ | Əməliyyat növləri: Tərəzi çəkisi, Qaimə, Akt, Texnika, Gömrük bəyannaməsi, Giriş deklarasiyası, Buraxılış (çıxış) aktı. |
| A5 | ✅ | Razı: istiqamət sahəsi Giriş / Çıxış / Daxili. |
| A6 | ✅ | Operator düzəliş edə bilmir; **düzəliş sorğusu** yaradıb Admin-ə göndərir, Admin təsdiqləyəndən sonra düzəliş avtomatik tətbiq olunur. |

## B. Maşınların giriş-çıxışı və çəki hesablamaları

| № | Status | Cavab |
|---|---|---|
| B1 | ✅ | Tərəzi: **CAS, model CI-200A** (indikator). Çəki tərəzinin ekranında görünür; 1C-də Brutto və Tara düymələri var — girişdə Brutto, çıxışda Tara klik, netto avtomatik. |
| B2 | ✅ | Tara ikinci çəki ilə alınır: maşın boş qayıdanda tərəziyə qalxır, 1C-də Tara kliklənir. |
| B3 | ✅ | Netto = Brutto − Tara avtomatik. Fərq xəbərdarlığı və səbəb tələbi — **xeyr**. |
| B4 | ✅ | Bəli: «Sənəd üzrə çəki» ayrıca sahə; çəki mənbəyi işarəsi (Tərəzi / Qaimə / 1C). |
| B5 | ✅ | Əsas çəki tərəzidə qeyd olunandır. Fərq bildirişi lazım deyil. |
| B6 | ✅ | Çıxış qeydi məcburi — bəli. «Hazırda ərazidə olan maşınlar» canlı siyahısı — bəli. |
| B7 | ✅ | Razı: hər reys ayrıca qeyd. |

## C. Sənəd növləri və məlumat sahələri

| № | Status | Cavab |
|---|---|---|
| C1 | ✅ | «Hamısı» → bütün sahələr saxlanılır; məcburilik qeyd növünə görə. Növ üzrə cədvəl (plan sənədi, bölmə 5) **01.11.2026 təsdiqləndi** (14.1). |
| C2 | ✅ | Qaimə nömrəsi unikal olmalıdır. |
| C3 | ✅ | Sənəd fotosu — hələlik ehtiyac yoxdur. |
| C4 | ✅ | Razı: kq, ton, m³, ədəd, palet, kisə, metr, m², litr, dəst, rulon, paçka. |
| C5 | ✅ | Hər mal ayrıca sətir. |
| C6 | ✅ | Razı: maşın/sürücü kartoçkası, nömrə ilə avtomatik doldurma. |
| C7 | ✅ | «Təhvil alan» və «1C sifariş nömrəsi» saxlanılsın — bəli. |

## D. Excel formaları və mövcud məlumatların köçürülməsi

| № | Status | Cavab |
|---|---|---|
| D1 | ✅ | Razı: 88 134 sətir köçürülsün, «arxiv (idxal)» işarəsi ilə. |
| D2 | ✅ | Keçmiş xətalar **birləşdirilməsin** — arxiv məlumatı olduğu kimi idxal olunur (01.11.2026). |
| D3 | ✅ | Operatorların gündəlik Excel forması bu hesabatla eynidir. |
| D4 | ✅ | Məqsəd: bütün qeydiyyat paneldə olsun (müntəzəm Excel idxalı nəzərdə tutulmur). |
| D5 | ✅ | Dublikat meyarı: qaimə nömrəsi. |

## E. 1C və tərəzi avadanlığı ilə əlaqə

| № | Status | Cavab |
|---|---|---|
| E1 | ✅ | Həm (b) 1C-dən fayl ixracı → idxal, həm (c) avtomatik əlaqə istənilir. |
| E2 | ✅ | Şəkildən: **1C:Enterprise 8.3 (8.3.13.1690)**, konfiqurasiya **CAS (1.4)** (tərəzi istehsalçısının xüsusi konfiqurasiyası, standart 1C mühasibat deyil), **server rejimi**, server şirkətin yerli şəbəkəsində (daxili IP), infobase «Scales», thick client, istifadəçi «OperatorGiriş», lokalizasiya rus dili, lisenziya lokal HASP4. |
| E3 | ✅ | İndikator çıxışı: **RS-232C, post kompüterində COM1 portu** (01.11.2026). Çəkinin oxunması: avtomatik yox, **klikləməklə** (1C-dəki Brutto/Tara düymələri kimi). |
| E4 | ✅ | Yalnız 4 MP IP kamera var; ANPR yoxdur. |

## F. User və Admin səlahiyyətləri

| № | Status | Cavab |
|---|---|---|
| F1 | ✅ | Operator: öz qeydlərini yaradır; digər operatorun qeydini görür; ixrac yalnız özünün son 1 həftəsi. (Düzəliş — A6 üzrə sorğu ilə.) Hələlik bu qədər. |
| F2 | ✅ | Admin: bütün qeydlər, soraqçalar, istifadəçilər, idxal/ixrac, ləğv; fiziki silmə yox («ləğv edildi» + səbəb). **Super Admin:** tam səlahiyyət — fiziki silmə, log fayllarına birbaşa giriş və logların fiziki silinməsi; gələcəkdə yeni səlahiyyətlər sərbəst əlavə edilə bilər. **Qərar (01.11.2026):** Super Admin lazım olduqda log-u gizlədə bilsin, ümumi log-u silə bilsin (arxivə köçürmə təklifi rədd edildi). |
| F3 | ✅ | Rəhbər (yalnız baxış) rolu — bəli, hələlik. Sonra yeni rollar olacaq. |
| F4 | ✅ | Rollar: 1C Operator, Excel Operator, Audit, Admin, Rəhbər, Üst Rəhbər, Super Admin. İstifadəçi sayı limitsiz; lazım olan profilləri Admin qeydiyyatdan keçirir və rol verir. Giriş: **hesab adı + parol**. |
| F5 | ✅ | Audit Departamenti istifadə edəcək — bəli; ayrıca rol (baxış + ixrac) — bəli. |

## G. Rəhbərliyin canlı izləmə və hesabat ehtiyacları

| № | Status | Cavab |
|---|---|---|
| G1 | ✅ | İlk ekran: bugünkü giriş/çıxış sayı, ümumi tonnaj, ərazidəki maşınlar, son qeydlər, şirkət/layihə üzrə bugünkü bölgü; **əlavə:** son 7 günün qrafiki, ən çox daxil olan material, ən çox material gedən layihə, ən aktiv şirkət, ən aktiv layihə. |
| G2 | ✅ | Razı: gün/həftə/ay icmalı; kontragent; layihə; mal üzrə tonnaj; operator; təkrarlanan qaimələr; uyğunsuzluqlar. |
| G3 | ✅ | Excel ixracı mövcud şablon formatında — hələlik bəli. |
| G4 | ✅ | Gündəlik icmal e-poçt + Telegram; alıcıları Admin təyin edir. |

## H. Məlumat həcmi, təhlükəsizlik, ehtiyat nüsxə və bərpa

| № | Status | Cavab |
|---|---|---|
| H1 | ✅ | Artım gözlənilir — bəli. |
| H2 | ✅ | Saxlama müddətsiz. Silinmə qadağandır; yalnız Super Admin silə bilər. Super Admin-in sildiyi məlumat heç bir yerdə saxlanılmamalıdır. **Qərar (01.11.2026):** Super Admin-in gördüyü işlər log-a düşməsin, sildiyi məlumatlar log-a düşməsin, məlumat bazasından da silinsin. Dizayn: nüsxə fayllarını da Super Admin silə bilir; platforma bərpa nöqtələri (PITR, 7/28 gün) texniki olaraq qalır. |
| H3 | ✅ | Hələlik panelin öz serverində; gələcəkdə şirkət serverinə keçid. Ehtiyat nüsxəni lazım olanda ixrac etmək mümkün olsun; ixracı yalnız Admin edir. |
| H4 | ✅ | İki faktorlu təsdiq — hələlik yox, gələcəkdə ola bilər. |
| H5 | ✅ | Oflayn rejim lazımdır — yalnız operatorlar üçün; operator işini axsatmadan davam etdirsin. |

## I. İnterfeys, cihazlar və istismar xərcləri

| № | Status | Cavab |
|---|---|---|
| I1 | ✅ | Operatorlar: PC. Rəhbərlik: telefon, planşet, PC, Android TV, Android/iOS telefon, macOS. |
| I2 | ✅ | 3 dil: Azərbaycan, rus, ingilis. |
| I3 | ✅ | Tünd rejim / böyük şrift — xeyr. |
| I4 | ✅ | İnterfeys variantları — sonra. |
| I5 | ✅ | Büdcə həddi məlum deyil. Məcburi tələblər: server 7/24 açıq, verilənlər bazası, ehtiyat nüsxələrin saxlanması, gündəlik icmal üçün e-poçt/Telegram xidmətləri (01.11.2026). |

Əlavə qeydlər: «Hələki yoxdur.»

---

## Açıq qalan suallar

Anketdən açıq sual qalmayıb; C1 cədvəli də təsdiqlənib (01.11.2026).

## Plan qərarları (bölmə 14) — vəziyyət

- ✅ 14.5 (F2) və 14.6 (H2) — 01.11.2026 qərar verildi (yuxarıda). Plan v1.1-ə işlənib (`anket/plan_v1.1.docx`).
- ✅ 01.11.2026 (forma ilə): 14.1 C1 cədvəli — razı · 14.2 operator növ bölgüsü — razı · 14.3 Rəhbər/Üst Rəhbər — **fərq yoxdur, hələlik eyni** · 14.4 Admin birbaşa düzəliş, jurnalla — razı · 14.7 oflayn: yalnız yeni qeyd + qəbz çapı — razı · 14.8 1C: Mərhələ 1-də paralel, sonra panel əsas — razı · 14.9 tərəzi qeydində bir mal — razı.
- ⏳ 14.10 xərc səviyyəsi — **rəhbərliklə sonra qərar**; dərcdən əvvəl lazımdır.
- Plan v1.2 (`anket/plan_v1.2.docx`) təsdiqlənmiş struktur sayılır. Növbəti: Mərhələ 0 — 3 interfeys variantı.

## Plan mərhələsində dəqiqləşdiriləcək nüanslar (cavablardan irəli gələn)

- ~~Super Admin-in logları silməsi (F2)~~ — qərar verildi: silmə və gizlətmə saxlanılır, Super Admin-in hərəkətləri jurnala yazılmır.
- ~~«Silinən məlumat heç yerdə qalmasın» (H2)~~ — qərar verildi: bazadan tam silinmə + nüsxə fayllarının silinməsi; PITR pəncərəsi qalır.
- **Oflayn rejim** (H5): hansı qeyd növləri, nə qədər müddət, sinxronizasiya zamanı konflikt qaydası (məs. eyni qaimə nömrəsi).
- **1C avtomatik əlaqə** (E1-c): 1C yerli şəbəkədədir; buludda olan panelə birbaşa çıxışı yoxdur — ya 1C tərəfdə HTTP servis + şəbəkə açılışı (İT + 1C proqramçısı), ya da post kompüterində kiçik sinxron agenti. Əvvəlcə (b) fayl idxalı.
- **Android TV** üçün rəhbərlik paneli — brauzer əsaslı «TV rejimi» ekranı (böyük rəqəmlər, avtomatik yenilənmə).
- **3 dil** — interfeys mətnləri; məlumatın özü (mal adları və s.) tərcümə olunmur.
