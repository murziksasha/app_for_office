// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveView } from '../src/drive/DriveView';
import type { PlatformAdapter } from '../src/platform/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeDesktopController(overrides: Partial<PlatformAdapter> = {}): PlatformAdapter {
  const base: Partial<PlatformAdapter> = {
    isDesktop: true,
    driveVolumes: vi.fn(async () => [{ path: 'C:\\', label: 'OS', freeBytes: 1000, totalBytes: 2000 }]),
    drivePickFolder: vi.fn(async () => null),
    drivePrepare: vi.fn(async (p) => p),
    driveGrant: vi.fn(async (p) => p),
    driveAllowFile: vi.fn(async (p) => p),
    driveList: vi.fn(async () => [
      { name: 'report.docx', directory: false, size: 1200, modifiedMs: 1700000000000, readOnly: false },
      { name: 'notes.txt', directory: false, size: 300, modifiedMs: 1700000000000, readOnly: false },
    ]),
    driveMkdir: vi.fn(async () => {}),
    driveCreateFile: vi.fn(async () => {}),
    driveRename: vi.fn(async () => {}),
    driveCopy: vi.fn(async () => {}),
    driveMove: vi.fn(async () => {}),
    driveCancel: vi.fn(async () => {}),
    driveDelete: vi.fn(async () => {}),
    driveSearch: vi.fn(async () => ({ matches: [], truncated: false })),
    driveSize: vi.fn(async () => 0),
    driveRead: vi.fn(async () => new Uint8Array()),
    driveZipList: vi.fn(async () => []),
    driveZipRead: vi.fn(async () => new Uint8Array()),
    driveZipExtract: vi.fn(async () => {}),
    driveZipAdd: vi.fn(async () => {}),
    driveZipRemove: vi.fn(async () => {}),
    driveArchiveList: vi.fn(async () => []),
    driveArchiveRead: vi.fn(async () => new Uint8Array()),
    driveArchiveExtract: vi.fn(async () => {}),
    driveArchivePack: vi.fn(async () => {}),
    driveChecksum: vi.fn(async () => ({ sha256: 'abc', crc32: '123', size: 10 })),
    driveBatchRename: vi.fn(async () => {}),
    driveContentSearch: vi.fn(async () => []),
    listenDriveProgress: vi.fn(async () => () => {}),
    driveClipboardCopy: vi.fn(async () => {}),
    driveClipboardRead: vi.fn(async () => ({ paths: ['C:\\work\\notes.txt'], mode: 'copy' as const })),
    driveClipboardPaste: vi.fn(async () => 1),
    driveOpenExternal: vi.fn(async () => {}),
    driveOpenWith: vi.fn(async () => {}),
    driveCreateShortcut: vi.fn(async () => 'C:\\dest\\notes.lnk'),
    driveShellContextMenu: vi.fn(async () => {}),
    driveRecycleList: vi.fn(async () => [
      { id: 'C:\\$Recycle.Bin\\$I1', originalPath: 'C:\\work\\old.txt', name: 'old.txt', size: 42, deletedMs: 1700000000000, directory: false },
    ]),
    driveRecycleRestore: vi.fn(async () => 1),
    driveRecycleEmpty: vi.fn(async () => {}),
    driveRecycleOpen: vi.fn(async () => {}),
    driveSetDropActive: vi.fn(async () => {}),
    driveCopyDropped: vi.fn(async () => 2),
    driveStartDragOut: vi.fn(async () => 'copy'),
    onDriveExternalDrop: vi.fn(() => () => {}),
  };
  return { ...base, ...overrides } as PlatformAdapter;
}

describe('Stage 7: Windows shell integration', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('triggers clipboard copy/cut/paste, external open, shell context menu, and shortcut creation on desktop', async () => {
    let dropHandler: ((paths: string[]) => void) | null = null;
    const ctrl = makeDesktopController({
      onDriveExternalDrop: vi.fn((cb) => {
        dropHandler = cb;
        return () => {};
      }),
    });

    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{
            leftPath: 'C:\\work',
            rightPath: 'C:\\dest',
            left: [
              { name: 'notes.txt', directory: false, size: 1200, modifiedMs: 1700000000000, readOnly: false },
              { name: 'notes.txt', directory: false, size: 300, modifiedMs: 1700000000000, readOnly: false },
            ],
            right: [],
          }}
        />,
      );
    });

    expect(ctrl.driveSetDropActive).toHaveBeenCalledWith(true);

    // Move cursor off '..' onto 'notes.txt'
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    // Ctrl+C copies to OS clipboard
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
    });
    expect(ctrl.driveClipboardCopy).toHaveBeenCalledWith(['C:\\work\\notes.txt'], false);

    // Dismiss message dialog
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Ctrl+X cuts to OS clipboard
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, bubbles: true }));
    });
    expect(ctrl.driveClipboardCopy).toHaveBeenCalledWith(['C:\\work\\notes.txt'], true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Ctrl+V pastes from OS clipboard
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
    });
    expect(ctrl.driveClipboardPaste).toHaveBeenCalledWith('C:\\work', 'rename');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Move cursor off '..' again after Ctrl+V refresh
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    // Shift+Enter opens with default OS app
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    });
    expect(ctrl.driveOpenExternal).toHaveBeenCalledWith('C:\\work\\notes.txt');

    // Shift+F10 opens Windows Explorer context menu
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    });
    expect(ctrl.driveShellContextMenu).toHaveBeenCalledWith(['C:\\work\\notes.txt']);

    // Ctrl+Shift+L opens shortcut dialog and creates .lnk
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', ctrlKey: true, shiftKey: true, bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drive-shortcut-dialog"]')).not.toBeNull();
    const createBtn = Array.from(container.querySelectorAll('[data-testid="drive-shortcut-dialog"] button')).pop() as HTMLButtonElement;
    await act(async () => createBtn.click());
    expect(ctrl.driveCreateShortcut).toHaveBeenCalledWith('C:\\work\\notes.txt', 'C:\\dest', 'notes.lnk');

    // External drop from Windows Explorer copies into active pane
    expect(dropHandler).not.toBeNull();
    await act(async () => {
      dropHandler!(['D:\\incoming\\a.txt', 'D:\\incoming\\b.txt']);
    });
    expect(ctrl.driveCopyDropped).toHaveBeenCalledWith(['D:\\incoming\\a.txt', 'D:\\incoming\\b.txt'], 'C:\\work', 'rename');
  });

  it('opens Recycle Bin dialog and restores selected items', async () => {
    const ctrl = makeDesktopController();
    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'C:\\work', rightPath: 'C:\\dest', left: [], right: [] }}
        />,
      );
    });

    const recycleBtn = container.querySelector('[data-testid="drive-recycle-btn"]') as HTMLButtonElement;
    expect(recycleBtn).not.toBeNull();
    await act(async () => recycleBtn.click());
    expect(ctrl.driveRecycleList).toHaveBeenCalled();

    const checkbox = container.querySelector('[data-testid="drive-recycle-dialog"] input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).not.toBeNull();
    await act(async () => checkbox.click());

    const restoreBtn = container.querySelector('[data-testid="drive-recycle-restore"]') as HTMLButtonElement;
    await act(async () => restoreBtn.click());
    expect(ctrl.driveRecycleRestore).toHaveBeenCalledWith(['C:\\$Recycle.Bin\\$I1']);
  });

  it('hides Windows-only controls in browser mode', async () => {
    const ctrl = makeDesktopController({
      isDesktop: false,
      driveRecycleList: undefined,
      driveOpenExternal: undefined,
      driveShellContextMenu: undefined,
      driveClipboardCopy: undefined,
    });
    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'bdrive:1:', rightPath: 'bdrive:2:', left: [], right: [] }}
        />,
      );
    });
    expect(container.querySelector('[data-testid="drive-recycle-btn"]')).toBeNull();
  });
});
