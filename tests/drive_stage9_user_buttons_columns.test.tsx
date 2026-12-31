// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractFileMetadata, parseAudioTags, parseImageDimensions, parsePeFileVersion } from '../src/drive/metadata';
import { buildUserCommandLine, expandUserCommandParams } from '../src/drive/userCommands';
import { DEFAULT_DRIVE_SETTINGS, exportSettingsJson, importSettingsJson } from '../src/drive/settings';
import { DriveView } from '../src/drive/DriveView';
import type { PlatformAdapter } from '../src/platform/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Stage 9: user commands, metadata parsers, and settings round-trip', () => {
  it('expands %P, %T, %N, %S, %P%N placeholders with proper quoting', () => {
    const ctx = {
      activePath: 'C:\\my work',
      targetPath: 'D:\\backup',
      cursorName: 'report final.docx',
      selectedNames: ['a.txt', 'my doc.docx'],
    };
    expect(expandUserCommandParams('%P%N', ctx)).toBe('"C:\\my work\\report final.docx"');
    expect(expandUserCommandParams('--src %P --dst %T --files %S', ctx)).toBe(
      '--src "C:\\my work\\" --dst D:\\backup\\ --files a.txt "my doc.docx"',
    );
    const built = buildUserCommandLine({ command: 'notepad', params: '%P%N', startPath: '' }, ctx);
    expect(built.cwd).toBe('C:\\my work');
    expect(built.commandLine).toBe('notepad "C:\\my work\\report final.docx"');
  });

  it('extracts PNG dimensions, ID3v2 audio tags, and PE VS_FIXEDFILEINFO version', () => {
    // Minimal PNG header (1920x1080)
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(png.buffer);
    dv.setUint32(16, 1920, false);
    dv.setUint32(20, 1080, false);
    expect(parseImageDimensions(png)).toEqual({ width: 1920, height: 1080 });
    expect(extractFileMetadata(png, 'photo.png').dimensions).toBe('1920×1080');

    // Minimal ID3v2.3 with TIT2 ("Track One") and TPE1 ("Artist X")
    const titleBytes = new TextEncoder().encode('\0Track One');
    const artistBytes = new TextEncoder().encode('\0Artist X');
    const frame1 = new Uint8Array(10 + titleBytes.length);
    frame1.set(new TextEncoder().encode('TIT2'), 0);
    new DataView(frame1.buffer).setUint32(4, titleBytes.length, false);
    frame1.set(titleBytes, 10);
    const frame2 = new Uint8Array(10 + artistBytes.length);
    frame2.set(new TextEncoder().encode('TPE1'), 0);
    new DataView(frame2.buffer).setUint32(4, artistBytes.length, false);
    frame2.set(artistBytes, 10);
    const id3 = new Uint8Array(10 + frame1.length + frame2.length);
    id3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, frame1.length + frame2.length], 0);
    id3.set(frame1, 10);
    id3.set(frame2, 10 + frame1.length);
    expect(parseAudioTags(id3, 'mp3')).toEqual({ title: 'Track One', artist: 'Artist X' });

    // Minimal MZ + VS_FIXEDFILEINFO (v2.5.100.7)
    const pe = new Uint8Array(128);
    pe[0] = 0x4d; pe[1] = 0x5a;
    const peView = new DataView(pe.buffer);
    peView.setUint32(64, 0xfeef04bd, true);
    peView.setUint32(72, (2 << 16) | 5, true);
    peView.setUint32(76, (100 << 16) | 7, true);
    expect(parsePeFileVersion(pe)).toBe('2.5.100.7');
  });

  it('persists userButtons, startMenu, and customColumnSets in settings JSON export/import', () => {
    const custom: typeof DEFAULT_DRIVE_SETTINGS = {
      ...structuredClone(DEFAULT_DRIVE_SETTINGS),
      userButtons: [{ id: 'b1', label: 'Git', icon: '🌿', tooltip: 'Git status', command: 'git', params: 'status', startPath: '' }],
      startMenu: [{ id: 'm1', label: 'Open Terminal', submenu: 'Dev', hotkey: 'Alt+1', command: 'wt', params: '-d %P', startPath: '' }],
      customColumnSets: [{ id: 'cs1', name: 'Media', fields: ['name', 'dimensions', 'audioTitle'] }],
    };
    const json = exportSettingsJson(custom);
    const reimported = importSettingsJson(json);
    expect(reimported.userButtons).toHaveLength(1);
    expect(reimported.startMenu).toHaveLength(1);
    expect(reimported.customColumnSets).toHaveLength(1);
    expect(reimported.customColumnSets[0].fields).toEqual(['name', 'dimensions', 'audioTitle']);
  });
});

describe('Stage 9: DriveView user buttons, Start menu, and lazy custom columns', () => {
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

  it('renders user button bar & Start menu on desktop, runs commands via confirm modal, and lazy-loads custom columns', async () => {
    const importedJson = exportSettingsJson({
      ...structuredClone(DEFAULT_DRIVE_SETTINGS),
      userButtons: [{ id: 'b1', label: 'Echo', icon: '⚡', tooltip: 'Echo name', command: 'echo', params: '%N', startPath: '' }],
      startMenu: [{ id: 'm1', label: 'List', submenu: 'Tools', hotkey: 'Alt+1', command: 'dir', params: '%P', startPath: '' }],
    });

    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    new DataView(png.buffer).setUint32(16, 800, false);
    new DataView(png.buffer).setUint32(20, 600, false);

    const ctrl = {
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
      driveRead: vi.fn(async () => png),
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
      driveRunCommand: vi.fn(async () => ({ stdout: 'ok', stderr: '', exitCode: 0, truncated: false })),
      listenDriveProgress: vi.fn(async () => () => {}),
    } as unknown as PlatformAdapter;

    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{
            leftPath: 'C:\\pics',
            rightPath: 'C:\\dest',
            left: [{ name: 'banner.png', directory: false, size: 1024, modifiedMs: 1700000000000, readOnly: false }],
            right: [],
          }}
        />,
      );
    });

    // Open Settings -> Import/Export -> apply JSON with userButtons & startMenu -> Save
    const settingsBtn = container.querySelector('[data-testid="drive-settings-btn"]') as HTMLButtonElement;
    await act(async () => settingsBtn.click());
    const importTab = container.querySelector('[data-testid="drive-settings-tab-importExport"]') as HTMLButtonElement;
    await act(async () => importTab.click());
    const ta = container.querySelector('[data-testid="drive-settings-json"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(ta, importedJson);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const importBtn = container.querySelector('[data-testid="drive-settings-import"]') as HTMLButtonElement;
    await act(async () => importBtn.click());
    const saveBtn = container.querySelector('[data-testid="drive-settings-save"]') as HTMLButtonElement;
    await act(async () => saveBtn.click());

    // Move cursor to banner.png and click user button -> opens cmdConfirm modal
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const userBtn = container.querySelector('[data-testid="drive-user-btn-b1"]') as HTMLButtonElement;
    expect(userBtn).not.toBeNull();
    await act(async () => userBtn.click());
    expect(container.querySelector('[data-testid="drive-cmd-confirm"]')?.textContent).toContain('echo banner.png');

    // Close modal
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // Switch left pane to Photos column set -> lazy loads 800×600
    const colSelect = container.querySelector('[data-testid="drive-colset-left"]') as HTMLSelectElement;
    await act(async () => {
      colSelect.value = 'photos';
      colSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(container.querySelector('[data-testid="drive-meta-dimensions-left-banner.png"]')?.textContent).toBe('800×600');
  });
});
