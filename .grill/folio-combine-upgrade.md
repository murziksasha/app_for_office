# Grill: Folio combine upgrade
Date: 2026-11-30

## Intent
Turn Folio into a local-first suite for text, PDF, spreadsheets, slides, and images. File bytes stay on the machine.

## Constraints
- No server, cloud, telemetry, or remote image fetches.
- UI strings go through `en.json` and `uk.json`.
- New copy uses Document, Spreadsheet, and Presentation.
- SVG is not inserted from the clipboard or the picture picker.
- Clipboard pictures are PNG, JPEG, GIF, or WebP, at most 8 MB. WebP is converted to PNG before it is stored, because docx image runs have no WebP type.
- PDF bytes are immutable today: `applyEdit` forces `isDirty: false` for `kind === 'pdf'`.

## Key decisions
- Decision: ship the corrected order A → B → remainder of F → E → missing templates → C. Reason: the user confirmed that order. Alternative considered: slice A only, or image viewer first.
- Decision: block A includes docx body image export, not only a paste handler. Reason: `exportDocx` previously wrote pictures only in headers and footers, so a pasted picture disappeared on save. Alternative considered: paste into the editor and leave save for later.
- Decision: block C is last. Reason: `DocumentKind = 'image'` touches detection, open, save, drafts, the ribbon, and file associations. Alternative considered: start with the image viewer.
- Decision: block D is not a new template system. Reason: six templates already exist and open from Backstage. Later work adds only the missing ones through `TEMPLATES` and i18n. Alternative considered: a parallel `templateData.ts`.
- Decision: block B must mark the PDF tab dirty when bytes change. Reason: merge, split, and rotate replace `pdfData`, and the current dirty rule would drop that work on close.

## Surfaced assumptions
- `@tiptap/extension-image` is installed with `allowBase64: true`, and Insert → Picture already stores a data URL. It does not handle clipboard images.
- `pdf-lib` is already a dependency. The PDF ribbon is only the File tab. There is no annotation layer to build in block B.
- Find already exists inside each editor. Cross-tab search has to walk stored models. `findTextRanges` takes a ProseMirror node, not `JSONContent`.
- Spreadsheet print setup already has fit-to-width, repeat header row, and gridlines. The remainder is header text, footer text, and fit-to-pages.
- Templates already shipped: report, resume, budget, invoice, pitch (3 slides), review. Start screen does not list them. Backstage does.
- Shell associations stay as they are until block C. That block updates `Agents.md` and `tauri.conf.json` together.

## Open questions
- None for the order. Block B dialog copy and the exact page-range grammar are still open when that block starts.

## Out of scope
- PDF annotations.
- A second template store.
- Image file associations and `DocumentKind = 'image'` until block C.
- Fetching remote images found in pasted HTML.
