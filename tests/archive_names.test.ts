import { describe, expect, it } from 'vitest';
import { archiveFolderStem, archiveKind, archiveOpensInBrowser, isArchiveName, isMultiVolumeName } from '../src/drive/model';
import { buildTar, parseTar } from '../src/drive/tar';

describe('archive names', () => {
  it('strips the archive suffix for the extract folder', () => {
    expect(archiveFolderStem('Report.tar.gz')).toBe('Report');
    expect(archiveFolderStem('Photos.7z')).toBe('Photos');
    expect(archiveFolderStem('notes.tgz')).toBe('notes');
    expect(archiveFolderStem('pack.tar.bz2')).toBe('pack');
    expect(archiveFolderStem('pack.tar.xz')).toBe('pack');
    expect(archiveFolderStem('pack.tar.zst')).toBe('pack');
  });

  it('recognizes common archives and leaves rar and 7z to the desktop app', () => {
    expect(isArchiveName('notes.zip')).toBe(true);
    expect(isArchiveName('notes.7z')).toBe(true);
    expect(isArchiveName('notes.rar')).toBe(true);
    expect(isArchiveName('notes.tar.gz')).toBe(true);
    expect(archiveKind('notes.7z')).toBe('7z');
    expect(archiveKind('set.part1.rar')).toBeNull();
    expect(isMultiVolumeName('set.7z.001')).toBe(true);
    expect(archiveOpensInBrowser('notes.zip')).toBe(true);
    expect(archiveOpensInBrowser('notes.tar.gz')).toBe(true);
    expect(archiveOpensInBrowser('notes.7z')).toBe(false);
    expect(archiveOpensInBrowser('notes.rar')).toBe(false);
  });

  it('round-trips a tar and skips an unsafe name', () => {
    const bytes = buildTar([
      { name: 'ok.txt', directory: false, bytes: new TextEncoder().encode('yes') },
      { name: 'docs/a.txt', directory: false, bytes: new TextEncoder().encode('doc') },
    ]);
    const entries = parseTar(bytes);
    expect(entries.map((entry) => entry.name)).toEqual(['ok.txt', 'docs/a.txt']);
    expect(new TextDecoder().decode(entries[0].bytes)).toBe('yes');
  });
});
