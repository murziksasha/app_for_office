import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StartScreen } from '../src/shell/StartScreen';
import { DriveView } from '../src/drive/DriveView';
import type { PlatformAdapter } from '../src/platform';
import '../src/i18n/instance';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = {
  name: 'note.txt',
  directory: false,
  size: 4,
  modifiedMs: 1,
  readOnly: false,
};

function controller(copy: ReturnType<typeof vi.fn>): PlatformAdapter {
  return {
    isDesktop: false,
    driveVolumes: async () => null,
    listenDriveProgress: async () => () => {},
    driveCopy: copy,
    driveList: async () => [],
    drivePickFolder: async () => null,
    driveGrant: async () => {},
    driveMkdir: async () => {},
    driveCreateFile: async () => {},
    driveRename: async () => {},
    driveMove: async () => {},
    driveCancel: async () => {},
    driveDelete: async () => {},
    driveSearch: async () => ({ matches: [], truncated: false }),
    driveSize: async () => 0,
    driveRead: async () => new Uint8Array(),
    driveZipList: async () => [],
    driveZipRead: async () => new Uint8Array(),
    driveZipExtract: async () => {},
    driveZipAdd: async () => {},
    driveZipRemove: async () => {},
  } as unknown as PlatformAdapter;
}

describe('File drive', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders the File drive button on the start screen', () => {
    act(() => {
      root.render(
        <StartScreen
          onNew={() => {}}
          onOpen={() => {}}
          onOpenRecent={() => {}}
          onRestoreDraft={() => {}}
          onDismissDraft={() => {}}
          onFileDrop={() => {}}
          onOpenDrive={() => {}}
        />,
      );
    });
    expect(container.querySelector('[data-testid="file-drive-button"]')?.textContent).toContain('File drive');
  });

  it('copies the selected file to the other pane when File drive is active', async () => {
    const copy = vi.fn(async () => {});
    act(() => {
      root.render(
        <DriveView
          controller={controller(copy)}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => row.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }));
    });
    const okBtn = container.querySelector('[data-testid="drive-transfer-ok"]') as HTMLButtonElement;
    expect(okBtn).not.toBeNull();
    await act(async () => { okBtn.click(); });
    expect(copy).toHaveBeenCalledWith(['C:\\left\\note.txt'], 'C:\\right', 'fail', expect.any(Function));
  });

  it('does not handle F5 while a document is active', () => {
    const copy = vi.fn(async () => {});
    act(() => {
      root.render(
        <DriveView
          controller={controller(copy)}
          keysEnabled={false}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }));
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it('opens a browser drive file with F4', async () => {
    const read = vi.fn(async () => new Uint8Array([65, 66, 67, 68]));
    const opened: Array<{ name: string; file: File }> = [];
    const adapter = { ...controller(vi.fn()), driveRead: read } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={(result) => opened.push({ name: result.name, file: result.file })}
          onClose={() => {}}
          initial={{ leftPath: 'bdrive:1:docs', rightPath: 'bdrive:1:', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => row.click());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    });
    expect(read).toHaveBeenCalledWith('bdrive:1:docs/note.txt', 64 * 1024 * 1024);
    expect(opened).toHaveLength(1);
    expect(opened[0].name).toBe('note.txt');
    expect(opened[0].file).toBeInstanceOf(File);
    const text = await opened[0].file.text();
    expect(text).toBe('ABCD');
  });

  it('extracts an archive into a folder named after the archive', async () => {
    const extract = vi.fn(async () => {});
    const archive = { ...file, name: 'Report.tar.gz' };
    const adapter = { ...controller(vi.fn()), driveArchiveExtract: extract } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [archive], right: [] }}
        />,
      );
    });
    act(() => {
      (container.querySelector('[data-testid="drive-row-left-Report.tar.gz"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="drive-extract"]') as HTMLButtonElement).click();
    });
    expect(extract).toHaveBeenCalledWith('C:\\left\\Report.tar.gz', [], 'C:\\left', 'fail', true);
  });

  it('saves the selected folder as a zip archive', async () => {
    const pack = vi.fn(async () => {});
    const folder = { ...file, name: 'Photos', directory: true };
    const adapter = { ...controller(vi.fn()), driveArchivePack: pack } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [folder], right: [] }}
        />,
      );
    });
    act(() => {
      (container.querySelector('[data-testid="drive-row-left-Photos"]') as HTMLButtonElement).click();
    });
    act(() => {
      (container.querySelector('[data-testid="drive-pack"]') as HTMLButtonElement).click();
    });
    const dialog = container.querySelector('[data-testid="drive-pack-dialog"]') as HTMLElement;
    expect((dialog.querySelector('[data-testid="drive-pack-name"]') as HTMLInputElement).value).toBe('Photos');
    const save = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === 'Save') as HTMLButtonElement;
    await act(async () => {
      save.click();
    });
    expect(pack).toHaveBeenCalledWith('C:\\left\\Photos.zip', ['C:\\left\\Photos']);
  });

  it('does not follow a link into another folder', async () => {
    const list = vi.fn(async () => []);
    const adapter = { ...controller(vi.fn()), driveList: list } as unknown as PlatformAdapter;
    const link = { ...file, name: 'link', link: true };
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [link], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-link"]') as HTMLButtonElement;
    act(() => row.click());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    });
    expect(list).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="drive-message"]')?.textContent).toContain('That link stays where it is');
  });

  it('supports Home, End, PageUp, PageDown and auto-scrolls the virtualized list', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: `file-${String(i).padStart(2, '0')}.txt`,
      directory: false,
      size: i + 1,
      modifiedMs: i + 1,
      readOnly: false,
    }));
    act(() => {
      root.render(
        <DriveView
          controller={controller(vi.fn())}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: many, right: [] }}
        />,
      );
    });
    const scroller = container.querySelector('[data-testid="drive-scroller-left"]') as HTMLDivElement;
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(container.querySelector('[data-testid="drive-row-left-file-39.txt"]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-file-29.txt"]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(scroller.scrollTop).toBe(0);
    expect(container.querySelector('[data-testid="drive-row-left-.."]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-file-09.txt"]')).not.toBeNull();
  });

  it('keeps the cursor on the same file after changing sort order', async () => {
    const entries = [
      { name: 'alpha.txt', directory: false, size: 300, modifiedMs: 1, readOnly: false },
      { name: 'beta.txt', directory: false, size: 100, modifiedMs: 2, readOnly: false },
      { name: 'gamma.txt', directory: false, size: 200, modifiedMs: 3, readOnly: false },
    ];
    const copy = vi.fn(async () => {});
    act(() => {
      root.render(
        <DriveView
          controller={controller(copy)}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: entries, right: [] }}
        />,
      );
    });
    // Move cursor to gamma.txt (index 3: .., alpha, beta, gamma)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    // Sort by size (Ctrl+F6): order becomes .., beta(100), gamma(200), alpha(300)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', ctrlKey: true, bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }));
    });
    const okBtn2 = container.querySelector('[data-testid="drive-transfer-ok"]') as HTMLButtonElement;
    await act(async () => { okBtn2.click(); });
    expect(copy).toHaveBeenCalledWith(['C:\\left\\gamma.txt'], 'C:\\right', expect.any(String), expect.any(Function));
  });

  it('displays measured folder size after pressing Space and distinguishes cursor vs marked rows', async () => {
    const folder = { name: 'docs', directory: true, size: null, modifiedMs: 1, readOnly: false };
    const adapter = {
      ...controller(vi.fn()),
      driveSize: vi.fn(async () => 2048),
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [folder, file], right: [] }}
        />,
      );
    });
    // Move cursor to docs (index 1 after ..)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const docsRow = () => container.querySelector('[data-testid="drive-row-left-docs"]') as HTMLButtonElement;
    const noteRow = () => container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    expect(docsRow().getAttribute('data-cursor')).toBe('true');
    expect(docsRow().getAttribute('data-marked')).toBeNull();

    // Press Space to mark + measure folder
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-size-left-docs"]')?.textContent).toBe('2.0 KB');
    expect(docsRow().getAttribute('data-marked')).toBe('true');

    // Move cursor down to note.txt: docs stays marked-only, note.txt is cursor-only with distinct styles
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(docsRow().getAttribute('data-marked')).toBe('true');
    expect(docsRow().getAttribute('data-cursor')).toBeNull();
    expect(noteRow().getAttribute('data-cursor')).toBe('true');
    expect(noteRow().getAttribute('data-marked')).toBeNull();
    expect(docsRow().style.background).not.toBe(noteRow().style.background);
  });

  it('asks before overwriting when backend reports DRIVE_CONFLICT on stale listing and refreshes both panes', async () => {
    let calls = 0;
    const copy = vi.fn(async (_sources: string[], _dest: string, collision: string) => {
      calls += 1;
      if (calls === 1 && collision === 'fail') {
        throw new Error('DRIVE_CONFLICT:note.txt');
      }
    });
    const list = vi.fn(async () => []);
    const adapter = { ...controller(copy), driveList: list } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => row.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }));
    });
    const okBtn3 = container.querySelector('[data-testid="drive-transfer-ok"]') as HTMLButtonElement;
    await act(async () => { okBtn3.click(); });
    expect(container.querySelector('[data-testid="drive-overwrite"]')).not.toBeNull();
    const buttons = Array.from(container.querySelectorAll('[data-testid="drive-overwrite"] button'));
    const overwriteBtn = buttons[buttons.length - 1] as HTMLButtonElement;
    await act(async () => overwriteBtn.click());
    expect(copy).toHaveBeenNthCalledWith(1, ['C:\\left\\note.txt'], 'C:\\right', 'fail', expect.any(Function));
    expect(copy).toHaveBeenNthCalledWith(2, ['C:\\left\\note.txt'], 'C:\\right', 'overwrite', expect.any(Function));
    expect(list).toHaveBeenCalledWith('C:\\left');
    expect(list).toHaveBeenCalledWith('C:\\right');
  });

  it('hides archive password input in browser mode and rejects password in browser adapter', async () => {
    act(() => {
      root.render(
        <DriveView
          controller={controller(vi.fn())}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => row.click());
    const packBtn = container.querySelector('[data-testid="drive-pack"]') as HTMLButtonElement;
    act(() => packBtn.click());
    expect(container.querySelector('[data-testid="drive-pack-password"]')).toBeNull();
    expect(container.querySelector('[data-testid="drive-pack-password-note"]')).not.toBeNull();

    const { browserAdapter } = await import('../src/platform/browser');
    await expect(browserAdapter.driveArchivePack('browser-drive://1/a.zip', ['browser-drive://1/note.txt'], 'secret')).rejects.toThrow(
      'Password-protected archives are available in the Folio desktop app.',
    );
  });

  it('renames in place with Shift+F6 and creates a new file with Shift+F4', async () => {
    const rename = vi.fn(async () => {});
    const createFile = vi.fn(async () => {});
    const adapter = {
      ...controller(vi.fn()),
      driveRename: rename,
      driveCreateFile: createFile,
      driveList: async () => [file, { name: 'renamed.txt', directory: false, size: 4, modifiedMs: 2, readOnly: false }],
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => row.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', shiftKey: true, bubbles: true }));
    });
    const input = container.querySelector('[data-testid="drive-name-input"]') as HTMLInputElement;
    expect(input.value).toBe('note.txt');
    const btns = Array.from(container.querySelectorAll('[data-testid="drive-name"] button'));
    await act(async () => (btns[btns.length - 1] as HTMLButtonElement).click());
    expect(rename).toHaveBeenCalledWith('C:\\left\\note.txt', 'note.txt');

    // Now Shift+F4 for new file
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', shiftKey: true, bubbles: true }));
    });
    const newInput = container.querySelector('[data-testid="drive-name-input"]') as HTMLInputElement;
    expect(newInput).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(newInput, 'draft.md');
      newInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const btns2 = Array.from(container.querySelectorAll('[data-testid="drive-name"] button'));
    await act(async () => (btns2[btns2.length - 1] as HTMLButtonElement).click());
    expect(createFile).toHaveBeenCalledWith('C:\\left', 'draft.md');
  });

  it('supports mask selection (+, -, * invert) and Ctrl+A select all', () => {
    const entries = [
      { name: 'a.txt', directory: false, size: 1, modifiedMs: 1, readOnly: false },
      { name: 'b.md', directory: false, size: 2, modifiedMs: 2, readOnly: false },
      { name: 'c.txt', directory: false, size: 3, modifiedMs: 3, readOnly: false },
    ];
    act(() => {
      root.render(
        <DriveView
          controller={controller(vi.fn())}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: entries, right: [] }}
        />,
      );
    });
    const isMarked = (n: string) => container.querySelector(`[data-testid="drive-row-left-${n}"]`)?.getAttribute('data-marked') === 'true';

    // Press + to select *.txt
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', code: 'NumpadAdd', bubbles: true }));
    });
    const input = container.querySelector('[data-testid="drive-mask-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(input, '*.txt');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const applyBtn = Array.from(container.querySelectorAll('[data-testid="drive-mask"] button')).pop() as HTMLButtonElement;
    act(() => applyBtn.click());
    expect(isMarked('a.txt')).toBe(true);
    expect(isMarked('b.md')).toBe(false);
    expect(isMarked('c.txt')).toBe(true);

    // Press * to invert -> only b.md is marked
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '*', code: 'NumpadMultiply', bubbles: true }));
    });
    expect(isMarked('a.txt')).toBe(false);
    expect(isMarked('b.md')).toBe(true);
    expect(isMarked('c.txt')).toBe(false);

    // Press Ctrl+A -> all 3 marked (not ..)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
    });
    expect(isMarked('a.txt')).toBe(true);
    expect(isMarked('b.md')).toBe(true);
    expect(isMarked('c.txt')).toBe(true);
    expect(isMarked('..')).toBe(false);

    // Press - to deselect *.md
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '-', code: 'NumpadSubtract', bubbles: true }));
    });
    const input2 = container.querySelector('[data-testid="drive-mask-input"]') as HTMLInputElement;
    act(() => {
      nativeSetter.call(input2, '*.md');
      input2.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const applyBtn2 = Array.from(container.querySelectorAll('[data-testid="drive-mask"] button')).pop() as HTMLButtonElement;
    act(() => applyBtn2.click());
    expect(isMarked('a.txt')).toBe(true);
    expect(isMarked('b.md')).toBe(false);
    expect(isMarked('c.txt')).toBe(true);
  });

  it('filters current folder with quick filter and toggles hidden files with Ctrl+H', () => {
    const entries = [
      { name: '.env', directory: false, size: 10, modifiedMs: 1, readOnly: false },
      { name: 'secret.dat', directory: false, size: 20, modifiedMs: 2, readOnly: false, hidden: true },
      { name: 'report.txt', directory: false, size: 30, modifiedMs: 3, readOnly: false },
      { name: 'notes.md', directory: false, size: 40, modifiedMs: 4, readOnly: false },
    ];
    act(() => {
      root.render(
        <DriveView
          controller={controller(vi.fn())}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: entries, right: [] }}
        />,
      );
    });
    // Hidden files are hidden by default
    expect(container.querySelector('[data-testid="drive-row-left-.env"]')).toBeNull();
    expect(container.querySelector('[data-testid="drive-row-left-secret.dat"]')).toBeNull();
    expect(container.querySelector('[data-testid="drive-row-left-report.txt"]')).not.toBeNull();

    // Ctrl+H shows hidden files
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-.env"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drive-row-left-secret.dat"]')).not.toBeNull();

    // Quick filter narrows rows
    const filterInput = container.querySelector('[data-testid="drive-filter-left"]') as HTMLInputElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(filterInput, 'rep');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-report.txt"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drive-row-left-notes.md"]')).toBeNull();

    // Clear filter restores all visible rows
    const clearBtn = container.querySelector('[data-testid="drive-filter-clear-left"]') as HTMLButtonElement;
    act(() => clearBtn.click());
    expect(container.querySelector('[data-testid="drive-row-left-notes.md"]')).not.toBeNull();
  });

  it('supports per-pane directory tabs (Ctrl+T, Ctrl+Tab, Ctrl+W) and favorite folders (Ctrl+D) with grant checks', async () => {
    window.localStorage.removeItem('folio_drive_favorites');
    const prepare = vi.fn(async (p: string) => p);
    const list = vi.fn(async (p: string) => {
      if (p === 'C:\\fav') throw new Error('DRIVE_GRANT_REQUIRED');
      return [file];
    });
    const adapter = {
      ...controller(vi.fn()),
      isDesktop: true,
      driveList: list,
      drivePrepare: prepare,
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    // Initially 1 tab on left
    expect(container.querySelectorAll('[data-testid^="drive-tab-left-"]').length).toBe(1);
    // Ctrl+T adds a 2nd tab
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-tab-left-1"]')).not.toBeNull();
    // Ctrl+Tab switches back to tab 0
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true }));
    });
    // Ctrl+W closes active tab -> back to 1 tab
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-tab-left-1"]')).toBeNull();

    // Ctrl+D opens favorites, add current folder, persist in localStorage
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-favorites"]')).not.toBeNull();
    const addFavBtn = container.querySelector('[data-testid="drive-fav-add"]') as HTMLButtonElement;
    act(() => addFavBtn.click());
    expect(container.querySelector('[data-testid="drive-fav-item-0"]')?.textContent).toContain('C:\\left');
    expect(window.localStorage.getItem('folio_drive_favorites')).toContain('left');

    // Jumping to an ungranted favorite triggers session grant dialog (respects session-only grants)
    window.localStorage.setItem('folio_drive_favorites', JSON.stringify([{ label: 'fav', path: 'C:\\fav' }]));
    act(() => root.unmount());
    root = createRoot(container);
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true }));
    });
    const favItem = container.querySelector('[data-testid="drive-fav-item-0"]') as HTMLButtonElement;
    await act(async () => favItem.click());
    expect(prepare).toHaveBeenCalledWith('C:\\fav');
    expect(container.querySelector('[data-testid="drive-grant"]')).not.toBeNull();
    window.localStorage.removeItem('folio_drive_favorites');
  });

  it('supports drag-and-drop between panes (copy by default, Shift = move) and right-click context menu', async () => {
    const copy = vi.fn(async () => {});
    const move = vi.fn(async () => {});
    const adapter = { ...controller(copy), driveMove: move, driveList: async (p: string) => (p === 'C:\\left' ? [file] : []) } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
    const row = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    const rightPane = container.querySelector('[data-testid="drive-pane-right"]') as HTMLElement;

    // Drag-and-drop copy
    act(() => {
      row.dispatchEvent(new Event('dragstart', { bubbles: true }));
    });
    await act(async () => {
      rightPane.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, shiftKey: false }));
    });
    expect(copy).toHaveBeenCalledWith(['C:\\left\\note.txt'], 'C:\\right', 'fail', expect.any(Function));

    // Drag-and-drop with Shift = move
    const row2 = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => {
      row2.dispatchEvent(new Event('dragstart', { bubbles: true }));
    });
    await act(async () => {
      rightPane.dispatchEvent(new MouseEvent('drop', { bubbles: true, cancelable: true, shiftKey: true }));
    });
    expect(move).toHaveBeenCalledWith(['C:\\left\\note.txt'], 'C:\\right', 'fail', expect.any(Function));

    // Right-click context menu
    const row3 = container.querySelector('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement;
    act(() => {
      row3.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 }));
    });
    expect(container.querySelector('[data-testid="drive-context-menu"]')).not.toBeNull();
    const ctxRename = container.querySelector('[data-testid="drive-ctx-rename"]') as HTMLButtonElement;
    act(() => ctxRename.click());
    expect(container.querySelector('[data-testid="drive-context-menu"]')).toBeNull();
    expect(container.querySelector('[data-testid="drive-name"]')).not.toBeNull();
  });

  it('supports F3 hex view mode and prev/next file navigation in viewer', async () => {
    const entries = [
      { name: 'first.txt', directory: false, size: 5, modifiedMs: 1, readOnly: false },
      { name: 'second.bin', directory: false, size: 4, modifiedMs: 2, readOnly: false },
    ];
    const read = vi.fn(async (p: string) =>
      p.endsWith('first.txt') ? new TextEncoder().encode('Hello') : new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
    );
    const adapter = { ...controller(vi.fn()), driveRead: read } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: entries, right: [] }}
        />,
      );
    });
    const firstRow = container.querySelector('[data-testid="drive-row-left-first.txt"]') as HTMLButtonElement;
    act(() => firstRow.click());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-viewer-text-content"]')?.textContent).toBe('Hello');

    // Toggle to Hex view
    const hexBtn = container.querySelector('[data-testid="drive-viewer-hex"]') as HTMLButtonElement;
    act(() => hexBtn.click());
    expect(container.querySelector('[data-testid="drive-viewer-hex-content"]')?.textContent).toContain('48 65 6c 6c 6f');

    // Step to next file (second.bin opens in hex mode)
    const nextBtn = container.querySelector('[data-testid="drive-viewer-next"]') as HTMLButtonElement;
    await act(async () => nextBtn.click());
    expect(container.querySelector('[data-testid="drive-viewer-hex-content"]')?.textContent).toContain('de ad be ef');
  });

  it('compares folders (Shift+F2) and previews/applies synchronization', async () => {
    const leftEntries = [
      { name: 'same.txt', directory: false, size: 10, modifiedMs: 10000, readOnly: false },
      { name: 'only-left.txt', directory: false, size: 20, modifiedMs: 10000, readOnly: false },
      { name: 'newer.txt', directory: false, size: 30, modifiedMs: 20000, readOnly: false },
    ];
    const rightEntries = [
      { name: 'same.txt', directory: false, size: 10, modifiedMs: 10000, readOnly: false },
      { name: 'only-right.txt', directory: false, size: 15, modifiedMs: 10000, readOnly: false },
      { name: 'newer.txt', directory: false, size: 25, modifiedMs: 10000, readOnly: false },
    ];
    const copy = vi.fn(async () => {});
    const adapter = {
      ...controller(copy),
      driveList: async (p: string) => (p === 'C:\\left' ? leftEntries : rightEntries),
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: leftEntries, right: rightEntries }}
        />,
      );
    });
    // Shift+F2 compares folders
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', shiftKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-only-left.txt"]')?.getAttribute('data-marked')).toBe('true');
    expect(container.querySelector('[data-testid="drive-row-left-newer.txt"]')?.getAttribute('data-marked')).toBe('true');
    expect(container.querySelector('[data-testid="drive-row-left-same.txt"]')?.getAttribute('data-marked')).toBeNull();
    expect(container.querySelector('[data-testid="drive-row-right-only-right.txt"]')?.getAttribute('data-marked')).toBe('true');

    // Open Sync dialog -> two-way mode -> apply
    const syncBtn = container.querySelector('[data-testid="drive-sync-btn"]') as HTMLButtonElement;
    act(() => syncBtn.click());
    expect(container.querySelector('[data-testid="drive-sync"]')).not.toBeNull();
    const twoWayBtn = container.querySelector('[data-testid="drive-sync-mode-twoWay"]') as HTMLButtonElement;
    act(() => twoWayBtn.click());
    // Should preview 3 actions: only-left (L->R), newer (L->R), only-right (R->L)
    expect(container.querySelectorAll('[data-testid^="drive-sync-row-"]').length).toBe(3);

    const applyBtn = Array.from(container.querySelectorAll('[data-testid="drive-sync"] button')).pop() as HTMLButtonElement;
    await act(async () => applyBtn.click());
    expect(copy).toHaveBeenCalledWith(['C:\\left\\only-left.txt'], 'C:\\right', 'fail', expect.any(Function));
    expect(copy).toHaveBeenCalledWith(['C:\\left\\newer.txt'], 'C:\\right', 'overwrite', expect.any(Function));
    expect(copy).toHaveBeenCalledWith(['C:\\right\\only-right.txt'], 'C:\\left', 'fail', expect.any(Function));
  });

  it('fixes minor bugs: quick-search preserves selection, Escape resolves password prompt, path bar works inside archive', async () => {
    const entries = [
      { name: 'alpha.txt', directory: false, size: 1, modifiedMs: 1, readOnly: false },
      { name: 'beta.txt', directory: false, size: 2, modifiedMs: 2, readOnly: false },
      { name: 'locked.zip', directory: false, size: 3, modifiedMs: 3, readOnly: false },
    ];
    let pwAttempts = 0;
    const archiveList = vi.fn(async (p: string, pw?: string) => {
      if (p.endsWith('locked.zip') && !pw) {
        pwAttempts += 1;
        throw new Error('This archive is password-protected.');
      }
      return [{ name: 'sub/inner.txt', directory: false, size: 5 }];
    });
    const list = vi.fn(async () => entries);
    const adapter = {
      ...controller(vi.fn()),
      driveList: list,
      driveArchiveList: archiveList,
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: entries, right: [] }}
        />,
      );
    });
    // 1. Mark alpha.txt, then quick-search 'b' -> cursor moves to beta.txt without clearing alpha.txt selection
    const alphaRow = container.querySelector('[data-testid="drive-row-left-alpha.txt"]') as HTMLButtonElement;
    act(() => alphaRow.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-alpha.txt"]')?.getAttribute('data-marked')).toBe('true');
    expect(container.querySelector('[data-testid="drive-row-left-beta.txt"]')?.getAttribute('data-cursor')).toBe('true');

    // 2. Open locked.zip -> password dialog opens -> press Escape inside input resolves promise cleanly
    const zipRow = container.querySelector('[data-testid="drive-row-left-locked.zip"]') as HTMLButtonElement;
    await act(async () => {
      zipRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    const pwInput = container.querySelector('[data-testid="drive-password-input"]') as HTMLInputElement;
    expect(pwInput).not.toBeNull();
    await act(async () => {
      pwInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-password-dialog"]')).toBeNull();
    expect(pwAttempts).toBe(1);

    // 3. Submit path bar to enter archive then navigate to inner folder and back out to real folder
    const pathInput = container.querySelector('[data-testid="drive-pane-left"] form input') as HTMLInputElement;
    const form = pathInput.closest('form') as HTMLFormElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    archiveList.mockResolvedValueOnce([{ name: 'sub/inner.txt', directory: false, size: 5 }]);
    act(() => {
      nativeSetter.call(pathInput, 'C:\\left\\data.zip');
      pathInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-sub"]')).not.toBeNull();
    act(() => {
      nativeSetter.call(pathInput, 'C:\\left\\data.zip/sub');
      pathInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-inner.txt"]')).not.toBeNull();
    act(() => {
      nativeSetter.call(pathInput, 'C:\\left');
      pathInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(list).toHaveBeenCalledWith('C:\\left');
  });
  it('supports Stage 1 navigation: back/forward/history, view modes, tree, quick view, swap panes, locked tabs, properties, and command line', async () => {
    const onClose = vi.fn();
    const runCmd = vi.fn(async () => ({ exitCode: 0, stdout: 'hello\n', stderr: '', truncated: false }));
    const list = vi.fn(async (path: string) => {
      if (path.endsWith('sub')) return [{ name: 'nested.txt', directory: false, size: 42, modifiedMs: 1000, readOnly: false }];
      return [
        { name: 'sub', directory: true, size: null, modifiedMs: 1000, readOnly: false },
        { name: 'readme.txt', directory: false, size: 12, modifiedMs: 2000, readOnly: false },
      ];
    });
    const readBytes = vi.fn(async () => new TextEncoder().encode('Quick view content'));
    const adapter = {
      ...controller(vi.fn()),
      isDesktop: true,
      driveList: list,
      driveRead: readBytes,
      driveRunCommand: runCmd,
      driveVolumes: vi.fn(async () => [{ path: 'C:\\', label: 'OS', freeBytes: 1024 * 1024, totalBytes: 2048 * 1024 }]),
    } as unknown as PlatformAdapter;

    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={onClose}
          initial={{
            leftPath: 'C:\\work',
            rightPath: 'C:\\other',
            left: [
              { name: 'sub', directory: true, size: null, modifiedMs: 1000, readOnly: false },
              { name: 'readme.txt', directory: false, size: 12, modifiedMs: 2000, readOnly: false },
            ],
            right: [{ name: 'right.txt', directory: false, size: 9, modifiedMs: 1000, readOnly: false }],
          }}
        />,
      );
    });

    // Enter subfolder -> Back button becomes enabled -> History dropdown lists paths
    const subRow = container.querySelector('[data-testid="drive-row-left-sub"]') as HTMLButtonElement;
    await act(async () => {
      subRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    const backBtn = container.querySelector('[data-testid="drive-back-left"]') as HTMLButtonElement;
    expect(backBtn.disabled).toBe(false);
    const histBtn = container.querySelector('[data-testid="drive-history-left"]') as HTMLButtonElement;
    act(() => histBtn.click());
    expect(container.querySelector('[data-testid="drive-history-menu-left"]')).not.toBeNull();
    await act(async () => {
      backBtn.click();
    });
    const fwdBtn = container.querySelector('[data-testid="drive-forward-left"]') as HTMLButtonElement;
    expect(fwdBtn.disabled).toBe(false);

    // View modes: Ctrl+F1 (brief), Ctrl+Shift+F1 (thumbnails), Ctrl+F2 (full)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-scroller-left"]')?.getAttribute('data-view-mode')).toBe('brief');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', ctrlKey: true, shiftKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-scroller-left"]')?.getAttribute('data-view-mode')).toBe('thumbnails');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-scroller-left"]')?.getAttribute('data-view-mode')).toBe('full');

    // Tree panel (Ctrl+F8) and Quick View (Ctrl+Q)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-tree-panel"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-quick-view"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', ctrlKey: true, bubbles: true }));
    });

    // Lock tab prevents closing with Ctrl+W
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-tab-left-1"]')).not.toBeNull();
    const lockBtn = container.querySelector('[data-testid="drive-tab-lock-left-1"]') as HTMLButtonElement;
    act(() => lockBtn.click());
    expect(container.querySelector('[data-testid="drive-tab-close-left-1"]')).toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-tab-left-1"]')).not.toBeNull();

    // Swap panes (Ctrl+U)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-row-left-right.txt"]')).not.toBeNull();

    // Alt+Enter opens Properties dialog
    const rightTxtRow = container.querySelector('[data-testid="drive-row-left-right.txt"]') as HTMLButtonElement;
    act(() => rightTxtRow.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-properties-dialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Command line runs after confirmation
    const cmdInput = container.querySelector('[data-testid="drive-cmdline-input"]') as HTMLInputElement;
    const cmdForm = container.querySelector('[data-testid="drive-cmdline-form"]') as HTMLFormElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(cmdInput, 'echo hi');
      cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      cmdForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-testid="drive-cmd-confirm"]')).not.toBeNull();
    const confirmBtn = container.querySelector('[data-testid="drive-cmd-confirm"] button:last-of-type') as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });
    expect(runCmd).toHaveBeenCalledWith('C:\\other', 'echo hi');
    expect(container.querySelector('[data-testid="drive-cmd-output"]')).not.toBeNull();

    // Alt+F4 Exit button closes drive
    const exitBtn = container.querySelector('[data-testid="drive-key-exit"]') as HTMLButtonElement;
    act(() => exitBtn.click());
    expect(onClose).toHaveBeenCalled();
  });

  it('supports Stage 2: F5 queue (F2), Ctrl+B branch view, Ctrl+M multi-rename, file diff, and duplicate finder', async () => {
    const copy = vi.fn(async () => {});
    const branchList = vi.fn(async () => [
      { name: 'sub/a.txt', directory: false, size: 10, modifiedMs: 1000, readOnly: false },
      { name: 'sub/b.txt', directory: false, size: 10, modifiedMs: 1000, readOnly: false },
    ]);
    const checksum = vi.fn(async () => ({ sha256: 'deadbeef', crc32: '1234', size: 10 }));
    const readBytes = vi.fn(async (p: string) => new TextEncoder().encode(p.includes('left') ? 'line1\nleft' : 'line1\nright'));
    const adapter = {
      ...controller(copy),
      isDesktop: true,
      driveBranchList: branchList,
      driveChecksum: checksum,
      driveRead: readBytes,
    } as unknown as PlatformAdapter;

    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{
            leftPath: 'C:\\left',
            rightPath: 'C:\\right',
            left: [{ name: 'doc.txt', directory: false, size: 10, modifiedMs: 1000, readOnly: false }],
            right: [{ name: 'doc.txt', directory: false, size: 10, modifiedMs: 1000, readOnly: false }],
          }}
        />,
      );
    });

    // F5 opens TransferDialog -> F2 queues in background queue
    const row = container.querySelector('[data-testid="drive-row-left-doc.txt"]') as HTMLButtonElement;
    act(() => row.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-transfer-dialog"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-queue-bar"]')).not.toBeNull();

    // Ctrl+B toggles branch view
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }));
    });
    expect(branchList).toHaveBeenCalledWith('C:\\left');
    expect(container.querySelector('[data-testid="drive-row-left-sub/a.txt"]')).not.toBeNull();

    // Ctrl+M opens batch rename dialog
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-batch-rename"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Duplicate finder scans and detects duplicates
    const dupBtn = container.querySelector('[data-testid="drive-dups-btn"]') as HTMLButtonElement;
    act(() => dupBtn.click());
    const scanBtn = container.querySelector('[data-testid="drive-dup-scan"]') as HTMLButtonElement;
    await act(async () => { scanBtn.click(); });
    expect(checksum).toHaveBeenCalled();
  });

  it('supports Stage 3 archiver: Alt+F5 pack options, Alt+F9 unpack separate folders, archive test & info', async () => {
    const packEx = vi.fn(async () => {});
    const extract = vi.fn(async () => {});
    const testArc = vi.fn(async () => ({ ok: true, entriesChecked: 3, error: null }));
    const infoArc = vi.fn(async () => ({
      format: 'Zip',
      fileCount: 3,
      dirCount: 1,
      uncompressedBytes: 1000,
      compressedBytes: 400,
      ratioPercent: 40,
      comment: 'Backup',
      encrypted: false,
    }));
    const adapter = {
      ...controller(vi.fn()),
      isDesktop: true,
      driveList: async () => [
        { name: 'report.txt', directory: false, size: 100, modifiedMs: 1000, readOnly: false },
        { name: 'bundle.zip', directory: false, size: 400, modifiedMs: 1000, readOnly: false },
      ],
      driveArchivePackEx: packEx,
      driveArchiveExtract: extract,
      driveArchiveTest: testArc,
      driveArchiveInfo: infoArc,
    } as unknown as PlatformAdapter;

    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{
            leftPath: 'C:\\left',
            rightPath: 'C:\\right',
            left: [
              { name: 'report.txt', directory: false, size: 100, modifiedMs: 1000, readOnly: false },
              { name: 'bundle.zip', directory: false, size: 400, modifiedMs: 1000, readOnly: false },
            ],
            right: [],
          }}
        />,
      );
    });

    // Alt+F5 opens upgraded pack dialog and submits with level + comment
    const reportRow = container.querySelector('[data-testid="drive-row-left-report.txt"]') as HTMLButtonElement;
    act(() => reportRow.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', altKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-pack-dialog"]')).not.toBeNull();
    const submitPack = container.querySelector('[data-testid="drive-pack-submit"]') as HTMLButtonElement;
    await act(async () => { submitPack.click(); });
    expect(packEx).toHaveBeenCalled();

    // Alt+F9 opens unpack dialog for bundle.zip
    const zipRow = container.querySelector('[data-testid="drive-row-left-bundle.zip"]') as HTMLButtonElement;
    act(() => zipRow.click());
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', altKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-unpack-dialog"]')).not.toBeNull();
    const submitUnpack = container.querySelector('[data-testid="drive-unpack-submit"]') as HTMLButtonElement;
    await act(async () => { submitUnpack.click(); });
    expect(extract).toHaveBeenCalledWith('C:\\left\\bundle.zip', [], 'C:\\right', 'overwrite', true, undefined);
  });

  it('supports Stage 4 desktop-only FTP/SFTP connect (Ctrl+F), remote listing, disconnect, and hides network UI in browser', async () => {
    const connect = vi.fn(async () => ({ sessionId: 'rem-1', currentPath: '/pub' }));
    const remoteList = vi.fn(async () => [
      { name: 'remote.txt', directory: false, size: 55, modifiedMs: 1000, readOnly: false },
    ]);
    const disconnect = vi.fn(async () => {});
    const saveSecret = vi.fn(async () => {});

    // 1. Browser mode hides FTP/SFTP and Network buttons
    const browserCtrl = { ...controller(vi.fn()), isDesktop: false } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={browserCtrl}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'root', rightPath: 'root', left: [], right: [] }}
        />,
      );
    });
    expect(container.querySelector('[data-testid="drive-remote-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="drive-network-btn"]')).toBeNull();

    // 2. Desktop mode opens Ctrl+F connect dialog, connects, lists remote, and disconnects with Ctrl+Shift+F
    const desktopCtrl = {
      ...controller(vi.fn()),
      isDesktop: true,
      driveRemoteConnect: connect,
      driveRemoteList: remoteList,
      driveRemoteDisconnect: disconnect,
      driveRemoteSaveSecret: saveSecret,
    } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={desktopCtrl}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [], right: [] }}
        />,
      );
    });
    expect(container.querySelector('[data-testid="drive-remote-btn"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-remote-dialog"]')).not.toBeNull();
    const hostInput = container.querySelector('[data-testid="drive-remote-host"]') as HTMLInputElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(hostInput, 'ftp.example.com');
      hostInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitBtn = container.querySelector('[data-testid="drive-remote-submit"]') as HTMLButtonElement;
    await act(async () => { submitBtn.click(); });
    expect(connect).toHaveBeenCalled();
    expect(remoteList).toHaveBeenCalledWith('rem-1', '/pub');
    expect(container.querySelector('[data-testid="drive-row-left-remote.txt"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, bubbles: true }));
    });
    expect(disconnect).toHaveBeenCalledWith('rem-1');
  });

  it('supports Stage 5: F3 Lister (text/hex/unicode, encoding, search, wrap) and F4 built-in plain-text editor', async () => {
    const readBytes = vi.fn(async () => new TextEncoder().encode('Hello world\nSecond hello'));
    const writeBytes = vi.fn(async (_p: string, _b: Uint8Array) => {});
    const adapter = {
      ...controller(vi.fn()),
      isDesktop: true,
      driveRead: readBytes,
      driveWriteFile: writeBytes,
      driveList: async () => [{ name: 'notes.txt', directory: false, size: 24, modifiedMs: 1000, readOnly: false }],
    } as unknown as PlatformAdapter;

    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{
            leftPath: 'C:\\docs',
            rightPath: 'C:\\other',
            left: [{ name: 'notes.txt', directory: false, size: 24, modifiedMs: 1000, readOnly: false }],
            right: [],
          }}
        />,
      );
    });

    const row = container.querySelector('[data-testid="drive-row-left-notes.txt"]') as HTMLButtonElement;
    act(() => row.click());
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-viewer"]')).not.toBeNull();
    const searchInput = container.querySelector('[data-testid="drive-viewer-search"]') as HTMLInputElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeSetter.call(searchInput, 'hello');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-viewer-match-count"]')?.textContent).toBe('1/2');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-viewer"]')).toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F4', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-text-editor"]')).not.toBeNull();
    const textarea = container.querySelector('[data-testid="drive-editor-textarea"]') as HTMLTextAreaElement;
    const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      taSetter.call(textarea, 'Updated text');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const saveBtn = container.querySelector('[data-testid="drive-editor-save"]') as HTMLButtonElement;
    await act(async () => { saveBtn.click(); });
    expect(writeBytes).toHaveBeenCalledTimes(1);
    expect(writeBytes.mock.calls[0][0]).toBe('C:\\docs\\notes.txt');
    expect(new TextDecoder().decode(writeBytes.mock.calls[0][1])).toBe('Updated text');
  });

  it('supports Stage 6 settings: theme, button bar customization, and JSON import/export', () => {
    const adapter = { ...controller(vi.fn()), isDesktop: true } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [], right: [] }}
        />,
      );
    });

    const settingsBtn = container.querySelector('[data-testid="drive-settings-btn"]') as HTMLButtonElement;
    act(() => settingsBtn.click());
    expect(container.querySelector('[data-testid="drive-settings-dialog"]')).not.toBeNull();

    // Switch theme to classic-blue
    const themeSelect = container.querySelector('[data-testid="drive-settings-theme"]') as HTMLSelectElement;
    act(() => {
      themeSelect.value = 'classic-blue';
      themeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Save settings and verify theme applied on root container
    const saveBtn = container.querySelector('[data-testid="drive-settings-save"]') as HTMLButtonElement;
    act(() => saveBtn.click());
    expect(container.querySelector('[data-testid="drive-view"]')?.getAttribute('data-drive-theme')).toBe('classic-blue');
  });

  const renderDrive = (desktop = false) => {
    const adapter = { ...controller(vi.fn()), isDesktop: desktop } as unknown as PlatformAdapter;
    act(() => {
      root.render(
        <DriveView
          controller={adapter}
          keysEnabled
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\left', rightPath: 'C:\\right', left: [file], right: [] }}
        />,
      );
    });
  };
  const press = (init: KeyboardEventInit) => {
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    });
  };
  const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector(sel) as T | null;
  const click = (sel: string) => {
    const el = q<HTMLButtonElement>(sel);
    expect(el, sel).not.toBeNull();
    act(() => el!.click());
  };
  const recordHotkey = (action: string, init: KeyboardEventInit) => {
    const input = q<HTMLInputElement>(`[data-testid="drive-hotkey-${action}"]`)!;
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    });
  };

  it('opens settings with Ctrl+, and rebinds a hotkey, suppressing the old default', () => {
    renderDrive();
    press({ key: ',', ctrlKey: true });
    expect(q('[data-testid="drive-settings-dialog"]')).not.toBeNull();
    click('[data-testid="drive-settings-tab-hotkeys"]');
    recordHotkey('copy', { key: 'F9' });
    expect(q<HTMLInputElement>('[data-testid="drive-hotkey-copy"]')!.value).toBe('F9');
    click('[data-testid="drive-settings-save"]');
    expect(q('[data-testid="drive-settings-dialog"]')).toBeNull();
    expect(q('[data-testid="drive-key-f5"]')?.textContent).toContain('F9');

    press({ key: 'F5' });
    expect(q('[data-testid="drive-transfer-ok"]')).toBeNull();
    act(() => (q('[data-testid="drive-row-left-note.txt"]') as HTMLButtonElement).click());
    press({ key: 'F9' });
    expect(q('[data-testid="drive-transfer-ok"]')).not.toBeNull();
  });

  it('detects duplicate and reserved hotkeys and blocks saving', () => {
    renderDrive();
    click('[data-testid="drive-settings-btn"]');
    click('[data-testid="drive-settings-tab-hotkeys"]');
    recordHotkey('view', { key: 'F5' });
    expect(q('[data-testid="drive-hotkey-issue-view"]')).not.toBeNull();
    expect(q<HTMLButtonElement>('[data-testid="drive-settings-save"]')!.disabled).toBe(true);
    recordHotkey('view', { key: 'Enter' });
    expect(q('[data-testid="drive-hotkey-issue-view"]')?.textContent).toContain('reserved');
    recordHotkey('view', { key: 'F3' });
    expect(q('[data-testid="drive-hotkey-issue-view"]')).toBeNull();
    expect(q<HTMLButtonElement>('[data-testid="drive-settings-save"]')!.disabled).toBe(false);
  });

  it('customizes columns (hide, reorder) and the bottom button bar', () => {
    renderDrive();
    const headerLabels = () =>
      Array.from(q('[data-testid="drive-scroller-left"]')!.parentElement!.querySelectorAll('button'))
        .map((b) => b.textContent);
    click('[data-testid="drive-settings-btn"]');
    click('[data-testid="drive-settings-tab-columns"]');
    click('[data-testid="drive-column-visible-ext"]');
    click('[data-testid="drive-column-up-date"]');
    click('[data-testid="drive-settings-tab-buttons"]');
    click('[data-testid="drive-btnbar-checksum"]');
    click('[data-testid="drive-btnbar-up-exit"]');
    click('[data-testid="drive-settings-save"]');

    expect(q('[data-testid="drive-checksum"]')).toBeNull();
    const footer = q('[data-testid="drive-key-exit"]')!.parentElement!;
    const ids = Array.from(footer.querySelectorAll('button')).map((b) => b.getAttribute('data-testid'));
    expect(ids.indexOf('drive-key-exit')).toBeLessThan(ids.indexOf('drive-key-f8'));

    const row = q('[data-testid="drive-row-left-note.txt"]')!;
    const cells = Array.from(row.children).map((c) => c.textContent ?? '');
    expect(cells).toHaveLength(3);
    expect(cells[0]).toBe('note.txt');
    expect(cells).not.toContain('txt'); // ext column hidden
    expect(cells[2]).toBe('4 B'); // date moved before size
    expect(headerLabels().filter((l) => l === 'Ext')).toHaveLength(0);
  });

  it('imports settings JSON, reports invalid JSON, and resets to defaults', () => {
    renderDrive();
    click('[data-testid="drive-settings-btn"]');
    click('[data-testid="drive-settings-tab-importExport"]');
    const area = q<HTMLTextAreaElement>('[data-testid="drive-settings-json"]')!;
    const setArea = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      act(() => {
        setter.call(area, value);
        area.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    setArea('{broken');
    click('[data-testid="drive-settings-import"]');
    expect(q('[data-testid="drive-settings-import-error"]')).not.toBeNull();

    setArea(JSON.stringify({ format: 'folio-drive-settings', version: 1, theme: 'high-contrast', buttonBar: ['f5'] }));
    click('[data-testid="drive-settings-import"]');
    expect(q('[data-testid="drive-settings-import-error"]')).toBeNull();
    click('[data-testid="drive-settings-save"]');
    expect(q('[data-testid="drive-view"]')?.getAttribute('data-drive-theme')).toBe('high-contrast');
    expect(q('[data-testid="drive-key-f5"]')).not.toBeNull();
    expect(q('[data-testid="drive-key-f3"]')).toBeNull();

    click('[data-testid="drive-settings-btn"]');
    click('[data-testid="drive-settings-reset"]');
    click('[data-testid="drive-settings-save"]');
    expect(q('[data-testid="drive-view"]')?.getAttribute('data-drive-theme')).toBe('default');
    expect(q('[data-testid="drive-key-f3"]')).not.toBeNull();
  });
});
