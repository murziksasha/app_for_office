import type { DocumentKind, EditorState } from '../types';
import { findInPresentation } from '../slides/findSlides';
import { findInSheetData } from '../spreadsheet/findSheet';

export const TAB_SEARCH_PER_FILE = 30;
export const TAB_SEARCH_TOTAL = 80;

export interface TabSearchHit {
  tabId: string;
  fileName: string;
  kind: DocumentKind;
  snippet: string;
  sheetId?: string;
  sheetName?: string;
  cell?: string;
  slideIndex?: number;
  slideTarget?: 'element' | 'tableCell' | 'notes';
  pdfPage?: number;
}

export interface EditorFindRequest {
  token: number;
  query: string;
  matchCase: boolean;
  sheetId?: string;
  slideIndex?: number;
}

export interface TabSearchOptions {
  matchCase?: boolean;
  perFile?: number;
  total?: number;
}

export interface TabSearchResult {
  hits: TabSearchHit[];
  truncated: boolean;
}

export function columnLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label || 'A';
}

function contains(text: string, query: string, matchCase: boolean): boolean {
  if (!query) return false;
  if (matchCase) return text.includes(query);
  return text.toLowerCase().includes(query.toLowerCase());
}

function snippetAround(text: string, query: string, matchCase: boolean): string {
  const hay = matchCase ? text : text.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  const at = hay.indexOf(needle);
  const focus = at < 0 ? 0 : at;
  const start = Math.max(0, focus - 24);
  const end = Math.min(text.length, focus + Math.max(query.length, 1) + 24);
  const slice = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`;
}

function walkContent(node: unknown, out: string[]) {
  if (!node || typeof node !== 'object') return;
  const rec = node as { text?: unknown; content?: unknown };
  if (typeof rec.text === 'string' && rec.text) out.push(rec.text);
  if (Array.isArray(rec.content)) {
    for (const child of rec.content) walkContent(child, out);
  }
}

function collectRuns(runs: unknown, out: string[]) {
  if (!Array.isArray(runs)) return;
  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    const rec = run as { type?: unknown; text?: unknown };
    if (rec.type === 'text' && typeof rec.text === 'string' && rec.text) out.push(rec.text);
  }
}

function collectChromeText(chrome: unknown, out: string[]) {
  if (!chrome || typeof chrome !== 'object') return;
  const bag = chrome as Record<string, unknown>;
  for (const key of ['header', 'footer', 'firstHeader', 'firstFooter']) {
    const story = bag[key];
    if (!story || typeof story !== 'object') continue;
    const rec = story as { line0?: { left?: { runs?: unknown }; center?: { runs?: unknown }; right?: { runs?: unknown } }; lines?: unknown };
    const line0 = rec.line0;
    if (line0) {
      collectRuns(line0.left?.runs, out);
      collectRuns(line0.center?.runs, out);
      collectRuns(line0.right?.runs, out);
    }
    if (Array.isArray(rec.lines)) {
      for (const line of rec.lines) {
        if (line && typeof line === 'object') collectRuns((line as { runs?: unknown }).runs, out);
      }
    }
  }
}

function documentStrings(content: unknown): string[] {
  const out: string[] = [];
  walkContent(content, out);
  if (content && typeof content === 'object') {
    collectChromeText((content as { attrs?: { chrome?: unknown } }).attrs?.chrome, out);
  }
  return out;
}

/**
 * Searches document, spreadsheet, and presentation models that are already in memory.
 * PDF bytes are searched separately so this function stays synchronous.
 */
export function searchTabs(tabs: EditorState[], query: string, options: TabSearchOptions = {}): TabSearchResult {
  const trimmed = query.trim();
  if (!trimmed) return { hits: [], truncated: false };
  const matchCase = Boolean(options.matchCase);
  const perFile = options.perFile ?? TAB_SEARCH_PER_FILE;
  const total = options.total ?? TAB_SEARCH_TOTAL;
  const hits: TabSearchHit[] = [];
  let truncated = false;

  const push = (hit: TabSearchHit) => {
    if (hits.length >= total) {
      truncated = true;
      return false;
    }
    hits.push(hit);
    return true;
  };

  for (const tab of tabs) {
    if (!tab.id) continue;
    let used = 0;
    const room = () => used < perFile && hits.length < total;

    if (tab.kind === 'document') {
      for (const text of documentStrings(tab.documentContent)) {
        if (!room()) {
          if (contains(text, trimmed, matchCase)) truncated = true;
          continue;
        }
        if (!contains(text, trimmed, matchCase)) continue;
        if (!push({
          tabId: tab.id,
          fileName: tab.fileName,
          kind: 'document',
          snippet: snippetAround(text, trimmed, matchCase),
        })) break;
        used += 1;
      }
      continue;
    }

    if (tab.kind === 'spreadsheet') {
      for (const sheet of tab.spreadsheetData || []) {
        const matches = findInSheetData(sheet?.data || [], trimmed, { matchCase });
        for (const match of matches) {
          if (!room()) {
            truncated = true;
            break;
          }
          if (!push({
            tabId: tab.id,
            fileName: tab.fileName,
            kind: 'spreadsheet',
            snippet: snippetAround(match.text, trimmed, matchCase),
            sheetId: sheet?.id,
            sheetName: sheet?.name || 'Sheet',
            cell: `${columnLabel(match.col)}${match.row + 1}`,
          })) break;
          used += 1;
        }
        if (hits.length >= total) break;
      }
      continue;
    }

    if (tab.kind === 'presentation' && tab.presentationData) {
      const matches = findInPresentation(tab.presentationData, trimmed, { matchCase });
      for (const match of matches) {
        if (!room()) {
          truncated = true;
          break;
        }
        if (!push({
          tabId: tab.id,
          fileName: tab.fileName,
          kind: 'presentation',
          snippet: snippetAround(match.text, trimmed, matchCase),
          slideIndex: match.slideIndex,
          slideTarget: match.target,
        })) break;
        used += 1;
      }
    }
  }

  return { hits, truncated };
}
