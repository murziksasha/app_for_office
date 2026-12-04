import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import JSZip from 'jszip';
import { exportPptx, importPptx } from '../src/slides/pptxAdapter';
import {
  normalizePresentationModel,
  parseRichTableHtmlForSlide,
  paragraphsToPlainText,
  textToParagraphs,
} from '../src/slides/model';
import { PresenterView } from '../src/slides/PresenterView';
import { Slideshow } from '../src/slides/Slideshow';
import { emitSyncEvent, onSyncEvent } from '../src/platform';
import type { PresentationModel } from '../src/types';
import '../src/i18n/instance';

describe('Stage 4: Presentation Overhaul (Shapes, Rotation, Transitions, Animations, Masters, Presenter View)', () => {
  it('normalizes v1 models and parses rich copied tables from Spreadsheet/Document', () => {
    const v1 = normalizePresentationModel({
      title: 'Legacy Deck',
      slides: [
        {
          id: 's1',
          elements: [
            {
              id: 'e1',
              type: 'text',
              x: 10,
              y: 10,
              width: 50,
              height: 20,
              paragraphs: textToParagraphs('- Bullet 1\n2. Bullet 2'),
            },
          ],
        },
      ],
    });
    expect(v1.schemaVersion).toBe(2);
    expect(v1.slides[0].elements[0].text).toBe('• Bullet 1\n2. Bullet 2');
    expect(paragraphsToPlainText(v1.slides[0].elements[0].paragraphs)).toContain('Bullet 1');

    const parsed = parseRichTableHtmlForSlide(
      '<table data-folio-table="1"><tr><th style="background-color:#0f6cbd;color:#ffffff">Product</th><th>Revenue</th></tr><tr><td>Folio</td><td>500</td></tr></table>'
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.rows).toEqual([
      ['Product', 'Revenue'],
      ['Folio', '500'],
    ]);
    expect(parsed!.tableCells[0][0].fill).toBe('#0f6cbd');
    expect(parsed!.tableCells[0][0].bold).toBe(true);
  });

  it('round-trips extended shapes, rotation, transitions, animations, masters, and styled tables via PPTX OOXML', async () => {
    const pres: PresentationModel = {
      title: 'Executive Deck',
      slideSize: '16:9',
      masters: [
        {
          id: 'master_1',
          name: 'Corporate',
          background: '#f8fafc',
          footerText: 'Confidential Local',
          showSlideNumber: true,
        },
      ],
      slides: [
        {
          id: 's1',
          background: '#f8fafc',
          masterId: 'master_1',
          transition: { type: 'push', durationMs: 450 },
          elements: [
            {
              id: 'title_1',
              type: 'text',
              x: 10,
              y: 12,
              width: 80,
              height: 18,
              text: 'Annual Strategy',
              fontSize: 32,
              bold: true,
              rotation: 15,
            },
            {
              id: 'star_1',
              type: 'rect',
              shape: 'star',
              x: 20,
              y: 40,
              width: 18,
              height: 18,
              fill: '#fef08a',
              borderColor: '#ca8a04',
            },
            {
              id: 'arr_1',
              type: 'rect',
              shape: 'arrow',
              x: 45,
              y: 40,
              width: 24,
              height: 14,
              fill: '#bbf7d0',
            },
            {
              id: 'tbl_1',
              type: 'table',
              x: 10,
              y: 65,
              width: 80,
              height: 22,
              rows: [
                ['KPI', 'Q1'],
                ['Growth', '42%'],
              ],
              tableCells: [
                [{ text: 'KPI', fill: '#0f6cbd', color: '#ffffff', bold: true }, { text: 'Q1', bold: true }],
                [{ text: 'Growth' }, { text: '42%' }],
              ],
            },
          ],
          animations: [
            {
              id: 'anim_1',
              elementId: 'star_1',
              effect: 'zoom',
              order: 1,
              trigger: 'onClick',
            },
          ],
          notes: 'Emphasize 42% growth rate.',
        },
      ],
    };

    const blob = await exportPptx(pres);
    const buf = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const slideXml = await zip.file('ppt/slides/slide1.xml')!.async('text');

    expect(slideXml).toContain('<p:transition');
    expect(slideXml).toContain('<p:push');
    expect(slideXml).toContain('<p:timing');

    const { presentation, report } = await importPptx(buf, 'exec.pptx');
    expect(report.skippedFeatures).not.toContain('Animations & Transitions');

    const imported = presentation.slides[0];
    expect(imported.transition?.type).toBe('push');
    expect(imported.animations?.length).toBe(1);
    expect(imported.animations?.[0].effect).toBe('zoom');
    expect(imported.notes).toContain('42%');

    const star = imported.elements.find((e) => e.shape === 'star');
    const arrow = imported.elements.find((e) => e.shape === 'arrow');
    const rotatedTitle = imported.elements.find((e) => e.text?.includes('Annual Strategy'));
    expect(star).toBeDefined();
    expect(arrow).toBeDefined();
    expect(rotatedTitle?.rotation).toBe(15);
  });

  it('delivers Presenter Sync channel events and renders Slideshow + PresenterView', async () => {
    const received: unknown[] = [];
    const ch = `test_pres_${Date.now()}`;
    const unsub = onSyncEvent(ch, (payload) => received.push(payload));

    await emitSyncEvent(ch, { type: 'goto', slideIndex: 1 });
    unsub();
    expect(received).toEqual([{ type: 'goto', slideIndex: 1 }]);

    const slides = [
      {
        id: 's1',
        title: 'Intro',
        notes: 'Welcome everyone',
        transition: { type: 'fade' as const },
        elements: [{ id: 'e1', type: 'text' as const, x: 10, y: 10, width: 80, height: 20, text: 'Slide One' }],
      },
      {
        id: 's2',
        title: 'Summary',
        notes: 'Closing remarks',
        elements: [{ id: 'e2', type: 'text' as const, x: 10, y: 10, width: 80, height: 20, text: 'Slide Two' }],
      },
    ];

    const showHtml = renderToStaticMarkup(
      React.createElement(Slideshow, {
        slides,
        mode: 'beginning',
        presenterChannel: ch,
        onExit: () => {},
        onOpenPresenter: () => {},
      })
    );
    expect(showHtml).toContain('Slide One');
    expect(showHtml).toContain('slideshow-presenter-btn');

    const pvHtml = renderToStaticMarkup(
      React.createElement(PresenterView, {
        presentation: { title: 'Deck', slides },
        initialIndex: 0,
        syncChannel: ch,
        onExit: () => {},
      })
    );
    expect(pvHtml).toContain('Welcome everyone');
    expect(pvHtml).toContain('Slide Two');
  });
});
