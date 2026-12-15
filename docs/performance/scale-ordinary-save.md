# Tərəzi · Adi “Yadda saxla” düyməsi

Operatorun düyməyə kliklədiyi andan təsdiqlənmiş qeyd kartının görünməsinə qədər vaxt Chromium-da ölçüldü. Eyni sınaq ssenarilərində əvvəlki `e3fec6a` versiyası ilə yeni kod müqayisə edildi. Lokal PostgreSQL 17 bazasında hər sorğunun cavabına 60 ms süni gecikmə əlavə edildi. Tərəzi oxunuşlarını sınaq indikatoru göndərdi. Nəticələr median vaxtlardır. Real iş yerində vaxt şəbəkə, baza yükü və kompüterdən asılıdır.

| Ssenari | Təkrar sayı | Əvvəl | Sonra |
| --- | ---: | ---: | ---: |
| Tərəzi operatoru, anbarsız | 4 | 496 ms | 234 ms |
| Tərəzi operatoru, Mərkəzi Anbar | 3 | 724 ms | 426 ms |
| Excel operatoru, qaimə | 5 | 598 ms | 412 ms |
| Sistem Admini, anbara bağlı qaimə | 5 | 670 ms | 356 ms |

## Serverdə qeydiyyat

Bu cədvəl ayrıca API sınağının nəticələrini göstərir. Hər ssenari beş dəfə təkrarlandı. Sorğu sayına sessiyanın yoxlanması və tranzaksiyanın başlanıb tamamlanması da daxildir.

| Ssenari | Baza sorğuları | Əvvəl | Sonra |
| --- | ---: | ---: | ---: |
| Tərəzi, ayrılmış qəbz nömrəsi | 4 → 2 | 256 ms | 143 ms |
| Tərəzi, yeni anbar yükü | 8 → 5 | 505 ms | 325 ms |
| Qaimə | 7 → 5 | 437 ms | 319 ms |
| Qaimə, yeni anbar yükü | 9 → 5 | 560 ms | 322 ms |
| Yeni avtomobil, sürücü, layihə, iki şirkət və materialla qaimə | 19 → 6 | 948 ms | 383 ms |

## Yoxlama və yeniləmə

- `X-SB-Record-Detail: 1` başlığı ilə göndərilən yeni qeyd üçün server saxlanılan sətrlərdən istifadəçinin görə bildiyi kartı qaytarır. Panel ilk keçiddə həmin cavabı istifadə edir. Təkrar çatdırılma, köhnə server və sonrakı açılışlar üçün adi oxuma yolu qalır. Digər istifadəçilərin dəyişiklikləri yenə canlı yeniləmə yarada bilər.
- Eyni qaimə nömrəsinə görə sorğular kilid altında ardıcıllıqla işlənir. PostgreSQL-in READ COMMITTED rejimində ikinci yoxlama kiliddən sonrakı sorğuda aparılır. Təkrarda qeyd, anbar yükü və jurnal əməliyyatları birlikdə geri qaytarılır.
- Operator tərəzi ilə işləyəndə qəbz və oxunuşlar serverə göndərilməzdən əvvəl brauzerdə saxlanılır. Server cavab verməyəndə qeyd gözləmə siyahısında qalır. Kartın tarixçəsi lokal növbəyə yazılmır.
- VS Code terminalında `node .\.cache\sb-panel.cjs update` yeni versiyanı ilk dəfə yığanda `records_doc_lower_id_idx` indeksini yoxlayır. İndeks mövcud qeydləri dəyişmir. 100 min sınaq qaiməsində mövcud olmayan nömrəni axtaran SQL sorğusunun median icra vaxtı 24,917 ms-dən 0,011 ms-ə düşdü. Bu ölçüyə şəbəkə vaxtı daxil deyil. İndeks qurulmasa da qeydiyyat işləyir.
- Avtomatik sınaqlar üçün `artifacts/api-server/src/routes/dashboard-snapshot.test.ts`, `artifacts/api-server/src/lib/cargo-registration.integration.test.ts` və `artifacts/seabreeze-panel/src/lib/offline/sync.test.ts` fayllarına baxın. Sınaqlar üçün boş, ayrıca test bazasından istifadə edin.
