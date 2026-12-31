import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Backstage } from '../src/shell/Backstage';
import { StartScreen } from '../src/shell/StartScreen';
import { SettingsDialog } from '../src/shell/SettingsDialog';
import { TabStrip } from '../src/shell/TabStrip';
import { OfficeColorPicker, TableGridPicker } from '../src/shell/ribbon/RibbonPopovers';
import { getLocalAuthorName, setLocalAuthorName } from '../src/shell/author';
import { deleteVersionSnapshot, getVersionHistory, historyKeyForTab, saveVersionSnapshot } from '../src/files/history';
import type { EditorState } from '../src/types';
import '../src/i18n/instance';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const store = new Map<string, string>();
const memStorage = {
  getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
  setItem: (key: string, value: string) => store.set(key, String(value)),
  removeItem: (key: string) => store.delete(key),
  clear: () => store.clear(),
};

describe('Stage 1 Shell, Popovers, History & Author', () => {
  let container: HTMLDivElement;
  let root: Root;

  const docState: EditorState = {
    id: 'doc-s1',
    kind: 'document',
    fileName: 'Proposal.docx',
    path: '/docs/Proposal.docx',
    format: 'docx',
    isDirty: false,
    documentContent: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] },
    metadata: { title: 'Q4 Proposal', author: 'Olena', subject: 'Sales', keywords: 'q4' },
  };

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', memStorage);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('persists local author name cleanly', () => {
    expect(getLocalAuthorName()).toBe('Author');
    setLocalAuthorName('Mykola Petrenko');
    expect(getLocalAuthorName()).toBe('Mykola Petrenko');
  });

  it('saves, reads, and deletes local version snapshots', async () => {
    const snap = await saveVersionSnapshot(docState, 'Initial save');
    expect(snap).not.toBeNull();
    const key = historyKeyForTab(docState);
    const list = await getVersionHistory(key);
    expect(list.length).toBeGreaterThanOrEqual(1);
    expect(list[0].author).toBe('Olena');
    const afterDelete = await deleteVersionSnapshot(key, snap!.id);
    expect(afterDelete.some((item) => item.id === snap!.id)).toBe(false);
  });

  it('renders OfficeColorPicker palette and emits chosen swatch', () => {
    const onSelect = vi.fn();
    act(() => {
      root.render(
        <OfficeColorPicker
          title="Text Color"
          icon={<span>A</span>}
          testId="test-color"
          onSelect={onSelect}
        />
      );
    });
    const dropdown = container.querySelector('[data-testid="test-color-dropdown"]') as HTMLButtonElement;
    act(() => dropdown.click());
    const popover = container.querySelector('[data-testid="test-color-popover"]');
    expect(popover).not.toBeNull();
    const swatch = popover!.querySelector('button[title="#c00000"]') as HTMLButtonElement;
    act(() => swatch.click());
    expect(onSelect).toHaveBeenCalledWith('#c00000');
  });

  it('renders TableGridPicker 10x8 popover and inserts hovered dimensions', () => {
    const onInsert = vi.fn();
    act(() => {
      root.render(
        <TableGridPicker
          title="Table"
          label="Table"
          icon={<span>T</span>}
          onInsert={onInsert}
        />
      );
    });
    const gridBtn = container.querySelector('[data-testid="ribbon-table-grid-trigger"]') as HTMLButtonElement;
    act(() => gridBtn.click());
    const cell = container.querySelector('[data-testid="table-grid-cell-4x5"]') as HTMLButtonElement;
    expect(cell).not.toBeNull();
    act(() => cell.click());
    expect(onInsert).toHaveBeenCalledWith(4, 5);
  });

  it('renders Backstage Print Preview, History, and editable metadata', async () => {
    const onUpdateMetadata = vi.fn();
    const onRestoreSnapshot = vi.fn();
    await saveVersionSnapshot(docState, 'Draft v1');

    act(() => {
      root.render(
        <Backstage
          editorState={docState}
          onClose={vi.fn()}
          onNew={vi.fn()}
          onOpen={vi.fn()}
          onSave={vi.fn()}
          onSaveAs={vi.fn()}
          onSavePdf={vi.fn()}
          onPrint={vi.fn()}
          onCloseFile={vi.fn()}
          onUpdateMetadata={onUpdateMetadata}
          onRestoreSnapshot={onRestoreSnapshot}
        />
      );
    });

    const titleInput = container.querySelector('[data-testid="backstage-meta-title"]') as HTMLInputElement;
    expect(titleInput.value).toBe('Q4 Proposal');

    const printNav = container.querySelector('[data-testid="backstage-nav-print"]') as HTMLButtonElement;
    act(() => printNav.click());
    expect(container.querySelector('[data-testid="backstage-section-print"]')).not.toBeNull();

    const historyNav = container.querySelector('[data-testid="backstage-nav-history"]') as HTMLButtonElement;
    await act(async () => {
      historyNav.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="backstage-section-history"]')).not.toBeNull();
  });

  it('renders templates grid on StartScreen and author setting in SettingsDialog', () => {
    const onNew = vi.fn();
    act(() => {
      root.render(
        <StartScreen
          onNew={onNew}
          onOpen={vi.fn()}
          onOpenRecent={vi.fn()}
          onRestoreDraft={vi.fn()}
          onDismissDraft={vi.fn()}
          onFileDrop={vi.fn()}
        />
      );
    });
    expect(container.querySelector('[data-testid="start-templates-grid"]')).not.toBeNull();
    const reportTpl = container.querySelector('[data-testid="start-template-doc-report"]') as HTMLButtonElement;
    act(() => reportTpl.click());
    expect(onNew).toHaveBeenCalledWith('document', 'doc-report');

    act(() => {
      root.render(<SettingsDialog onClose={vi.fn()} />);
    });
    const authorInput = container.querySelector('[data-testid="settings-author-input"]') as HTMLInputElement;
    expect(authorInput).not.toBeNull();
  });

  it('renders Split View and Detach triggers on TabStrip', () => {
    const onDetachTab = vi.fn();
    const onToggleSplit = vi.fn();
    const second: EditorState = { ...docState, id: 'doc-s2', fileName: 'Second.docx' };
    act(() => {
      root.render(
        <TabStrip
          tabs={[docState, second]}
          activeId="doc-s1"
          onSelect={vi.fn()}
          onClose={vi.fn()}
          onDetachTab={onDetachTab}
          onToggleSplit={onToggleSplit}
        />
      );
    });
    const splitBtn = container.querySelector('[data-testid="tab-split"]') as HTMLButtonElement;
    const detachBtn = container.querySelector('[data-testid="tab-detach"]') as HTMLButtonElement;
    act(() => splitBtn.click());
    act(() => detachBtn.click());
    expect(onToggleSplit).toHaveBeenCalledWith('doc-s2');
    expect(onDetachTab).toHaveBeenCalledWith('doc-s1');
  });
});

