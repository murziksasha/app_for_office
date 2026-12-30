// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DriveView } from '../src/drive/DriveView';
import { DEFAULT_DRIVE_SETTINGS, SETTINGS_STORAGE_KEY } from '../src/drive/settings';
import type { PlatformAdapter } from '../src/platform/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeController(overrides: Partial<PlatformAdapter> = {}): PlatformAdapter {
  const base: Partial<PlatformAdapter> = {
    isDesktop: true,
    driveVolumes: vi.fn(async () => []),
    drivePickFolder: vi.fn(async () => null),
    drivePrepare: vi.fn(async (p) => p),
    driveGrant: vi.fn(async (p) => p),
    driveAllowFile: vi.fn(async (p) => p),
    driveList: vi.fn(async () => []),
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
    driveChecksum: vi.fn(async () => ({ sha256: 'a', crc32: 'b', size: 1 })),
    driveBatchRename: vi.fn(async () => {}),
    driveContentSearch: vi.fn(async () => []),
    listenDriveProgress: vi.fn(async () => () => {}),
    driveSettingsRead: vi.fn(async () => null),
    driveSettingsWrite: vi.fn(async () => {}),
    driveRemoteConnect: vi.fn(async () => ({ sessionId: 's1', currentPath: '/remote', protocol: 'ftp' as const, label: 'ftp://test' })),
    driveRemoteList: vi.fn(async () => [
      { name: 'remote-only.txt', directory: false, size: 50, modifiedMs: 1700000005000, readOnly: false },
    ]),
    driveRemoteDownload: vi.fn(async () => {}),
    driveRemoteUpload: vi.fn(async () => {}),
  };
  return { ...base, ...overrides } as PlatformAdapter;
}

describe('Stage 10: Debts (column drag-resize, disk settings migration, remote queue, local-remote sync)', () => {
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

  it('persists drag-to-resize column widths to localStorage and desktop disk settings', async () => {
    const driveSettingsWrite = vi.fn(async () => {});
    const ctrl = makeController({ driveSettingsWrite });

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

    const handle = container.querySelector('[data-testid="drive-col-resize-left-name"]') as HTMLElement;
    expect(handle).not.toBeNull();

    await act(async () => {
      handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 220, bubbles: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 220, bubbles: true }));
    });

    expect(driveSettingsWrite).toHaveBeenCalled();
    const saved = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
    const nameCol = saved.columns.find((c: { id: string }) => c.id === 'name');
    expect(nameCol.width).toBeCloseTo(2.4, 1);
  });

  it('migrates localStorage settings to disk on desktop when disk settings file does not exist yet', async () => {
    const seeded = { ...structuredClone(DEFAULT_DRIVE_SETTINGS), theme: 'dark-commander' as const };
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(seeded));

    const driveSettingsRead = vi.fn(async () => null);
    const driveSettingsWrite = vi.fn(async () => {});
    const ctrl = makeController({ driveSettingsRead, driveSettingsWrite });

    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
        />,
      );
    });

    expect(driveSettingsRead).toHaveBeenCalled();
    expect(driveSettingsWrite).toHaveBeenCalled();
    expect((driveSettingsWrite.mock.calls[0] as unknown as [string])[0]).toContain('"dark-commander"');
  });

  it('synchronizes local and remote (FTP/SFTP) panes via the sync dialog', async () => {
    const driveRemoteUpload = vi.fn(async () => {});
    const driveRemoteDownload = vi.fn(async () => {});
    const ctrl = makeController({
      driveRemoteUpload,
      driveRemoteDownload,
      driveList: vi.fn(async () => [
        { name: 'local-only.txt', directory: false, size: 10, modifiedMs: 1700000000000, readOnly: false },
      ]),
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
            left: [{ name: 'local-only.txt', directory: false, size: 10, modifiedMs: 1700000000000, readOnly: false }],
            right: [],
          }}
        />,
      );
    });

    // Switch to right pane and connect to remote via RemoteConnectDialog
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    const remoteBtn = container.querySelector('[data-testid="drive-remote-btn"]') as HTMLButtonElement;
    await act(async () => remoteBtn.click());
    const hostInput = container.querySelector('[data-testid="drive-remote-host"]') as HTMLInputElement;
    const userInput = container.querySelector('[data-testid="drive-remote-user"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(hostInput, 'ftp.example.com');
      hostInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter?.call(userInput, 'sasha');
      userInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const connectBtn = container.querySelector('[data-testid="drive-remote-submit"]') as HTMLButtonElement;
    await act(async () => connectBtn.click());

    // Open Sync dialog -> two-way -> Apply
    const syncBtn = container.querySelector('[data-testid="drive-sync-btn"]') as HTMLButtonElement;
    await act(async () => syncBtn.click());
    const twoWayBtn = container.querySelector('[data-testid="drive-sync-mode-twoWay"]') as HTMLButtonElement;
    await act(async () => twoWayBtn.click());
    const applyBtn = Array.from(container.querySelectorAll('[data-testid="drive-sync"] button')).pop() as HTMLButtonElement;
    await act(async () => applyBtn.click());

    expect(driveRemoteUpload).toHaveBeenCalledWith('s1', 'C:\\work\\local-only.txt', '/remote/local-only.txt');
    expect(driveRemoteDownload).toHaveBeenCalledWith('s1', '/remote/remote-only.txt', 'C:\\work\\remote-only.txt', false);
  });
});
