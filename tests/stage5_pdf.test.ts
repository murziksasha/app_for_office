import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument } from 'pdf-lib';
import {
  addPdfHighlight,
  addPdfNoteOrText,
  addPdfSignaturePng,
  fillPdfFormFields,
  listPdfFormFields,
} from '../src/pdf/pdfTools';
import { PdfFormsModal, PdfOcrModal, PdfSignatureModal } from '../src/pdf/PdfSignatureModal';
import { PdfToolsPane } from '../src/shell/ribbon/pdfRibbon';
import { ocrImageBytes } from '../src/platform';
import '../src/i18n/instance';

async function sampleBlankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return new Uint8Array(await doc.save());
}

async function sampleFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const form = doc.getForm();

  const fullName = form.createTextField('fullName');
  fullName.addToPage(page, { x: 50, y: 700, width: 200, height: 24 });

  const agree = form.createCheckBox('agreeTerms');
  agree.addToPage(page, { x: 50, y: 650, width: 18, height: 18 });

  const role = form.createDropdown('role');
  role.addOptions(['Viewer', 'Editor', 'Admin']);
  role.select('Viewer');
  role.addToPage(page, { x: 50, y: 600, width: 160, height: 24 });

  return new Uint8Array(await doc.save());
}

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('Stage 5: PDF Annotations, Ink Signature, AcroForm Filling & Offline OCR Bridge', () => {
  it('adds highlight rectangles, sticky notes, freetext callouts, and PNG ink signatures to PDF bytes', async () => {
    const base = await sampleBlankPdf();

    const highlighted = await addPdfHighlight(base, {
      pageIndex: 0,
      xPct: 15,
      yPct: 20,
      widthPct: 30,
      heightPct: 4,
    });
    expect(highlighted.byteLength).toBeGreaterThan(base.byteLength);

    const noted = await addPdfNoteOrText(highlighted, {
      pageIndex: 0,
      xPct: 20,
      yPct: 35,
      text: 'Verify Q4 total & Привіт', // tests non-WinAnsi fallback safety too
      kind: 'note',
    });
    expect(noted.byteLength).toBeGreaterThan(highlighted.byteLength);

    const freetext = await addPdfNoteOrText(noted, {
      pageIndex: 0,
      xPct: 40,
      yPct: 50,
      text: 'APPROVED',
      kind: 'freetext',
    });
    expect(freetext.byteLength).toBeGreaterThan(noted.byteLength);

    const signed = await addPdfSignaturePng(freetext, {
      pageIndex: 0,
      xPct: 60,
      yPct: 75,
      widthPct: 24,
      heightPct: 9,
      pngDataUrl: TINY_PNG_DATA_URL,
    });
    expect(signed.byteLength).toBeGreaterThan(freetext.byteLength);

    const reloaded = await PDFDocument.load(signed);
    expect(reloaded.getPageCount()).toBe(1);
  });

  it('lists and fills AcroForm text, checkbox, and dropdown fields and persists across save', async () => {
    const pdf = await sampleFormPdf();
    const fields = await listPdfFormFields(pdf);
    expect(fields.map((f) => f.name)).toEqual(['fullName', 'agreeTerms', 'role']);
    expect(fields.map((f) => f.kind)).toEqual(['text', 'checkbox', 'dropdown']);

    const filled = await fillPdfFormFields(pdf, {
      fullName: 'Ada Lovelace',
      agreeTerms: true,
      role: 'Admin',
    });

    const after = await listPdfFormFields(filled);
    expect(after.find((f) => f.name === 'fullName')?.value).toBe('Ada Lovelace');
    expect(after.find((f) => f.name === 'agreeTerms')?.value).toBe(true);
    expect(after.find((f) => f.name === 'role')?.value).toBe('Admin');
  });

  it('renders PDF Tools ribbon, Signature/Forms/OCR modals, and browser offline OCR guard', async () => {
    const ribbonHtml = renderToStaticMarkup(React.createElement(PdfToolsPane, {}));
    expect(ribbonHtml).toContain('Highlight');
    expect(ribbonHtml).toContain('Signature');
    expect(ribbonHtml).toContain('OCR Page');

    const sigHtml = renderToStaticMarkup(
      React.createElement(PdfSignatureModal, { open: true, onCancel: () => {}, onApply: () => {} })
    );
    expect(sigHtml).toContain('pdf-signature-modal');

    const formHtml = renderToStaticMarkup(
      React.createElement(PdfFormsModal, {
        open: true,
        fields: [{ name: 'email', kind: 'text', value: 'user@local' }],
        onClose: () => {},
        onSaveValues: () => {},
      })
    );
    expect(formHtml).toContain('user@local');

    const ocrHtml = renderToStaticMarkup(
      React.createElement(PdfOcrModal, {
        open: true,
        running: false,
        text: 'Invoice #1042',
        onClose: () => {},
        onCreateDocument: () => {},
      })
    );
    expect(ocrHtml).toContain('Invoice #1042');

    await expect(ocrImageBytes(new Uint8Array([1, 2, 3]))).rejects.toThrow(/desktop/i);
  });
});
