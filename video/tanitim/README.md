# SeaBreeze paneli — tanıtım videosu (render mənbələri)

Bu qovluq rəhbərliyə təqdim edilən tanıtım videosunun **redaktə oluna bilən mənbələridir**.
Tətbiq kodundan tam ayrıdır; heç bir skript canlı qeydlərə toxunmur (yalnız oxuyur).

Hazır nəticələr (git-ə düşmür, `generated-artifacts/` qovluğu `.gitignore`-dadır):

| Fayl | Nə |
|---|---|
| `generated-artifacts/tanitim/seabreeze-tanitim.mp4` | yekun video, tam keyfiyyət (1920×1080, 60 fps, H.264 crf 14 + AAC 48 kHz stereo, faststart) |
| `generated-artifacts/tanitim/seabreeze-tanitim-web.mp4` | eyni film, paylaşım üçün yığcam kodlama (crf 20, < 100 MB) |
| `generated-artifacts/tanitim/seabreeze-tanitim.az.srt` | ayrıca altyazı faylı (videoya yandırılmır — `scenes.mjs`-də `FILM.subtitles: false`; `true` edib yenidən render etsəniz altyazı kadra düşür) |
| `generated-artifacts/tanitim/SCRIPT.md` | səhnə siyahısı (vaxtlar) + diktor mətni (altyazı variantı) |
| `generated-artifacts/tanitim/diktor-metni.txt` | diktora verilən mətn (rəqəmlər sözlə) |
| `generated-artifacts/tanitim/shots/` | panelin ekran görüntüləri (2880×1620 PNG) + hər ekranın element koordinatları (JSON) |
| `generated-artifacts/tanitim/vo/` | səs klipləri (hər cümlə ayrıca MP3) + mətn izi (JSON) |
| `generated-artifacts/tanitim/music/bed.mp3` | instrumental fon musiqisi |
| `generated-artifacts/tanitim/render/` | aralıq fayllar: şard videolar, səs miksi, filtr skripti |

Məlumat dövrləri və mənbələr: **[MENBELER.md](MENBELER.md)**.

## Fayllar

| Fayl | Rol |
|---|---|
| `scenes.mjs` | **Yeganə ssenari mənbəyi.** Hər səhnənin diktor mətni (`vo`), altyazısı (`sub`), başlığı, kamera hərəkətləri (`cam`), vurğular (`highlights`), kursor yolu (`cursor`), yazılan mətn (`typed`). Mətni dəyişmək = bu faylı dəyişmək. |
| `serve.mjs` | Panelin production build-ini lokal (127.0.0.1:4310) verir, `/api`-ni dev API-yə (8080) ötürür. Çəkiliş üçün «təmiz» ekran (dev bannersiz). |
| `capture.mjs` | Headless Chromium ilə ekranları çəkir: daxil olur, filtrləri qoyur, dialoqları açır; formu heç vaxt göndərmir. |
| `vo-manifest.mjs` | Səsləndiriləcək cümlələrin siyahısını çıxarır; mətni dəyişmiş kliplər `stale` işarələnir. |
| `timeline.mjs` | Səs kliplərinin real uzunluğuna görə zaman xəttini qurur → `timeline.json`, SRT, `SCRIPT.md`, `diktor-metni.txt`. |
| `comp/` | Kompozisiya (HTML/CSS/JS): `window.seek(t)` ilə istənilən saniyənin kadrını determinist çəkir. Kamera, vurğu, kursor, altyazı, kartlar burada. |
| `render.mjs` | Kadr-kadr render: Chromium → PNG → ffmpeg (libx264, CFR 60). Şardlara bölünə bilər. |
| `concat.mjs` | Şardları itkisiz birləşdirir, kadr sayını yoxlayır. |
| `mix.mjs` | Səs: kliplər öz vaxtlarında + musiqi (danışıq altında avtomatik səs-kəsmə / ducking) → AAC; videoya qoşur. |

## Yenidən render (addım-addım)

Tələblər: Node 24, `ffmpeg`/`ffprobe`, `/repl/tools/bin/chromium` (Replit mühitində hazırdır).

```bash
# 0) API dev workflow işləməlidir (port 8080) və panelin production build-i olmalıdır:
cd artifacts/seabreeze-panel && PORT=22399 BASE_PATH=/ pnpm run build && cd ../..

# 1) Lokal önizləmə (arxa planda saxlayın)
node video/tanitim/serve.mjs &

# 2) Ekranları çək (bütün 27 ekran ~2 dəq; ad verməklə tək ekranı da çəkmək olar)
FILM_USER=admin FILM_PASS='<şifrə>' node video/tanitim/capture.mjs
FILM_USER=admin FILM_PASS='<şifrə>' node video/tanitim/capture.mjs record-88055 receipt-88055

# 3) Səs klipləri — hansıların yenidən lazım olduğunu göstərir
node video/tanitim/vo-manifest.mjs
#    stale olan hər cümlə üçün generated-artifacts/tanitim/vo/<id>.mp3 yaradılmalıdır
#    (bu layihədə Replit Agent-in mətn→səs aləti ilə, səs: ElevenLabs v3, "Atakan" kişi səsi;
#     istənilən başqa TTS və ya real diktor yazısı da eyni ada qoyula bilər; yanına
#     {"hash": "<manifest-dəki hash>"} məzmunlu <id>.json yazın ki, stale sayılmasın)

# 4) Zaman xətti + SRT + ssenari
node video/tanitim/timeline.mjs

# 5) Render — 4 paralel şard (~15–20 dəq), sonra birləşdir
for i in 0 1 2 3; do node video/tanitim/render.mjs --shard $i/4 --out generated-artifacts/tanitim/render/part-$i.mp4 & done; wait
node video/tanitim/concat.mjs 4

# 6) Səs miksi və yekun fayl
node video/tanitim/mix.mjs --video generated-artifacts/tanitim/render/video.mp4 --out generated-artifacts/tanitim/seabreeze-tanitim.mp4

# 7) Paylaşım üçün yığcam variant (~8 dəq)
ffmpeg -y -i generated-artifacts/tanitim/render/video.mp4 -i generated-artifacts/tanitim/render/audio.m4a -map 0:v:0 -map 1:a:0 \
  -c:v libx264 -preset medium -crf 20 -maxrate 4M -bufsize 8M -profile:v high -level 4.2 -pix_fmt yuv420p -r 60 -g 120 -keyint_min 60 -sc_threshold 0 \
  -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -c:a copy -movflags +faststart generated-artifacts/tanitim/seabreeze-tanitim-web.mp4

# Yoxlama
ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,pix_fmt,sample_rate,channels:format=duration,bit_rate -of default=nw=1 generated-artifacts/tanitim/seabreeze-tanitim.mp4
```

Tək kadrı yoxlamaq (PNG, hər saniyədən bir kadr):

```bash
node video/tanitim/render.mjs --from 240 --to 250 --png /tmp/frames
```

## Tez-tez lazım olan dəyişikliklər

- **Cümləni dəyişmək:** `scenes.mjs`-də `vo`/`sub`-u düzəldin → 3-cü addımda yalnız həmin klip yenidən səsləndirilir → 4, 5, 6.
- **Yalnız altyazını dəyişmək (səs eyni qalsın):** `sub`-u dəyişin → 4 (SRT dərhal yenilənir). Video altyazısız olduğu üçün yenidən render lazım deyil.
- **Başqa ekran göstərmək:** `capture.mjs`-ə yeni `shot(...)` əlavə edin, `scenes.mjs`-də `shot: "<ad>"` ilə istifadə edin. Kamera və vurğular `data-testid` adları ilə yazılır (`shots/<ad>.json`-da hamısının koordinatı var).
- **Musiqini dəyişmək:** `generated-artifacts/tanitim/music/bed.mp3`-i əvəz edin → 6.
- **Keyfiyyət/bitreyt:** `render.mjs`-də `-crf 14 -maxrate 25M`. Sabit yüksək bitreyt tələb olunarsa `-crf` əvəzinə `-b:v 18M -minrate 16M -maxrate 25M -bufsize 50M -x264-params nal-hrd=cbr` istifadə edin (fayl ~1 GB olacaq).

## Texniki qeydlər

- Ekranlar 1440×810 CSS px, 2× sıxlıqla (2880×1620) çəkilir; kompozisiya kadrı 1920×1080-dir, yaxınlaşma zamanı itki olmasın deyə.
- Hərəkətlərin hamısı (kamera, kursor, vurğu, yazı) kompozisiyada sintez edilir — buna görə video həqiqi 60 fps-dir, ekran yazısı deyil.
- Altyazı (SRT) vaxtları hər cümlənin öz klipinin uzunluğundan götürülür; videoya yandırılmır.
- Səs: danışıq ≈ −16 LUFS, musiqi fasilələrdə ≈ −27 LUFS, danışıq altında avtomatik ~7 dB də aşağı salınır; limiter −1 dBTP.
