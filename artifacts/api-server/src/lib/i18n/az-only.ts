/**
 * Wording of the server that stays Azerbaijani in every language, and why:
 *   excel    — wording of an Excel export;
 *   print    — captions on the official two-copy weighbridge form;
 *   bot      — wording of a bot message, or of an answer to the service that delivers them;
 *   journal  — text stored in the journal or in a record's history;
 *   parser   — a word a parser looks for in a source file;
 *   source   — text kept as the source gives it or as it is stored;
 *   fragment — a part of a text that is translated as a whole;
 *   internal — never reaches a response in these words;
 *
 * The coverage test reads this list: an Azerbaijani text of the server is
 * either in the Russian catalogue or here.
 */
export type AzOnlyReason = "excel" | "print" | "bot" | "journal" | "parser" | "source" | "fragment" | "internal";

export const AZ_ONLY: Record<string, AzOnlyReason> = {
  // lib/record-pdf.ts — official printed copies have the same captions in both interfaces.
  "Tərəzi şöbəsi · Qeyd № {0}": "print",
  "Əməliyyat": "print",
  "Maşın nömrəsi": "print",
  "Ləğv vaxtı": "print",
  "Ləğv edən": "print",
  "Ləğv səbəbi": "print",
  "Miqdardan çəki": "print",
  "Sənəd üzrə kq": "print",
  "Operatorun imzası": "print",
  "Sürücünün imzası": "print",
  "Bakı vaxtı   ·   Nüsxə {0}/2": "print",
  // lib/imports/post-register.ts — literal operation types read from the workbook.
  "tərəzi çəki": "parser",
  "tərəzi qəbzi": "parser",
  "qaimə": "parser",
  "təhvil-təslim aktı": "parser",
  "malların təhvil-qəbul aktı": "parser",
  "gömrük bəyannaməsi": "parser",
  "mal-materialların buraxılış aktı": "parser",
  "giriş deklarasiyası": "parser",
  // lib/imports/parse.ts — original type retained in the record's note.
  "Növ: ": "source",
  // ---- routes/users.ts — a line of the journal
  "bot nömrəsi dəyişdirildi": "journal",
  // ---- lib/staff-update.ts — the names of the people whose accounts it creates, stored as given
  "Bəhmən": "source", "Əliyev": "source", "Hüseynqulu": "source", "Məmmədov": "source", "Rəsul": "source", "Niftəli": "source",
  "Kərimov": "source", "Əlifov": "source", "Məlikov": "source",
  // ---- lib/account-roster.ts — display names of the accounts it creates, stored as given
  "Tərəzi operatoru 1": "source",
  "Tərəzi operatoru 2": "source",
  "Tərəzi operatoru 3": "source",
  "Rəhbər 1": "source",
  "Rəhbər 2": "source",

  // ---- lib/central.ts — the department's people and area as stored; bot refusals
  "Mərkəzi Anbar": "source", "Ağahüseyn Hüseynov": "source", "Şakir Quliyev": "source", "Bəhmən Əliyev": "source", "Hüseynqulu Cavadov": "source", "Malik Kərimov": "source", "Rasim Əlifov": "source",
  "Rəsul Niftəli": "source", "Telman Məlikov": "source", "Zaur Məmmədov": "source", "Mirzəyev Tural": "internal",
  "Mərkəzi Anbar üzrə təsdiqləyici şəxslərin qeydiyyatı tapılmadı. Müraciət göndərilmədi, Admin ilə əlaqə saxlayın.": "bot",
  "Siz müraciət yarada bilməzsiniz. Alt işçilərinizin göndərdiyi müraciətləri təsdiq edə və ya ləğv edə bilərsiniz.": "bot",
  "«{0}» adlı Anbardar üçün qeydiyyatdan keçmiş WhatsApp nömrəsi tapılmadı. Siyahıdan seçin.": "bot",
  "Malı təhvil verən Anbardarı siyahıdan seçin.": "bot",

  // ---- lib/bot-intake.ts
  "Yanlış bildiriş": "bot",
  // ---- lib/bot-pdf-link.ts
  "PDF sənədi tapılmadı. Keçidin vaxtı bitib və ya müraciət ləğv edilib.": "bot",

  // ---- lib/bot-form-token.ts
  "Server sazlanmayıb": "internal",

  // ---- lib/cargo-links.ts
  "Anbara gələn yük": "excel",
  "Anbardan gedən yük": "excel",
  "Gözləmədə olan müraciət": "excel",
  "Təsdiqdə olan müraciət": "excel",
  "Ləğv edilmiş müraciət": "excel",
  "Paneldə açılan yük": "excel",
  "İstiqamət seçilməyib": "excel",
  " (yeni açıldı)": "journal",

  // ---- lib/geo.ts
  "ə": "parser",
  "Ə": "parser",
  "Bakı": "parser",

  // ---- lib/hauling/contractor-parser.ts
  "ı": "parser",
  "xl/workbook.xml yoxdur — bu Excel iş kitabı deyil": "internal",
  "Vərəq {0}": "source",
  "Faylda vərəq tapılmadı": "internal",
  "Fayl tam oxuna bilmədi: {0} vərəqdən {1} oxundu": "internal",

  // ---- lib/hauling/mapping.ts
  "cavab JSON siyahısı deyil": "source",
  "cavab səhifə obyekti deyil": "source",
  "cavabda «rows» siyahısı yoxdur": "source",
  "açıq": "parser",
  "açiq": "parser",
  "bağlı": "parser",
  "bağli": "parser",
  "sətir obyekt deyil": "source",
  "«id» yoxdur": "source",
  "«totals» siyahı deyil": "source",
  "«totals» sətrində miqdar yoxdur": "source",
  "«startedAt» yoxdur": "source",
  "«unloadedAt» yoxdur": "source",
  "«quantity» yoxdur": "source",

  // ---- lib/imports/adopt.ts
  "buraxılış": "parser",
  "giriş dek": "parser",
  "gömrük": "parser",
  "bəyannam": "parser",
  "tərəzi": "parser",

  // ---- lib/imports/parse.ts
  "Qeydiyyatı aparan: ": "source",
  "çıx": "parser",
  "çix": "parser",

  // ---- lib/imports/process.ts
  "İdxal #{0} ({1})": "journal",

  // ---- lib/imports/sessions.ts
  "İdxal kilidi itirildi": "internal",
  "Sütun {0}": "source",

  // ---- lib/meta.ts
  "Göndərən": "excel",
  "Qəbul edən": "excel",

  // ---- lib/offline.ts
  "təkrar çap edildi": "journal",
  "çap edildi": "journal",

  // ---- lib/profiles.ts
  "ad və soyad": "journal",
  "vəzifə": "journal",
  "əlaqə nömrəsi": "journal",

  // ---- lib/reports/scale.ts
  "tərəzi çəkisindən": "fragment",
  "sənəd üzrə çəkidən": "fragment",
  "tarixi Excel çəkisindən": "fragment",
  "Bölgü: {0} üzrə": "excel",
  "Uyğunsuzluq: {0}": "excel",
  "Qeyd növü: {0}": "excel",
  "İstiqamət: {0}": "excel",
  "Şirkət: {0}": "excel",
  "Layihə: {0}": "excel",
  "NV nömrəsi: {0}": "excel",

  // ---- routes/catalogs.ts
  "{0} tapılmadı": "fragment",

  // ---- routes/hauling-contractors.ts
  "bütün dövr": "excel",
  "Podratçı hesabatları — sətirlər": "excel",
  "Podratçı hesabatları — xülasə": "excel",

  // ---- routes/hauling.ts
  "Çeklər": "excel",

  // ---- routes/imports.ts
  "Tarixi daşınma faylı yükləndi": "journal",
  "İdxal faylı yükləndi": "journal",

  // ---- routes/offline.ts
  "Göndərilən məlumat düzgün deyil: ": "fragment",

  // ---- routes/records.ts
  "Forma məlumatları düzgün deyil: ": "fragment",

  // ---- routes/users.ts
  " — cihaz təsdiqi açıqdır": "journal",
  "aktivləşdirildi": "journal",
  "cihaz təsdiqi açıldı": "journal",
  "cihaz təsdiqi bağlandı": "journal",
  "şifrə sıfırlandı": "journal",
  "dəyişiklik yoxdur": "journal",
  "profil şəkli": "journal",
  "profil şəkli silindi": "journal",

  // ---- lib/cargo-import.ts — import file headings and template wording
  "Yüklər": "excel",
  "yük №": "parser",
  "yük no": "parser",
  "yük nömrəsi": "parser",
  "istiqamət": "parser",
  "açılma tarixi": "parser",
  "tarix və saat": "parser",
  "göndərən": "parser",
  "şirkət": "parser",
  "bağlı qeyd №": "parser",
  "bağlı qeydlər": "parser",
  "bağlı qeyd nömrələri": "parser",
  "Yük №": "parser",
  "Açılma tarixi": "parser",
  "Vəzifə": "parser",
  "Əlaqə nömrəsi": "parser",
  "Bağlı qeyd №": "parser",
  "gələn": "parser",
  "anbara gələn": "parser",
  "giriş": "parser",
  "gedən": "parser",
  "çıxan": "parser",
  "anbardan gedən": "parser",
  "çıxış": "parser",
  "Əli Əliyev": "excel",
  "Nümunə MMC": "excel",
  "Mütləq sütunlar: «İstiqamət» və «Açılma tarixi». Qalanları boş qala bilər.": "excel",
  "«İstiqamət»: «{0}» və ya «{1}».": "excel",
  "«Açılma tarixi»: gün.ay.il saat:dəqiqə (məsələn 16.03.2026 09:00) və ya Excel tarixi; gələcək tarix qəbul edilmir.": "excel",
  "«Yük №»: boş buraxın — nömrə sistemdə avtomatik verilir. Mövcud nömrə yazılsa sətir təkrar sayılır və keçilir.": "excel",
  "«Göndərən» yazılıbsa ad və soyad olmalıdır; «Əlaqə nömrəsi» +994… formasında olmalıdır.": "excel",
  "«Bağlı qeyd №»: Tərəzi qeydlərinin nömrələri (vergüllə). Qeyd mövcud olmalı və başqa yükə bağlı olmamalıdır.": "excel",
  "Eyni istiqamət, tarix və göndərənlə yük artıq varsa sətir təkrar sayılır — faylı ikinci dəfə yükləmək yük əlavə etmir.": "excel",
  "Bir faylda ən çoxu {0} sətir.": "excel",
};
