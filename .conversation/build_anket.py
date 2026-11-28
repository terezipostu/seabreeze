# -*- coding: utf-8 -*-
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ROW_HEIGHT_RULE
from docx.enum.section import WD_ORIENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from PIL import Image

LOGO = "attached_assets/Sea_Breeze_Construction_logosunun_yüksek_çözünürlüklü_restoras_1793450969545.png"
OUT = "SeaBreeze_Terezi_postu_anket.docx"

NAVY = RGBColor(0x0B, 0x1F, 0x3A)
BLUE = RGBColor(0x1E, 0x6F, 0xD9)
GREY = RGBColor(0x59, 0x63, 0x70)
LIGHT_FILL = "F3F7FC"
HEAD_FILL = "0B1F3A"
ANSWER_FILL = "FFFFFF"

# ---------- helpers ----------
def set_cell_fill(cell, hex_color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_color)
    tcPr.append(shd)

def set_cell_borders(cell, color="BFC9D6", sz="4"):
    tcPr = cell._tc.get_or_add_tcPr()
    borders = OxmlElement("w:tcBorders")
    for edge in ("top", "left", "bottom", "right"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), sz)
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color)
        borders.append(el)
    tcPr.append(borders)

def set_cell_margins(cell, top=60, bottom=60, left=90, right=90):
    tcPr = cell._tc.get_or_add_tcPr()
    mar = OxmlElement("w:tcMar")
    for k, v in (("top", top), ("bottom", bottom), ("start", left), ("end", right)):
        el = OxmlElement(f"w:{k}")
        el.set(qn("w:w"), str(v))
        el.set(qn("w:type"), "dxa")
        mar.append(el)
    tcPr.append(mar)

def set_col_width(table, idx, width):
    for row in table.rows:
        row.cells[idx].width = width

def add_run(p, text, bold=False, italic=False, size=10, color=None, font="Calibri"):
    run = p.add_run(text)
    run.bold = bold
    run.italic = italic
    run.font.size = Pt(size)
    run.font.name = font
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font)
    if color is not None:
        run.font.color.rgb = color
    return run

def para(doc_or_cell, text="", bold=False, italic=False, size=10, color=None,
         align=None, space_after=4, space_before=0, style=None):
    p = doc_or_cell.add_paragraph(style=style) if style else doc_or_cell.add_paragraph()
    pf = p.paragraph_format
    pf.space_after = Pt(space_after)
    pf.space_before = Pt(space_before)
    if align is not None:
        p.alignment = align
    if text:
        add_run(p, text, bold=bold, italic=italic, size=size, color=color)
    return p

def add_page_number(paragraph):
    run = paragraph.add_run()
    fld1 = OxmlElement("w:fldChar"); fld1.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText"); instr.set(qn("xml:space"), "preserve"); instr.text = "PAGE"
    fld2 = OxmlElement("w:fldChar"); fld2.set(qn("w:fldCharType"), "end")
    run._r.append(fld1); run._r.append(instr); run._r.append(fld2)
    run.font.size = Pt(8); run.font.color.rgb = GREY

def heading_bar(doc, code, title):
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    c = t.rows[0].cells[0]
    set_cell_fill(c, HEAD_FILL)
    set_cell_borders(c, color=HEAD_FILL)
    set_cell_margins(c, top=70, bottom=70, left=140, right=140)
    p = c.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    add_run(p, f"{code}.  ", bold=True, size=12, color=RGBColor(0x7F, 0xB8, 0xFF))
    add_run(p, title, bold=True, size=12, color=RGBColor(0xFF, 0xFF, 0xFF))
    doc.add_paragraph().paragraph_format.space_after = Pt(2)

def question_table(doc, items):
    """items: list of (code, question, proposal_or_None)"""
    t = doc.add_table(rows=1, cols=3)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    widths = (Cm(1.3), Cm(8.2), Cm(7.5))
    hdr = t.rows[0].cells
    for i, (txt, w) in enumerate(zip(("№", "Sual", "Cavab"), widths)):
        hdr[i].width = w
        set_cell_fill(hdr[i], "DCE8F7")
        set_cell_borders(hdr[i])
        set_cell_margins(hdr[i])
        p = hdr[i].paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        add_run(p, txt, bold=True, size=9.5, color=NAVY)
    for code, q, prop in items:
        row = t.add_row()
        row.height = Cm(1.9)
        row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        c0, c1, c2 = row.cells
        for c, w in zip((c0, c1, c2), widths):
            c.width = w
            set_cell_borders(c)
            set_cell_margins(c)
        set_cell_fill(c0, LIGHT_FILL)
        set_cell_fill(c1, LIGHT_FILL)
        set_cell_fill(c2, ANSWER_FILL)
        p = c0.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        add_run(p, code, bold=True, size=9.5, color=BLUE)
        p = c1.paragraphs[0]; p.paragraph_format.space_after = Pt(2)
        add_run(p, q, size=9.5, color=NAVY)
        if prop:
            p2 = c1.add_paragraph(); p2.paragraph_format.space_after = Pt(0)
            add_run(p2, "Təklif: ", bold=True, italic=True, size=9, color=GREY)
            add_run(p2, prop, italic=True, size=9, color=GREY)
        p = c2.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        if prop:
            add_run(p, "☐ Razıyam     ☐ Dəyişiklik var:", size=9, color=GREY)
            c2.add_paragraph().paragraph_format.space_after = Pt(0)
        else:
            add_run(p, " ", size=9)
    doc.add_paragraph().paragraph_format.space_after = Pt(6)

def info_table(doc, rows):
    t = doc.add_table(rows=0, cols=2)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    for label in rows:
        row = t.add_row()
        row.height = Cm(0.85); row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        a, b = row.cells
        a.width = Cm(5.0); b.width = Cm(12.0)
        set_cell_fill(a, LIGHT_FILL)
        for c in (a, b):
            set_cell_borders(c); set_cell_margins(c)
        p = a.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
        add_run(p, label, bold=True, size=9.5, color=NAVY)
        b.paragraphs[0].paragraph_format.space_after = Pt(0)
    doc.add_paragraph().paragraph_format.space_after = Pt(4)

def bullet(doc, text, bold_lead=None):
    p = doc.add_paragraph(style="List Bullet")
    p.paragraph_format.space_after = Pt(2)
    if bold_lead:
        add_run(p, bold_lead, bold=True, size=9.5, color=NAVY)
    add_run(p, text, size=9.5, color=NAVY)
    return p

# ---------- document ----------
doc = Document()
sec = doc.sections[0]
sec.page_width = Cm(21.0); sec.page_height = Cm(29.7)
sec.left_margin = sec.right_margin = Cm(2.0)
sec.top_margin = Cm(1.8); sec.bottom_margin = Cm(1.6)
sec.header_distance = Cm(0.8); sec.footer_distance = Cm(0.7)

style = doc.styles["Normal"]
style.font.name = "Calibri"; style.font.size = Pt(10)
style.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")

# header / footer
hp = sec.header.paragraphs[0]
hp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
add_run(hp, "SeaBreeze Construction  ·  Tərəzi postu idarəetmə paneli  ·  Tələblər anketi", size=8, color=GREY)
fp = sec.footer.paragraphs[0]
fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
add_run(fp, "Məxfi — şirkətdaxili istifadə üçün   |   Səhifə ", size=8, color=GREY)
add_page_number(fp)

# logo
img = Image.open(LOGO)
w, h = img.size
logo_w = Cm(7.2)
p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.LEFT
p.paragraph_format.space_after = Pt(6)
p.add_run().add_picture(LOGO, width=logo_w)

# title block
para(doc, "TƏRƏZİ POSTU İDARƏETMƏ PANELİ", bold=True, size=20, color=NAVY, space_after=0)
para(doc, "Tələblərin dəqiqləşdirilməsi anketi", size=13, color=BLUE, space_after=2)
para(doc, "Versiya 1.0  ·  31.10.2026  ·  Layihənin hazırlıq mərhələsi", size=9, color=GREY, space_after=10)

# respondent
para(doc, "Anketi dolduran", bold=True, size=11, color=NAVY, space_after=4)
info_table(doc, ["Ad, soyad", "Vəzifə / şöbə", "Tarix", "Əlaqə (telefon / e-poçt)"])

# how to fill
para(doc, "Doldurma qaydası", bold=True, size=11, color=NAVY, space_after=4)
bullet(doc, "Hər sualın qarşısındakı «Cavab» xanasına sərbəst formada yazın. Qısa cavab kifayətdir.")
bullet(doc, "«Təklif» yazılan suallarda bizim defolt variantımız göstərilib: razısınızsa «Razıyam» işarələyin, deyilsə dəyişikliyi yazın.")
bullet(doc, "Bilmədiyiniz və ya başqa şöbənin səlahiyyətində olan suala «sonra» və ya «____ ilə dəqiqləşdirilsin» yazın.")
bullet(doc, "Bir neçə nəfər doldurursa, hər kəs öz bölmələrini doldura bilər (məs. E bölməsi — İT / 1C mütəxəssisi, H bölməsi — rəhbərlik).")
bullet(doc, "Doldurulmuş sənədi geri göndərin; cavablar əsasında yekun struktur və mərhələli hazırlama planı tərtib olunacaq.")

doc.add_paragraph().paragraph_format.space_after = Pt(2)

# analysis summary
para(doc, "Mövcud məlumatın qısa təhlili", bold=True, size=11, color=NAVY, space_after=2)
para(doc, "Audit Departamentinin 30.10.2026 tarixli «Tərəzi postu hesabatı» faylı (01.01–30.10.2026) əsasında:",
     size=9.5, color=NAVY, space_after=4)
bullet(doc, "88 134 qeyd, 22 sütun; orta gündə ~290 qeyd, pik ay fevral (11 068). Bu sürətlə ildə ~105 min qeyd yığılır.", "Həcm: ")
bullet(doc, "Qaimə ~71 %, Tərəzi çəki (1C) 13 %, Tərəzi qəbzi 6,7 %, Akt 3 632, Texnika 1 897, Deklarasiya 904, Bilet 153. 993 sətirdə növ yoxdur.", "Qeyd növləri: ")
bullet(doc, "1C sətirlərində çəki mətn kimidir («9 361»), digərlərində rəqəm; 406 sətirdə Netto ≠ Brutto − Tara. Qaimə sətirlərində çəki yox, miqdar + vahid var.", "Çəki mənbəyi: ")
bullet(doc, "Giriş / Çıxış / Daxili ayrıca sahə deyil, «Qeyd» sütununa yazılır; 80 min sətirdə istiqamət yoxdur. Çıxış saatı yalnız 30 329 sətirdə var.", "İstiqamət: ")
bullet(doc, "əməliyyat növünün 45+ yazılışı, ölçü vahidinin ~150 variantı, eyni şirkətin bir neçə adı (Himalay / Himalay beton / Himalay B/Z), qeydiyyatçının 16 yazılışı ≈ 7–8 nəfər.", "Soraqça yoxdur: ")
bullet(doc, "4 672 göndərən, 2 474 qəbul edən, 2 355 layihə adı, 10 725 nömrə nişanı, 11 747 mal adı. 8 241 qaimə nömrəsi təkrarlanır (bir hissəsi «2–3 reys», bir hissəsi ehtimal ki, dublikat).", "Müxtəliflik: ")
bullet(doc, "11 452 sətirdə qeydiyyatçı, 56 097-də ölçü vahidi yoxdur; «Təhvil alan» cəmi 16 sətirdə doldurulub.", "Boşluqlar: ")
para(doc, "Nəticə: yeni sistemdə ən böyük qazanc soraqçalar (siyahıdan seçim), məcburi sahələr, istiqamətin ayrıca sahə olması və çəki mənbəyinin işarələnməsi (Tərəzi / Sənəd / 1C) olacaq. Eyni qaydalar köhnə məlumatın köçürülməsi zamanı onu təmizləməyə imkan verir.",
     size=9.5, color=NAVY, space_before=4, space_after=6)

doc.add_page_break()

# ---------- sections ----------
sections = [
    ("A", "Postun iş axını və qeydiyyat qaydaları", [
        ("A1", "Post neçə növbə ilə işləyir və eyni anda neçə operator qeyd aparır? (Məlumatda 22:00–04:00 arası qeydlər var.)", None),
        ("A2", "Bir maşın üçün qeyd nə vaxt yaradılır — girişdə, çəkidə, çıxışda? Giriş və çıxış bir qeyd, yoxsa iki ayrı qeyd olsun?",
         "bir «səfər» kartı — giriş vaxtı, çıxış vaxtı və çəkilər eyni kartda."),
        ("A3", "İndiki bölgü (bir operator tərəzi → 1C, digəri tərəziyə çıxmayanlar → Excel) yeni paneldə qalsın, yoxsa hər operator hər növ qeydi aça bilsin?", None),
        ("A4", "Əməliyyat növlərinin rəsmi siyahısı hansıdır?",
         "Tərəzi çəkisi, Qaimə, Akt, Texnika, Gömrük bəyannaməsi, Bilet, Təhvil-təslim aktı, Digər."),
        ("A5", "«Daxili» hərəkət (ərazi daxilində, məs. Mərkəzi anbar → Beton zavod) ayrıca istiqamət kimi qalsın?",
         "istiqamət sahəsi: Giriş / Çıxış / Daxili."),
        ("A6", "Operator öz qeydinə nə qədər müddət düzəliş edə bilər?",
         "24 saat ərzində özü, sonra yalnız Admin."),
    ]),
    ("B", "Maşınların giriş-çıxışı və çəki hesablamaları", [
        ("B1", "Tərəzi avadanlığının markası / indikator modeli nədir? Çəki 1C-yə avtomatik düşür, yoxsa operator əllə yazır?", None),
        ("B2", "Tara necə alınır — maşın boş qayıdanda ikinci çəki ilə, yoxsa maşının əvvəlcədən məlum tarası ilə? Hər iki hal olursa, hansı daha çoxdur?", None),
        ("B3", "Netto = Brutto − Tara avtomatik hesablansın, əllə dəyişdirilməsin?",
         "avtomatik; fərq olarsa xəbərdarlıq və səbəb tələb olunsun."),
        ("B4", "Çəkilməyən yüklər üçün «Sənəd üzrə çəki» ayrıca sahə, faktiki çəki boş; hər qeyddə «Çəki mənbəyi: Tərəzi / Qaimə / 1C» işarəsi — razısınız?",
         "bəli, çəki mənbəyi məcburi işarə olsun."),
        ("B5", "Qaimədəki çəki ilə tərəzidəki çəki arasında icazəli fərq həddi varmı (% və ya kq)? Həddi aşanda rəhbərliyə bildiriş gedsin?", None),
        ("B6", "Çıxış qeydi məcburi olsun? «Hazırda ərazidə olan maşınlar» canlı siyahısı lazımdırmı?", None),
        ("B7", "Eyni maşın günə bir neçə reys edir. Hər reys ayrıca qeyd, yoxsa bir qeyddə reys sayı?",
         "hər reys ayrıca qeyd (tonnaj düzgün hesablansın deyə)."),
    ]),
    ("C", "Sənəd növləri və məlumat sahələri", [
        ("C1", "Mövcud 22 sütundan hansılar məcburi olsun?",
         "tarix/vaxt, növ, istiqamət, nömrə nişanı, göndərən, mal adı; qeydiyyatçı avtomatik (daxil olan istifadəçi)."),
        ("C2", "Qaimə nömrəsi unikal olmalıdır, yoxsa eyni qaimə ilə bir neçə maşın gələ bilər?", None),
        ("C3", "Sənədin fotosu (qaimə, bəyannamə, tərəzi çeki) qeydə əlavə edilsin? Telefonla çəkmək kifayətdir?", None),
        ("C4", "Ölçü vahidlərinin rəsmi siyahısı hansıdır?",
         "kq, ton, m³, ədəd, palet, kisə, metr, m², litr, dəst, rulon, paçka — qalan variantlar bunlara uyğunlaşdırılsın."),
        ("C5", "Bir qaimədə bir neçə mal olanda (məs. «Dikt 14 ədəd, taxta 12 ədəd, mismar 0,5 kq») hər mal ayrıca sətir, yoxsa bir mətn sahəsi?", None),
        ("C6", "Maşın və sürücü üçün kartoçka (nömrə, marka, sürücü, telefon, şirkət) lazımdır?",
         "bəli — nömrəni yazanda qalanı avtomatik dolur."),
        ("C7", "«Təhvil alan» və «1C sifariş nömrəsi» sahələri saxlanılsın?", None),
    ]),
    ("D", "Excel formaları və mövcud məlumatların köçürülməsi", [
        ("D1", "Mövcud 88 134 sətri yeni sistemə köçürək, yoxsa təmiz başlayaq?",
         "köçürək, «arxiv (idxal)» işarəsi ilə."),
        ("D2", "Yazılış variantlarını birləşdirmək (Himalay / Himalay beton / Himalay B/Z və s.) — siyahını biz hazırlayaq, siz təsdiq edəsiniz?", None),
        ("D3", "Operatorların gündəlik Excel forması bu hesabatla eynidir, yoxsa ayrı şablonlar var (məs. gömrük malları üçün)? Varsa nümunə göndərin.", None),
        ("D4", "Gələcəkdə müntəzəm idxal olacaq (məs. 1C-dən həftəlik ixrac), yoxsa idxal yalnız birdəfəlik köçürmə üçündür?", None),
        ("D5", "Dublikat meyarı: eyni tarix + nömrə nişanı + qaimə nömrəsi? Başqa meyar var?", None),
    ]),
    ("E", "1C və tərəzi avadanlığı ilə əlaqə", [
        ("E1", "1C ilə inteqrasiya lazımdırmı? Variantlar: (a) yox — panel müstəqil işləyir; (b) 1C-dən fayl ixracı → panelə idxal (ən sadə, dərhal mümkün); (c) avtomatik əlaqə (1C proqramçısının iştirakı və 1C serverinə giriş tələb edir).", None),
        ("E2", "Lazımdırsa: 1C versiyası (8.3? hansı konfiqurasiya?) və yerləşmə (şirkət serveri, yoxsa bulud)?", None),
        ("E3", "Tərəzi indikatorunun çıxışı (RS-232 / RS-485 / Ethernet) məlumdurmu? Çəkinin tərəzidən panelə avtomatik oxunması istənilir? (Post kompüterinə kiçik əlaqə proqramı tələb edir — 2-ci mərhələyə uyğundur.)", None),
        ("E4", "Postda kamera və ya nömrə tanıma (ANPR) var və ya planlaşdırılır?", None),
    ]),
    ("F", "User və Admin səlahiyyətləri", [
        ("F1", "User (operator) səlahiyyətləri: öz qeydlərini yaradır və müddət ərzində düzəldir; başqasının qeydini görür, amma dəyişmir; silmir; ixrac yalnız öz günü — dəqiqləşdirin.", None),
        ("F2", "Admin səlahiyyətləri: bütün qeydlər, soraqçalar, istifadəçilər, idxal/ixrac, ləğv.",
         "fiziki silmə yoxdur — «ləğv edildi» statusu + səbəb."),
        ("F3", "Rəhbərlik üçün yalnız baxış rolu («Rəhbər») əlavə edilsin?", "bəli."),
        ("F4", "Neçə istifadəçi olacaq (operator / admin / rəhbər)? Giriş e-poçt + parol ilə, yoxsa telefon nömrəsi ilə?", None),
        ("F5", "Audit Departamenti sistemdən istifadə edəcək? Onlara ayrıca rol (baxış + ixrac) lazımdır?", None),
    ]),
    ("G", "Rəhbərliyin canlı izləmə və hesabat ehtiyacları", [
        ("G1", "Rəhbərlik ilk ekranda nə görmək istəyir?",
         "bugünkü giriş/çıxış sayı, ümumi tonnaj, hazırda ərazidə olan maşınlar, son qeydlər, şirkət/layihə üzrə bugünkü bölgü."),
        ("G2", "Hansı hesabatlar lazımdır?",
         "gün/həftə/ay icmalı; kontragent üzrə; layihə üzrə; mal üzrə tonnaj; operator üzrə; təkrarlanan qaimələr; uyğunsuzluqlar."),
        ("G3", "Excel ixracı mövcud şablon formatında (22 sütun, başlıq bloku) olsun?", None),
        ("G4", "Bildiriş lazımdır — gündəlik icmal (e-poçt / Telegram), qeyd ləğv ediləndə Admin-ə xəbər?", None),
    ]),
    ("H", "Məlumat həcmi, təhlükəsizlik, ehtiyat nüsxə və bərpa", [
        ("H1", "Növbəti 2–3 ildə artım gözlənilir (yeni layihə, ikinci post)?", None),
        ("H2", "Məlumat neçə il saxlanmalıdır? Silinmə ümumiyyətlə qadağandır?", None),
        ("H3", "Ehtiyat nüsxənin şirkət tərəfdə də saxlanması lazımdır (Google Drive / şirkət serveri)? Hansı yer mümkündür?", None),
        ("H4", "Kənardan giriş üçün iki faktorlu təsdiq tələb edilsin?", None),
        ("H5", "Postda internet kəsilirsə, oflayn rejim lazımdır? (Ciddi əlavə işdir — yalnız real ehtiyac varsa.)", None),
    ]),
    ("I", "İnterfeys, cihazlar və istismar xərcləri", [
        ("I1", "Operatorlar hansı cihazdan işləyəcək — post kompüteri (ekran ölçüsü?), planşet, telefon? Rəhbərlik əsasən telefondan baxacaq?", None),
        ("I2", "Dil yalnız Azərbaycan dili, yoxsa rus / ingilis də lazımdır?", None),
        ("I3", "Gecə növbəsi üçün tünd rejim və böyük şrift lazımdır?", None),
        ("I4", "İnterfeys variantları (3 fərqli yanaşma) sahələr dəqiqləşəndən sonra hazırlansın ki, ekranlar real məlumatla olsun?",
         "sonra; istəsəniz indi də hazırlana bilər."),
        ("I5", "Aylıq istismar xərci üçün büdcə həddi varmı?", None),
    ]),
]

for code, title, items in sections:
    heading_bar(doc, code, title)
    question_table(doc, items)
    if code == "H":
        para(doc, "Qeyd — plan mərhələsində konkret izah ediləcək təhlükəsizlik əsası:", bold=True, size=9.5, color=NAVY, space_after=2)
        for t in [
            "PostgreSQL verilənlər bazası — avtomatik ehtiyat nüsxə və müəyyən vaxta geri qayıtma imkanı ilə.",
            "Sınaq və işçi bazaların tam ayrılması.",
            "Rol və səlahiyyətlərin server tərəfində yoxlanması.",
            "Hər dəyişiklik üçün jurnal: kim, nə vaxt, əvvəlki və yeni məlumat.",
            "Fiziki silmə əvəzinə «ləğv edildi» statusu; paralel redaktəyə qarşı versiya nəzarəti.",
            "Ehtiyat nüsxənin ayrıca yerə dövri ixracı və bərpa prosedurunun sınaqdan keçirilməsi.",
        ]:
            bullet(doc, t)
        para(doc, "Xərclər hostinq planından asılıdır və dəqiq rəqəmlər plan mərhələsində göstəriləcək. Mütləq «itki olmaz» zəmanəti verilmir; hər qatın nəyi örtdüyü açıq göstəriləcək.",
             italic=True, size=9, color=GREY, space_after=8)

# closing
heading_bar(doc, "✎", "Əlavə qeydlər və təkliflər")
t = doc.add_table(rows=1, cols=1)
c = t.rows[0].cells[0]
t.rows[0].height = Cm(5.5); t.rows[0].height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
set_cell_borders(c); set_cell_margins(c)
p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
add_run(p, "Anketdə olmayan, lakin vacib hesab etdiyiniz hər şeyi bura yazın.", italic=True, size=9, color=GREY)

doc.add_paragraph()
para(doc, "Növbəti addımlar: cavablar → yekun struktur (sahələr, rollar, ekranlar) və mərhələli hazırlama planı → interfeys variantları → sistemin qurulması.",
     size=9.5, color=NAVY, space_before=6)

doc.save(OUT)
print("saved", OUT)
