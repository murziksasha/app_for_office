import {
  Document,
  LevelFormat,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  BorderStyle,
  Packer,
  ExternalHyperlink,
  Header,
  Footer,
  PageNumber,
  ImageRun,
  TableOfContents,
  FootnoteReferenceRun,
  PageOrientation,
  InsertedTextRun,
  DeletedTextRun,
  CommentRangeStart,
  CommentRangeEnd,
  CommentReference,
  TextWrappingType,
  TabStopType,
  TabStopPosition,
  ShadingType,
} from 'docx';
import type { JSONContent } from '@tiptap/core';
import type { FileMetadata } from '../../types';
import type { DocumentComment } from '../extensions/review';
import { formatMathDisplay } from '../extensions/equation';
import { clampPageSetup, mmToTwip, PAGE_MM, readPageSetup, type PageSetup } from '../pageSetup';
import {
  hasChromeContent,
  isStoryEmpty,
  type ChromeRun,
  type ChromeStory,
  type ChromeZone,
  type DocumentChrome,
} from '../chrome';
import { fittedPixelSize, rasterPixelSize } from '../../media/clipboardRaster';

function getAlignment(styleAttr: string | null): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (!styleAttr) return AlignmentType.LEFT;
  if (styleAttr.includes('text-align: center')) return AlignmentType.CENTER;
  if (styleAttr.includes('text-align: right')) return AlignmentType.RIGHT;
  if (styleAttr.includes('text-align: justify')) return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

function parseHexColor(styleAttr: string | null): string | undefined {
  if (!styleAttr) return undefined;
  const match = styleAttr.match(/color:\s*#?([0-9a-fA-F]{6})/);
  return match ? match[1] : undefined;
}

function parseFontSize(styleAttr: string | null): number | undefined {
  if (!styleAttr) return undefined;
  const ptMatch = styleAttr.match(/font-size:\s*(\d+(\.\d+)?)pt/);
  if (ptMatch) return Math.round(parseFloat(ptMatch[1]) * 2); // docx uses half-points
  const pxMatch = styleAttr.match(/font-size:\s*(\d+(\.\d+)?)px/);
  if (pxMatch) return Math.round(parseFloat(pxMatch[1]) * 1.5);
  return undefined;
}

interface RunStyleContext {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  size?: number;
  font?: string;
}

type DocxImageType = 'png' | 'jpg' | 'gif' | 'bmp';

/** Body pictures are data URLs. ImageRun has no WebP type; paste converts WebP to PNG first. */
function imageRunFromElement(el: HTMLElement): ImageRun | null {
  const parsed = parseDataImage(el.getAttribute('src') || '');
  if (!parsed) return null;
  const intrinsic = rasterPixelSize(parsed.bytes);
  const widthAttr = Number(el.getAttribute('width'));
  const heightAttr = Number(el.getAttribute('height'));
  const box =
    widthAttr > 0 && heightAttr > 0
      ? fittedPixelSize(widthAttr, heightAttr)
      : intrinsic
        ? fittedPixelSize(intrinsic.width, intrinsic.height)
        : { width: 48, height: 48 };
  return new ImageRun({
    data: parsed.bytes,
    type: parsed.type,
    transformation: box,
  });
}

function parseDataImage(src: string): { type: DocxImageType; bytes: Uint8Array } | null {
  if (!src.startsWith('data:image/')) return null;
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const header = src.slice(5, comma).toLowerCase();
  if (!header.startsWith('image/') || !header.includes(';base64')) return null;
  const mime = header.slice('image/'.length).split(';')[0];
  const type: DocxImageType | null =
    mime === 'png' ? 'png' : mime === 'jpeg' || mime === 'jpg' ? 'jpg' : mime === 'gif' ? 'gif' : mime === 'bmp' ? 'bmp' : null;
  if (!type) return null;
  try {
    const bytes = decodeBase64(src.slice(comma + 1).replace(/\s/g, ''));
    if (bytes.byteLength === 0) return null;
    return { type, bytes };
  } catch {
    return null;
  }
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

type DocRun = TextRun | ImageRun | ExternalHyperlink | FootnoteReferenceRun;

function extractRuns(node: Node, ctx: RunStyleContext = {}): DocRun[] {
  const runs: DocRun[] = [];

  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || '';
    if (text) {
      runs.push(
        new TextRun({
          text,
          bold: ctx.bold,
          italics: ctx.italics,
          underline: ctx.underline ? {} : undefined,
          strike: ctx.strike,
          color: ctx.color,
          size: ctx.size,
          font: ctx.font,
        })
      );
    }
    return runs;
  }

  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (el.getAttribute('data-footnote-id')) {
      const numId = parseInt(el.getAttribute('data-footnote-id') || '1', 10);
      runs.push(new FootnoteReferenceRun(numId));
      return runs;
    }

    if (tag === 'br') {
      runs.push(new TextRun({ break: 1 }));
      return runs;
    }

    if (tag === 'img') {
      const image = imageRunFromElement(el);
      if (image) runs.push(image);
      return runs;
    }

    if (tag === 'a') {
      const href = el.getAttribute('href') || '#';
      const childRuns: TextRun[] = [];
      el.childNodes.forEach((child) => {
        const sub = extractRuns(child, { ...ctx, underline: true, color: '0f766e' });
        sub.forEach((r) => {
          if (r instanceof TextRun) childRuns.push(r);
        });
      });
      runs.push(
        new ExternalHyperlink({
          children: childRuns.length > 0 ? childRuns : [new TextRun({ text: href, underline: {} })],
          link: href,
        })
      );
      return runs;
    }

    const nextCtx: RunStyleContext = { ...ctx };
    if (tag === 'strong' || tag === 'b') nextCtx.bold = true;
    if (tag === 'em' || tag === 'i') nextCtx.italics = true;
    if (tag === 'u') nextCtx.underline = true;
    if (tag === 's' || tag === 'del' || tag === 'strike') nextCtx.strike = true;

    const style = el.getAttribute('style');
    const color = parseHexColor(style);
    if (color) nextCtx.color = color;

    const size = parseFontSize(style);
    if (size) nextCtx.size = size;

    if (style) {
      const fontMatch = style.match(/font-family:\s*['"]?([^'";,]+)/);
      if (fontMatch) nextCtx.font = fontMatch[1];
    }

    el.childNodes.forEach((child) => {
      runs.push(...extractRuns(child, nextCtx));
    });

    return runs;
  }

  return runs;
}

const noBorders = {
  top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
};

function getAlignmentFromStr(align?: 'left' | 'center' | 'right'): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

function buildRunsFromChromeRuns(runs: ChromeRun[]): (TextRun | ImageRun)[] {
  const result: (TextRun | ImageRun)[] = [];
  for (const r of runs) {
    if (r.type === 'image') {
      try {
        const comma = r.src.indexOf(',');
        const base64 = comma >= 0 ? r.src.slice(comma + 1) : r.src;
        const buf = Buffer.from(base64, 'base64');
        let type: 'png' | 'jpg' | 'gif' = 'png';
        if (r.src.includes('jpeg') || r.src.includes('jpg')) type = 'jpg';
        else if (r.src.includes('gif')) type = 'gif';
        result.push(
          new ImageRun({
            data: buf,
            type,
            transformation: {
              width: r.width || 48,
              height: r.height || 48,
            },
          })
        );
      } catch (err) {
        console.warn('Could not embed image run in header/footer:', err);
      }
      continue;
    }

    const marks = {
      bold: r.bold,
      italics: r.italic,
      underline: r.underline ? {} : undefined,
      color: r.color ? r.color.replace('#', '') : undefined,
      size: r.fontSize ? r.fontSize * 2 : undefined,
      font: r.fontFamily,
    };

    if (r.type === 'field') {
      if (r.field === 'page') {
        result.push(new TextRun({ children: [PageNumber.CURRENT], ...marks }));
      } else {
        // pageOfTotal
        result.push(new TextRun({ text: 'Page ', ...marks }));
        result.push(new TextRun({ children: [PageNumber.CURRENT], ...marks }));
        result.push(new TextRun({ text: ' of ', ...marks }));
        result.push(new TextRun({ children: [PageNumber.TOTAL_PAGES], ...marks }));
      }
      continue;
    }

    if (r.type === 'text' && r.text) {
      result.push(new TextRun({ text: r.text, ...marks }));
    }
  }
  return result;
}

function buildZoneParagraph(
  zone: ChromeZone,
  defaultAlign: (typeof AlignmentType)[keyof typeof AlignmentType]
): Paragraph {
  const runs = buildRunsFromChromeRuns(zone.runs);
  const align = zone.align ? getAlignmentFromStr(zone.align) : defaultAlign;
  return new Paragraph({
    children: runs,
    alignment: align,
  });
}

function buildStoryChildren(story: ChromeStory): (Table | Paragraph)[] {
  const children: (Table | Paragraph)[] = [];
  const l0 = story.line0;
  const hasLine0 =
    (l0.left.runs && l0.left.runs.length > 0) ||
    (l0.center.runs && l0.center.runs.length > 0) ||
    (l0.right.runs && l0.right.runs.length > 0);

  if (hasLine0) {
    children.push(
      new Table({
        rows: [
          new TableRow({
            children: [
              new TableCell({
                children: [buildZoneParagraph(l0.left, AlignmentType.LEFT)],
                borders: noBorders,
                width: { size: 3333, type: WidthType.DXA },
              }),
              new TableCell({
                children: [buildZoneParagraph(l0.center, AlignmentType.CENTER)],
                borders: noBorders,
                width: { size: 3334, type: WidthType.DXA },
              }),
              new TableCell({
                children: [buildZoneParagraph(l0.right, AlignmentType.RIGHT)],
                borders: noBorders,
                width: { size: 3333, type: WidthType.DXA },
              }),
            ],
          }),
        ],
        width: { size: 100, type: WidthType.PERCENTAGE },
      })
    );
  }

  for (const line of story.lines) {
    const runs = buildRunsFromChromeRuns(line.runs);
    children.push(
      new Paragraph({
        children: runs,
        alignment: getAlignmentFromStr(line.align),
      })
    );
  }

  if (children.length === 0) {
    children.push(new Paragraph({ text: '' }));
  }

  return children;
}

/**
 * Converts HTML string and page setup into a DOCX Blob.
 */
/** Numbering reference for ordered lists written by Folio. */
const ORDERED_LIST_REF = 'folio-ordered-list';

export async function exportDocx(
  htmlContent: string,
  pageSetup?: PageSetup | null,
  chrome?: DocumentChrome | null,
  footnotes?: Array<{ id: string; text: string }> | null
): Promise<Blob> {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(htmlContent, 'text/html');
  const docElement = parsed.body;

  const paragraphsOrTables: Array<Paragraph | Table | TableOfContents> = [];

  const processNode = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.trim();
      if (text) {
        paragraphsOrTables.push(new Paragraph({ children: [new TextRun(text)] }));
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // Check page break
    if (tag === 'hr' && el.getAttribute('data-page-break') === 'true') {
      paragraphsOrTables.push(
        new Paragraph({
          pageBreakBefore: true,
        })
      );
      return;
    }

    // Check table of contents
    if ((tag === 'nav' || tag === 'div') && el.getAttribute('data-type') === 'toc') {
      const raw = el.getAttribute('data-items');
      let items: any[] = [];
      try {
        items = raw ? JSON.parse(raw) : [];
      } catch {
        items = [];
      }
      if (items.length === 0) {
        const entries = Array.from(el.querySelectorAll('.folio-toc-entry'));
        items = entries.map((entry) => {
          const level = parseInt(entry.getAttribute('data-level') || '1', 10);
          const text = entry.querySelector('.folio-toc-text')?.textContent || entry.textContent || '';
          const page = parseInt(entry.querySelector('.folio-toc-leader')?.textContent || '1', 10);
          return { level, text, page };
        });
      }

      const cachedEntries = items.map((it) => ({
        level: it.level || 1,
        title: it.text || '',
        page: it.page || 1,
      }));

      paragraphsOrTables.push(
        new TableOfContents('Table of Contents', {
          cachedEntries,
        })
      );
      return;
    }

    if (tag === 'p') {
      const align = getAlignment(el.getAttribute('style'));
      const lhStr = el.style.lineHeight;
      const lh = lhStr ? parseFloat(lhStr) : 1.15;
      const lineTwips = Math.round((isNaN(lh) ? 1.15 : lh) * 240);
      const styleName = el.getAttribute('data-style-name');
      let styleOpt: string | undefined = undefined;
      if (styleName === 'Normal') styleOpt = 'Normal';
      else if (styleName === 'Title') styleOpt = 'Title';
      else if (styleName === 'Quote') styleOpt = 'Quote';
      else if (styleName === 'Heading 1') styleOpt = 'Heading1';
      else if (styleName === 'Heading 2') styleOpt = 'Heading2';
      else if (styleName === 'Heading 3') styleOpt = 'Heading3';

      paragraphsOrTables.push(
        new Paragraph({
          children: extractRuns(el),
          style: styleOpt,
          alignment: align,
          spacing: { before: 100, after: 100, line: lineTwips },
        })
      );
    } else if (tag.startsWith('h') && tag.length === 2) {
      const levelNum = parseInt(tag[1], 10);
      const headingLevels: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5,
        6: HeadingLevel.HEADING_6,
      };
      const styleName = el.getAttribute('data-style-name');
      const isTitle = styleName === 'Title';
      const headingVal = headingLevels[levelNum] || HeadingLevel.HEADING_1;
      const styleOpt = isTitle ? 'Title' : (headingVal as string);

      paragraphsOrTables.push(
        new Paragraph({
          children: extractRuns(el),
          heading: isTitle ? undefined : headingVal,
          style: styleOpt,
          alignment: getAlignment(el.getAttribute('style')),
          spacing: { before: 240, after: 120 },
        })
      );
    } else if (tag === 'blockquote') {
      const pList = Array.from(el.querySelectorAll('p'));
      if (pList.length > 0) {
        pList.forEach((p) => {
          paragraphsOrTables.push(
            new Paragraph({
              children: extractRuns(p),
              style: 'Quote',
              spacing: { before: 120, after: 120 },
              indent: { left: 720 },
            })
          );
        });
      } else {
        paragraphsOrTables.push(
          new Paragraph({
            children: extractRuns(el),
            style: 'Quote',
            spacing: { before: 120, after: 120 },
            indent: { left: 720 },
          })
        );
      }
    } else if (tag === 'ul' || tag === 'ol') {
      const isOrdered = tag === 'ol';
      const items = Array.from(el.querySelectorAll(':scope > li'));
      items.forEach((li) => {
        paragraphsOrTables.push(
          new Paragraph({
            children: extractRuns(li),
            bullet: isOrdered ? undefined : { level: 0 },
            numbering: isOrdered ? { reference: ORDERED_LIST_REF, level: 0 } : undefined,
            spacing: { before: 40, after: 40 },
          })
        );
      });
    } else if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr'));
      const tableRows = rows.map((r) => {
        const cells = Array.from(r.querySelectorAll('th, td'));
        return new TableRow({
          children: cells.map((c) => {
            const bgAttr = c.getAttribute('data-background') || (c as HTMLElement).style.backgroundColor;
            let shadingHex: string | undefined;
            if (bgAttr) {
              const hexMatch = bgAttr.match(/#?([a-f\d]{6})/i);
              if (hexMatch) {
                shadingHex = hexMatch[1].toUpperCase();
              }
            }
            return new TableCell({
              children: [
                new Paragraph({
                  children: extractRuns(c),
                }),
              ],
              shading: shadingHex ? { fill: shadingHex } : undefined,
              borders: {
                top: { style: BorderStyle.SINGLE, size: 1, color: 'D8D3C8' },
                bottom: { style: BorderStyle.SINGLE, size: 1, color: 'D8D3C8' },
                left: { style: BorderStyle.SINGLE, size: 1, color: 'D8D3C8' },
                right: { style: BorderStyle.SINGLE, size: 1, color: 'D8D3C8' },
              },
            });
          }),
        });
      });

      if (tableRows.length > 0) {
        paragraphsOrTables.push(
          new Table({
            rows: tableRows,
            width: { size: 100, type: WidthType.PERCENTAGE },
          })
        );
      }
    } else if (tag === 'hr') {
      paragraphsOrTables.push(
        new Paragraph({
          border: { bottom: { color: 'CCCCCC', space: 1, style: BorderStyle.SINGLE, size: 6 } },
          spacing: { before: 120, after: 120 },
        })
      );
    } else {
      // Fallback for divs, blockquotes, etc.
      Array.from(el.childNodes).forEach(processNode);
    }
  };

  Array.from(docElement.childNodes).forEach(processNode);

  if (paragraphsOrTables.length === 0) {
    paragraphsOrTables.push(new Paragraph({ text: '' }));
  }

  const setup = clampPageSetup(pageSetup ?? readPageSetup(null));
  const basePage = PAGE_MM[setup.size];
  const isLandscape = setup.orientation === 'landscape';
  const widthMm = isLandscape ? basePage.height : basePage.width;
  const heightMm = isLandscape ? basePage.width : basePage.height;

  const sectionHeaders: Record<string, Header> = {};
  const sectionFooters: Record<string, Footer> = {};

  if (chrome && hasChromeContent(chrome)) {
    if (!isStoryEmpty(chrome.header)) {
      sectionHeaders.default = new Header({ children: buildStoryChildren(chrome.header) });
    }
    if (!isStoryEmpty(chrome.footer)) {
      sectionFooters.default = new Footer({ children: buildStoryChildren(chrome.footer) });
    }
    if (chrome.differentFirstPage) {
      if (chrome.firstHeader && !isStoryEmpty(chrome.firstHeader)) {
        sectionHeaders.first = new Header({ children: buildStoryChildren(chrome.firstHeader) });
      }
      if (chrome.firstFooter && !isStoryEmpty(chrome.firstFooter)) {
        sectionFooters.first = new Footer({ children: buildStoryChildren(chrome.firstFooter) });
      }
    }
  }

  const sectionProps: any = {
    page: {
      size: {
        width: mmToTwip(widthMm),
        height: mmToTwip(heightMm),
        orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
      },
      margin: {
        top: mmToTwip(setup.marginTop),
        right: mmToTwip(setup.marginRight),
        bottom: mmToTwip(setup.marginBottom),
        left: mmToTwip(setup.marginLeft),
      },
    },
  };

  if (setup.columns && setup.columns > 1) {
    sectionProps.column = {
      count: setup.columns,
      space: 720,
    };
  }

  if (chrome?.differentFirstPage) {
    sectionProps.titlePage = true;
  }

  const footnotesMap: Record<number, { children: Paragraph[] }> = {};
  if (footnotes && footnotes.length > 0) {
    for (const fn of footnotes) {
      const numId = parseInt(fn.id, 10) || 1;
      footnotesMap[numId] = {
        children: [new Paragraph(fn.text || '')],
      };
    }
  } else {
    const fnNodes = docElement.querySelectorAll('[data-footnote-id]');
    fnNodes.forEach((node) => {
      const id = node.getAttribute('data-footnote-id');
      const text = node.getAttribute('data-footnote-text') || '';
      if (id && text) {
        const numId = parseInt(id, 10) || 1;
        footnotesMap[numId] = {
          children: [new Paragraph(text)],
        };
      }
    });
  }

  const doc = new Document({
    numbering: {
      config: [
        {
          reference: ORDERED_LIST_REF,
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }],
        },
      ],
    },
    styles: {
      default: {
        document: {
          run: {
            font: 'Noto Serif',
          },
        },
      },
    },
    footnotes: Object.keys(footnotesMap).length > 0 ? footnotesMap : undefined,
    sections: [
      {
        properties: sectionProps,
        headers: Object.keys(sectionHeaders).length > 0 ? sectionHeaders : undefined,
        footers: Object.keys(sectionFooters).length > 0 ? sectionFooters : undefined,
        children: paragraphsOrTables,
      },
    ],
  });

  return await Packer.toBlob(doc);
}

type DirectRun =
  | TextRun
  | ImageRun
  | ExternalHyperlink
  | FootnoteReferenceRun
  | InsertedTextRun
  | DeletedTextRun
  | CommentRangeStart
  | CommentRangeEnd
  | CommentReference;

function mapDirectStyleName(styleName?: string): string | undefined {
  if (!styleName) return undefined;
  if (styleName === 'Normal' || styleName === 'Paragraph') return 'Normal';
  if (styleName === 'Title') return 'Title';
  if (styleName === 'Subtitle') return 'Subtitle';
  if (styleName === 'Quote') return 'Quote';
  if (styleName === 'Heading 1') return 'Heading1';
  if (styleName === 'Heading 2') return 'Heading2';
  if (styleName === 'Heading 3') return 'Heading3';
  return undefined;
}

function mapDirectAlignment(align?: string): (typeof AlignmentType)[keyof typeof AlignmentType] {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

function runStyleFromMarks(marks: Array<{ type: string; attrs?: Record<string, any> }> = []) {
  const style: {
    bold?: boolean;
    italics?: boolean;
    underline?: Record<string, never>;
    strike?: boolean;
    superScript?: boolean;
    subScript?: boolean;
    color?: string;
    size?: number;
    font?: string;
    highlight?: string;
    linkHref?: string;
    trackIns?: { id: number; author: string; date: string };
    trackDel?: { id: number; author: string; date: string };
    commentId?: string;
  } = {};

  for (const m of marks) {
    if (m.type === 'bold') style.bold = true;
    else if (m.type === 'italic') style.italics = true;
    else if (m.type === 'underline') style.underline = {};
    else if (m.type === 'strike') style.strike = true;
    else if (m.type === 'superscript') style.superScript = true;
    else if (m.type === 'subscript') style.subScript = true;
    else if (m.type === 'textStyle' && m.attrs) {
      if (typeof m.attrs.color === 'string' && m.attrs.color) {
        const clean = m.attrs.color.replace('#', '');
        if (/^[0-9a-fA-F]{6}$/.test(clean)) style.color = clean;
      }
      if (typeof m.attrs.fontFamily === 'string' && m.attrs.fontFamily) {
        style.font = m.attrs.fontFamily.replace(/['"]/g, '').split(',')[0].trim();
      }
      if (typeof m.attrs.fontSize === 'string' && m.attrs.fontSize) {
        const pt = parseFloat(m.attrs.fontSize);
        if (Number.isFinite(pt) && pt > 0) style.size = Math.round(pt * 2);
      }
    } else if (m.type === 'highlight' && m.attrs?.color) {
      // docx highlight expects named color; keep yellow/cyan/green/magenta fallback or ignore custom hex
      const c = String(m.attrs.color).toLowerCase();
      if (c.includes('fef08a') || c.includes('ffff')) style.highlight = 'yellow';
      else if (c.includes('bbf7') || c.includes('dcfce7')) style.highlight = 'green';
      else if (c.includes('bae6') || c.includes('e0f2')) style.highlight = 'cyan';
      else style.highlight = 'yellow';
    } else if (m.type === 'link' && m.attrs?.href) {
      style.linkHref = String(m.attrs.href);
    } else if (m.type === 'trackInsertion') {
      style.trackIns = {
        id: Math.abs(hashId(String(m.attrs?.revisionId || '1'))),
        author: String(m.attrs?.author || 'Author'),
        date: String(m.attrs?.date || new Date().toISOString()),
      };
    } else if (m.type === 'trackDeletion') {
      style.trackDel = {
        id: Math.abs(hashId(String(m.attrs?.revisionId || '1'))),
        author: String(m.attrs?.author || 'Author'),
        date: String(m.attrs?.date || new Date().toISOString()),
      };
    } else if (m.type === 'commentMark' && m.attrs?.commentId) {
      style.commentId = String(m.attrs.commentId);
    }
  }
  return style;
}

function hashId(value: string): number {
  const num = parseInt(value.replace(/\D/g, ''), 10);
  if (Number.isFinite(num) && num > 0 && num < 2_000_000_000) return num;
  let h = 1;
  for (let i = 0; i < value.length; i++) {
    h = (h * 31 + value.charCodeAt(i)) % 1_000_000_000;
  }
  return Math.max(1, h);
}

function buildDirectInlineRuns(
  content: JSONContent[] | undefined,
  commentNumMap: Map<string, number>,
  revCounter: { next: number }
): DirectRun[] {
  if (!Array.isArray(content)) return [];
  const runs: DirectRun[] = [];
  const activeComments = new Set<string>();

  const closeComment = (cid: string) => {
    const numId = commentNumMap.get(cid);
    if (numId !== undefined) {
      runs.push(new CommentRangeEnd(numId));
      runs.push(new CommentReference(numId));
    }
    activeComments.delete(cid);
  };

  for (const node of content) {
    if (node.type === 'hardBreak') {
      runs.push(new TextRun({ break: 1 }));
      continue;
    }

    if (node.type === 'footnoteRef') {
      const numId = parseInt(String(node.attrs?.id || '1'), 10) || 1;
      runs.push(new FootnoteReferenceRun(numId));
      continue;
    }

    if (node.type === 'equationNode') {
      const tex = String(node.attrs?.tex || '');
      runs.push(new TextRun({ text: formatMathDisplay(tex), italics: true }));
      continue;
    }

    if (node.type === 'image') {
      const parsed = parseDataImage(String(node.attrs?.src || ''));
      if (parsed) {
        const intrinsic = rasterPixelSize(parsed.bytes);
        const w = Number(node.attrs?.width);
        const h = Number(node.attrs?.height);
        const box =
          w > 0 && h > 0
            ? fittedPixelSize(w, h)
            : w > 0 && intrinsic
              ? fittedPixelSize(w, Math.round((w * intrinsic.height) / Math.max(1, intrinsic.width)))
              : intrinsic
                ? fittedPixelSize(intrinsic.width, intrinsic.height)
                : { width: 120, height: 120 };
        const wrapMode = String(node.attrs?.wrapMode || 'inline');
        const floating =
          wrapMode !== 'inline'
            ? {
                horizontalPosition: { offset: 360000 },
                verticalPosition: { offset: 0 },
                wrap: {
                  type: wrapMode === 'square' ? TextWrappingType.SQUARE : TextWrappingType.NONE,
                },
                behindDocument: wrapMode === 'behind',
              }
            : undefined;
        runs.push(
          new ImageRun({
            data: parsed.bytes,
            type: parsed.type,
            transformation: box,
            floating,
          })
        );
      }
      continue;
    }

    if (node.type === 'text') {
      const text = node.text || '';
      if (!text) continue;
      const st = runStyleFromMarks((node.marks as any[]) || []);

      // Handle comment transitions
      for (const openCid of Array.from(activeComments)) {
        if (openCid !== st.commentId) closeComment(openCid);
      }
      if (st.commentId && !activeComments.has(st.commentId)) {
        const numId = commentNumMap.get(st.commentId);
        if (numId !== undefined) {
          runs.push(new CommentRangeStart(numId));
          activeComments.add(st.commentId);
        }
      }

      const baseOpts = {
        text,
        bold: st.bold,
        italics: st.italics,
        underline: st.underline,
        strike: st.strike,
        superScript: st.superScript,
        subScript: st.subScript,
        color: st.color,
        size: st.size,
        font: st.font,
        highlight: st.highlight as any,
      };

      if (st.trackIns) {
        runs.push(
          new InsertedTextRun({
            ...baseOpts,
            id: revCounter.next++,
            author: st.trackIns.author,
            date: st.trackIns.date,
          })
        );
      } else if (st.trackDel) {
        runs.push(
          new DeletedTextRun({
            ...baseOpts,
            id: revCounter.next++,
            author: st.trackDel.author,
            date: st.trackDel.date,
          })
        );
      } else if (st.linkHref) {
        runs.push(
          new ExternalHyperlink({
            link: st.linkHref,
            children: [
              new TextRun({
                ...baseOpts,
                underline: {},
                color: st.color || '0f766e',
              }),
            ],
          })
        );
      } else {
        runs.push(new TextRun(baseOpts));
      }
    }
  }

  for (const openCid of Array.from(activeComments)) {
    closeComment(openCid);
  }

  return runs;
}

/**
 * Direct JSONContent -> DOCX serializer (bypasses lossy HTML intermediate).
 */
export async function exportDocumentToDocx(
  docModel: JSONContent,
  pageSetup?: PageSetup | null,
  chrome?: DocumentChrome | null,
  footnotes?: Array<{ id: string; text: string }> | null,
  metadata?: FileMetadata | null
): Promise<Blob> {
  const setup = clampPageSetup(pageSetup ?? readPageSetup(docModel?.attrs?.pageSetup));
  const rawComments: DocumentComment[] = Array.isArray(docModel?.attrs?.comments)
    ? docModel.attrs.comments
    : [];
  const rawTabStopsMm: number[] = Array.isArray(docModel?.attrs?.tabStopsMm)
    ? docModel.attrs.tabStopsMm
    : [];

  const commentNumMap = new Map<string, number>();
  const docxComments: Array<{ id: number; author: string; date?: Date; parentId?: number; children: Paragraph[] }> = [];
  let cIdSeq = 0;
  for (const c of rawComments) {
    const id = cIdSeq++;
    commentNumMap.set(c.id, id);
    const parsedDate = c.date ? new Date(c.date) : new Date();
    docxComments.push({
      id,
      author: c.author || 'Author',
      date: Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
      children: [new Paragraph(c.text || '')],
    });
    for (const rep of c.replies || []) {
      const repId = cIdSeq++;
      const repDate = rep.date ? new Date(rep.date) : new Date();
      docxComments.push({
        id: repId,
        parentId: id,
        author: rep.author || 'Author',
        date: Number.isNaN(repDate.getTime()) ? new Date() : repDate,
        children: [new Paragraph(rep.text || '')],
      });
    }
  }

  const revCounter = { next: 1 };
  const tabStops =
    rawTabStopsMm.length > 0
      ? rawTabStopsMm.map((mm) => ({
          type: TabStopType.LEFT,
          position: mmToTwip(mm) || TabStopPosition.MAX,
        }))
      : undefined;

  type SectionBucket = {
    children: Array<Paragraph | Table | TableOfContents>;
    orientation: 'portrait' | 'landscape';
    columns: 1 | 2 | 3;
  };

  const buckets: SectionBucket[] = [
    {
      children: [],
      orientation: setup.orientation || 'portrait',
      columns: setup.columns || 1,
    },
  ];

  const pushBlock = (node: JSONContent, target: Array<Paragraph | Table | TableOfContents>) => {
    if (node.type === 'pageBreak') {
      target.push(new Paragraph({ pageBreakBefore: true }));
      return;
    }

    if (node.type === 'horizontalRule') {
      target.push(
        new Paragraph({
          border: { bottom: { color: 'CCCCCC', space: 1, style: BorderStyle.SINGLE, size: 6 } },
          spacing: { before: 120, after: 120 },
        })
      );
      return;
    }

    if (node.type === 'tableOfContents') {
      const items = Array.isArray(node.attrs?.items) ? node.attrs.items : [];
      target.push(
        new TableOfContents('Table of Contents', {
          cachedEntries: items.map((it: any) => ({
            level: it.level || 1,
            title: it.text || '',
            page: it.page || 1,
          })),
        })
      );
      return;
    }

    if (node.type === 'paragraph') {
      const attrs = node.attrs || {};
      const lh = parseFloat(String(attrs.lineSpacing || '1.15'));
      const lineTwips = Math.round((Number.isFinite(lh) ? lh : 1.15) * 240);
      const before = typeof attrs.spaceBefore === 'number' && attrs.spaceBefore > 0 ? Math.round(attrs.spaceBefore * 20) : 100;
      const after = typeof attrs.spaceAfter === 'number' && attrs.spaceAfter > 0 ? Math.round(attrs.spaceAfter * 20) : 100;
      const leftIndent = typeof attrs.indent === 'number' && attrs.indent > 0 ? attrs.indent * 360 : undefined;
      const firstLine = typeof attrs.firstLineIndent === 'number' && attrs.firstLineIndent > 0 ? Math.round(attrs.firstLineIndent * 15) : undefined;
      target.push(
        new Paragraph({
          children: buildDirectInlineRuns(node.content, commentNumMap, revCounter),
          style: mapDirectStyleName(attrs.styleName),
          alignment: mapDirectAlignment(attrs.textAlign),
          spacing: { before, after, line: lineTwips },
          indent: leftIndent || firstLine ? { left: leftIndent, firstLine } : undefined,
          tabStops,
        })
      );
      return;
    }

    if (node.type === 'heading') {
      const attrs = node.attrs || {};
      const level = Number(attrs.level || 1);
      const headingLevels: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5,
        6: HeadingLevel.HEADING_6,
      };
      const isTitle = attrs.styleName === 'Title';
      const headingVal = headingLevels[level] || HeadingLevel.HEADING_1;
      target.push(
        new Paragraph({
          children: buildDirectInlineRuns(node.content, commentNumMap, revCounter),
          heading: isTitle ? undefined : headingVal,
          style: isTitle ? 'Title' : (headingVal as string),
          alignment: mapDirectAlignment(attrs.textAlign),
          spacing: { before: 240, after: 120 },
        })
      );
      return;
    }

    if (node.type === 'blockquote') {
      const inner = Array.isArray(node.content) ? node.content : [];
      if (inner.length === 0) {
        target.push(new Paragraph({ text: '', style: 'Quote', indent: { left: 720 } }));
      } else {
        for (const child of inner) {
          target.push(
            new Paragraph({
              children: buildDirectInlineRuns(child.content, commentNumMap, revCounter),
              style: 'Quote',
              spacing: { before: 120, after: 120 },
              indent: { left: 720 },
            })
          );
        }
      }
      return;
    }

    if (node.type === 'bulletList' || node.type === 'orderedList') {
      const isOrdered = node.type === 'orderedList';
      for (const li of node.content || []) {
        const para = (li.content || []).find((c) => c.type === 'paragraph') || li;
        target.push(
          new Paragraph({
            children: buildDirectInlineRuns(para.content, commentNumMap, revCounter),
            bullet: isOrdered ? undefined : { level: 0 },
            numbering: isOrdered ? { reference: ORDERED_LIST_REF, level: 0 } : undefined,
            spacing: { before: 40, after: 40 },
          })
        );
      }
      return;
    }

    if (node.type === 'table') {
      const rows = (node.content || []).filter((r) => r.type === 'tableRow');
      const tableRows = rows.map((row) => {
        const cells = (row.content || []).filter((c) => c.type === 'tableCell' || c.type === 'tableHeader');
        return new TableRow({
          children: cells.map((cell) => {
            const bgAttr = cell.attrs?.backgroundColor as string | undefined;
            const hexMatch = bgAttr?.match(/#?([a-f\d]{6})/i);
            const shadingHex = hexMatch ? hexMatch[1].toUpperCase() : undefined;
            const borderHex = (cell.attrs?.borderColor as string | undefined)?.replace('#', '').toUpperCase() || 'D8D3C8';
            const cellParas: Paragraph[] = [];
            for (const child of cell.content || []) {
              cellParas.push(
                new Paragraph({
                  children: buildDirectInlineRuns(child.content, commentNumMap, revCounter),
                  alignment: mapDirectAlignment(child.attrs?.textAlign),
                })
              );
            }
            if (cellParas.length === 0) cellParas.push(new Paragraph({ text: '' }));
            return new TableCell({
              children: cellParas,
              shading: shadingHex ? { type: ShadingType.CLEAR, fill: shadingHex } : undefined,
              borders: {
                top: { style: BorderStyle.SINGLE, size: 1, color: borderHex },
                bottom: { style: BorderStyle.SINGLE, size: 1, color: borderHex },
                left: { style: BorderStyle.SINGLE, size: 1, color: borderHex },
                right: { style: BorderStyle.SINGLE, size: 1, color: borderHex },
              },
            });
          }),
        });
      });
      if (tableRows.length > 0) {
        target.push(new Table({ rows: tableRows, width: { size: 100, type: WidthType.PERCENTAGE } }));
      }
    }
  };

  for (const block of docModel?.content || []) {
    if (block.type === 'sectionBreak') {
      buckets.push({
        children: [],
        orientation: block.attrs?.orientation === 'landscape' ? 'landscape' : 'portrait',
        columns: block.attrs?.columns === 2 || block.attrs?.columns === 3 ? block.attrs.columns : 1,
      });
      continue;
    }
    pushBlock(block, buckets[buckets.length - 1].children);
  }

  for (const bucket of buckets) {
    if (bucket.children.length === 0) {
      bucket.children.push(new Paragraph({ text: '' }));
    }
  }

  const basePage = PAGE_MM[setup.size];
  const sectionHeaders: Record<string, Header> = {};
  const sectionFooters: Record<string, Footer> = {};

  if (chrome && hasChromeContent(chrome)) {
    if (!isStoryEmpty(chrome.header)) sectionHeaders.default = new Header({ children: buildStoryChildren(chrome.header) });
    if (!isStoryEmpty(chrome.footer)) sectionFooters.default = new Footer({ children: buildStoryChildren(chrome.footer) });
    if (chrome.differentFirstPage) {
      if (chrome.firstHeader && !isStoryEmpty(chrome.firstHeader)) sectionHeaders.first = new Header({ children: buildStoryChildren(chrome.firstHeader) });
      if (chrome.firstFooter && !isStoryEmpty(chrome.firstFooter)) sectionFooters.first = new Footer({ children: buildStoryChildren(chrome.firstFooter) });
    }
  }

  const footnotesMap: Record<number, { children: Paragraph[] }> = {};
  if (footnotes && footnotes.length > 0) {
    for (const fn of footnotes) {
      const numId = parseInt(fn.id, 10) || 1;
      footnotesMap[numId] = { children: [new Paragraph(fn.text || '')] };
    }
  }

  const sections = buckets.map((bucket, idx) => {
    const isLandscape = bucket.orientation === 'landscape';
    const widthMm = isLandscape ? basePage.height : basePage.width;
    const heightMm = isLandscape ? basePage.width : basePage.height;
    const props: any = {
      page: {
        size: {
          width: mmToTwip(widthMm),
          height: mmToTwip(heightMm),
          orientation: isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
        },
        margin: {
          top: mmToTwip(setup.marginTop),
          right: mmToTwip(setup.marginRight),
          bottom: mmToTwip(setup.marginBottom),
          left: mmToTwip(setup.marginLeft),
        },
      },
    };
    if (bucket.columns > 1) {
      props.column = { count: bucket.columns, space: 720 };
    }
    if (idx === 0 && chrome?.differentFirstPage) {
      props.titlePage = true;
    }
    return {
      properties: props,
      headers: idx === 0 && Object.keys(sectionHeaders).length > 0 ? sectionHeaders : undefined,
      footers: idx === 0 && Object.keys(sectionFooters).length > 0 ? sectionFooters : undefined,
      children: bucket.children,
    };
  });

  const doc = new Document({
    numbering: {
      config: [
        {
          reference: ORDERED_LIST_REF,
          levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }],
        },
      ],
    },
    title: metadata?.title,
    creator: metadata?.author,
    subject: metadata?.subject,
    keywords: metadata?.keywords,
    styles: {
      default: {
        document: {
          run: { font: 'Noto Serif' },
        },
      },
    },
    comments: docxComments.length > 0 ? { children: docxComments } : undefined,
    footnotes: Object.keys(footnotesMap).length > 0 ? footnotesMap : undefined,
    sections,
  });

  return await Packer.toBlob(doc);
}
