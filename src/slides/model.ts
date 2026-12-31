import type {
  PresentationModel,
  Slide,
  SlideAnimationEffect,
  SlideElement,
  SlideParagraph,
  SlideTableCell,
  SlideTransitionKind,
} from '../types';

export const SLIDE_TRANSITION_KINDS: SlideTransitionKind[] = ['none', 'fade', 'push', 'wipe', 'split'];
export const SLIDE_ANIMATION_EFFECTS: SlideAnimationEffect[] = ['appear', 'fadeIn', 'flyIn', 'zoom'];

export function paragraphsToPlainText(paragraphs?: SlideParagraph[]): string {
  if (!paragraphs || paragraphs.length === 0) return '';
  return paragraphs
    .map((p, idx) => {
      const body = (p.runs || []).map((r) => r.text).join('');
      if (p.bullet === 'disc') return `• ${body}`;
      if (p.bullet === 'number') return `${idx + 1}. ${body}`;
      return body;
    })
    .join('\n');
}

export function textToParagraphs(text: string, base?: SlideElement): SlideParagraph[] {
  const lines = (text || '').split(/\r?\n/);
  return lines.map((line) => {
    let bullet: 'none' | 'disc' | 'number' = 'none';
    let clean = line;
    if (/^\s*[-•*]\s+/.test(line)) {
      bullet = 'disc';
      clean = line.replace(/^\s*[-•*]\s+/, '');
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      bullet = 'number';
      clean = line.replace(/^\s*\d+[.)]\s+/, '');
    }
    return {
      align: base?.align,
      bullet,
      runs: [
        {
          text: clean,
          bold: base?.bold,
          italic: base?.italic,
          underline: base?.underline,
          fontSize: base?.fontSize,
          fontFamily: base?.fontFamily,
          color: base?.color,
        },
      ],
    };
  });
}

export function syncTableRowsFromCells(cells?: SlideTableCell[][]): string[][] | undefined {
  if (!cells) return undefined;
  return cells.map((row) => row.map((c) => c.text || ''));
}

export function normalizeSlideElement(elem: SlideElement): SlideElement {
  const next = { ...elem };
  if (next.paragraphs && next.paragraphs.length > 0 && !next.text) {
    next.text = paragraphsToPlainText(next.paragraphs);
  }
  if (next.tableCells && next.tableCells.length > 0 && !next.rows) {
    next.rows = syncTableRowsFromCells(next.tableCells);
  }
  return next;
}

export function normalizePresentationModel(model: PresentationModel): PresentationModel {
  return {
    title: model.title || 'Presentation',
    slideSize: model.slideSize || '16:9',
    masters: model.masters ? model.masters.map((m) => ({ ...m })) : undefined,
    schemaVersion: model.schemaVersion || 2,
    slides: (model.slides || []).map((s: Slide) => ({
      ...s,
      elements: (s.elements || []).map(normalizeSlideElement),
    })),
  };
}

export function parseRichTableHtmlForSlide(html: string): {
  rows: string[][];
  tableCells: SlideTableCell[][];
} | null {
  if (!html || !/<table[\s>]/i.test(html)) return null;
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return null;

  const trs = Array.from(table.querySelectorAll('tr')).slice(0, 12);
  if (trs.length === 0) return null;

  const tableCells: SlideTableCell[][] = [];
  let maxCols = 0;

  for (const tr of trs) {
    const cells = Array.from(tr.querySelectorAll('th, td')).slice(0, 10);
    maxCols = Math.max(maxCols, cells.length);
    tableCells.push(
      cells.map((cell) => {
        const styleAttr = cell.getAttribute('style') || '';
        const bgMatch = styleAttr.match(/background(?:-color)?:\s*([^;]+)/i);
        const colorMatch = styleAttr.match(/(?:^|;)\s*color:\s*([^;]+)/i);
        const isBold = cell.tagName === 'TH' || /font-weight:\s*(bold|[6-9]\d\d)/i.test(styleAttr);
        return {
          text: (cell.textContent || '').trim(),
          fill: bgMatch?.[1]?.trim(),
          color: colorMatch?.[1]?.trim(),
          bold: isBold,
        };
      })
    );
  }

  if (maxCols === 0) return null;
  const normalizedCells = tableCells.map((row) => {
    const padded = [...row];
    while (padded.length < maxCols) padded.push({ text: '' });
    return padded;
  });

  return {
    rows: normalizedCells.map((r) => r.map((c) => c.text)),
    tableCells: normalizedCells,
  };
}

export interface PresenterSyncMessage {
  type: 'state' | 'goto' | 'next' | 'prev' | 'exit';
  slideIndex?: number;
  revealedStep?: number;
}

