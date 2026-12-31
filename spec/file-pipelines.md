# File Pipelines Specification

This document details the import, export, fallback behavior, and fixture requirements for every supported format.

---

## 1. Word Documents (`.docx`)

- **Read Pipeline**: Decompressed via `JSZip`. `word/document.xml` is parsed with `fast-xml-parser` extracting paragraphs, runs, headings, tables, and images into HTML. When `word/styles.xml` is present, `docDefaults` and named styles (`Normal`, `Heading 1`–`Heading 6`, `Title`, `Subtitle`) are resolved onto runs lacking direct font, size, color, bold, or italic. Paragraph `w:pPr/w:pStyle/@w:val` is read and mapped to `data-style-name` attributes (`Normal`, `Title`, `Heading 1`–`Heading 6`, `Quote`). Paragraph `w:spacing/@w:line` is read as `lineSpacing` when `w:lineRule` is `auto`. A zero-byte file or an empty package yields one empty paragraph and the resolved or default page setup. `sectPr` page size, orientation (`w:pgSz/@w:orient`), columns (`w:cols/@w:num`), and margins are read. Portrait and landscape Letter and A4 are preserved natively. Missing section properties use the default page setup. `word/header*.xml` and `word/footer*.xml` are parsed via section references: line 0 maps tabs or single 3-cell table into left/center/right zones, floating logo into left zone, and later paragraphs into full-width lines. Mapped stories are stored in `doc.attrs.chrome`. `word/footnotes.xml` is parsed when present, mapping `<w:footnote>` definitions and `<w:footnoteReference>` runs into document footnotes and inline reference markers.
- **Mammoth Fallback**: If the custom XML parser fails or encounters corrupt markup, the file is automatically processed using `mammoth.convertToHtml` as a resilient fallback. The import report records `fallbackUsed: true`.
- **Write Pipeline**: Exported using the `docx` library, translating HTML nodes into native Open XML paragraphs, tables, images, and text runs. `w:pStyle` is written from `styleName` attributes (`Title`, `Heading1`–`Heading6`, `Quote`, `Normal`). Other formats keep the node shape and omit the style name. `spacing.line` is written from `lineSpacing` (240 twips per line). The section page size, orientation, multi-column count (`w:cols`), and margins are written from the document `pageSetup`. Document chrome is written into native headers and footers; line 0 is written as a borderless 1-row 3-cell table for round-trip fidelity, and page fields are real PAGE and NUMPAGES fields. Footnotes are serialized into `word/footnotes.xml` and referenced via native `FootnoteReferenceRun` elements. ODT, RTF, HTML, Markdown, and plain text stay body-only; saving one of those with chrome adds an omission warning.
- **Skipped Features**: VBA macros, complex shape drawing art, SmartArt diagrams, tracked revision history, odd/even headers, extra sections, multi-row header tables, extra floating shapes, EMF/WMF images, and unsupported fields (reported as diagnostic warnings on import).
- **Fixtures**: `fixtures/sample.docx`, `fixtures/empty.docx`, and `fixtures/styles_sample.docx`.
- **Failure Behavior**: Never present a blank document with no report. Any unparseable file triggers an `ImportReport` with diagnostic notices.

---

## 2. OpenDocument Text (`.odt`)

- **Read Pipeline**: Decompressed via `JSZip`. `content.xml` is parsed into semantic HTML. Paragraph `fo:line-height` is mapped as percentage (`115%`, `150%`, `200%`) onto `lineSpacing`. Page width, height, margins, orientation, and column count are read from `styles.xml` when present, otherwise from `content.xml`. Inline `<text:note>` elements are parsed into document footnotes and inline reference markers.
- **Write Pipeline**: Repackaged into an ODF container ZIP with valid `mimetype`, `META-INF/manifest.xml`, and `content.xml`. Paragraph line-height is written as `fo:line-height` percentage. `styles.xml` stores the document page size, orientation, multi-column count (`style:columns`), and margins. Document footnotes are serialized inline as standard `<text:note>` elements with `<text:note-citation>` and `<text:note-body>`.
- **Skipped Features**: Complex frame styles, embedded OLE objects.
- **Fixture**: `fixtures/sample.odt`.

---

## 3. Rich Text Format (`.rtf`)

- **Read Pipeline**: Tokenized with an RTF control-word parser translating font tables, color tables, and formatting groups into HTML.
- **Write Pipeline**: Serialized into standard RTF 1.5 syntax with ANSI color and font tables.
- **Skipped Features**: Embedded binary picture streams, drawing objects.
- **Fixture**: `fixtures/sample.rtf`.

---

## 4. Markdown (`.md`)

- **Read Pipeline**: Parsed using `markdown-it` with table and strikethrough extensions into sanitized HTML.
- **Write Pipeline**: Serialized using `TurndownService` into standard CommonMark/GFM markdown.
- **Skipped Features**: Raw non-standard HTML embeds.
- **Fixture**: `fixtures/sample.md`.

---

## 5. HTML (`.html`, `.htm`)

- **Read Pipeline**: Sanitized using `DOMPurify` to eliminate scripts, then parsed directly into `DocumentModel`.
- **Write Pipeline**: Serialized as a clean HTML5 standalone document with UTF-8 encoding and responsive typography styling.
- **Skipped Features**: JavaScript `<script>` execution, external style sheet references, `<iframe>` elements.
- **Fixture**: `fixtures/sample.html`.

---

## 6. Plain Text (`.txt`)

- **Read Pipeline**: Decoded as UTF-8, split by line breaks, and converted to paragraph blocks.
- **Write Pipeline**: Extracted as plain text with preserved line breaks.
- **Skipped Features**: Rich text styling.
- **Fixture**: `fixtures/sample.txt`.

---

## 7. Excel Spreadsheets (`.xlsx`)

- **Read Pipeline**: Loaded via `ExcelJS.Workbook`, iterating worksheets, rows, cells, formulas, and styles into FortuneSheet matrix data. Merged cells, row heights, freeze panes, cell borders, underline, wrap, tab color, conditional formatting rules, data-validation lists, page setup, and autofilter ranges are kept. Sheet names, including quoted numeric names and Cyrillic names, are kept. Formula text is kept. Import recalculates known formulas in `src/spreadsheet/formula/eval.ts` across sheets, including `SUM`, `SUMIF`, `SUMIFS`, `COUNTIF`, `COUNTIFS`, `IF`, `IFERROR`, `IFNA`, `AND`, `OR`, `MAX`, `ROUND`, `ROUNDUP`, `VLOOKUP` and `MATCH` with an exact match, `INDEX`, `DATE`, `DAY`, `MONTH`, `YEAR`, `WEEKDAY`, `TEXT` for `ddd`, `dd`, `mm`, and `yyyy`, arithmetic, and references such as `'1'!A4`. A sheet span such as `'1:31'!A1` or `'1:31'!A1:B10` is the cells on every tab from the start name through the end name, in tab order. `SUM`, `COUNT`, `COUNTA`, `AVERAGE`, `MIN`, `MAX`, `SUMIF`, `SUMIFS`, `COUNTIF`, and `COUNTIFS` accept that span as a direct argument. A missing end name is `#REF!`. Blank cells and text in that span are left out of a numeric sum. An error in a spanned cell is the formula result. A span in any other position, including a bare `='1:31'!A1` and a span inside an expression such as `SUM('1:31'!A1+1)`, keeps its cached value and is named on the import report. A circular formula is `#CYCLE!`. `IF`, `IFERROR`, and `IFNA` do not calculate the branch they do not take. After an edit, only formulas that depend on the changed cells are recalculated, including a formula whose span covers the edited sheet. A blank cell equals `""` in `IF`. A function the evaluator does not provide keeps its cached value and is named on the import report. Date cells are stored as Excel serial numbers with display text in `m`. An unknown number format keeps the file's display text and the original format code. A theme color is taken only from the workbook color scheme. List validations keep a literal list or a cross-sheet range. `cellIs` rules keep greater-than, less-than, and equal, including a fill and a font color. Landscape, fit-to-page, and `paperSize` are stored on `printSetup`. A workbook name that is one range or a constant is stored beside the sheets and substituted when a formula uses that name. A name that points at another file, a single sheet, or any other formula is reported and is not calculated.
- **Write Pipeline**: Serialized via `ExcelJS.Workbook` into modern Open XML spreadsheet packages, including merges, row heights, freeze panes, borders, underline, wrap, sheet tab colors, conditional formatting rules (greater, less, and equal, with fill and font color), one list validation per rectangle (literal or range formula), page orientation, fit-to-page, and `paperSize`, cached formula results, `fullCalcOnLoad`, the autofilter range, and workbook names that are one range or a constant. A conditional color is written on the rule, not as the cell's own fill or font color. Parts that are not in the sheet model are not written back.
- **Skipped Features**: VBA macros (not run), pivot tables, charts (reported, not drawn), dynamic external data connections, sheet spans that the evaluator does not calculate, drawings, names that point at another file, and names that are not one range or a constant.
- **Fixture**: `fixtures/sample.xlsx`.

---

## 8. CSV & TSV (`.csv`, `.tsv`)

- **Read Pipeline**: Parsed using RFC 4180 rules, handling multiline quoted cells and escape characters.
- **Write Pipeline**: Serialized into comma or tab-delimited text with proper quotation escaping.
- **Skipped Features**: Multi-sheet workbooks (only active sheet exported), cell formatting colors/fonts.
- **Fixtures**: `fixtures/sample.csv`, `fixtures/sample.tsv`.

---

## 9. PowerPoint Presentations (`.pptx`)

- **Read Pipeline**: Decompressed via `JSZip`, parsing `ppt/slides/slide{N}.xml` and relationship files into `PresentationModel`. Slide size is mapped by aspect ratio to `16:9`, `16:10`, or `4:3` (with a warning for non-standard aspect ratios). Preset geometries map to rect, roundRect, ellipse, triangle, and line (including straight connectors); other presets convert to rectangle with an import warning. Text speaker notes are read from body placeholders in `ppt/notesSlides/`, skipping thumbnail placeholders. Tables (`p:graphicFrame` / `a:tbl`) are read into uniform `rows: string[][]` with merged cells simplified to empty cells (warning once per slide) and cell styles/borders dropped (warning once). The first mp4 on each slide is kept. Further videos, videos that are not mp4, and audio that is not inside a video are reported and left out.
- **Write Pipeline**: Generated using `PptxGenJS` into valid Open XML presentation packages, matching slide layout (`LAYOUT_16x9`, `LAYOUT_16x10`, or `LAYOUT_4x3`), shapes, tables, and notes via `addNotes`. One mp4 per slide is preserved. Bytes are written aside and then replace the previous file, so a failed write leaves that file in place.
- **Skipped Features**: 3D animations, transition audio effects, speaker notes recorded narration audio, extra videos, non-mp4 video, standalone audio, table cell fills/borders/nested graphics.
- **Fixture**: `fixtures/sample.pptx`.

---

## 10. PDF (`.pdf`)

- **Read Pipeline**: Rendered in a canvas viewer using `pdfjs-dist` with page navigation and zoom controls.
- **Write Pipeline**: Native PDF vector editing is out of scope; viewing only. Saving a PDF tab re-exports the exact original PDF bytes.
- **Text Extraction ("Edit as Document")**: Pure function over PDF bytes. Text fragments are clustered onto baselines, ordered left-to-right, and grouped into paragraphs when the vertical gap exceeds the line height. Lines are joined with spaces, keeping a trailing hyphen. A short line whose size is at least 1.4× the page's median glyph size becomes `h2`; at 1.8× it becomes `h1`. A longer or smaller line stays a paragraph. A line that starts with a bullet, or with `1.` / `1)` followed by a space, becomes a list item; neighbors of the same kind form one list. Bold and italic are applied only from pdf.js font flags or a `Bold` / `Italic` / `Oblique` token in the font name. The same text in the top or bottom 12% of the page on two or more pages is dropped, and a line in that band that is only a page number is dropped; a one-page address stays. Embedded JPEG/PNG (and Flate RGB that decodes to pixels) are inserted as PNG images in vertical reading order. Masks, vector art, JPEG 2000, and CCITT are counted as skipped images and do not cancel the text. A page with a wide empty vertical gap is still read in position order, and the ImportReport names that page. Tables are not reconstructed. If every page is Letter or A4, including landscape, the new document uses that page size; any other or mixed size keeps Folio's default and is reported. Pages with neither text nor a readable image are skipped. If nothing remains, no tab opens. The opened PDF tab stays a viewer and still saves its original bytes.
- **Failure Behavior**: Corrupt or password-protected PDF files display an in-viewport error banner ("This PDF is protected or unreadable") rather than crashing the shell or prompting for a password. Edit as Document remains unavailable.

---

## 11. Save as PDF and Print Pipeline

- **Trigger & Scope**: Print (`Ctrl+P`) and Save as PDF on Document, Spreadsheet, and Presentation editors open the unified **Print / Export to PDF** dialog (`src/shell/PrintExportDialog.tsx`). The dialog has a live preview rendered from the same PDF bytes that will be printed or saved, and offers: what to print (current or all sheets/slides), page range (`1-3, 5`, `3-`), orientation, paper size (A4, Letter; sheets also Legal, A3, A5), margins (from document, normal, narrow, wide), scale (25–200%), include comments (documents), include speaker notes (slides), and gridlines (sheets). PDF and picture tabs keep the previous print path.
- **Write Pipeline**: Built entirely in memory using `pdf-lib` and `@pdf-lib/fontkit` (`src/pdf/exportPdf.ts` delegates to `documentPdf.ts`, `sheetPdf.ts`, and `slidePdf.ts`). Folio embeds the faces used by the document, plus Noto Sans and Noto Serif, when the font license allows embedding. Subsets are written with even glyph offsets (`src/pdf/fontkitSafe.ts` pads odd-length glyphs), which fixes glyphs that otherwise rendered as empty boxes in PDF viewers. The caller writes the file to the chosen path via platform I/O only after complete byte generation succeeds. The active tab's path, format, name, and clean/dirty state remain unchanged.
- **Printing**: The dialog's Print action renders the generated PDF pages to images (`src/pdf/printPages.ts`) and prints them through the webview/system print dialog, each with its own `@page` size. Printed pages are therefore identical to the exported PDF and to the preview.
- **Document Export**: Page size (Letter or A4), orientation, and the four margins come from `pageSetup`, unless the dialog overrides them. Layout follows the editor styles: Noto Serif 11pt body with 1.15 line spacing and 0.8em paragraph spacing, headings 24/18/14pt, Title style, alignment (including justify), indents, spacing before/after, font size, color, highlight, strike, super/subscript, links (as PDF link annotations), lists with nested markers, block quotes, code blocks, horizontal rules, images (with stored size; GIF/WebP/SVG are rasterized in the browser), tables (header shading, cell fills, column widths, col/row spans, repeated header row across pages), equations (as formatted text), TOC entries with dot leaders and links to headings, footnotes at the end, and headers/footers including first-page variants and page fields. Page breaks start a new page. Section breaks start a new page and apply the section orientation and column count (1–3 columns). Tracked insertions and deletions are drawn as on screen. With **Include comments**, a comments page is appended.
- **Spreadsheet Export**: Paper and orientation come from the sheet print setup (Excel paper codes 1 Letter, 5 Legal, 8 A3, 9 A4, 11 A5) or the dialog. The used range, or the stored print area (`printSetup.printArea`, imported from and written to xlsx), is laid out with the on-screen column widths and row heights. Displayed text (`m` or `v`) is written, formula strings are omitted. Fit-to-width, fit-to-N-pages, lock column widths, a stored or dialog scale, gridlines, repeated header row, header/footer text, and the page footer are honored. Manual row breaks (`printSetup.rowBreaks`, from xlsx) start new pages. Merged cells, alignment, wrapping, underline, cell font size, and hidden rows/columns are respected. Charts are drawn on the page that contains their anchor. Scope can be the current sheet or all sheets.
- **Presentation Export**: One slide per page at the slide's own size (960px canvas: 720 × 405pt for 16:9, 720 × 450pt for 16:10, 720 × 540pt for 4:3). Slide text, shapes, images, tables, rotation, and opacity are drawn as on the canvas. Videos are omitted and recorded. With **Include speaker notes**, each page is a portrait notes page: the slide on top and its notes underneath.
- **Page range and scale**: A page range is applied after layout. For documents and slides the scale setting scales finished pages around the page center; for sheets it changes the sheet scale unless the sheet fits to pages.
- **Omissions & Fallback**: A missing glyph is taken from Noto Sans. A character in no bundled face is skipped and recorded as `No bundled font contains U+XXXX`. Restricted embedding, a missing family, an unsupported face, and a simulated bold or italic style are recorded on the export report. Non-embeddable images are omitted and recorded. Folio displays a notice summarizing any omissions after writing. Export or write failures leave no file on disk.

---

## 12. SoftMaker packages (`.tmdx`, `.pmdx`, `.prdx`, and older `.tmd`, `.pmd`, `.prd`)

- **Read Pipeline**: `.tmdx` and a ZIP `.tmd` that contains `word/document.xml` use the Document importer. `.pmdx` and a ZIP `.pmd` that contains `xl/workbook.xml` use the Spreadsheet importer. `.prdx` and a ZIP `.prd` that contains `ppt/presentation.xml` use the Presentation importer. The format stays `tmdx`, `pmdx`, or `prdx`. A saved package may be plainer than the original. Skipped pieces stay on the import report.
- **Older Packages**: Opening `.tmd`, `.pmd`, or `.prd` clears the save path, renames the tab to `.tmdx`, `.pmdx`, or `.prdx`, and leaves the tab dirty. The first Save asks for a path. The original file is never overwritten. A recent entry may still point at the original path.
- **Failure Behavior**: A binary file, or a ZIP without the matching part, shows `Folio cannot open this .ext file. It is not a package Folio can read.` and does not open. That message is separate from the Office 97–2003 message. There is no binary parser.
- **Write Pipeline**: Save and Save As call the existing Document, Spreadsheet, and Presentation exporters. The extension on the name stays `.tmdx`, `.pmdx`, or `.prdx`. Save As offers those three formats. Windows file associations are unchanged, so a double-click stays with the program that already owns the extension.
- **Fixtures**: `fixtures/hello.tmdx`, `fixtures/New Документ PlanMaker.pmdx`, `fixtures/New Документ Presentations.prdx`, and `fixtures/sample_binary.tmd`.
