import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SettingsDialog } from '../src/shell/SettingsDialog';
import { browserAdapter } from '../src/platform/browser';
import { desktopAdapter } from '../src/platform/desktop';
import type { PortableInfo } from '../src/platform/types';
import en from '../src/i18n/locales/en.json';
import uk from '../src/i18n/locales/uk.json';
import '../src/i18n/instance';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const store = new Map<string, string>();
const memStorage = {
  getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
  setItem: (key: string, value: string) => store.set(key, String(value)),
  removeItem: (key: string) => store.delete(key),
  clear: () => store.clear(),
};

function makePortableInfo(activeIds: string[] = ['documents']): PortableInfo {
  const defs: Array<[PortableInfo['categories'][number]['id'], string[]]> = [
    ['documents', ['docx', 'odt', 'rtf']],
    ['spreadsheets', ['xlsx', 'csv', 'tsv']],
    ['presentations', ['pptx']],
    ['text', ['txt', 'md', 'html', 'htm']],
    ['pdf', ['pdf']],
    ['pictures', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']],
  ];
  return {
    isPortable: true,
    dataDir: 'D:\\Portable\\Folio\\data',
    exePath: 'D:\\Portable\\Folio\\Folio.exe',
    categories: defs.map(([id, extensions]) => ({
      id,
      extensions,
      state: activeIds.includes(id) ? 'current' : 'none',
    })),
  };
}

describe('Portable Desktop Mode', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', memStorage);
    delete (window as any).__TAURI_INTERNALS__;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete (window as any).__TAURI_INTERNALS__;
    vi.unstubAllGlobals();
  });

  it('browser adapter reports non-portable and rejects desktop-only portable operations', async () => {
    const info = await browserAdapter.getPortableInfo();
    expect(info).toEqual({ isPortable: false, dataDir: null, exePath: null, categories: [] });
    await expect(browserAdapter.applyPortableAssociations(['documents'])).rejects.toThrow(/portable/i);
    await expect(browserAdapter.removePortableAssociations()).rejects.toThrow(/portable/i);
    await expect(browserAdapter.openDataDirectory()).rejects.toThrow(/desktop/i);
  });

  it('desktop adapter invokes portable Tauri commands', async () => {
    const mockInfo = makePortableInfo(['documents', 'pdf']);
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'folio_portable_info') return mockInfo;
      if (cmd === 'folio_portable_apply_associations') return makePortableInfo(args?.categories as string[]);
      if (cmd === 'folio_portable_remove_associations') return makePortableInfo([]);
      if (cmd === 'folio_open_data_dir') return undefined;
      return null;
    });
    (window as any).__TAURI_INTERNALS__ = { invoke };

    expect(await desktopAdapter.getPortableInfo()).toEqual(mockInfo);
    const applied = await desktopAdapter.applyPortableAssociations(['spreadsheets']);
    expect(applied.categories.find((c) => c.id === 'spreadsheets')?.state).toBe('current');
    expect(invoke).toHaveBeenCalledWith('folio_portable_apply_associations', { categories: ['spreadsheets'] });

    const removed = await desktopAdapter.removePortableAssociations();
    expect(removed.categories.every((c) => c.state === 'none')).toBe(true);

    await desktopAdapter.openDataDirectory();
    expect(invoke).toHaveBeenCalledWith('folio_open_data_dir', undefined);
  });

  it('hides portable sections in SettingsDialog when not portable', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'folio_portable_info') {
        return { isPortable: false, dataDir: null, exePath: null, categories: [] };
      }
      if (cmd === 'folio_font_list') return '{"families":[]}';
      return null;
    });
    (window as any).__TAURI_INTERNALS__ = { invoke };

    await act(async () => {
      root.render(<SettingsDialog onClose={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="settings-portable-badge"]')).toBeNull();
    expect(container.querySelector('[data-section="file-associations"]')).toBeNull();
  });

  it('renders portable badge, data folder, and 6 association categories in SettingsDialog', async () => {
    let currentState = makePortableInfo(['documents']);
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'folio_portable_info') return currentState;
      if (cmd === 'folio_portable_apply_associations') {
        currentState = makePortableInfo((args?.categories as string[]) || []);
        return currentState;
      }
      if (cmd === 'folio_portable_remove_associations') {
        currentState = makePortableInfo([]);
        return currentState;
      }
      if (cmd === 'folio_open_data_dir') return undefined;
      if (cmd === 'folio_font_list') return '{"families":[]}';
      return null;
    });
    (window as any).__TAURI_INTERNALS__ = { invoke };

    await act(async () => {
      root.render(<SettingsDialog onClose={vi.fn()} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('[data-testid="settings-portable-badge"]')?.textContent).toBe('Portable');
    expect(container.querySelector('[data-testid="settings-portable-data-dir"]')?.textContent).toContain(
      'D:\\Portable\\Folio\\data'
    );

    const openDirBtn = container.querySelector('[data-testid="settings-open-data-dir"]') as HTMLButtonElement;
    await act(async () => {
      openDirBtn.click();
      await Promise.resolve();
    });
    expect(invoke).toHaveBeenCalledWith('folio_open_data_dir', undefined);

    const spreadsheetsCheckbox = container.querySelector(
      '[data-testid="portable-assoc-spreadsheets"] input[type="checkbox"]'
    ) as HTMLInputElement;
    const picturesCheckbox = container.querySelector(
      '[data-testid="portable-assoc-pictures"] input[type="checkbox"]'
    ) as HTMLInputElement;
    expect(spreadsheetsCheckbox.checked).toBe(false);
    expect(picturesCheckbox.checked).toBe(false);

    await act(async () => {
      spreadsheetsCheckbox.click();
    });
    expect(spreadsheetsCheckbox.checked).toBe(true);

    const applyBtn = container.querySelector('[data-testid="portable-assoc-apply"]') as HTMLButtonElement;
    await act(async () => {
      applyBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledWith('folio_portable_apply_associations', {
      categories: ['documents', 'spreadsheets'],
    });
    expect(container.querySelector('[data-testid="portable-assoc-state-spreadsheets"]')?.textContent).toBe('Active');
    expect(container.querySelector('[data-testid="portable-assoc-feedback"]')?.textContent).toBe(
      'File associations updated.'
    );

    const removeBtn = container.querySelector('[data-testid="portable-assoc-remove"]') as HTMLButtonElement;
    await act(async () => {
      removeBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledWith('folio_portable_remove_associations', undefined);
    expect(container.querySelector('[data-testid="portable-assoc-state-documents"]')?.textContent).toBe('Not set');
    expect(container.querySelector('[data-testid="portable-assoc-feedback"]')?.textContent).toBe(
      'Portable file associations removed.'
    );
  });

  it('provides matching neutral i18n settings keys in both en and uk locales', () => {
    const portableKeys = [
      'portableBadge',
      'portableDataFolder',
      'openDataFolder',
      'fileAssociations',
      'fileAssociationsHint',
      'assocDocuments',
      'assocSpreadsheets',
      'assocPresentations',
      'assocText',
      'assocPdf',
      'assocPictures',
      'assocStateCurrent',
      'assocStateOther',
      'assocStatePartial',
      'assocStateNone',
      'applyAssociations',
      'removeAllAssociations',
      'associationsApplied',
      'associationsRemoved',
    ] as const;

    for (const key of portableKeys) {
      const enVal = (en.settings as Record<string, string>)[key];
      const ukVal = (uk.settings as Record<string, string>)[key];
      expect(typeof enVal).toBe('string');
      expect(enVal.length).toBeGreaterThan(0);
      expect(typeof ukVal).toBe('string');
      expect(ukVal.length).toBeGreaterThan(0);
      expect(enVal).not.toMatch(/\b(Word|Excel|PowerPoint|Microsoft)\b/i);
      expect(ukVal).not.toMatch(/\b(Word|Excel|PowerPoint|Microsoft)\b/i);
    }
  });
});
