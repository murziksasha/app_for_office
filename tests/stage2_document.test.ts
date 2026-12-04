import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import JSZip from 'jszip';
import { documentExtensions } from '../src/document/model';
import { exportDocumentToDocx } from '../src/document/docx/exporter';
import { importDocx } from '../src/document/docx/importer';
import { formatMathDisplay } from '../src/document/extensions/equation';

describe('Stage 2 Document Direct Export, Review, Sections & Equations', () => {
  it('formats math expressions cleanly', () => {
    expect(formatMathDisplay('\\frac{a}{b} + \\sqrt{x} \\le \\infty')).toBe('(a)/(b) + √(x) ≤ ∞');
  });

  it('adds, replies to, resolves, and deletes comments via ReviewExtension', () => {
    const editor = new Editor({
      extensions: documentExtensions,
      content: '<p>Contract clause one.</p>',
    });

    editor.commands.setTextSelection({ from: 1, to: 9 });
    (editor.commands as any).addDocumentComment('Verify term');
    let comments = editor.state.doc.attrs.comments;
    expect(comments).toHaveLength(1);
    expect(comments[0].text).toBe('Verify term');

    (editor.commands as any).replyDocumentComment(comments[0].id, 'Confirmed');
    comments = editor.state.doc.attrs.comments;
    expect(comments[0].replies).toHaveLength(1);
    expect(comments[0].replies[0].text).toBe('Confirmed');

    (editor.commands as any).resolveDocumentComment(comments[0].id, true);
    expect(editor.state.doc.attrs.comments[0].resolved).toBe(true);

    (editor.commands as any).deleteDocumentComment(comments[0].id);
    expect(editor.state.doc.attrs.comments).toHaveLength(0);
    editor.destroy();
  });

  it('accepts and rejects tracked insertions and deletions', () => {
    const html = '<p>Keep <ins data-revision-id="r1" data-author="Olena">added</ins><del data-revision-id="r2" data-author="Olena">removed</del></p>';

    const edAccept = new Editor({ extensions: documentExtensions, content: html });
    (edAccept.commands as any).acceptAllRevisions();
    expect(edAccept.getText()).toBe('Keep added');
    edAccept.destroy();

    const edReject = new Editor({ extensions: documentExtensions, content: html });
    (edReject.commands as any).rejectAllRevisions();
    expect(edReject.getText()).toBe('Keep removed');
    edReject.destroy();
  });

  it('exports JSONContent directly to DOCX with comments, revisions, sections, equations, floating image, and metadata, and round-trips back', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const editor = new Editor({
      extensions: documentExtensions,
      content: {
        type: 'doc',
        attrs: {
          tabStopsMm: [40, 80],
          comments: [
            {
              id: 'cmt_10',
              author: 'Taras',
              text: 'Please review',
              date: '2026-12-04T10:00:00Z',
              replies: [{ id: 'rep_1', author: 'Olena', text: 'Done', date: '2026-12-04T10:05:00Z' }],
            },
          ],
        },
        content: [
          {
            type: 'paragraph',
            attrs: { spaceBefore: 12, spaceAfter: 8, firstLineIndent: 24, lineSpacing: '1.5' },
            content: [
              { type: 'text', text: 'Reviewed', marks: [{ type: 'commentMark', attrs: { commentId: 'cmt_10' } }] },
              { type: 'text', text: ' ' },
              {
                type: 'text',
                text: 'inserted',
                marks: [{ type: 'trackInsertion', attrs: { revisionId: 'rev1', author: 'Taras', date: '2026-12-04T10:00:00Z' } }],
              },
              {
                type: 'text',
                text: 'old',
                marks: [{ type: 'trackDeletion', attrs: { revisionId: 'rev2', author: 'Taras', date: '2026-12-04T10:00:00Z' } }],
              },
              { type: 'equationNode', attrs: { tex: 'E = mc^2' } },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'image',
                attrs: { src: `data:image/png;base64,${png}`, width: 120, wrapMode: 'square' },
              },
            ],
          },
          { type: 'sectionBreak', attrs: { orientation: 'landscape', columns: 2 } },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Second section text' }],
          },
        ],
      },
    });

    const json = editor.getJSON();
    const blob = await exportDocumentToDocx(json, null, null, null, {
      title: 'Annual Report',
      author: 'Taras',
      subject: 'Finance',
      keywords: 'q4,audit',
    });
    editor.destroy();

    const buf = await blob.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const docXml = await zip.file('word/document.xml')?.async('string');
    const commentsXml = await zip.file('word/comments.xml')?.async('string');
    const coreXml = await zip.file('docProps/core.xml')?.async('string');

    expect(docXml).toContain('<w:ins');
    expect(docXml).toContain('<w:del');
    expect(docXml).toContain('commentRangeStart');
    expect(docXml).toContain('E = mc²');
    expect(docXml).toContain('wp:anchor');
    expect(commentsXml).toContain('Please review');
    expect(commentsXml).toContain('Done');
    expect(coreXml).toContain('Annual Report');

    const imported = await importDocx(buf, 'roundtrip.docx');
    expect(imported.html).toContain('<ins');
    expect(imported.html).toContain('<del');
    expect(imported.comments?.length).toBeGreaterThanOrEqual(1);
    expect(imported.comments?.[0].text).toBe('Please review');
    expect(imported.metadata?.title).toBe('Annual Report');
  });
});

