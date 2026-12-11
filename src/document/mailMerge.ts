import type { JSONContent } from '@tiptap/react';
import { importXlsx, parseDelimitedText } from '../spreadsheet/adapters';

const PLACEHOLDER_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export interface MergeDataSource {
  headers: string[];
  rows: Record<string, string>[];
}

export function extractPlaceholders(doc: JSONContent | undefined): string[] {
  if (!doc) return [];
  const seen = new Set<string>();
  const ordered: string[] = [];

  const walk = (node: JSONContent) => {
    if (typeof node.text === 'string') {
      PLACEHOLDER_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = PLACEHOLDER_RE.exec(node.text)) !== null) {
        const key = match[1].trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          ordered.push(key);
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };

  walk(doc);
  return ordered;
}

export function applyMergeRow(doc: JSONContent, row: Record<string, string>): JSONContent {
  const cloneNode = (node: JSONContent): JSONContent => {
    const copy: JSONContent = { ...node };
    if (typeof node.text === 'string') {
      copy.text = node.text.replace(PLACEHOLDER_RE, (_full, rawKey: string) => {
        const key = rawKey.trim();
        return Object.prototype.hasOwnProperty.call(row, key) ? row[key] : '';
      });
    }
    if (Array.isArray(node.content)) {
      copy.content = node.content.map(cloneNode);
    }
    if (Array.isArray(node.marks)) {
      copy.marks = node.marks.map((m) => ({ ...m, attrs: m.attrs ? { ...m.attrs } : undefined }));
    }
    if (node.attrs) {
      copy.attrs = { ...node.attrs };
    }
    return copy;
  };
  return cloneNode(doc);
}

function rowsFromGrid(grid: string[][]): MergeDataSource {
  if (grid.length === 0) return { headers: [], rows: [] };
  const headers = grid[0].map((cell) => String(cell ?? '').trim());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < grid.length; r += 1) {
    const rawRow = grid[r];
    if (!rawRow || rawRow.every((c) => !String(c ?? '').trim())) continue;
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (header) record[header] = String(rawRow[idx] ?? '');
    });
    rows.push(record);
  }
  return { headers: headers.filter(Boolean), rows };
}

export async function parseMergeDataSource(bytes: Uint8Array, fileName: string): Promise<MergeDataSource> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    const text = new TextDecoder().decode(bytes);
    const grid = parseDelimitedText(text, lower.endsWith('.tsv') ? '\t' : ',');
    return rowsFromGrid(grid);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.pmdx')) {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const { sheets } = await importXlsx(buffer, fileName);
    const first = sheets[0];
    if (!first) return { headers: [], rows: [] };
    const grid: string[][] = [];
    for (let r = 0; r < first.data.length; r += 1) {
      const row = first.data[r];
      if (!row) continue;
      grid[r] = row.map((cell) => String(cell?.m ?? cell?.v ?? ''));
    }
    return rowsFromGrid(grid);
  }
  throw new Error('Choose a CSV, TSV, or XLSX spreadsheet.');
}
