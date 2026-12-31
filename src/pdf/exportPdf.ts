import { PDFDocument } from 'pdf-lib';
import { renderDocumentPdf } from './documentPdf';
import { renderSpreadsheetPdf, type PaperName } from './sheetPdf';
import { renderPresentationPdf } from './slidePdf';
import { parsePageRange, scalePdfPages, selectPdfPages } from './printLayout';
import { EditorState } from '../types';
import { createFontBook } from './fontBook';
import { familiesInState, defaultFontFor } from '../fonts/collect';
import { loadCustomFonts } from '../fonts/registry';


export interface PrintLayoutOptions {
  /** Paper override. Documents only support letter and a4. */
  paperSize?: PaperName;
  orientation?: 'portrait' | 'landscape';
  /** Document margins in mm. */
  margins?: Partial<{ top: number; right: number; bottom: number; left: number }>;
  /** Sheet margin in mm (all sides). */
  sheetMarginMm?: number;
  /** Percent scaling for sheets (ignored when the sheet fits to pages). */
  scalePercent?: number;
  /** Page scale applied to the finished pages, percent. 100 keeps the layout. */
  outputScalePercent?: number;
  /** Page range such as "1-3,5". Empty means all pages. */
  pageRange?: string;
  includeComments?: boolean;
  includeNotes?: boolean;
  gridlines?: boolean;
  printArea?: string;
}

export interface ExportPdfOptions extends PrintLayoutOptions {
  scope?: 'current' | 'all';
  slideIndex?: number;
  /** Clock injected by tests. The sheet footer formats this date in UTC. */
  printedAt?: Date;
}

export interface ExportPdfResult {
  bytes: Uint8Array;
  omissions: string[];
  /** Page count before a page range is applied. */
  totalPages?: number;
}

/**
 * Pure function to export Document, Spreadsheet, or Presentation to PDF bytes.
 */
export async function exportPdf(
  state: EditorState,
  options: ExportPdfOptions = {}
): Promise<ExportPdfResult> {
  const omissions: string[] = [];
  const recordOmission = (msg: string) => {
    if (!omissions.includes(msg)) {
      omissions.push(msg);
    }
  };

  const doc = await PDFDocument.create();
  await loadCustomFonts();
  const fonts = await createFontBook(doc, familiesInState(state), defaultFontFor(state.kind));

  if (state.kind === 'document') {
    await renderDocumentPdf(doc, state.documentContent, fonts, recordOmission, {
      paperSize: options.paperSize === 'a4' || options.paperSize === 'letter' ? options.paperSize : undefined,
      orientation: options.orientation,
      margins: options.margins,
      includeComments: options.includeComments,
    });
  } else if (state.kind === 'spreadsheet') {
    await renderSpreadsheetPdf(doc, state, fonts, recordOmission, {
      scope: options.scope || 'current',
      printedAt: options.printedAt ?? new Date(),
      paperSize: options.paperSize,
      orientation: options.orientation,
      marginMm: options.sheetMarginMm,
      scalePercent: options.scalePercent,
      gridlines: options.gridlines,
      printArea: options.printArea,
    });
  } else if (state.kind === 'presentation') {
    await renderPresentationPdf(doc, state, fonts, recordOmission, {
      scope: options.scope || 'all',
      slideIndex: options.slideIndex ?? 0,
      includeNotes: options.includeNotes,
      paperSize: options.paperSize,
    });
  } else {
    throw new Error(`Save as PDF is not available for ${state.kind}`);
  }

  let out = doc;
  if (options.outputScalePercent != null && Math.abs(options.outputScalePercent - 100) > 0.01) {
    out = await scalePdfPages(out, Math.max(10, Math.min(400, options.outputScalePercent)) / 100);
  }
  const totalPages = out.getPageCount();
  if (options.pageRange && options.pageRange.trim()) {
    const pages = parsePageRange(options.pageRange, totalPages);
    if (pages.length) out = await selectPdfPages(out, pages);
  }

  const bytes = await out.save();
  return { bytes, omissions, totalPages };
}
