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
