// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileQuickFilter, sortEntries, type DriveEntry } from '../src/drive/model';
import { DriveView } from '../src/drive/DriveView';
import type { PlatformAdapter } from '../src/platform/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function generateEntries(count: number): DriveEntry[] {
  const exts = ['docx', 'xlsx', 'pptx', 'pdf', 'txt', 'png', 'mp3', 'zip', 'json', 'csv'];
  const out = new Array<DriveEntry>(count);
  for (let i = 0; i < count; i++) {
    const dir = i % 25 === 0;
    const ext = exts[i % exts.length];
    out[i] = {
      name: dir ? `folder_${String(count - i).padStart(6, '0')}` : `file_${String((i * 7919) % count).padStart(6, '0')}.${ext}`,
      directory: dir,
      size: dir ? null : (i * 137) % 10_000_000,
      modifiedMs: 1_700_000_000_000 + (i % 100_000) * 1000,
      readOnly: i % 11 === 0,
    };
  }
  return out;
}

describe('Stage 11: 100k entries performance & virtualization', () => {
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

  it('sorts and filters 100,000 entries within performance budget', () => {
    const entries = generateEntries(100_000);

    const t0 = performance.now();
    const byName = sortEntries(entries, 'name', true);
    const nameMs = performance.now() - t0;
    expect(byName).toHaveLength(100_000);
    expect(byName[0].directory).toBe(true);
    expect(nameMs).toBeLessThan(2000);

    const t1 = performance.now();
    const byExt = sortEntries(entries, 'ext', true);
    const extMs = performance.now() - t1;
    expect(byExt).toHaveLength(100_000);
    expect(extMs).toBeLessThan(2000);

    const t2 = performance.now();
    const bySize = sortEntries(entries, 'size', false);
    const sizeMs = performance.now() - t2;
    expect(bySize).toHaveLength(100_000);
    expect(sizeMs).toBeLessThan(2000);

    const t3 = performance.now();
    const matcher = compileQuickFilter('*.docx');
    const matched = entries.filter((e) => matcher(e.name));
    const filterMs = performance.now() - t3;
    expect(matched.length).toBeGreaterThan(5000);
    expect(filterMs).toBeLessThan(500);
  });

  it('virtualizes 100,000 entries in DriveView, mounting only visible rows', async () => {
    const entries = generateEntries(100_000);
    const ctrl = {
      isDesktop: false,
      driveVolumes: vi.fn(async () => null),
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
    } as unknown as PlatformAdapter;

    await act(async () => {
      root.render(
        <DriveView
          controller={ctrl}
          keysEnabled={true}
          onOpenFile={() => {}}
          onClose={() => {}}
          initial={{ leftPath: 'bdrive:1:', rightPath: 'bdrive:2:', left: entries, right: [] }}
        />,
      );
    });

    const renderedRows = container.querySelectorAll('[data-testid^="drive-row-left-"]');
    // Virtualization must mount only the viewport window (~10-40 rows), never 100,000
    expect(renderedRows.length).toBeGreaterThan(5);
    expect(renderedRows.length).toBeLessThan(60);
  });
});
