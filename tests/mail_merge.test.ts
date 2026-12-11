import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/react';
import { applyMergeRow, extractPlaceholders, parseMergeDataSource } from '../src/document/mailMerge';

describe('mail merge', () => {
  it('extracts unique placeholders and replaces them while preserving marks', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: '{{name}}', marks: [{ type: 'bold' }] },
            { type: 'text', text: ', welcome to {{city}}! Bye {{name}}.' },
          ],
        },
      ],
    };

    expect(extractPlaceholders(doc)).toEqual(['name', 'city']);
    const merged = applyMergeRow(doc, { name: 'Ada', city: 'Kyiv' });
    const content = merged.content?.[0].content ?? [];
    expect(content[1].text).toBe('Ada');
    expect(content[1].marks).toEqual([{ type: 'bold' }]);
    expect(content[2].text).toBe(', welcome to Kyiv! Bye Ada.');
  });

  it('parses CSV data sources into headers and rows', async () => {
    const csv = new TextEncoder().encode('name,city\nAda,Kyiv\nGrace,Lviv\n');
    const parsed = await parseMergeDataSource(csv, 'list.csv');
    expect(parsed.headers).toEqual(['name', 'city']);
    expect(parsed.rows).toEqual([
      { name: 'Ada', city: 'Kyiv' },
      { name: 'Grace', city: 'Lviv' },
    ]);
  });
});
