# SeaBreeze lokal paneli

Layihənin əsas qovluğunda `pnpm local:start` işlədin. `pnpm local:built` da eyni rejimi açır. Terminalda `stop` yazıb Enter basanda server aktiv sorğuları tamamlayır. Kod üzərində işləyəndə avtomatik yenilənmə üçün `pnpm local:dev` saxlanılıb.

İlk açılışda API və panel ayrıca yığılır. Sonrakı açılışlarda mənbə fayllarının, ortaq kitabxanaların, konfiqurasiyanın və yığılmış faylların məzmunu yoxlanır. Yalnız dəyişmiş və ya natamam hissə yenidən yığılır. Versiya dəyişəndə serveri yenidən başladın.

Panelin ünvanı və giriş qaydaları dəyişmir. API serveri lokal mühitdə işləyir. Hazır panel yalnız öz yığılmış fayllarını göstərir. Brauzer versiya kodu olan statik faylları saxlayır. HTML hər açılışda yenidən alınır. API cavablarına serverin öz keş qaydaları tətbiq olunur. Lokal rejim yeni service worker quraşdırmır. Yayımlanan versiyanın oflayn rejimi, gözləyən əməliyyatlar və giriş məlumatları qorunur.

Lokal serveri yalnız etibarlı daxili şəbəkədə işlədin. Şəbəkə ünvanları fərqli ola biləcəyi üçün operator kompüterlərində bir dəfə giriş və cihaz təsdiqini yoxlayın.

## Mövcud PostgreSQL bazasının yenilənməsi

Layihənin əsas qovluğunda `pnpm local:indexes` əmrini bir dəfə işlədin. Əmr layihənin `.env` faylındakı verilənlər bazasına qoşulur. Cədvəllərin sahibi və ya indeks yaratmaq hüququ olan hesab lazımdır. Normal açılışda bu əmr işləmir.

- Tərəzidə qeydin hesablama vaxtı və identifikatoru üzrə indeks son qeydlərin seçilməsini və tarix filtrini sürətləndirir.
- Daşınmada gün, boşaltma vaxtı və identifikator üzrə sıralamada vaxtı olmayan reyslər öz gününün sonunda qalır.
- Mərkəzi Anbarda yaranma vaxtı və yük nömrəsi üzrə indeks dövrə düşən son yükləri seçir.
- Nəqliyyatda hazırkı siyahılar brauzerdə işlədiyinə görə bazada əlavə indeks yoxdur.

İndekslər PostgreSQL-də `CREATE INDEX CONCURRENTLY` ilə növbə ilə yaradılır. Yazılar və mövcud indekslər silinmir. Əmri təkrar işlədəndə hazır indekslər yoxlanır. Eyniadlı indeks yararsızdırsa və ya quruluşu fərqlidirsə, əmr həmin indeksi göstərərək dayanır. İndeks mərhələsində problem olsa belə, `pnpm local:start` ayrıca işləyir.

## Yoxlama

1. Girişdən sonra yalnız açıq şöbələrin kodu boş vaxtda hazırlanır. Bu zaman digər şöbələrin hesabat sorğuları göndərilmir.
2. Şöbələri sürətlə seçəndə son seçim açılır. Kod hazır olanadək cari ekran qalır. Girişdə loqo proqramla paralel yüklənir.
3. Eyni dövr və səhifənin icmal məlumatları iki saniyə saxlanır. Vaxt bitəndən sonra yenidən açılan icmal arxa planda yenilənir. Filtr, səhifə və hesab dəyişikliklərini ayrıca yoxlayın.
4. Sınaq bazasında hər cədvəldə 50 000 süni sətirlə `EXPLAIN (ANALYZE, BUFFERS)` işlədildi. İlk səhifənin 11 ölçməsinin medianı aşağıdadır. Ölçmə yalnız sətirləri seçən sorğuya aiddir. Tam hesabat, şəbəkə və ekranda göstərilmə müddəti daxil deyil.

| Sorğu | Əvvəl | İndeksdən sonra |
| --- | ---: | ---: |
| Tərəzi, son 10 qeyd | 19,247 ms | 0,019 ms |
| Daşınma, 50 reys | 0,579 ms | 0,024 ms |
| Mərkəzi Anbar, 50 yük | 5,873 ms | 0,020 ms |

Hər üç sorğuda qaytarılan identifikatorlar və sıralama eyni qaldı. Real vaxtlar bazanın həcminə, tarix aralığına və server yükünə görə dəyişəcək.
