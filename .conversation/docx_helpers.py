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

