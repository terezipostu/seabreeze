# Videodakı məlumatların dövrü və mənbəyi

Çəkiliş tarixi: **02.11.2026**. Video altyazısızdır (rəhbərliyin istəyi ilə); altyazı mətni ayrıca SRT faylındadır. Bütün ekranlar panelin həmin gün işləyən production build-indən (lokal, yalnız-oxu rejimində) çəkilib. Videoda göstərilən hər rəqəm ekrandan oxunub; heç bir rəqəm uydurulmayıb, heç bir canlı qeyd dəyişdirilməyib.

## Şöbələr üzrə

| Şöbə | Göstərilən məlumat | Dövr | Mənbə |
|---|---|---|---|
| **Tərəzi** | Qeydlər siyahısı (7 948 qeyd), tərəzi çəkisi filtri (1 665), qeyd №88055 (74BB161, BAKU STEEL COMPANY, armatur, brutto 38 941 / tara 14 361 / netto 24 580 kq, qaimə №153 284), qəbz, maşın kartı 74BB161 (88 səfər) | Oktyabr 2026 (siyahılar); arxiv bütövlükdə Yanvar–Oktyabr 2026 | Köhnə arxivin Excel/1C idxalı — 88 134 sətir, status `archive_import`. Yoxlama kartları (33 363 tam; 47 439 məcburi sahə boş; 14 249 təkrar sənəd №; 1 224 növ boş; 406 netto fərqi; 308 yanlış dəyər) idxal sessiyasının öz hesabatıdır. |
| **Daşınma** | Xülasə (bütün dövr): 92 872 sətir, 120 536 reys, 2 438 038 m³, 626 maşın, 6 fayl; AYPARA 55 416 reys; Elelta 99 392 reys (2025). LuxOil, Oktyabr 2026: 9 065 reys, 182 047 m³, 138 maşın, hamısı AYPARA. 60AC622, 28.10.2026: 19 reys / 475 m³ (Prime Residence → 1-ci ada) və 1 reys / 25 m³ (Prime Residence 2 → Aypara) | **Hər podratçı faylı öz dövrünü əhatə edir** (2025–2026); xülasədə dövrlər qarışdırılmır | Podratçıların göndərdiyi 6 Excel hesabatı (sistemə «Podratçı hesabatı idxalı» ilə yüklənib). |
| **Nəqliyyat** | Texnika parkı, sifarişlər, iş saatları, hesabatlar | — | **Nümunə məlumat (demo).** Real deyil; modulun iş prinsipini göstərmək üçündür. Videoda hər belə ekranda «NÜMUNƏ MƏLUMAT (DEMO)» nişanı var. |

## Yekun kartdakı göstəricilər («Təqdimat üçün hesablanmış göstərici»)

Bu dörd rəqəm panelin müxtəlif ekranlarından oxunmuş cəmlərdir, ayrıca hesabat deyil:

| Göstərici | Dəyər | Haradan oxunub |
|---|---|---|
| Tərəzi qeydi | 88 134 | Qeydlər → arxiv idxalı sessiyası (ümumi sətir) |
| Maşın kartı | 10 580 | Maşınlar və sürücülər soraqçası |
| Daşınma reysi | 120 536 | Podratçı hesabatları → Xülasə (bütün dövr) |
| Daşınan həcm | 2 438 038 m³ | Podratçı hesabatları → Xülasə (bütün dövr) |

## Videoda açıq deyilən məhdudiyyətlər

- Tərəzi panelində «bu gün» göstəriciləri sıfırdır — arxiv 30.10.2026-ya qədərdir, canlı iş başlayanda dolacaq.
- Çəki məlumatı tərəzi cihazından avtomatik gəlmir; hər qeyddə çəkinin mənbəyi yazılır (nümunədə «1C»).
- Nəqliyyat modulunun Tərəzi və Daşınma qeydləri ilə avtomatik əlaqəsi yoxdur.
- Daşınma məlumatı podratçıların göndərdiyi Excel hesabatlarından gəlir.

## Səs

- Diktor: süni səs (ElevenLabs v3, türk kişi səsi «Atakan»; Azərbaycan dili üçün xüsusi səs mövcud deyil). Tələffüz redaktor tərəfindən yoxlanılmalıdır — şübhəli yerləri `scenes.mjs`-də dəyişib yalnız həmin cümləni yenidən səsləndirmək olar.
- Musiqi: süni yaradılmış instrumental fon, danışıq altında avtomatik aşağı salınır.
