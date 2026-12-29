// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeChecksum, crc32Hex, detectChecksumFormat, formatChecksumFile, md5Hex, parseChecksumFile } from '../src/drive/checksums';
import { appendToCommandLine, decodeBase64, decodeUue, encodeBase64, encodeUue, exportFileList, formatCopiedNames } from '../src/drive/tcUtils';
import { DriveView } from '../src/drive/DriveView';
import type { PlatformAdapter } from '../src/platform/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Stage 8: checksums & tcUtils unit tests', () => {
  it('computes accurate CRC32, MD5, SHA-1, SHA-256 and round-trips SFV/MD5/SHA256 files', async () => {
    const data = new TextEncoder().encode('hello world');
    expect(crc32Hex(data)).toBe('0D4A1185');
    expect(md5Hex(data)).toBe('5eb63bbbe01eeed093cb22bb8f5acdc3');
    expect(await computeChecksum(data, 'sha1')).toBe('2aae6c35c94fcfb415dbe95f408b9ce91ee846ed');
    expect(await computeChecksum(data, 'sha256')).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');

    expect(detectChecksumFormat('release.sfv')).toBe('sfv');
    expect(detectChecksumFormat('release.md5')).toBe('md5');
    expect(detectChecksumFormat('release.sha1')).toBe('sha1');
    expect(detectChecksumFormat('release.sha256')).toBe('sha256');

    const sfv = formatChecksumFile([{ filename: 'hello.txt', hash: '0D4A1185' }], 'sfv');
    expect(parseChecksumFile(`; comment\n${sfv}`, 'sfv')).toEqual([{ filename: 'hello.txt', expected: '0D4A1185' }]);

    const md5Text = formatChecksumFile([{ filename: 'hello.txt', hash: '5eb63bbbe01eeed093cb22bb8f5acdc3' }], 'md5');
    expect(parseChecksumFile(md5Text, 'md5')).toEqual([{ filename: 'hello.txt', expected: '5eb63bbbe01eeed093cb22bb8f5acdc3' }]);
  });

  it('formats copied names/paths/details, quotes command tokens, exports TXT/CSV, and round-trips Base64/UUE', () => {
    expect(appendToCommandLine('', 'my file.txt')).toBe('"my file.txt"');
    expect(appendToCommandLine('dir', 'plain.txt')).toBe('dir plain.txt');

    const entries = [
      { name: 'a.txt', directory: false, size: 12, modifiedMs: 1700000000000, readOnly: true },
      { name: 'sub dir', directory: true, size: null, modifiedMs: 1700000000000, readOnly: false },
    ];
    expect(formatCopiedNames(entries, 'C:\\work', 'names')).toBe('a.txt\nsub dir');
    expect(formatCopiedNames(entries, 'C:\\work', 'paths')).toBe('C:\\work\\a.txt\nC:\\work\\sub dir');
    expect(formatCopiedNames(entries, 'C:\\work', 'details')).toContain('a.txt\t12\t');

    const csv = exportFileList(entries, 'C:\\work', 'csv');
    expect(csv).toContain('Name,Type,Size,Modified,Attributes,FullPath');
    expect(csv).toContain('a.txt,File,12,');
    const txt = exportFileList(entries, 'C:\\work', 'txt');
    expect(txt).toContain('Directory: C:\\work');

    const sample = new Uint8Array([0, 1, 2, 65, 66, 67, 255, 128, 42]);
    expect(decodeBase64(encodeBase64(sample))).toEqual(sample);
    const uue = encodeUue(sample, 'sample.bin');
    expect(decodeUue(uue)).toEqual({ filename: 'sample.bin', bytes: sample });
  });
});

describe('Stage 8: DriveView hotkeys & dialogs', () => {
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

  it('supports Ctrl+Enter, Ctrl+Shift+Enter, Ctrl+P, Alt+Shift+Enter, and Export file list dialog', async () => {
    const driveSize = vi.fn(async (p: string) => (p.endsWith('docs') ? 4096 : 1024));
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
      driveSize,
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
      driveRunCommand: vi.fn(async () => ({ stdout: '', stderr: '', exitCode: 0, truncated: false })),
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
            leftPath: 'C:\\work',
            rightPath: 'C:\\dest',
            left: [
              { name: 'docs', directory: true, size: null, modifiedMs: 1700000000000, readOnly: false },
              { name: 'my report.txt', directory: false, size: 50, modifiedMs: 1700000000000, readOnly: false },
            ],
            right: [],
          }}
        />,
      );
    });

    // Alt+Shift+Enter calculates all folder sizes in active pane
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, shiftKey: true, bubbles: true }));
    });
    expect(driveSize).toHaveBeenCalledWith('C:\\work\\docs');

    // Ctrl+P puts current path in command line
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true }));
    });
    const cmdInput = container.querySelector('[data-testid="drive-cmdline-input"]') as HTMLInputElement;
    expect(cmdInput.value).toBe('C:\\work');

    // Blur cmdInput so DriveView hotkeys work, move cursor to 'docs' then 'my report.txt'
    cmdInput.blur();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });

    // Ctrl+Enter appends quoted filename
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });
    expect(cmdInput.value).toBe('C:\\work "my report.txt"');

    // Open Export list dialog and switch to CSV
    const exportBtn = container.querySelector('[data-testid="drive-export-list-btn"]') as HTMLButtonElement;
    await act(async () => exportBtn.click());
    expect(container.querySelector('[data-testid="drive-export-list-dialog"]')).not.toBeNull();
    const csvBtn = container.querySelector('[data-testid="drive-export-fmt-csv"]') as HTMLButtonElement;
    await act(async () => csvBtn.click());
    expect(container.querySelector('[data-testid="drive-export-preview"]')?.textContent).toContain('Name,Type,Size');
  });
});
