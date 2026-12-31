# Product Specification

## 1. Product Mission

### The Rule
Folio is a private, local-first office application designed for everyday authoring and reading of documents, spreadsheets, presentations, and PDFs. User files reside exclusively on the user's personal computer and are never uploaded, analyzed, or synchronized to external cloud services.

### The Reason
Users require a fast, distraction-free office suite that respects privacy, opens immediately without mandatory account sign-ins, and functions identically offline.

### The Check
Automated network activity auditing confirms zero outgoing HTTP requests, web sockets, or remote telemetry during application runtime.

---

## 2. Supported Formats Matrix

### The Rule
Folio must support opening and saving the following formats according to their capabilities:

| Format | Category | In | Out | Fallback / Engine |
| --- | --- | --- | --- | --- |
| `.docx` | Document | Yes | Yes | Custom XML parser; Mammoth fallback on read; docx builder on write |
| `.odt` | Document | Yes | Yes | Custom ZIP/XML parser and builder |
| `.rtf` | Document | Yes | Yes | RTF tokenizer/parser and RTF serializer |
| `.txt` | Document | Yes | Yes | UTF-8 text decoder/encoder |
| `.md` | Document | Yes | Yes | markdown-it on read; Turndown on write |
| `.html`, `.htm` | Document | Yes | Yes | DOMPurify parser on read; HTML serializer on write |
| `.xlsx` | Spreadsheet | Yes | Yes | ExcelJS workbook parser and exporter |
| `.csv` | Spreadsheet | Yes | Yes | RFC 4180 CSV parser and serializer |
| `.tsv` | Spreadsheet | Yes | Yes | Tab-delimited parser and serializer |
| `.pptx` | Presentation | Yes | Yes | Open XML slide parser; PptxGenJS exporter |
| `.pdf` | Viewer | Yes | No | PDF.js rendering canvas (viewer in, original bytes out) |

Binary Office 97–2003 formats (`.doc`, `.xls`, `.ppt`) and macro-enabled files (`.docm`, `.xlsm`, `.pptm`) are handled as restricted formats:
- Legacy binaries must be refused with an explicit diagnostic message instructing the user to convert to modern Open XML.
- Macro-enabled files may be imported for viewing and editing, but their macro code is stripped and never executed.

### The Reason
Supporting modern open standards (Open XML, ODF, plain text, RFC 4180) ensures interoperability with modern operating systems and productivity applications without burdening the codebase with legacy binary OLE compound file parsers.

### The Check
`tests/detect.test.ts`, `tests/open_save.test.ts`, and `tests/docx.test.ts` verify correct classification, reading, writing, and rejection.

---

## 3. Explicit Non-Goals

### The Rule
The following capabilities remain outside the scope of Folio:
1. Folio-hosted collaboration services. Experimental collaborative document editing exists, but it is off by default and runs over a relay or peer connection chosen by the user (see [`../docs/collaboration.md`](../docs/collaboration.md)).
2. Office macro engines (VBA, VBScript). Folio's own JavaScript plugins and macros are sandboxed and are not VBA (see [`../docs/plugins.md`](../docs/plugins.md)).
3. Folio-operated cloud storage or account management. Optional sync uses a folder, a WebDAV server, or the user's own OneDrive or Google Drive OAuth client (see [`../docs/sync.md`](../docs/sync.md)).
4. Legacy Office 97–2003 binary parsers (`.doc`, `.xls`, `.ppt`).
5. Total Commander binary plugins (WCX/WFX). File drive rules are in [`file-drive.md`](./file-drive.md).

Note: Local offline document reviewing (comments and Track Changes), spreadsheet charts and pivot tables, slide transitions, animations, Presenter View, one local mp4 per slide, and local PDF annotations, form filling, and desktop OS OCR are supported offline capabilities.

### The Reason
Folio prioritizes local-first privacy, reliability, and offline execution without external cloud services, remote accounts, or macro security risks.

### The Check
Codebase review verifies no VBA interpreters or drive plugin host exist in the dependencies or source tree. Collaboration code (`src/collab/`) stays inactive unless the experimental flag is on, and nothing connects without an explicit user action. The desktop File drive may open user-initiated FTP/FTPS/SFTP sessions.

