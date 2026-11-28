# -*- coding: utf-8 -*-
from docx_helpers import *
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ROW_HEIGHT_RULE
from docx.enum.text import WD_ALIGN_PARAGRAPH

OUT = "SeaBreeze_Terezi_postu_plan_v1.2.docx"

def grid(doc, headers, rows, widths_cm, size=8.5, header_fill="DCE8F7", first_col_bold=True, zebra=True):
    t = doc.add_table(rows=1, cols=len(headers))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    widths = [Cm(w) for w in widths_cm]
    for i, h in enumerate(headers):
        c = t.rows[0].cells[i]; c.width = widths[i]
        set_cell_fill(c, header_fill); set_cell_borders(c); set_cell_margins(c, 40, 40, 60, 60)
        p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        add_run(p, h, bold=True, size=size, color=NAVY)
    for ri, row in enumerate(rows):
        r = t.add_row()
        for i, val in enumerate(row):
            c = r.cells[i]; c.width = widths[i]
            set_cell_borders(c); set_cell_margins(c, 40, 40, 60, 60)
            if zebra and ri % 2 == 1:
                set_cell_fill(c, "F7F9FC")
            p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
            if i > 0 and len(str(val)) <= 2:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            add_run(p, str(val), bold=(i == 0 and first_col_bold), size=size, color=NAVY)
    doc.add_paragraph().paragraph_format.space_after = Pt(4)
    return t

def h2(doc, text):
    para(doc, text, bold=True, size=11.5, color=BLUE, space_before=6, space_after=3)

def body(doc, text, **kw):
    return para(doc, text, size=9.5, color=NAVY, space_after=kw.get("space_after", 4), italic=kw.get("italic", False))

def note(doc, text):
    return para(doc, text, size=8.5, color=GREY, italic=True, space_after=4)

doc = Document()
sec = doc.sections[0]
sec.page_width = Cm(21.0); sec.page_height = Cm(29.7)
sec.left_margin = sec.right_margin = Cm(1.8)
sec.top_margin = Cm(1.8); sec.bottom_margin = Cm(1.6)
style = doc.styles["Normal"]; style.font.name = "Calibri"; style.font.size = Pt(10)
style.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

hp = sec.header.paragraphs[0]; hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
add_run(hp, "SeaBreeze Construction  ·  Tərəzi postu idarəetmə paneli  ·  Yekun struktur və plan v1.2 (təsdiqlənmiş)", size=8, color=GREY)
fp = sec.footer.paragraphs[0]; fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
add_run(fp, "Məxfi — şirkətdaxili istifadə üçün   |   Səhifə ", size=8, color=GREY); add_page_number(fp)

p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(6)
p.add_run().add_picture(LOGO, width=Cm(7.2))
para(doc, "TƏRƏZİ POSTU İDARƏETMƏ PANELİ", bold=True, size=20, color=NAVY, space_after=0)
para(doc, "Yekun struktur və mərhələli hazırlama planı", size=13, color=BLUE, space_after=2)
para(doc, "Versiya 1.2  ·  01.11.2026  ·  Bölmə 14-ün bütün qərarları verilib — struktur təsdiqlənmişdir", size=9, color=GREY, space_after=8)

# ---------------- 1. Xülasə ----------------
heading_bar(doc, "1", "Sistem bir cümlə ilə və əsas qərarlar")
body(doc, "Tərəzi postundan keçən hər maşın üçün bir elektron qeyd: növü, istiqaməti, vaxtı, maşını, sənədi, malı və çəkisi — mənbəyi ilə birlikdə. Operatorlar daxil edir, Admin nəzarət edir, rəhbərlik və Audit istənilən cihazdan canlı görür.")
for lead, t in [
    ("7 rol: ", "1C Operator, Excel Operator, Audit, Admin, Rəhbər, Üst Rəhbər, Super Admin. Giriş hesab adı + parol; istifadəçiləri Admin yaradır."),
    ("Hər reys ayrıca qeyd; ", "çıxış məcburidir; «hazırda ərazidə olan maşınlar» canlı siyahı kimi görünür."),
    ("Çəki: ", "Netto = Brutto − Tara avtomatik; tərəzi çəkisi əsasdır; hər qeyddə çəki mənbəyi (Tərəzi / Sənəd / 1C) işarələnir; fərq xəbərdarlığı yoxdur."),
    ("Düzəliş: ", "operator düzəliş sorğusu göndərir, Admin təsdiqləyir, sistem tətbiq edir; fiziki silmə yoxdur — yalnız Super Admin silir, onun hərəkətləri jurnala yazılmır (H2 / F2 qərarı)."),
    ("Köhnə məlumat: ", "88 134 sətir olduğu kimi, «arxiv (idxal)» işarəsi ilə köçürülür; yazılış variantları birləşdirilmir; dublikat meyarı qaimə nömrəsidir."),
    ("1C və tərəzi: ", "1C:Enterprise 8.3, «CAS 1.4» konfiqurasiyası, yerli serverdə. Əvvəlcə fayl ixracı → idxal; tərəzi indikatoru CAS CI-200A, RS-232C / COM1 — çəki klikləməklə oxunacaq (3-cü mərhələ)."),
    ("Cihazlar və dil: ", "operatorlar PC-dən; rəhbərlik telefon / planşet / PC / Android TV-dən; interfeys 3 dildə (AZ / RU / EN)."),
    ("Davamlılıq: ", "7/24 server, idarə olunan PostgreSQL (avtomatik bərpa nöqtələri), ayrıca saxlanan gündəlik ehtiyat nüsxə, fəaliyyət jurnalı (Super Admin istisna olmaqla bütün rollar üçün), oflayn rejim yalnız operatorlar üçün."),
]:
    bullet(doc, t, lead)

# ---------------- 2. Ssenarilər ----------------
heading_bar(doc, "2", "Giriş-çıxış ssenariləri və sistemin davranışı")
body(doc, "Anketdə (A2) təsvir olunan üç vəziyyət sistemdə belə qarşılanır:")
grid(doc,
     ["Ssenari", "Girişdə", "Çıxışda", "Qeyd növü", "Çəki mənbəyi", "Sənəd"],
     [
      ["1. Tərəzi", "Maşın tərəziyə qalxır → Brutto (giriş vaxtı)", "Boş qayıdır → Tara; Netto avtomatik; çıxış vaxtı", "Tərəzi çəkisi", "Tərəzi", "Tərəzi qəbzi paneldən 2 nüsxə çap, imza, arxiv"],
      ["2. Sənədlə giriş", "Tərəziyə qalxmır; sürücü sənəd verir → qeyd (sənəd üzrə çəki / miqdar)", "Sənəd verilmir → yalnız çıxış vaxtı bağlanır", "Qaimə / Akt / Gömrük bəy. / Giriş dekl.", "Sənəd", "Sənəd № unikal (qaimə)"],
      ["3. Sənədlə çıxış", "Tərəzi yox, sənəd yox → yalnız giriş qeydi (maşın, sürücü, şirkət)", "Sənəd verilir → qeyd tamamlanır (mal, miqdar)", "Buraxılış (çıxış) aktı", "Sənəd / Yoxdur", "Akt №"],
      ["Texnika", "Texnikanın giriş/çıxışı (pompa, buldozer, su maşını)", "Çıxış vaxtı; məqsəd («təmirə gedir») qeyddə", "Texnika", "Yoxdur", "—"],
      ["Daxili", "Ərazi daxilində hərəkət (anbar → zavod)", "—", "istənilən növ, istiqamət = Daxili", "növə görə", "—"],
     ],
     [2.2, 4.2, 4.0, 2.6, 1.8, 2.6], size=8)
note(doc, "Bir maşın bir gündə neçə dəfə gəlirsə, o qədər qeyd yaranır (B7). Giriş qeydi açıq qaldıqca maşın «ərazidə» sayılır; çıxış vaxtı yazılanda səfər bağlanır (B6).")

# ---------------- 3. Rollar ----------------
heading_bar(doc, "3", "Rollar və səlahiyyətlər matrisi")
body(doc, "✔ — tam; ○ — məhdud (izah qeyddə); — — yoxdur. Bütün yoxlamalar server tərəfində aparılır; interfeysdə gizlədilən düymə təhlükəsizlik sayılmır.")
roles = ["1C Op.", "Excel Op.", "Audit", "Rəhbər", "Üst Rəhbər", "Admin", "Super Admin"]
perm_rows = [
    ["Qeyd yaratmaq", "○¹", "○²", "—", "—", "—", "✔", "✔"],
    ["Bütün qeydlərə baxış", "✔", "✔", "✔", "✔", "✔", "✔", "✔"],
    ["Düzəliş sorğusu göndərmək", "✔", "✔", "—", "—", "—", "○³", "✔"],
    ["Düzəliş sorğusunu təsdiqləmək", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Ləğv («ləğv edildi» + səbəb)", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Fiziki silmə", "—", "—", "—", "—", "—", "—", "✔"],
    ["Excel ixracı", "○⁴", "○⁴", "✔", "—", "—", "✔", "✔"],
    ["Excel / 1C idxalı", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Soraqçalar (şirkət, layihə, mal, vahid)", "○⁵", "○⁵", "baxış", "—", "—", "✔", "✔"],
    ["Maşın / sürücü kartoçkası", "✔", "✔", "baxış", "—", "—", "✔", "✔"],
    ["İstifadəçilər və rollar", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Panel (dashboard) və hesabatlar", "○⁶", "○⁶", "✔", "✔", "✔", "✔", "✔"],
    ["Tərəzi qəbzinin çapı", "✔", "—", "—", "—", "—", "✔", "✔"],
    ["Fəaliyyət jurnalı", "—", "—", "baxış", "—", "—", "baxış", "✔ (gizlətmə, silmə)"],
    ["Hərəkətləri jurnala yazılmır", "—", "—", "—", "—", "—", "—", "✔"],
    ["Ehtiyat nüsxə fayllarının silinməsi", "—", "—", "—", "—", "—", "—", "✔"],
    ["Ehtiyat nüsxə ixracı", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Bildiriş alıcıları (gündəlik icmal)", "—", "—", "—", "—", "—", "✔", "✔"],
    ["Oflayn rejim", "✔", "✔", "—", "—", "—", "—", "—"],
]
grid(doc, ["Səlahiyyət"] + roles, perm_rows, [4.6, 1.5, 1.6, 1.4, 1.5, 1.8, 1.4, 2.0], size=8)
note(doc, "¹ Yalnız «Tərəzi çəkisi» növü.  ² Qaimə, Akt, Texnika, Gömrük bəyannaməsi, Giriş deklarasiyası, Buraxılış aktı.  ³ Admin düzəlişi birbaşa edə bilər — hər düzəliş jurnalda «kim / nə vaxt / əvvəl / sonra» ilə qalır (14.4 qərarı).  ⁴ Yalnız öz qeydləri, son 7 gün.  ⁵ Yeni şirkət / mal / maşın / sürücü əlavə edə bilər, mövcudu dəyişə bilməz.  ⁶ Öz növbəsinin icmalı.  Rəhbər və Üst Rəhbər hələlik eyni səlahiyyətlərlə (14.3 qərarı); fərq lazım olanda rol ayarından əlavə edilir.")

# ---------------- 4. Məlumat strukturu ----------------
heading_bar(doc, "4", "Məlumat strukturu (əsas cədvəllər)")
grid(doc,
     ["Cədvəl", "Nə saxlayır", "Əsas sahələr"],
     [
      ["Qeyd (səfər)", "Hər maşın hərəkəti — sistemin mərkəzi", "№, növ, istiqamət, tarix, giriş/çıxış vaxtı, maşın, sürücü, göndərən, qəbul edən, layihə, sənəd №, 1C sifariş №, tara, brutto, netto, sənəd üzrə çəki, çəki mənbəyi, təhvil alan, qeydiyyatçı, qeyd, status (aktiv / ləğv / arxiv-idxal), versiya"],
      ["Mal sətirləri", "Bir qeyddə bir neçə mal (C5)", "qeyd →, mal, miqdar, ölçü vahidi, sənəd üzrə çəki"],
      ["Maşınlar", "Kartoçka (C6)", "nömrə nişanı, marka, sahib şirkət, son sürücü, qeyd"],
      ["Sürücülər", "Kartoçka (C6)", "ad, telefon, şirkət"],
      ["Şirkətlər", "Göndərən / qəbul edən soraqçası", "ad, növ (kontragent / daxili), aktivlik"],
      ["Layihələr", "Layihə soraqçası", "ad, aktivlik"],
      ["Mallar", "Mal soraqçası", "ad, standart vahid"],
      ["Ölçü vahidləri", "12 rəsmi vahid (C4)", "ad, qısaltma, köhnə yazılışlar (idxal uyğunlaşdırması üçün)"],
      ["Əməliyyat növləri", "7 növ (A4)", "ad, hansı rol yarada bilər, məcburi sahə dəsti (bölmə 5)"],
      ["Düzəliş sorğuları", "A6 axını", "qeyd →, dəyişiklik (sahə: əvvəl → sonra), sorğu verən, status, təsdiq edən, vaxt, səbəb"],
      ["Fəaliyyət jurnalı", "Hər yaradılma / dəyişmə / ləğv / giriş (Super Admin istisna)", "kim, nə vaxt, hansı qeyd, əməliyyat, əvvəlki məlumat, yeni məlumat, cihaz, gizli işarəsi"],
      ["İstifadəçilər", "Hesablar", "hesab adı, ad, rol, aktivlik, parol (hash), son giriş"],
      ["İdxal sessiyaları", "Hər idxalın izi", "fayl, kim, vaxt, oxunan / yazılan / rədd edilən sətir sayı, xəta siyahısı"],
      ["Sistem ayarları", "G4 + jurnal rejimi", "icmal alıcıları (e-poçt, Telegram), göndərmə vaxtı, jurnalın görünürlüyü (açıq / gizli)"],
     ],
     [3.2, 4.6, 9.6], size=8)

# ---------------- 5. C1 cədvəli ----------------
heading_bar(doc, "5", "Məcburi sahələr — qeyd növünə görə (C1 üçün təsdiq cədvəli)")
body(doc, "M — məcburi · İ — istəyə bağlı · A — avtomatik doldurulur · — — bu növdə yoxdur. Bütün 22 sütun sistemdə saxlanılır; məcburilik növə görə dəyişir.")
cols = ["Sahə", "Tərəzi çəkisi", "Qaimə", "Akt", "Texnika", "Gömrük bəy.", "Giriş dekl.", "Buraxılış aktı"]
c1 = [
    ["Sıra №", "A", "A", "A", "A", "A", "A", "A"],
    ["Əməliyyat növü", "A", "A", "A", "A", "A", "A", "A"],
    ["Tarix", "A", "A", "A", "A", "A", "A", "A"],
    ["İstiqamət (Giriş / Çıxış / Daxili)", "M", "M", "M", "M", "M", "A=Giriş", "A=Çıxış"],
    ["Giriş vaxtı", "M¹", "M¹", "M¹", "M¹", "M¹", "M", "İ"],
    ["Çıxış vaxtı", "M¹", "M¹", "M¹", "M¹", "M¹", "M¹", "M"],
    ["NV nömrəsi", "M", "M", "M", "M", "M", "M", "M"],
    ["NV markası", "A²", "A²", "A²", "A²", "A²", "A²", "A²"],
    ["Sürücünün adı", "M", "M", "İ", "M", "M", "M", "M"],
    ["Sürücü telefonu", "İ", "İ", "İ", "İ", "İ", "İ", "İ"],
    ["Göndərən şirkət", "M", "M", "M", "M", "M", "M", "M"],
    ["Qəbul edən şirkət", "İ", "M", "İ", "İ", "M", "M", "İ"],
    ["Layihə", "M", "M", "İ", "İ", "M", "M", "İ"],
    ["Sənəd № (qaimə / akt / bəyannamə)", "İ", "M (unikal)", "M", "—", "M", "M", "M"],
    ["1C sifariş №", "İ", "İ", "İ", "İ", "İ", "İ", "İ"],
    ["Malın adı (sətirlər)", "M", "M", "M", "M³", "M", "M", "M"],
    ["Miqdar", "İ", "M", "M", "A=1", "M", "M", "M"],
    ["Ölçü vahidi", "A=kq", "M", "M", "A=ədəd", "M", "M", "M"],
    ["Tara (kq)", "M", "—", "—", "—", "—", "—", "—"],
    ["Brutto (kq)", "M", "—", "—", "—", "—", "—", "—"],
    ["Netto (kq)", "A", "—", "—", "—", "—", "—", "—"],
    ["Sənəd üzrə çəki (kq)", "—", "İ", "İ", "—", "İ", "İ", "İ"],
    ["Çəki mənbəyi", "A=Tərəzi", "A=Sənəd", "A=Sənəd", "A=Yoxdur", "A=Sənəd", "A=Sənəd", "A=Sənəd"],
    ["Təhvil alan", "İ", "İ", "İ", "İ", "İ", "İ", "İ"],
    ["Qeydiyyatçı", "A", "A", "A", "A", "A", "A", "A"],
    ["Qeyd", "İ", "İ", "İ", "İ", "İ", "İ", "İ"],
]
grid(doc, cols, c1, [4.4, 1.9, 1.9, 1.5, 1.7, 1.9, 1.9, 2.2], size=8)
note(doc, "¹ İstiqamət Giriş / Daxili olanda giriş vaxtı dərhal məcburidir, çıxış vaxtı səfər bağlananda məcburidir (açıq qaldıqca maşın «ərazidə» sayılır). İstiqamət Çıxış olanda çıxış vaxtı məcburidir.  ² Nömrə nişanı yazılanda kartoçkadan gəlir; kartoçka yoxdursa operator əllə yazır və kartoçka yaranır.  ³ Texnikanın adı (pompa, buldozer və s.).  1C-dən idxal olunan qeydlərdə çəki mənbəyi avtomatik «1C» olur.")

# ---------------- 6. Ekranlar ----------------
heading_bar(doc, "6", "Ekranlar (rol üzrə)")
grid(doc,
     ["Kim", "Ekranlar"],
     [
      ["Operatorlar (1C / Excel)", "Yeni qeyd (növə görə forma; nömrə yazılanda maşın/sürücü avtomatik dolur) · Qeydlər siyahısı (axtarış, filtr, çeşidləmə) · Hazırda ərazidə olan maşınlar · Mənim düzəliş sorğularım · İxrac (öz qeydləri, son 7 gün) · Tərəzi qəbzinin çapı (1C Op.) · Oflayn göstəricisi və sinxron növbəsi"],
      ["Admin", "Düzəliş sorğuları (təsdiq / rədd) · Soraqçalar · Maşın və sürücü kartoçkaları · İstifadəçilər və rollar · İdxal (fayl → sütun uyğunlaşdırması → yoxlama → nəticə hesabatı) · İxrac · Fəaliyyət jurnalı · Bildiriş alıcıları · Ehtiyat nüsxə ixracı"],
      ["Rəhbər / Üst Rəhbər", "Panel: bugünkü giriş/çıxış, tonnaj, ərazidəki maşınlar, son qeydlər, şirkət/layihə bölgüsü, son 7 günün qrafiki, ən çox gələn material, ən çox material gedən layihə, ən aktiv şirkət/layihə · Hesabatlar (bölmə 10) · TV rejimi (Android TV üçün böyük rəqəmlər, avtomatik yenilənmə)"],
      ["Audit", "Bütün qeydlər (yalnız baxış) · Hesabatlar · Təkrarlanan qaimələr və uyğunsuzluqlar · İxrac · Fəaliyyət jurnalına baxış"],
      ["Super Admin", "Admin ekranları + fiziki silmə · jurnal idarəsi (gizlət / göstər, sətir gizlətmə, tam və ya dövr üzrə silmə) · ehtiyat nüsxə faylları (baxış, yükləmə, silmə) · sistem ayarları. Bu ekranlardakı heç bir hərəkət jurnala yazılmır"],
     ],
     [3.6, 13.8], size=8.5)
body(doc, "Operator forması gündəlik yüzlərlə dəfə doldurulur, ona görə klaviatura ilə tam işlənə bilən, bir ekranda yerləşən və növə görə yalnız lazımi sahələri göstərən forma nəzərdə tutulur. Üç interfeys variantı Mərhələ 0-da tərtibat lövhəsində göstəriləcək.")

# ---------------- 7. İdxal ----------------
heading_bar(doc, "7", "Köhnə məlumatın köçürülməsi və idxal qaydaları")
for lead, t in [
    ("Birdəfəlik arxiv idxalı: ", "88 134 sətir olduğu kimi köçürülür (D2 — yazılış variantları birləşdirilmir), hər sətir «arxiv (idxal)» statusu və idxal sessiyası ilə işarələnir; əməliyyat növü boş olan 993 sətir «Təyin edilməyib» kimi saxlanılır."),
    ("Sütun uyğunlaşdırması: ", "idxal ekranında Excel sütunu → sistem sahəsi uyğunluğu göstərilir və saxlanılır (operatorların forması hesabatla eynidir — D3)."),
    ("Yoxlama: ", "tarix / vaxt formatı, çəki mətnlərinin («9 361») rəqəmə çevrilməsi, Netto ≠ Brutto − Tara olan 406 sətir hesabatda qeyd edilir (dəyişdirilmir)."),
    ("Dublikatlar: ", "meyar qaimə nömrəsidir (D5). Arxivdə təkrarlanan 8 241 nömrə ayrıca hesabatda göstərilir, idxal bloklanmır. Yeni qeydlərdə Qaimə növü üçün nömrə unikaldır (C2) — təkrar yazılanda sistem mövcud qeydi göstərir."),
    ("Nəticə hesabatı: ", "oxunan / yazılan / xəbərdarlıqlı / rədd edilən sətirlər, hər xətanın sətir nömrəsi; hesabat yüklənə bilir."),
    ("Çəki mənbəyi: ", "arxivdə «Tərəzi çəki» növü → mənbə «1C»; «Tərəzi qəbzi» → «Tərəzi»; qaimə sətirləri → «Sənəd»; qalanlar → «Yoxdur»."),
]:
    bullet(doc, t, lead)

# ---------------- 8. Tərəzi və 1C ----------------
heading_bar(doc, "8", "Tərəzi indikatoru və 1C ilə əlaqə")
body(doc, "Tərəzi (CAS CI-200A, RS-232C / COM1). Çəki klikləməklə oxunacaq (E3):", space_after=2)
for lead, t in [
    ("Yol: ", "post kompüterində Chrome / Edge brauzerinin seriya portu oxuma imkanı (Web Serial). «Brutto oxu» / «Tara oxu» düyməsi basılanda panel COM1-dən indikatorun göndərdiyi çəkini oxuyur. Əlavə proqram quraşdırılmır; ilk dəfə porta icazə verilir."),
    ("Məhdudiyyət: ", "COM portunu eyni anda yalnız bir proqram tuta bilər. 1C açıq olub COM1-i tutduğu müddətdə panel oxuya bilməz. Həll variantları: (a) tərəzi qeydiyyatı tamamilə panelə keçəndə 1C-nin port bağlantısı söndürülür; (b) indikatorun ikinci çıxışı varsa ondan istifadə; (c) kiçik yerli köməkçi proqram portu bir dəfə oxuyub hər ikisinə verir. Hansı variant — post kompüterində yoxlamadan sonra (Mərhələ 3)."),
    ("Protokol: ", "CI-200A standart axın formatında (status, çəki, vahid) göndərir; sabit çəki (stabil işarəsi) olmadan oxu qəbul edilmir."),
]:
    bullet(doc, t, lead)
body(doc, "1C (Enterprise 8.3.13, «CAS 1.4» konfiqurasiyası, yerli şəbəkədə server rejimi, infobase «Scales»):", space_after=2)
for lead, t in [
    ("Mərhələ 1–2 (b variantı): ", "1C-dən Excel / CSV ixracı → panelin idxal ekranı; sütun uyğunlaşdırması bir dəfə saxlanılır; dublikat qaimə nömrələri avtomatik tutulur. Dərhal mümkündür, heç bir texniki asılılıq yoxdur."),
    ("Mərhələ 4 (c variantı): ", "1C şirkətin yerli şəbəkəsindədir, internetdən birbaşa görünmür. İki yol: 1C tərəfdə HTTP-servis yazılıb veb-serverdə dərc edilir və panelin ünvanına şəbəkə icazəsi verilir (1C proqramçısı + İT tələb olunur); və ya post kompüterində kiçik sinxron proqramı 1C-nin ixracını müəyyən intervalla panelə göndərir (yalnız bizim tərəf). İkinci yol daha az asılılıqla başlanır."),
    ("Qərar (14.8): ", "Mərhələ 1-də 1C paralel qalır — 1C operatoru iki yerə yazmasın deyə gündəlik 1C idxalı qurulur; Mərhələ 3-dən (çəki COM1-dən oxunanda) panel əsas sistem olur, tərəzi qəbzi paneldən çap edilir."),
]:
    bullet(doc, t, lead)

# ---------------- 9. Oflayn ----------------
heading_bar(doc, "9", "Oflayn rejim (yalnız operatorlar)")
for lead, t in [
    ("Necə işləyir: ", "panel brauzerdə «quraşdırıla bilən» tətbiq (PWA) kimi açılır; internet kəsiləndə yeni qeydlər kompüterin yaddaşında növbəyə yığılır, bağlantı qayıdanda avtomatik göndərilir. Soraqçalar və kartoçkalar əvvəlcədən keşlənir ki, forma işləsin."),
    ("Əhatə (14.7 qərarı): ", "oflaynda yalnız yeni qeyd yaratmaq və tərəzi qəbzini çap etmək; düzəliş sorğusu, hesabatlar və idxal — yalnız onlayn."),
    ("Konfliktlər: ", "oflaynda yazılan qaimə nömrəsi sinxron zamanı artıq mövcuddursa, qeyd «yoxlama gözləyir» statusu alır və Admin-ə düşür; heç nə itmir."),
    ("Görünürlük: ", "ekranda «oflayn — N qeyd göndərilmə gözləyir» göstəricisi; göndərilməmiş qeyd varkən brauzer məlumatını təmizləmək barədə xəbərdarlıq."),
]:
    bullet(doc, t, lead)

# ---------------- 10. Hesabatlar ----------------
heading_bar(doc, "10", "Panel, hesabatlar və bildirişlər")
grid(doc,
     ["Blok", "Məzmun"],
     [
      ["Canlı panel (G1)", "Bugünkü giriş / çıxış sayı · ümumi tonnaj (tərəzi + sənəd üzrə, ayrı göstərilir) · ərazidəki maşınlar · son qeydlər · şirkət və layihə üzrə bugünkü bölgü · son 7 günün qrafiki · ən çox daxil olan material · ən çox material gedən layihə · ən aktiv şirkət və layihə"],
      ["Hesabatlar (G2)", "Gün / həftə / ay icmalı · kontragent üzrə · layihə üzrə · mal üzrə tonnaj · operator üzrə qeyd sayı · təkrarlanan qaimələr · uyğunsuzluqlar (çıxışı bağlanmayan səfərlər, netto fərqləri, boş məcburi sahəli arxiv sətirləri) · hər hesabat seçilmiş dövr üzrə və Excel-ə ixracla"],
      ["Excel ixracı (G3)", "Mövcud şablon formatında — başlıq bloku + 22 sütun; filtrlənmiş siyahı da eyni formada ixrac olunur"],
      ["Gündəlik icmal (G4)", "Hər gün təyin olunmuş saatda e-poçt və Telegram ilə: dünənki say, tonnaj, ən aktiv şirkət / layihə, açıq qalan səfərlər, gözləyən düzəliş sorğuları. Alıcıları Admin təyin edir"],
      ["TV rejimi", "Android TV brauzeri üçün ayrıca tam ekran görünüş: böyük rəqəmlər, 30–60 saniyədən bir avtomatik yenilənmə, giriş bir dəfə edilir"],
     ],
     [3.4, 14.0], size=8.5)

# ---------------- 11. Təhlükəsizlik ----------------
heading_bar(doc, "11", "Təhlükəsizlik və davamlılıq — qat-qat, nəyi örtür və nəyi örtmür")
grid(doc,
     ["Risk", "Tədbir", "Necə işləyir", "Örtmədiyi hal"],
     [
      ["Server / disk nasazlığı", "İdarə olunan PostgreSQL (Replit), avtomatik gündəlik bərpa nöqtəsi + istənilən dəqiqəyə qayıtma (PITR)", "Baza istənilən keçmiş ana (7 gün Core / 28 gün Pro planında) bərpa edilə bilir", "Saxlama pəncərəsindən köhnə vəziyyətə qayıtmaq olmur"],
      ["Təsadüfi silmə / səhv düzəliş", "Fiziki silmə yoxdur; düzəliş yalnız sorğu + Admin təsdiqi ilə; jurnalda əvvəl / sonra", "Ləğv edilmiş qeyd bir kliklə bərpa olunur; düzəliş tarixçəsi qeydin özündə görünür", "Super Admin-in fiziki silməsi — panel içindən geri qaytarılmır (H2 qərarı)"],
      ["İcazəsiz dəyişiklik", "Hər sorğuda server tərəfdə rol yoxlaması; parollar hash (argon2); sessiya müddəti; uğursuz giriş limiti; yalnız HTTPS", "İnterfeysdən asılı deyil — birbaşa API ilə də yan keçmək olmur", "Paylaşılan hesablar: hər operatorun öz hesabı olmalıdır. Super Admin hesabı: hərəkətləri yazılmadığı üçün parolu ayrıca qorunmalı, hesab sayı minimum olmalıdır"],
      ["Paralel redaktə", "Hər qeyddə versiya nömrəsi (optimistik kilid)", "Köhnə versiyaya əsaslanan yazı rədd edilir, istifadəçi yenilənmiş məlumatı görüb təkrar edir", "—"],
      ["Platforma səviyyəsində itki", "Hər gecə tam ixrac (pg_dump) → ayrıca App Storage-ə; saxlama N gün; Admin istənilən vaxt tam nüsxəni yükləyir (H3)", "Bazadan müstəqil ikinci surət; şirkət serverinə keçid üçün də eyni fayl", "Yüklənmiş nüsxənin şirkət tərəfdə qorunması; Super Admin nüsxə fayllarını silə bilər (H2)"],
      ["Yeniləmə zamanı korlanma", "Versiyalı sxem miqrasiyaları; hər yeniləmədən əvvəl bərpa nöqtəsi; dev və prod bazalar tam ayrı; sınaq məlumatı yalnız dev-də", "Yeniləmə uğursuz olsa əvvəlki vəziyyətə qayıdılır", "—"],
      ["«Nüsxə var, amma açılmır»", "Rübdə bir dəfə sınaq bərpası ayrı bazaya + protokol", "Bərpa prosedurunun işləkliyi sübut olunur", "—"],
      ["Oflayn qeydlərin itməsi", "Brauzer yaddaşı + göndərmə növbəsi + görünən sayğac", "Bağlantı qayıdanda avtomatik göndərilir", "Göndərilməmiş qeyd varkən brauzer məlumatının təmizlənməsi"],
     ],
     [2.8, 4.8, 5.4, 4.4], size=7.5)
h2(doc, "Super Admin rejimi — H2 və F2 üzrə qərar (01.11.2026)")
for lead, t in [
    ("Jurnaldan kənar: ", "Super Admin-in heç bir hərəkəti (giriş, baxış, silmə, ayar dəyişikliyi) fəaliyyət jurnalına yazılmır; dəyişdirdiyi qeydin düzəliş tarixçəsində də görünmür."),
    ("Fiziki silmə: ", "qeyd, ona bağlı mal sətirləri, düzəliş sorğuları və həmin qeydə aid jurnal sətirləri bazadan tamamilə silinir; silinmə faktı heç yerə yazılmır."),
    ("Jurnal idarəsi: ", "«Jurnalı gizlət» rejimi — digər rollar (Audit, Admin) üçün jurnal ekranı bağlanır, yazılma davam edir, Super Admin istənilən vaxt yenidən açır; ayrı-ayrı sətirləri gizlətmək; bütün jurnalı və ya seçilmiş dövrü silmək."),
    ("Ehtiyat nüsxələr: ", "Super Admin gecə nüsxələrinin siyahısını görür, yükləyir və silə bilir — silinən məlumatın nüsxə fayllarında da qalmaması üçün."),
    ("Platforma bərpa nöqtələri (PITR): ", "bazanın öz mexanizmidir, panel tərəfindən idarə olunmur və seçmə təmizlənmir — silinən məlumat yalnız saxlama pəncərəsi bitənə qədər (plana görə 7 və ya 28 gün) orada qalır, sonra öz-özünə yox olur. Şirkət serverinə keçəndən sonra (H3) bu məhdudiyyət də aradan qalxır."),
]:
    bullet(doc, t, lead)
note(doc, "Mütləq «itki olmaz» zəmanəti verilmir. Yuxarıdakı qatlar birlikdə tipik riskləri (nasazlıq, insan səhvi, yeniləmə, icazəsiz dəyişiklik) örtür; hər qatın sərhədi sağ sütunda göstərilib. Super Admin-in hərəkətləri jurnala yazılmadığı üçün bu hesabla edilən dəyişiklik sonradan izlənə bilməz — bu, şüurlu qəbul edilmiş qərardır.")

# ---------------- 12. Xərclər ----------------
heading_bar(doc, "12", "Aylıq istismar xərcləri (təxmin)")
body(doc, "Rəqəmlər Replit-in rəsmi sənədlərindən götürülüb (avqust 2026 qiymətləri); faktiki məbləğ istifadəyə görə dəyişir.")
grid(doc,
     ["Komponent", "Nə üçün", "Qiymət", "Aylıq təxmin"],
     [
      ["Server (Reserved VM, 7/24)", "Panelin fasiləsiz açıq olması, gecə tapşırıqları (icmal, ehtiyat nüsxə)", "0.5 vCPU / 2 GiB — $15; 1 vCPU / 4 GiB — $35", "$15–35"],
      ["PostgreSQL — iş vaxtı", "Baza sorğu aldığı saatlar (+5 dəq); 7/24 növbə olduğu üçün demək olar bütün saatlar", "$0.16 / saat", "~$80–117 (500–730 saat)"],
      ["PostgreSQL — həcm", "~105 min qeyd / il + jurnal; ilk il ≈ 1–2 GiB", "$0.35 / GiB / ay", "< $1"],
      ["App Storage (ehtiyat nüsxələr)", "Gecə nüsxələri, 30 gün saxlama", "$0.015 / GiB / ay", "< $1"],
      ["E-poçt xidməti", "Gündəlik icmal (gündə bir neçə məktub)", "pulsuz hədd kifayətdir (SendGrid / Resend)", "$0"],
      ["Telegram bot", "Gündəlik icmal", "pulsuz", "$0"],
      ["Replit abunəliyi", "Hesab planı (Core / Teams); PITR pəncərəsi plana bağlıdır", "replit.com/pricing", "plana görə"],
      ["Domen (istəyə bağlı)", "məs. terezi.seabreeze.az", "illik", "~$1–2 / ay"],
     ],
     [3.6, 5.6, 4.6, 3.6], size=8)
body(doc, "Cəmi: təxminən $95–155 / ay + Replit abunəliyi. Ən böyük maddə bazanın iş vaxtıdır; bu, 7/24 işləyən post üçün qaçılmazdır. Gələcəkdə şirkət serverinə keçid (H3) bu xərcləri sıfırlayır, əvəzində öz server administrasiyası tələb edir.")
note(doc, "14.10 qərarı: xərc səviyyəsi rəhbərliklə sonra razılaşdırılacaq. 7/24 server xərci panel dərc ediləndə başlayır, ona görə bu qərar Mərhələ 1-in sonuna — operatorların real istifadəyə keçməsindən əvvəl — lazımdır.")

# ---------------- 13. Mərhələlər ----------------
heading_bar(doc, "13", "Mərhələli hazırlama planı")
phases = [
    ("Mərhələ 0 — Təsdiq və interfeys variantları",
     "Bu sənədin 14-cü bölməsindəki qərarlar · 3 interfeys variantı tərtibat lövhəsində (forma mərkəzli; panel mərkəzli; sıx cədvəl görünüşü) — görünüş və istifadə fərqləri ilə · variant seçimi",
     "Təsdiq olunmuş struktur və seçilmiş interfeys dili",
     "C1 cədvəlinin və rol matrisinin təsdiqi; 14-cü bölmənin cavabları; variant seçimi"),
    ("Mərhələ 1 — Əsas qeydiyyat (işçi versiya)",
     "Giriş və 7 rol · növə görə qeyd formaları və məcburilik qaydaları · siyahı, axtarış, filtr, çeşidləmə · soraqçalar, maşın / sürücü kartoçkaları · «ərazidəki maşınlar» · düzəliş sorğusu axını · ləğv + səbəb · fəaliyyət jurnalı və versiya nəzarəti · tərəzi qəbzinin çapı · Excel ixracı (şablon) · arxiv idxalı (88 134 sətir) və nəticə hesabatı · sadə panel · Azərbaycan dili · dev / prod ayrılığı, avtomatik bərpa nöqtələri",
     "Operatorlar real işi paneldə aparır; 1–2 həftə mövcud sistemlə paralel sınaq",
     "İstifadəçi siyahısı (Admin yaradacaq); operatorların sınaqda iştirakı; sınaq rəyi"),
    ("Mərhələ 2 — Rəhbərlik, hesabatlar, bildirişlər, ehtiyat nüsxə",
     "Tam panel (G1) · hesabatlar (G2) · TV rejimi · gündəlik icmal e-poçt + Telegram, alıcılar Admin tərəfindən · rus və ingilis dilləri · Audit rolu ekranları · Admin üçün ehtiyat nüsxə ixracı · gecə nüsxələrinin App Storage-ə yazılması · ilk sınaq bərpası və protokolu",
     "Rəhbərlik və Audit istənilən cihazdan canlı izləyir; ehtiyat nüsxə dövrü işləyir",
     "Telegram qrupu / alıcı siyahısı; icmal saatı; hesabat nümunələrinə rəy"),
    ("Mərhələ 3 — Post avadanlığı və oflayn",
     "Çəkinin COM1-dən klikləməklə oxunması (Web Serial) və 1C ilə port paylaşımı həlli · oflayn rejim (PWA, növbə, konflikt qaydası) · 1C ixracının müntəzəm idxalı (b variantı) · operator formasının sürət optimallaşdırması",
     "Tərəzi birbaşa panelə oxunur; internet kəsilməsi işi dayandırmır",
     "Post kompüterinə çıxış və sınaq vaxtı; 1C ixrac faylı nümunəsi; İT ilə əlaqə"),
    ("Mərhələ 4 — Genişlənmə",
     "1C avtomatik əlaqə (c variantı) · iki faktorlu təsdiq (H4) · yeni rollar və səlahiyyətlər · şirkət serverinə köçürmə paketi (tam ixrac + quraşdırma təlimatı) · ikinci post üçün hazırlıq",
     "Panel şirkətin digər sistemləri ilə birləşir; köçürməyə hazırdır",
     "1C proqramçısı və İT iştirakı; server qərarı"),
]
for title, scope, result, need in phases:
    t = doc.add_table(rows=4, cols=2); t.alignment = WD_TABLE_ALIGNMENT.CENTER; t.autofit = False
    labels = [("", title), ("Əhatə", scope), ("Nəticə", result), ("Sizdən lazım olan", need)]
    for i, (lab, txt) in enumerate(labels):
        a, b = t.rows[i].cells
        a.width = Cm(3.2); b.width = Cm(14.2)
        for c in (a, b):
            set_cell_borders(c); set_cell_margins(c, 50, 50, 80, 80)
        if i == 0:
            m = a.merge(b)
            set_cell_fill(m, "DCE8F7")
            p = m.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
            add_run(p, txt, bold=True, size=10, color=NAVY)
        else:
            set_cell_fill(a, LIGHT_FILL)
            p = a.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
            add_run(p, lab, bold=True, size=8.5, color=NAVY)
            p = b.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
            add_run(p, txt, size=8.5, color=NAVY)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
note(doc, "Mərhələlər ardıcıl gedir; hər mərhələnin sonunda işlək versiya təhvil verilir və növbətiyə sizin rəyinizlə keçilir. Müddətlər Mərhələ 0-ın nəticələrindən sonra dəqiqləşdirilir.")

# ---------------- 14. Qərarlar ----------------
heading_bar(doc, "14", "Təsdiq gözləyən məqamlar")
body(doc, "01.11.2026 tarixində bütün bəndlər üzrə qərar verilib və sənədə işlənib. Bu bölmə artıq təsdiq protokoludur.")
decisions = [
    ("14.1", "Bölmə 5-dəki məcburi sahələr cədvəli (C1).", "QƏRAR: təklif olunduğu kimi.", "✅ 01.11.2026"),
    ("14.2", "Operator növ bölgüsü: 1C Operator yalnız «Tərəzi çəkisi»; Excel Operator qalan 6 növ.", "QƏRAR: bəli.", "✅ 01.11.2026"),
    ("14.3", "Rəhbər və Üst Rəhbər fərqi.", "QƏRAR: fərq yoxdur, hələlik eyni səlahiyyətlər.", "✅ 01.11.2026"),
    ("14.4", "Admin düzəlişi birbaşa edə bilsin (jurnalla), yoxsa o da sorğu ilə?", "QƏRAR: birbaşa, jurnalla.", "✅ 01.11.2026"),
    ("14.5", "Super Admin və jurnal (F2).", "QƏRAR: Super Admin jurnalı gizlədə və ümumi jurnalı silə bilir; öz hərəkətləri jurnala yazılmır.", "✅ 01.11.2026"),
    ("14.6", "Super Admin-in sildiyi məlumat (H2).", "QƏRAR: bazadan tamamilə silinir, jurnala düşmür; nüsxə fayllarını da silə bilir. PITR pəncərəsi (7 / 28 gün) texniki olaraq qalır.", "✅ 01.11.2026"),
    ("14.7", "Oflayn rejimin əhatəsi: yalnız yeni qeyd + qəbz çapı.", "QƏRAR: bəli.", "✅ 01.11.2026"),
    ("14.8", "1C paralel qalacaq, yoxsa tərəzi qeydiyyatı tamamilə panelə keçəcək?", "QƏRAR: Mərhələ 1-də paralel + gündəlik 1C idxalı; Mərhələ 3-dən panel əsas.", "✅ 01.11.2026"),
    ("14.9", "«Tərəzi çəkisi» qeydində bir mal, yoxsa çoxmal sətirləri?", "QƏRAR: bir mal; lazım olsa sətir əlavə etmək mümkün.", "✅ 01.11.2026"),
    ("14.10", "Xərc səviyyəsi (~$95–155 / ay + abunəlik).", "QƏRAR: rəhbərliklə sonra; dərcdən əvvəl lazımdır.", "⏳ sonra"),
]
t = doc.add_table(rows=1, cols=4); t.alignment = WD_TABLE_ALIGNMENT.CENTER; t.autofit = False
ws = [Cm(1.2), Cm(7.6), Cm(4.4), Cm(4.2)]
for i, h in enumerate(["№", "Məqam", "Qərar", "Status"]):
    c = t.rows[0].cells[i]; c.width = ws[i]; set_cell_fill(c, "DCE8F7"); set_cell_borders(c); set_cell_margins(c, 40, 40, 60, 60)
    p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0); add_run(p, h, bold=True, size=8.5, color=NAVY)
for item in decisions:
    code, q, rec = item[:3]
    done = item[3] if len(item) > 3 else None
    r = t.add_row(); r.height = Cm(1.2); r.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
    for i, val in enumerate([code, q, rec, done or "☐ Razıyam\n☐ Başqa:"]):
        c = r.cells[i]; c.width = ws[i]; set_cell_borders(c); set_cell_margins(c, 40, 40, 60, 60)
        if i < 3: set_cell_fill(c, LIGHT_FILL)
        p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        add_run(p, val, bold=(i == 0), size=8.5, color=(BLUE if i == 0 else (GREY if i == 3 else NAVY)))
doc.add_paragraph()
para(doc, "Növbəti addım: Mərhələ 0 — 3 interfeys variantı (forma mərkəzli · panel mərkəzli · sıx cədvəl) və seçim → Mərhələ 1-in qurulması.", size=9.5, color=NAVY, bold=True)

doc.save(OUT)
print("saved", OUT)
