#!/usr/bin/env python3
"""Generate the round-trip fixture corpus in tests/fixtures/roundtrip/.

Uses python-docx, openpyxl and python-pptx (pip install python-docx openpyxl python-pptx).
Run from the repository root:  python3 scripts/generate-roundtrip-fixtures.py
The generated files are committed, so tests do not need Python.
"""
import io
import os
import struct
import zipfile
import zlib

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, RGBColor, Inches
from openpyxl import Workbook
from openpyxl.chart import BarChart, LineChart, PieChart, Reference
from openpyxl.formatting.rule import CellIsRule, ColorScaleRule
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.comments import Comment
from pptx import Presentation
from pptx.util import Inches as PInches, Pt as PPt
from pptx.enum.shapes import MSO_SHAPE
from pptx.dml.color import RGBColor as PRGB

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tests', 'fixtures', 'roundtrip')
ROOT = os.path.normpath(ROOT)
os.makedirs(ROOT, exist_ok=True)


def png_bytes(width=8, height=8, rgb=(15, 108, 189)):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)
    raw = b''.join(b'\x00' + bytes(rgb) * width for _ in range(height))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))


def rewrite_zip(path, transform):
    """Rewrite a package, letting transform(name, bytes) change or add parts."""
    with zipfile.ZipFile(path) as zin:
        items = [(i.filename, zin.read(i.filename)) for i in zin.infolist()]
    items = transform(items)
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in items:
            zout.writestr(name, data)


# ---------------------------------------------------------------- documents

def build_docx_report():
    d = Document()
    d.core_properties.title = 'Quarterly Report'
    d.core_properties.author = 'Folio QA'
    d.add_heading('Quarterly Report', level=0)
    d.add_heading('Overview', level=1)
    p = d.add_paragraph('Revenue grew by ')
    r = p.add_run('twelve percent')
    r.bold = True
    p.add_run(' while costs stayed ')
    r = p.add_run('flat')
    r.italic = True
    p.add_run('. See ')
    r = p.add_run('underlined note')
    r.underline = True
    p.add_run('.')
    colored = d.add_paragraph().add_run('Coloured emphasis')
    colored.font.color.rgb = RGBColor(0xC0, 0x00, 0x00)
    colored.font.size = Pt(14)
    d.add_heading('Goals', level=2)
    for item in ['Ship the release', 'Reduce defects', 'Improve onboarding']:
        d.add_paragraph(item, style='List Bullet')
    for item in ['Plan', 'Build', 'Verify']:
        d.add_paragraph(item, style='List Number')
    d.add_heading('Results', level=1)
    table = d.add_table(rows=3, cols=3)
    table.style = 'Table Grid'
    data = [['Region', 'Q1', 'Q2'], ['North', '120', '135'], ['South', '98', '110']]
    for i, row in enumerate(data):
        for j, value in enumerate(row):
            table.cell(i, j).text = value
    d.add_paragraph('Figure 1. Logo').alignment = WD_ALIGN_PARAGRAPH.CENTER
    d.add_picture(io.BytesIO(png_bytes()), width=Inches(1))
    section = d.sections[0]
    section.header.paragraphs[0].text = 'Folio QA header'
    section.footer.paragraphs[0].text = 'Folio QA footer'
    path = os.path.join(ROOT, 'docx-report.docx')
    d.save(path)


def build_docx_review():
    d = Document()
    d.add_heading('Review Draft', level=1)
    d.add_paragraph('The contract starts on Monday and ends on Friday.')
    d.add_paragraph('Second paragraph stays unchanged.')
    path = os.path.join(ROOT, 'docx-review.docx')
    d.save(path)

    W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

    def transform(items):
        out = []
        for name, data in items:
            if name == 'word/document.xml':
                xml = data.decode('utf-8')
                old = '<w:t>The contract starts on Monday and ends on Friday.</w:t>'
                assert old in xml, 'unexpected document.xml layout'
                new = (
                    '<w:t xml:space="preserve">The contract starts on </w:t></w:r>'
                    '<w:commentRangeStart w:id="0"/>'
                    '<w:r><w:t>Monday</w:t></w:r>'
                    '<w:commentRangeEnd w:id="0"/>'
                    '<w:r><w:commentReference w:id="0"/></w:r>'
                    '<w:del w:id="1" w:author="Reviewer One" w:date="2026-12-01T10:00:00Z">'
                    '<w:r><w:delText xml:space="preserve"> and ends on Friday</w:delText></w:r></w:del>'
                    '<w:ins w:id="2" w:author="Reviewer Two" w:date="2026-12-02T10:00:00Z">'
                    '<w:r><w:t xml:space="preserve"> and ends on Thursday</w:t></w:r></w:ins>'
                    '<w:r><w:t>.</w:t>'
                )
                xml = xml.replace(old, new, 1)
                data = xml.encode('utf-8')
            if name == '[Content_Types].xml':
                xml = data.decode('utf-8')
                xml = xml.replace('</Types>', '<Override PartName="/word/comments.xml" '
                                  'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>')
                data = xml.encode('utf-8')
            if name == 'word/_rels/document.xml.rels':
                xml = data.decode('utf-8')
                xml = xml.replace('</Relationships>', '<Relationship Id="rIdComments" '
                                  'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" '
                                  'Target="comments.xml"/></Relationships>')
                data = xml.encode('utf-8')
            out.append((name, data))
        comments = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<w:comments xmlns:w="{W}">'
            '<w:comment w:id="0" w:author="Reviewer One" w:date="2026-12-01T10:00:00Z" w:initials="RO">'
            '<w:p><w:r><w:t>Is Monday correct?</w:t></w:r></w:p></w:comment>'
            '</w:comments>'
        )
        out.append(('word/comments.xml', comments.encode('utf-8')))
        return out

    rewrite_zip(path, transform)


# ---------------------------------------------------------------- workbooks

def build_xlsx_analysis():
    wb = Workbook()
    ws = wb.active
    ws.title = 'Sales'
    headers = ['Product', 'Units', 'Price', 'Total']
    ws.append(headers)
    for c in ws[1]:
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = PatternFill('solid', fgColor='107C41')
        c.alignment = Alignment(horizontal='center')
    rows = [('Apples', 10, 1.5), ('Pears', 4, 2.25), ('Plums', 7, 3.0), ('Figs', 12, 0.75)]
    for i, (name, units, price) in enumerate(rows, start=2):
        ws.cell(row=i, column=1, value=name)
        ws.cell(row=i, column=2, value=units)
        ws.cell(row=i, column=3, value=price).number_format = '0.00'
        ws.cell(row=i, column=4, value=f'=B{i}*C{i}')
    ws['A6'] = 'Total'
    ws['A6'].font = Font(bold=True, italic=True)
    ws['B6'] = '=SUM(B2:B5)'
    ws['D6'] = '=SUM(D2:D5)'
    ws['D6'].number_format = '#,##0.00'
    thin = Side(style='thin', color='000000')
    ws['A6'].border = Border(top=thin, bottom=thin)
    ws.merge_cells('A8:D8')
    ws['A8'] = 'Merged title across four columns'
    ws['A8'].alignment = Alignment(horizontal='center')
    ws.conditional_formatting.add('B2:B5', CellIsRule(operator='greaterThan', formula=['6'],
                                                      fill=PatternFill('solid', fgColor='FFC7CE')))
    ws.conditional_formatting.add('D2:D5', ColorScaleRule(start_type='min', start_color='FFFFFF',
                                                         end_type='max', end_color='107C41'))
    ws['A2'].comment = Comment('Best seller this quarter', 'Folio QA')
    ws.freeze_panes = 'A2'

    bar = BarChart()
    bar.title = 'Units by product'
    bar.add_data(Reference(ws, min_col=2, min_row=1, max_row=5), titles_from_data=True)
    bar.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
    ws.add_chart(bar, 'F2')
    line = LineChart()
    line.title = 'Total by product'
    line.add_data(Reference(ws, min_col=4, min_row=1, max_row=5), titles_from_data=True)
    ws.add_chart(line, 'F18')

    data = wb.create_sheet('Regions')
    data.append(['Region', 'Quarter', 'Amount'])
    for row in [('North', 'Q1', 100), ('South', 'Q1', 80), ('North', 'Q2', 120), ('South', 'Q2', 90), ('East', 'Q2', 60)]:
        data.append(list(row))
    pie = PieChart()
    pie.title = 'Amount by row'
    pie.add_data(Reference(data, min_col=3, min_row=1, max_row=6), titles_from_data=True)
    data.add_chart(pie, 'E2')

    pivot = wb.create_sheet('Pivot')
    pivot['A1'] = 'Sum of Amount'
    pivot['A2'] = 'Region'
    pivot['B2'] = 'Total'
    pivot['A3'] = 'East'
    pivot['B3'] = 60
    pivot['A4'] = 'North'
    pivot['B4'] = 220
    pivot['A5'] = 'South'
    pivot['B5'] = 170
    pivot['A6'] = 'Grand Total'
    pivot['B6'] = 450

    path = os.path.join(ROOT, 'xlsx-analysis.xlsx')
    wb.save(path)
    add_pivot_parts(path)


def add_pivot_parts(path):
    """Add a minimal pivot cache + pivot table for the 'Pivot' sheet (sheet3)."""
    NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    cache_def = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<pivotCacheDefinition xmlns="{NS}" xmlns:r="{REL}" r:id="rId1" refreshOnLoad="1" recordCount="5">'
        '<cacheSource type="worksheet"><worksheetSource ref="A1:C6" sheet="Regions"/></cacheSource>'
        '<cacheFields count="3">'
        '<cacheField name="Region" numFmtId="0"><sharedItems><s v="North"/><s v="South"/><s v="East"/></sharedItems></cacheField>'
        '<cacheField name="Quarter" numFmtId="0"><sharedItems><s v="Q1"/><s v="Q2"/></sharedItems></cacheField>'
        '<cacheField name="Amount" numFmtId="0"><sharedItems containsSemiMixedTypes="0" containsString="0" containsNumber="1" containsInteger="1" minValue="60" maxValue="120"/></cacheField>'
        '</cacheFields></pivotCacheDefinition>'
    )
    records = [(0, 0, 100), (1, 0, 80), (0, 1, 120), (1, 1, 90), (2, 1, 60)]
    cache_rec = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<pivotCacheRecords xmlns="{NS}" xmlns:r="{REL}" count="5">'
        + ''.join(f'<r><x v="{a}"/><x v="{b}"/><n v="{c}"/></r>' for a, b, c in records)
        + '</pivotCacheRecords>'
    )
    pivot_table = (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<pivotTableDefinition xmlns="{NS}" name="RegionSummary" cacheId="1" dataCaption="Values" updatedVersion="6" minRefreshableVersion="3" useAutoFormatting="1" itemPrintTitles="1" createdVersion="6" indent="0" outline="1" outlineData="1" multipleFieldFilters="0">'
        '<location ref="A2:B6" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/>'
        '<pivotFields count="3">'
        '<pivotField axis="axisRow" showAll="0"><items count="4"><item x="2"/><item x="0"/><item x="1"/><item t="default"/></items></pivotField>'
        '<pivotField showAll="0"/>'
        '<pivotField dataField="1" showAll="0"/>'
        '</pivotFields>'
        '<rowFields count="1"><field x="0"/></rowFields>'
        '<rowItems count="4"><i><x/></i><i><x v="1"/></i><i><x v="2"/></i><i t="grand"><x/></i></rowItems>'
        '<colItems count="1"><i/></colItems>'
        '<dataFields count="1"><dataField name="Sum of Amount" fld="2" baseField="0" baseItem="0"/></dataFields>'
        '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/>'
        '</pivotTableDefinition>'
    )

    def transform(items):
        out = []
        for name, data in items:
            text = data.decode('utf-8') if name.endswith(('.xml', '.rels')) else None
            if name == '[Content_Types].xml':
                text = text.replace('</Types>',
                    '<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml"/>'
                    '<Override PartName="/xl/pivotCache/pivotCacheRecords1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheRecords+xml"/>'
                    '<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml"/>'
                    '</Types>')
                data = text.encode('utf-8')
            elif name == 'xl/workbook.xml':
                text = text.replace('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">', '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="%s">' % REL, 1)
                text = text.replace('</workbook>', '<pivotCaches><pivotCache cacheId="1" r:id="rIdPivotCache1"/></pivotCaches></workbook>')
                data = text.encode('utf-8')
            elif name == 'xl/_rels/workbook.xml.rels':
                text = text.replace('</Relationships>', f'<Relationship Id="rIdPivotCache1" Type="{REL}/pivotCacheDefinition" Target="pivotCache/pivotCacheDefinition1.xml"/></Relationships>')
                data = text.encode('utf-8')
            elif name == 'xl/worksheets/sheet3.xml':
                text = text.replace('</worksheet>', '<pivotTableParts xmlns:r="%s" count="1"><pivotTablePart r:id="rIdPivot1"/></pivotTableParts></worksheet>' % REL)
                data = text.encode('utf-8')
            out.append((name, data))
        out.append(('xl/worksheets/_rels/sheet3.xml.rels',
                    f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdPivot1" Type="{REL}/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>'.encode()))
        out.append(('xl/pivotTables/_rels/pivotTable1.xml.rels',
                    f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>'.encode()))
        out.append(('xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels',
                    f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/pivotCacheRecords" Target="pivotCacheRecords1.xml"/></Relationships>'.encode()))
        out.append(('xl/pivotCache/pivotCacheDefinition1.xml', cache_def.encode()))
        out.append(('xl/pivotCache/pivotCacheRecords1.xml', cache_rec.encode()))
        out.append(('xl/pivotTables/pivotTable1.xml', pivot_table.encode()))
        return out

    rewrite_zip(path, transform)


# ---------------------------------------------------------------- presentations

def build_pptx_deck():
    prs = Presentation()
    prs.slide_width = PInches(13.333)
    prs.slide_height = PInches(7.5)

    s = prs.slides.add_slide(prs.slide_layouts[0])  # title
    s.shapes.title.text = 'Annual Strategy'
    s.placeholders[1].text = 'Prepared by Folio QA'
    s.notes_slide.notes_text_frame.text = 'Welcome everyone and introduce the agenda.'

    s = prs.slides.add_slide(prs.slide_layouts[1])  # title and content
    s.shapes.title.text = 'Agenda'
    tf = s.placeholders[1].text_frame
    tf.text = 'Market overview'
    tf.add_paragraph().text = 'Product roadmap'
    tf.add_paragraph().text = 'Financial plan'
    s.notes_slide.notes_text_frame.text = 'Keep this slide under two minutes.'

    s = prs.slides.add_slide(prs.slide_layouts[3])  # two content
    s.shapes.title.text = 'Comparison'
    s.placeholders[1].text_frame.text = 'Option A is cheaper'
    s.placeholders[2].text_frame.text = 'Option B is faster'

    s = prs.slides.add_slide(prs.slide_layouts[5])  # title only
    s.shapes.title.text = 'Numbers'
    table = s.shapes.add_table(3, 2, PInches(1), PInches(2), PInches(6), PInches(2)).table
    for (r, c), value in {(0, 0): 'Metric', (0, 1): 'Value', (1, 0): 'Users', (1, 1): '1200', (2, 0): 'Retention', (2, 1): '87%'}.items():
        table.cell(r, c).text = value
    shape = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, PInches(8), PInches(2), PInches(4), PInches(2))
    shape.text = 'Key takeaway'
    shape.fill.solid()
    shape.fill.fore_color.rgb = PRGB(0x0F, 0x6C, 0xBD)

    s = prs.slides.add_slide(prs.slide_layouts[6])  # blank
    box = s.shapes.add_textbox(PInches(1), PInches(1), PInches(8), PInches(1.5))
    run = box.text_frame.paragraphs[0].add_run()
    run.text = 'Thank you'
    run.font.size = PPt(40)
    run.font.bold = True
    s.shapes.add_picture(io.BytesIO(png_bytes(16, 16, (196, 62, 28))), PInches(1), PInches(3), PInches(2), PInches(2))
    s.notes_slide.notes_text_frame.text = 'Questions?'

    prs.save(os.path.join(ROOT, 'pptx-deck.pptx'))


if __name__ == '__main__':
    build_docx_report()
    build_docx_review()
    build_xlsx_analysis()
    build_pptx_deck()
    for name in sorted(os.listdir(ROOT)):
        print(name, os.path.getsize(os.path.join(ROOT, name)))
