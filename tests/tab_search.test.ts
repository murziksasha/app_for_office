import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { searchPdfPages } from '../src/pdf/searchPdf';
import { columnLabel, searchTabs } from '../src/shell/tabSearch';
import type { EditorState } from '../src/types';

function tab(partial: EditorState): EditorState {
  return partial;
}

describe('search across open files', () => {
  it('labels columns past Z', () => {
    expect(columnLabel(0)).toBe('A');
    expect(columnLabel(25)).toBe('Z');
    expect(columnLabel(26)).toBe('AA');
  });

  it('finds document text and a header, and ignores font names', () => {
    const hits = searchTabs([
      tab({
        id: 'doc-1',
        kind: 'document',
        fileName: 'Notes.docx',
        format: 'docx',
        isDirty: false,
        documentContent: {
          type: 'doc',
          attrs: {
            chrome: {
              header: {
                line0: {
                  left: { runs: [{ type: 'text', text: 'Budget header' }] },
                  center: { runs: [] },
                  right: { runs: [] },
                },
                lines: [],
              },
            },
          },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Hello', attrs: { fontFamily: 'BudgetSans' } }],
            },
          ],
        },
      }),
    ], 'budget').hits;

    expect(hits).toHaveLength(1);
    expect(hits[0].fileName).toBe('Notes.docx');
    expect(hits[0].snippet).toContain('Budget header');
  });

  it('finds a cell on a later sheet and keeps the address', () => {
    const hits = searchTabs([
      tab({
        id: 'sheet-1',
        kind: 'spreadsheet',
        fileName: 'Books.xlsx',
        format: 'xlsx',
        isDirty: false,
        spreadsheetData: [
          { id: 's1', name: 'Cover', status: 1, data: [[{ m: 'Intro' }]] },
          { id: 's2', name: 'Details', status: 0, data: [[null, null], [null, { m: 'TargetVal', v: 1, f: '=SUM(A1)' }]] },
        ],
      }),
    ], 'targetval').hits;

    expect(hits).toEqual([
      expect.objectContaining({
        tabId: 'sheet-1',
        sheetId: 's2',
        sheetName: 'Details',
        cell: 'B2',
        snippet: 'TargetVal',
      }),
    ]);
  });

  it('finds slide text and speaker notes', () => {
    const hits = searchTabs([
      tab({
        id: 'pres-1',
        kind: 'presentation',
        fileName: 'Review.prdx',
        format: 'prdx',
        isDirty: false,
        presentationData: {
          title: 'Review',
          slides: [
            { id: 'a', elements: [{ id: 't', type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'Hello' }], notes: '' },
            { id: 'b', elements: [{ id: 'u', type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'Quarterly' }], notes: 'private projections' },
          ],
        },
      }),
    ], 'project').hits;

    expect(hits.map((hit) => hit.slideTarget)).toEqual(['notes']);
    expect(hits[0].slideIndex).toBe(1);
    expect(hits[0].snippet).toContain('projections');
  });

  it('respects match case and reports a truncated list', () => {
    const doc = tab({
      id: 'doc-2',
      kind: 'document',
      fileName: 'Case.docx',
      format: 'docx',
      isDirty: false,
      documentContent: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Alpha one' }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'alpha two' }] },
        ],
      },
    });
    expect(searchTabs([doc], 'alpha', { matchCase: true }).hits).toHaveLength(1);
    const limited = searchTabs([doc], 'a', { perFile: 1 });
    expect(limited.hits).toHaveLength(1);
    expect(limited.truncated).toBe(true);
  });

  it('returns nothing for a blank query and skips a tab with no id', () => {
    expect(searchTabs([], '  ').hits).toEqual([]);
    const hits = searchTabs([
      tab({
        kind: 'document',
        fileName: 'Loose.docx',
        format: 'docx',
        isDirty: false,
        documentContent: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'visible' }] }] },
      }),
    ], 'visible');
    expect(hits.hits).toEqual([]);
  });
});

describe('searchPdfPages', () => {
  it('returns the page that contains the query', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const first = doc.addPage();
    first.drawText('Cover only', { x: 50, y: 700, size: 12, font });
    const second = doc.addPage();
    second.drawText('Quarterly budget', { x: 50, y: 700, size: 12, font });
    const bytes = await doc.save();
    await expect(searchPdfPages(bytes, 'budget')).resolves.toEqual([2]);
    await expect(searchPdfPages(bytes, 'Budget', true)).resolves.toEqual([]);
  });
});
