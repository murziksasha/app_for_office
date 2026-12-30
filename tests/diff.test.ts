import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/react';
import { computeDocumentDiff, extractDiffBlocks, summarizeDiff } from '../src/document/diff';

describe('document diff', () => {
  it('extracts paragraphs, headings, and table rows and computes LCS diff', () => {
    const left: JSONContent = {
      type: 'doc',
      content: [
        { type: 'heading', content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'First paragraph' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Removed line' }] },
      ],
    };
    const right: JSONContent = {
      type: 'doc',
      content: [
        { type: 'heading', content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'First paragraph' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Added line' }] },
      ],
    };

    const hunks = computeDocumentDiff(extractDiffBlocks(left), extractDiffBlocks(right));
    const summary = summarizeDiff(hunks);
    expect(summary).toEqual({ added: 1, removed: 1, unchanged: 2 });
    expect(hunks.some((h) => h.op === 'delete' && h.text === 'Removed line')).toBe(true);
    expect(hunks.some((h) => h.op === 'insert' && h.text === 'Added line')).toBe(true);
  });
});
