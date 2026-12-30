import JSZip from 'jszip';
import { DocumentKind, SupportedFormat } from '../types';
import { sniffRasterKind } from '../media/clipboardRaster';

export interface FileDetectionResult {
  kind: DocumentKind;
  format: SupportedFormat;
  isLegacyBinary?: boolean;
  isMacroFile?: boolean;
  errorMessage?: string;
}

const SOFTMAKER_PACKAGES: Record<string, { kind: DocumentKind; format: SupportedFormat; part: string }> = {
  tmd: { kind: 'document', format: 'tmdx', part: 'word/document.xml' },
  tmdx: { kind: 'document', format: 'tmdx', part: 'word/document.xml' },
  pmd: { kind: 'spreadsheet', format: 'pmdx', part: 'xl/workbook.xml' },
  pmdx: { kind: 'spreadsheet', format: 'pmdx', part: 'xl/workbook.xml' },
  prd: { kind: 'presentation', format: 'prdx', part: 'ppt/presentation.xml' },
  prdx: { kind: 'presentation', format: 'prdx', part: 'ppt/presentation.xml' },
};

function softMakerFailure(ext: string): FileDetectionResult {
  const meta = SOFTMAKER_PACKAGES[ext];
  return {
    kind: meta.kind,
    format: meta.format,
    errorMessage: `Folio cannot open this .${ext} file. It is not a package Folio can read.`,
  };
}

const EXTENSION_MAP: Record<string, { kind: DocumentKind; format: SupportedFormat }> = {
  // Document
  docx: { kind: 'document', format: 'docx' },
  odt: { kind: 'document', format: 'odt' },
  rtf: { kind: 'document', format: 'rtf' },
  txt: { kind: 'document', format: 'txt' },
  md: { kind: 'document', format: 'md' },
  markdown: { kind: 'document', format: 'md' },
  html: { kind: 'document', format: 'html' },
  htm: { kind: 'document', format: 'html' },

  // Spreadsheet
  xlsx: { kind: 'spreadsheet', format: 'xlsx' },
  csv: { kind: 'spreadsheet', format: 'csv' },
  tsv: { kind: 'spreadsheet', format: 'tsv' },

  // Presentation
  pptx: { kind: 'presentation', format: 'pptx' },

  // PDF
  pdf: { kind: 'pdf', format: 'pdf' },
};

const IMAGE_EXTENSIONS: Record<string, SupportedFormat> = {
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  gif: 'gif',
  webp: 'webp',
  bmp: 'bmp',
  svg: 'svg',
};

function imageFromMagic(buffer: ArrayBuffer): SupportedFormat | null {
  const bytes = new Uint8Array(buffer);
  const kind = sniffRasterKind(bytes);
  if (!kind) return null;
  if (kind === 'jpeg') return 'jpg';
  if (kind === 'bmp') {
    if (bytes.length < 18) return null;
    const header = bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24);
    if (header !== 12 && header !== 40 && header !== 108 && header !== 124) return null;
  }
  return kind;
}

function looksLikeSvg(buffer: ArrayBuffer): boolean {
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 512)))
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (head.startsWith('<svg')) return true;
  if (head.startsWith('<?xml') && head.includes('<svg')) return true;
  return head.startsWith('<!doctype svg');
}

/**
 * Checks for Microsoft Office 97-2003 OLE Compound Binary signature: D0 CF 11 E0 A1 B1 1A E1
 */
export function isOleBinary(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 8) return false;
  const bytes = new Uint8Array(buffer, 0, 8);
  return (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

/**
 * Checks for PK zip header: 50 4B 03 04
 */
export function isZipBinary(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * Detects format and kind from file name, extension, and binary header inspection.
 */
export async function detectFileType(
  fileName: string,
  buffer?: ArrayBuffer
): Promise<FileDetectionResult> {
  const parts = fileName.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts.pop() || '' : '';

  // 1. Check legacy binary files
  if (ext === 'doc' || ext === 'xls' || ext === 'ppt') {
    return {
      kind: ext === 'doc' ? 'document' : ext === 'xls' ? 'spreadsheet' : 'presentation',
      format: (ext === 'doc' ? 'docx' : ext === 'xls' ? 'xlsx' : 'pptx') as SupportedFormat,
      isLegacyBinary: true,
      errorMessage: `Legacy Office binary format (.${ext}) is not supported. Please open this file in Microsoft Office or LibreOffice and save it as modern .${ext === 'doc' ? 'docx' : ext === 'xls' ? 'xlsx' : 'pptx'} or export as plain text.`,
    };
  }

  // 2. Check macro files (.docm, .xlsm, .pptm)
  if (ext === 'docm' || ext === 'xlsm' || ext === 'pptm') {
    const fallbackFormat = ext === 'docm' ? 'docx' : ext === 'xlsm' ? 'xlsx' : 'pptx';
    const fallbackKind = ext === 'docm' ? 'document' : ext === 'xlsm' ? 'spreadsheet' : 'presentation';
    return {
      kind: fallbackKind as DocumentKind,
      format: fallbackFormat as SupportedFormat,
      isMacroFile: true,
    };
  }

  // 3. SoftMaker packages share Open XML parts. The extension stays the format.
  // Older .tmd/.pmd/.prd open only when that part is present. Anything else is a Folio error.
  if (SOFTMAKER_PACKAGES[ext]) {
    const meta = SOFTMAKER_PACKAGES[ext];
    if (!buffer) {
      return { kind: meta.kind, format: meta.format };
    }
    if (!isZipBinary(buffer)) {
      return softMakerFailure(ext);
    }
    try {
      const zip = await JSZip.loadAsync(buffer);
      if (zip.file(meta.part)) {
        return { kind: meta.kind, format: meta.format };
      }
    } catch {
      return softMakerFailure(ext);
    }
    return softMakerFailure(ext);
  }

  // 4. Inspect binary if provided
  if (buffer) {
    if (isOleBinary(buffer)) {
      return {
        kind: 'document',
        format: 'docx',
        isLegacyBinary: true,
        errorMessage: `This file appears to be an older binary Office document (97-2003 format). Folio requires modern Open XML format (.docx, .xlsx, .pptx) or open standards (.odt, .csv, .md).`,
      };
    }

    if (isZipBinary(buffer)) {
      try {
        const zip = await JSZip.loadAsync(buffer);
        if (zip.file('word/document.xml')) {
          return { kind: 'document', format: 'docx' };
        }
        if (zip.file('xl/workbook.xml')) {
          return { kind: 'spreadsheet', format: 'xlsx' };
        }
        if (zip.file('ppt/presentation.xml')) {
          return { kind: 'presentation', format: 'pptx' };
        }
        if (zip.file('content.xml') && (zip.file('mimetype') || zip.file('styles.xml'))) {
          return { kind: 'document', format: 'odt' };
        }
      } catch {
        // Zip read failed, fall through to extension match
      }
    }

    // Check PDF header %PDF-
    if (buffer.byteLength >= 5) {
      const headerStr = String.fromCharCode(...new Uint8Array(buffer, 0, 5));
      if (headerStr === '%PDF-') {
        return { kind: 'pdf', format: 'pdf' };
      }
    }

    const sniffed = imageFromMagic(buffer);
    if (sniffed) return { kind: 'image', format: sniffed };
  }

  if (IMAGE_EXTENSIONS[ext]) {
    if (ext === 'svg' && (!buffer || looksLikeSvg(buffer))) {
      return { kind: 'image', format: 'svg' };
    }
    if (!buffer) return { kind: 'image', format: IMAGE_EXTENSIONS[ext] };
    return {
      kind: 'image',
      format: IMAGE_EXTENSIONS[ext],
      errorMessage: `Folio cannot open this .${ext} file. It is not a picture Folio can read.`,
    };
  }

  // 5. Fallback to extension mapping
  if (EXTENSION_MAP[ext]) {
    return EXTENSION_MAP[ext];
  }

  // Default fallback
  return {
    kind: 'document',
    format: 'txt',
  };
}

