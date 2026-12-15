# Tərəzi qeydiyyatı və Mərkəzi Anbar

## Adi “Yadda saxla” düyməsi

Chromium-da düyməyə klikdən serverin təsdiqlədiyi qeyd kartının görünməsinə qədər median vaxtı ölçdük. Müqayisə üçün eyni paneldə əvvəlki `bbe2164` serverini və yeni serveri işlətdik. Lokal PostgreSQL 17-də hər baza cavabına 60 ms süni gecikmə əlavə etdik. Panelin statik faylları sessiya yoxlamasından ayrıca verildi. Tərəzi oxunuşlarını sınaq indikatoru göndərdi. Hər iki versiyanın nəticələri bu dəfə yenidən ölçüldü.

| Ssenari | Hər versiyada sınaq sayı | Əvvəl | Sonra |
| --- | ---: | ---: | ---: |
| Tərəzi operatoru, yeni maşın, anbarsız | 4 | 232 ms | 174 ms |
| Tərəzi operatoru, yeni maşın, Mərkəzi Anbar | 3 | 415 ms | 172 ms |
| Excel operatoru, qaimə | 5 | 346 ms | 164 ms |
| Sistem Admini, anbara bağlı qaimə | 5 | 343 ms | 167 ms |

Nümunə sayı kiçikdir. İlk anbarsız sınaqda yeni kataloq məlumatları da daxil edildi və kart əvvəlki versiyada 243 ms, yeni versiyada 267 ms çəkdi. Bütün cəhdlərdə eyni sürət gözlənilmir. İş yerində şəbəkə və baza yükü nəticəyə təsir edəcək.

## Paralel qeydiyyat

Hər sınaqda 15 qrupun hər birində 6 sorğu paralel göndərildi. Tərəzi operatoru 30 qəbz, Excel operatoru və Sistem Admini hərəsi 30 qaimə yaratdı. Eyni kodda əlavə baza funksiyasını söndürüb və aktivləşdirib sınaq ardıcıllığını dəyişdik. Ölçməyə API-nin təsdiqi daxildir.

| Ardıcıllıq | Funksiya | 90 qeyd | Bir sorğunun medianı | 95-ci persentil |
| --- | --- | ---: | ---: | ---: |
| 1-ci sınaq | Söndürülüb | 16,005 s | 717 ms | 1 157 ms |
| 1-ci sınaq | Aktivdir | 2,771 s | 154 ms | 587 ms |
| 2-ci sınaq | Aktivdir | 2,375 s | 153 ms | 169 ms |
| 2-ci sınaq | Söndürülüb | 15,892 s | 713 ms | 1 163 ms |

Hər dörd halda bazada 90 fərqli qeyd, 90 fərqli ardıcıl yük nömrəsi, 90 əlaqə, 30 qəbz və 60 qaimə alındı. Tərəzi qəbzlərində brutto cəmi 660 000 kq, qaimələrdə miqdar cəmi 510 ton idi. Bunlar ayrılıqda yoxlanıldı. İstehsal bazası istifadə edilmədi.

## Dəyişikliklər və uyğunluq

- Əvvəl anbar nömrəsinin kilidi tutulanda server bazaya növbəti sorğunu göndərənədək digər operatorlar da gözləyirdi. Yeni `sb_registration.reserve_v1` funksiyası əməliyyat daxilində əvvəl qaiməni yoxlayır, sonra lazım olduqda növbəti yük nömrəsini ayırır. Kilidlər köhnə server, bot və digər yazma yolları ilə eynidir. `READ COMMITTED` və `VOLATILE` kiliddən sonrakı sorğunun son təsdiqlənmiş məlumatı görməsini təmin edir.
- Tanınan kataloq məlumatları ilə qaimə və yeni yük qeydiyyatında sessiya daxil olmaqla bazaya müraciət sayı 5-dən 2-yə endi. Bütün kataloq məlumatları yeni olan qaimədə 6-dan 3-ə düşdü. Mövcud yükə əl ilə qoşulma və əvvəlcədən nömrə ayrılmayan tərəzi əməliyyatlarında əvvəlki tranzaksiya qalır.
- Yeni dövlət nömrəsi ilə marka yazılanda maşın və səfər bir əməliyyatda saxlanır. Paralel qeyd zamanı əvvəlki maşın kartının markası, sahibi və digər məlumatları qorunur. Marka yazılmayanda əvvəlcə kataloq yoxlanılır.
- VS Code terminalında layihənin kökündən `node .\.cache\sb-panel.cjs update` yeni versiyanı ilk dəfə yığanda funksiyanı da qurmağa çalışır. Sonradan ayrıca quraşdırmaq üçün `node local/run.mjs registration` mövcuddur. Quraşdırma yeni özəl sxem yaradır, mövcud cədvəllərə və sətirlərə toxunmur. Funksiya onu çağıran rolun hüquqları ilə işləyir. İcazə çatışmırsa, funksiya dəyişdirilibsə və ya quraşdırılmayıbsa, sistem əvvəlki tranzaksiyadan istifadə edir. Sürətli yolu söndürmək üçün `SEABREEZE_REGISTRATION_GUARD=0` ilə serveri yenidən başladın.
- Paralel qaimə, köhnə və yeni yazma üsullarının birlikdə işləməsi, eyni maşın, səhv məhsul zamanı geri qaytarma, rol icazələri və təkrar çatdırılma sınaqları `cargo-registration.integration.test.ts` və `dashboard-snapshot.test.ts` fayllarındadır. Avtomatik sınaqlar yalnız ayrıca, silinə bilən test bazasında işlədilməlidir.
