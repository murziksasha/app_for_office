import { decodeText, detectEncoding, encodeText } from '../src/drive/encoding';
import { computeBinaryDiff, computeTextDiff } from '../src/drive/diff';
import { buildBatchRenamePlan } from '../src/drive/BatchRenameDialog';
import { describe, expect, it } from 'vitest';
import {
  applySelection,
  canOpenInFolio,
  destIsInsideSource,
  imageMime,
  isInside,
  joinPath,
  parentPath,
  pushHistory,
  renamedCopy,
  safeZipName,
  sortEntries,
  wildcardMatch,
  zipChildEntries,
  rootPath,
  fileIconKind,
  formatVolumeOption,
  type DriveEntry,
} from '../src/drive/model';

const file = (name: string, size = 1, modifiedMs = 0): DriveEntry => ({
  name,
  directory: false,
  size,
  modifiedMs,
  readOnly: false,
});

describe('drive model', () => {
  it('sorts folders first and then by the chosen column', () => {
    const entries = [file('b.txt', 2, 20), { ...file('folder', 0, 5), directory: true }, file('a.txt', 9, 1)];
    expect(sortEntries(entries, 'name', true).map((entry) => entry.name)).toEqual(['folder', 'a.txt', 'b.txt']);
    expect(sortEntries(entries, 'size', false).map((entry) => entry.name)).toEqual(['folder', 'a.txt', 'b.txt']);
  });

  it('selects a range and toggles without the parent row', () => {
    const names = ['..', 'a', 'b', 'c'];
    const range = applySelection(names, [], 1, 3, 'range');
    expect(range.selected).toEqual(['a', 'b', 'c']);
    const toggled = applySelection(names, ['a'], 0, 0, 'toggle');
    expect(toggled.selected).toEqual(['a']);
  });

  it('matches wildcards and builds a renamed copy', () => {
    expect(wildcardMatch('*.txt', 'Notes.TXT')).toBe(true);
    expect(wildcardMatch('*.txt', 'notes.text')).toBe(false);
    expect(wildcardMatch('a?c', 'abc')).toBe(true);
    expect(renamedCopy('note.txt', new Set(['note.txt']))).toBe('note (2).txt');
    expect(renamedCopy('note.txt', new Set(['note.txt', 'note (2).txt']))).toBe('note (3).txt');
  });

  it('keeps a path inside its own tree and rejects a sibling prefix', () => {
    expect(isInside('C:\\temp', 'C:\\temp\\docs')).toBe(true);
    expect(isInside('C:\\temp', 'C:\\template')).toBe(false);
    expect(destIsInsideSource('C:\\temp', 'C:\\temp\\docs', true)).toBe(true);
    expect(destIsInsideSource('C:\\temp\\a.txt', 'C:\\temp', false)).toBe(false);
    expect(parentPath('C:\\temp\\docs')).toBe('C:\\temp');
    expect(parentPath('C:\\')).toBe(null);
    expect(joinPath('C:\\temp', 'a.txt')).toBe('C:\\temp\\a.txt');
  });

  it('pushes folder history and lists one level of a zip', () => {
    const first = pushHistory([], -1, 'C:\\a');
    const second = pushHistory(first.history, first.index, 'C:\\a\\b');
    const back = pushHistory(second.history, 0, 'C:\\c');
    expect(second.history).toEqual(['C:\\a', 'C:\\a\\b']);
    expect(back.history).toEqual(['C:\\a', 'C:\\c']);
    const children = zipChildEntries(
      [
        { name: 'docs/a.txt', directory: false, size: 4 },
        { name: 'docs/sub/b.txt', directory: false, size: 2 },
        { name: 'readme.txt', directory: false, size: 1 },
      ],
      'docs',
    );
    expect(children.map((entry) => entry.name).sort()).toEqual(['a.txt', 'sub']);
  });

  it('rejects unsafe zip names and keeps picture types local', () => {
    expect(safeZipName('docs/a.txt')).toBe('docs/a.txt');
    expect(safeZipName('docs\\a.txt')).toBe('docs/a.txt');
    expect(safeZipName('../evil.txt')).toBeNull();
    expect(safeZipName('..\\evil.txt')).toBeNull();
    expect(safeZipName('/etc/passwd')).toBeNull();
    expect(safeZipName('C:/secret.txt')).toBeNull();
    expect(safeZipName('docs/../../evil.txt')).toBeNull();
    expect(safeZipName('note\0.txt')).toBeNull();
    expect(imageMime('pic.svg')).toBe('image/svg+xml');
    expect(imageMime('pic.jpg')).toBe('image/jpeg');
    expect(canOpenInFolio('report.docm')).toBe(true);
    expect(canOpenInFolio('book.xlsm')).toBe(true);
    expect(canOpenInFolio('deck.pptm')).toBe(true);
  });
});


import {
  buildSyncPlan,
  compareFolders,
  formatHexDump,
  invertSelection,
  isHiddenEntry,
  matchesQuickFilter,
  selectAllEntries,
  selectByMask,
} from '../src/drive/model';

describe('Total Commander-lite model helpers', () => {
  it('selects, deselects, inverts, and selects all by wildcard mask', () => {
    const names = ['..', 'a.txt', 'b.md', 'c.txt'];
    const added = selectByMask(names, [], '*.txt', 'add');
    expect(added).toEqual(['a.txt', 'c.txt']);
    expect(invertSelection(names, added)).toEqual(['b.md']);
    expect(selectByMask(names, added, 'a.*', 'remove')).toEqual(['c.txt']);
    expect(selectAllEntries(names)).toEqual(['a.txt', 'b.md', 'c.txt']);
  });

  it('detects hidden entries and matches quick filter (substring and wildcard)', () => {
    expect(isHiddenEntry({ name: '.git', directory: true, size: null, modifiedMs: null, readOnly: false })).toBe(true);
    expect(isHiddenEntry({ name: 'sys.dat', directory: false, size: 1, modifiedMs: null, readOnly: false, hidden: true })).toBe(true);
    expect(isHiddenEntry({ name: 'doc.txt', directory: false, size: 1, modifiedMs: null, readOnly: false })).toBe(false);
    expect(matchesQuickFilter('Report_2026.xlsx', 'rep')).toBe(true);
    expect(matchesQuickFilter('Report_2026.xlsx', '*.xlsx')).toBe(true);
    expect(matchesQuickFilter('Report_2026.xlsx', '*.pdf')).toBe(false);
  });

  it('formats hex dump with offsets, hex bytes, and ASCII', () => {
    const dump = formatHexDump(new Uint8Array([0x48, 0x69, 0x00, 0x21]));
    expect(dump).toContain('00000000');
    expect(dump).toContain('48 69 00 21');
    expect(dump).toContain('|Hi.!|');
  });

  it('compares folders and builds one-way / two-way sync plans', () => {
    const left = [
      { name: 'same.txt', directory: false, size: 10, modifiedMs: 10000, readOnly: false },
      { name: 'left.txt', directory: false, size: 5, modifiedMs: 10000, readOnly: false },
      { name: 'updated.txt', directory: false, size: 12, modifiedMs: 25000, readOnly: false },
    ];
    const right = [
      { name: 'same.txt', directory: false, size: 10, modifiedMs: 10000, readOnly: false },
      { name: 'right.txt', directory: false, size: 8, modifiedMs: 10000, readOnly: false },
      { name: 'updated.txt', directory: false, size: 10, modifiedMs: 10000, readOnly: false },
    ];
    const diff = compareFolders(left, right);
    expect(diff.leftMarked).toEqual(['left.txt', 'updated.txt']);
    expect(diff.rightMarked).toEqual(['right.txt']);

    const l2r = buildSyncPlan(left, right, 'leftToRight');
    expect(l2r.map((a) => [a.name, a.direction, a.reason, a.existsAtDest])).toEqual([
      ['left.txt', 'leftToRight', 'missing', false],
      ['updated.txt', 'leftToRight', 'newer', true],
    ]);

    const twoWay = buildSyncPlan(left, right, 'twoWay');
    expect(twoWay.map((a) => [a.name, a.direction, a.reason])).toEqual([
      ['left.txt', 'leftToRight', 'missing'],
      ['updated.txt', 'leftToRight', 'newer'],
      ['right.txt', 'rightToLeft', 'missing'],
    ]);
  });

  it('computes root paths across Windows, UNC, POSIX, and browser drives', () => {
    expect(rootPath('C:\\Users\\murzi\\Desktop')).toBe('C:\\');
    expect(rootPath('D:/work/docs')).toBe('D:\\');
    expect(rootPath('\\\\server\\share\\folder')).toBe('\\\\server\\share');
    expect(rootPath('/home/box/project')).toBe('/');
    expect(rootPath('MyDrive/sub/dir')).toBe('MyDrive');
    expect(rootPath('')).toBe('');
  });

  it('classifies file icon kinds and formats volume dropdown options', () => {
    expect(fileIconKind('..', true)).toBe('parent');
    expect(fileIconKind('docs', true)).toBe('folder');
    expect(fileIconKind('report.docx', false)).toBe('document');
    expect(fileIconKind('budget.xlsx', false)).toBe('spreadsheet');
    expect(fileIconKind('deck.pptx', false)).toBe('presentation');
    expect(fileIconKind('manual.pdf', false)).toBe('pdf');
    expect(fileIconKind('photo.png', false)).toBe('image');
    expect(fileIconKind('backup.7z', false)).toBe('archive');
    expect(fileIconKind('index.ts', false)).toBe('code');
    expect(fileIconKind('unknown.xyz', false)).toBe('file');
    expect(formatVolumeOption('C:\\', 'Windows', 1024, '1 KB free')).toBe('C:\\ (Windows) — 1 KB free');
  });

  it('computes line-by-line text diffs and binary byte diffs', () => {
    const tdiff = computeTextDiff('a\nb\nc', 'a\nB\nc\nd');
    expect(tdiff.filter((l) => l.kind === 'removed').map((l) => l.text)).toEqual(['b']);
    expect(tdiff.filter((l) => l.kind === 'added').map((l) => l.text)).toEqual(['B', 'd']);

    const bdiff = computeBinaryDiff(new Uint8Array([1, 2, 3]), new Uint8Array([1, 9, 3, 4]));
    expect(bdiff.identical).toBe(false);
    expect(bdiff.firstDiffOffset).toBe(1);
    expect(bdiff.diffByteCount).toBe(2);
  });

  it('builds batch rename plans with regex, step, zero-padded digits, and case transforms', () => {
    const plan = buildBatchRenamePlan(
      ['photo_a.jpg', 'photo_b.jpg'],
      ['photo_a.jpg', 'photo_b.jpg'],
      { find: 'photo_', replace: 'img_', useRegex: false, prefix: '{n}_', suffix: '', startNumber: 2, step: 2, digits: 3, caseMode: 'upper' },
    );
    expect(plan.map((p) => p.to)).toEqual(['002_IMG_A.JPG', '004_IMG_B.JPG']);
    expect(plan.every((p) => !p.conflict)).toBe(true);
  });

  it('encodes and decodes UTF-8, UTF-16LE, UTF-16BE, CP1251, CP866, and KOI8-U', () => {
    const sample = 'Hello Привет 123';
    for (const enc of ['utf-8', 'utf-16le', 'utf-16be', 'windows-1251', 'ibm866', 'koi8-u'] as const) {
      const encoded = encodeText(sample, enc);
      expect(decodeText(encoded, enc)).toBe(sample);
    }
    for (const enc of ['utf-8', 'utf-16le', 'utf-16be', 'windows-1251', 'koi8-u'] as const) {
      expect(decodeText(encodeText('Привіт', enc), enc)).toBe('Привіт');
    }
    expect(detectEncoding(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toBe('utf-16le');
    expect(detectEncoding(new Uint8Array([0xfe, 0xff, 0x00, 0x41]))).toBe('utf-16be');
    expect(detectEncoding(new Uint8Array([0x41, 0x42]))).toBe('utf-8');
  });
});
