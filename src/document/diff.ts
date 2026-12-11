import type { JSONContent } from '@tiptap/react';

export interface DiffBlock {
  kind: string;
  text: string;
}

export interface DiffHunk {
  op: 'equal' | 'insert' | 'delete';
  kind: string;
  text: string;
}

export interface DiffSummary {
  added: number;
  removed: number;
  unchanged: number;
}

function inlineText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  return node.content.map(inlineText).join('');
}

function collectBlocks(node: JSONContent, out: DiffBlock[]): void {
  const type = node.type || 'unknown';
  if (type === 'paragraph' || type === 'heading' || type === 'codeBlock') {
    const text = inlineText(node).trim();
    if (text) out.push({ kind: type, text });
    return;
  }
  if (type === 'tableRow') {
    const cells = Array.isArray(node.content) ? node.content.map((cell) => inlineText(cell).trim()) : [];
    const text = cells.join(' | ').trim();
    if (text) out.push({ kind: 'tableRow', text });
    return;
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectBlocks(child, out);
  }
}

export function extractDiffBlocks(doc: JSONContent | undefined): DiffBlock[] {
  if (!doc) return [];
  const blocks: DiffBlock[] = [];
  collectBlocks(doc, blocks);
  return blocks;
}

export function computeDocumentDiff(left: DiffBlock[], right: DiffBlock[]): DiffHunk[] {
  const n = left.length;
  const m = right.length;
  // LCS table
  const dp: number[][] = Array.from({ length: n + 1 }, () => Array.from({ length: m + 1 }, () => 0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (left[i].text === right[j].text && left[i].kind === right[j].kind) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const hunks: DiffHunk[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (left[i].text === right[j].text && left[i].kind === right[j].kind) {
      hunks.push({ op: 'equal', kind: left[i].kind, text: left[i].text });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      hunks.push({ op: 'delete', kind: left[i].kind, text: left[i].text });
      i += 1;
    } else {
      hunks.push({ op: 'insert', kind: right[j].kind, text: right[j].text });
      j += 1;
    }
  }
  while (i < n) {
    hunks.push({ op: 'delete', kind: left[i].kind, text: left[i].text });
    i += 1;
  }
  while (j < m) {
    hunks.push({ op: 'insert', kind: right[j].kind, text: right[j].text });
    j += 1;
  }
  return hunks;
}

export function summarizeDiff(hunks: DiffHunk[]): DiffSummary {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  for (const hunk of hunks) {
    if (hunk.op === 'insert') added += 1;
    else if (hunk.op === 'delete') removed += 1;
    else unchanged += 1;
  }
  return { added, removed, unchanged };
}
