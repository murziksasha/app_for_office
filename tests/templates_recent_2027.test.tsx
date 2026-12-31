import { describe, expect, it, beforeEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function mount(node: React.ReactElement) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  return host;
}
const byId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function click(el: HTMLElement | null) {
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}
import { getGalleryTemplates } from '../src/templates/gallery';
import { templateThumbnail } from '../src/templates/thumbnail';
import { deleteUserTemplate, getUserTemplates, saveUserTemplate } from '../src/templates/userTemplates';
import { TemplateGallery } from '../src/templates/TemplateGallery';
import {
  addRecentFile,
  clearRecentFiles,
  detectMissingRecentFiles,
  getRecentFiles,
  removeRecentFile,
  togglePinRecentFile,
} from '../src/files/recent';
import { RecentFilesList } from '../src/files/RecentFilesList';
import '../src/i18n';

describe('template gallery', () => {
  it('ships at least 6 documents, 5 spreadsheets and 4 presentations', () => {
    const all = getGalleryTemplates();
    const ids = (kind: string) => all.filter((t) => t.kind === kind).map((t) => t.id);
    expect(ids('document')).toEqual(expect.arrayContaining(['doc-blank', 'doc-letter', 'doc-resume', 'doc-report', 'doc-invoice', 'doc-meeting-notes']));
    expect(ids('spreadsheet')).toEqual(expect.arrayContaining(['sheet-budget', 'sheet-invoice', 'sheet-schedule', 'sheet-todo', 'sheet-sales']));
    expect(ids('presentation')).toEqual(expect.arrayContaining(['pres-blank', 'pres-pitch', 'pres-report', 'pres-album']));
    expect(ids('document').length).toBeGreaterThanOrEqual(6);
    expect(ids('spreadsheet').length).toBeGreaterThanOrEqual(5);
    expect(ids('presentation').length).toBeGreaterThanOrEqual(4);
  });

  it('renders an SVG thumbnail for every built-in template', () => {
    for (const tpl of getGalleryTemplates()) {
      const thumb = templateThumbnail(tpl.kind, tpl.getContent());
      expect(thumb.startsWith('data:image/svg+xml')).toBe(true);
      const svg = decodeURIComponent(thumb.split(',')[1]);
      expect(svg).toContain('<svg');
      if (tpl.id !== 'doc-blank' && tpl.id !== 'pres-blank') expect(svg).toContain('<text');
    }
  });

  it('saves, lists and deletes user templates', async () => {
    const saved = await saveUserTemplate({ kind: 'document', name: 'Mine', content: { type: 'doc', content: [{ type: 'paragraph' }] } });
    expect(saved.id.startsWith('user_')).toBe(true);
    expect((await getUserTemplates()).map((t) => t.name)).toContain('Mine');
    await saveUserTemplate({ kind: 'document', name: 'Mine', content: { type: 'doc', content: [] } });
    expect((await getUserTemplates()).filter((t) => t.name === 'Mine')).toHaveLength(1);
    await expect(saveUserTemplate({ kind: 'document', name: '  ', content: {} })).rejects.toThrow();
    for (const t of await getUserTemplates()) await deleteUserTemplate(t.id);
    expect(await getUserTemplates()).toHaveLength(0);
  });

  it('shows cards with New from template and filters by kind', async () => {
    const used: string[] = [];
    const host = await mount(<TemplateGallery onUse={(sel) => used.push(sel.id)} />);
    expect(byId(host, 'template-card-doc-letter')).toBeTruthy();
    expect(host.querySelectorAll('img').length).toBeGreaterThan(10);
    await click(byId(host, 'template-use-doc-letter'));
    expect(used).toEqual(['doc-letter']);
    await click(byId(host, 'template-filter-presentation'));
    expect(byId(host, 'template-card-doc-letter')).toBeNull();
    expect(byId(host, 'template-card-pres-album')).toBeTruthy();
  });
});

describe('unified recent files', () => {
  beforeEach(async () => {
    for (const item of await getRecentFiles()) await removeRecentFile(item.id);
    await clearRecentFiles();
  });

  it('dedupes by path, keeps pins on reopen, and sorts pinned first', async () => {
    await addRecentFile({ id: '1', name: 'a.docx', kind: 'document', format: 'docx', path: 'C:\\Docs\\a.docx' });
    await addRecentFile({ id: '2', name: 'b.xlsx', kind: 'spreadsheet', format: 'xlsx', path: 'C:\\Docs\\b.xlsx' });
    await togglePinRecentFile('1');
    await addRecentFile({ id: '3', name: 'a.docx', kind: 'document', format: 'docx', path: 'c:/docs/A.docx' });
    const list = await getRecentFiles();
    expect(list).toHaveLength(2);
    expect(list[0].pinned).toBe(true);
    expect(list[0].name).toBe('a.docx');
  });

  it('removes one entry and clears the list', async () => {
    await addRecentFile({ id: '1', name: 'a.docx', kind: 'document', format: 'docx', path: '/a.docx' });
    await addRecentFile({ id: '2', name: 'b.docx', kind: 'document', format: 'docx', path: '/b.docx' });
    await removeRecentFile('1');
    expect((await getRecentFiles()).map((i) => i.id)).toEqual(['2']);
    await clearRecentFiles();
    expect(await getRecentFiles()).toHaveLength(0);
  });

  it('detects missing files on desktop but not offline folders', async () => {
    const items = [
      { id: 'gone', name: 'gone.docx', kind: 'document' as const, format: 'docx' as const, lastOpened: 1, path: '/docs/gone.docx' },
      { id: 'offline', name: 'usb.docx', kind: 'document' as const, format: 'docx' as const, lastOpened: 1, path: '/usb/usb.docx' },
      { id: 'ok', name: 'ok.docx', kind: 'document' as const, format: 'docx' as const, lastOpened: 1, path: '/docs/ok.docx' },
    ];
    const checked = await detectMissingRecentFiles(items, {
      isDesktop: true,
      allowPath: async () => {},
      pathStatus: async (p) => ({
        exists: p.endsWith('ok.docx'),
        parentExists: !p.startsWith('/usb'),
        modifiedMs: null,
        len: null,
      }) as never,
    });
    expect(checked.map((c) => c.missing)).toEqual([true, false, false]);
  });

  it('renders remove buttons and missing badges', async () => {
    await addRecentFile({ id: 'r1', name: 'report.docx', kind: 'document', format: 'docx' });
    const host = await mount(<RecentFilesList onOpen={() => {}} />);
    expect(host.textContent).toContain('report.docx');
    await click(byId(host, 'recent-remove-r1'));
    expect(await getRecentFiles()).toHaveLength(0);
  });
});
