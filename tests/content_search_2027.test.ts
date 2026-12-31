import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  countOccurrences,
  decodeEntities,
  docxXmlToText,
  extractDocumentText,
  extractKindOf,
  findSnippet,
  sheetXmlToRows,
} from '../src/drive/textExtract';
import { searchFolderContents, type SearchFs } from '../src/drive/contentSearchCore';

const fixture = (name: string) => new Uint8Array(readFileSync(path.resolve(__dirname, '../fixtures', name)));

describe('text extractors', () => {
  it('classifies extensions', () => {
    expect(extractKindOf('a.DOCX')).toBe('docx');
    expect(extractKindOf('b.xlsx')).toBe('xlsx');
    expect(extractKindOf('c.pptx')).toBe('pptx');
    expect(extractKindOf('d.pdf')).toBe('pdf');
    expect(extractKindOf('e.md')).toBe('text');
    expect(extractKindOf('f.png')).toBe('unsupported');
  });

  it('decodes entities', () => {
    expect(decodeEntities('a &amp; b &#x41; &#66; &lt;')).toBe('a & b A B <');
  });

  it('turns WordprocessingML into lines', () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:tab/><w:t>world &amp; co</w:t></w:r></w:p><w:p><w:r><w:t>Next</w:t></w:r></w:p></w:body></w:document>';
    expect(docxXmlToText(xml)).toBe('Hello\tworld & co\nNext');
  });

  it('reads sheet cells including shared and inline strings', () => {
    const xml = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Inline</t></is></c></row><row r="2"><c r="A2"><v>42</v></c><c r="B2" t="b"><v>1</v></c></row></sheetData>';
    expect(sheetXmlToRows(xml, ['Name'])).toEqual([['Name', '', 'Inline'], ['42', 'TRUE']]);
  });

  it('extracts text from real docx, xlsx, pptx, pdf, md and txt fixtures', async () => {
    const docx = await extractDocumentText('sample.docx', fixture('sample.docx'));
    expect(docx.kind).toBe('docx');
    expect(docx.text.length).toBeGreaterThan(0);

    const xlsx = await extractDocumentText('sample.xlsx', fixture('sample.xlsx'));
    expect(xlsx.kind).toBe('xlsx');
    expect(xlsx.sheets?.length).toBeGreaterThan(0);

    const pptx = await extractDocumentText('sample.pptx', fixture('sample.pptx'));
    expect(pptx.kind).toBe('pptx');
    expect(pptx.slides?.length).toBeGreaterThan(0);

    const md = await extractDocumentText('sample.md', fixture('sample.md'));
    expect(md.text).toBe(readFileSync(path.resolve(__dirname, '../fixtures/sample.md'), 'utf8'));

    const pdf = await extractDocumentText('sample_text.pdf', fixture('sample_text.pdf'));
    expect(pdf.kind).toBe('pdf');
    expect(pdf.text.trim().length).toBeGreaterThan(0);
  });

  it('builds snippets around the match', () => {
    const s = findSnippet('The quick brown FOX jumps', 'fox');
    expect(s?.snippet).toBe('The quick brown FOX jumps');
    expect(s && s.snippet.slice(s.offset, s.offset + s.length)).toBe('FOX');
    expect(findSnippet('abc', 'zzz')).toBeNull();
    expect(findSnippet('Fox fox FOX', 'fox', true)?.offset).toBe(4);
    expect(countOccurrences('Fox fox FOX', 'fox')).toBe(3);
  });
});

function memoryFs(tree: Record<string, Record<string, Uint8Array | null>>): SearchFs {
  return {
    async list(dir) {
      const node = tree[dir];
      if (!node) throw new Error('missing');
      return Object.entries(node).map(([name, value]) => ({ name, directory: value === null, size: value ? value.length : null }));
    },
    async read(p) {
      const parent = p.slice(0, p.lastIndexOf('/'));
      const name = p.slice(p.lastIndexOf('/') + 1);
      const value = tree[parent]?.[name];
      if (!value) throw new Error('unreadable');
      return value;
    },
    join: (dir, name) => `${dir}/${name}`,
  };
}

const enc = (s: string) => new TextEncoder().encode(s);

describe('folder content search', () => {
  const tree = {
    '/root': { 'a.txt': enc('alpha needle here'), 'b.md': enc('nothing'), sub: null, 'pic.png': enc('needle') },
    '/root/sub': { 'c.txt': enc('Needle again and needle'), 'd.docx': fixture('sample.docx') },
  };

  it('finds text in subfolders with snippets and counts', async () => {
    const progress: number[] = [];
    const result = await searchFolderContents(memoryFs(tree), '/root', 'needle', { includeSubfolders: true, caseSensitive: false }, (p) => progress.push(p.scanned));
    expect(result.hits.map((h) => h.path).sort()).toEqual(['/root/a.txt', '/root/sub/c.txt']);
    expect(result.hits.find((h) => h.path === '/root/sub/c.txt')?.matches).toBe(2);
    expect(result.scanned).toBe(4);
    expect(progress.length).toBeGreaterThan(0);
  });

  it('respects subfolder and case options', async () => {
    const flat = await searchFolderContents(memoryFs(tree), '/root', 'needle', { includeSubfolders: false, caseSensitive: false });
    expect(flat.hits.map((h) => h.path)).toEqual(['/root/a.txt']);
    const cased = await searchFolderContents(memoryFs(tree), '/root', 'Needle', { includeSubfolders: true, caseSensitive: true });
    expect(cased.hits.map((h) => h.path)).toEqual(['/root/sub/c.txt']);
  });

  it('searches inside docx fixtures', async () => {
    const docx = await extractDocumentText('sample.docx', fixture('sample.docx'));
    const word = docx.text.split(/\s+/).find((w) => w.length > 3)!;
    const result = await searchFolderContents(memoryFs(tree), '/root', word, { includeSubfolders: true, caseSensitive: false });
    expect(result.hits.some((h) => h.name === 'd.docx')).toBe(true);
  });

  it('stops when cancelled', async () => {
    let calls = 0;
    const result = await searchFolderContents(memoryFs(tree), '/root', 'needle', { includeSubfolders: true, caseSensitive: false }, undefined, () => ++calls > 2);
    expect(result.cancelled).toBe(true);
  });

  it('filters by extension', async () => {
    const result = await searchFolderContents(memoryFs(tree), '/root', 'needle', { includeSubfolders: true, caseSensitive: false, extensions: ['md'] });
    expect(result.hits).toHaveLength(0);
    expect(result.scanned).toBe(1);
  });
});
