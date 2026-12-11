import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { PresentationModel } from '../src/types';
import { exportHandoutPdf, exportNotesMarkdown } from '../src/slides/handoutExport';

const sampleDeck: PresentationModel = {
  title: 'Quarterly Review',
  slides: [
    {
      id: 's1',
      title: 'Overview',
      elements: [{ id: 'e1', type: 'text', x: 40, y: 40, width: 300, height: 60, text: 'Overview' }],
      notes: 'Introduce the team and key metrics.',
    },
    {
      id: 's2',
      title: 'Next Steps',
      elements: [{ id: 'e2', type: 'text', x: 40, y: 40, width: 300, height: 60, text: 'Next Steps' }],
      notes: 'Cover Q4 milestones.',
    },
    {
      id: 's3',
      elements: [{ id: 'e3', type: 'text', x: 40, y: 40, width: 300, height: 60, text: 'Closing' }],
    },
  ],
};

describe('presentation handouts export', () => {
  it('exports speaker notes as markdown', () => {
    const md = exportNotesMarkdown(sampleDeck);
    expect(md).toContain('# Quarterly Review');
    expect(md).toContain('## 1. Overview');
    expect(md).toContain('Introduce the team and key metrics.');
    expect(md).toContain('## 3. Closing');
    expect(md).toContain('_No speaker notes._');
  });

  it('exports a handout PDF with configured slides per page', async () => {
    const bytes = await exportHandoutPdf(sampleDeck, 'review.pptx', {
      slidesPerPage: 2,
      includeNotes: true,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
  });
});
