export interface DriveEntry {
  name: string;
  directory: boolean;
  size: number | null;
  modifiedMs: number | null;
  readOnly: boolean;
  link?: boolean;
  hidden?: boolean;
}

export type SortKey = 'name' | 'ext' | 'size' | 'date';
export type DriveCollision = 'overwrite' | 'skip' | 'rename' | 'fail';
export const DRIVE_CONFLICT = 'DRIVE_CONFLICT';

export const DRIVE_GRANT_REQUIRED = 'DRIVE_GRANT_REQUIRED';
export const DRIVE_LINK_ESCAPE = 'DRIVE_LINK_ESCAPE';
export const DRIVE_PREVIEW_LIMIT = 1024 * 1024;
export const DRIVE_OPEN_LIMIT = 64 * 1024 * 1024;

const OPEN_EXTENSIONS = new Set([
  'docx', 'odt', 'rtf', 'txt', 'md', 'markdown', 'html', 'htm',
  'xlsx', 'csv', 'tsv', 'pptx', 'pdf',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg',
  'docm', 'xlsm', 'pptm',
  'tmd', 'tmdx', 'pmd', 'pmdx', 'prd', 'prdx',
]);

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown', 'html', 'htm', 'csv', 'tsv', 'json', 'log', 'xml', 'css']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() || name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isZipName(name: string): boolean {
  return extensionOf(name) === 'zip';
}

const ARCHIVE_COMPOUND = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst', '.tbz2', '.tbz', '.tgz', '.txz'];
const ARCHIVE_SIMPLE = ['.7z', '.zip', '.rar', '.tar', '.gz', '.bz2', '.xz', '.zst'];

export type ArchiveKind =
  | 'zip'
  | '7z'
  | 'rar'
  | 'tar'
  | 'tar.gz'
  | 'tar.bz2'
  | 'tar.xz'
  | 'tar.zst'
  | 'gz'
  | 'bz2'
  | 'xz'
  | 'zst';

export function isMultiVolumeName(name: string): boolean {
  const base = (name.split(/[\\/]/).pop() || name).toLowerCase();
  if (base.endsWith('.001') && (base.includes('.7z.') || base.includes('.zip.') || base.includes('.rar.'))) return true;
  if (base.endsWith('.r00') || base.endsWith('.r01')) return true;
  const rar = base.endsWith('.rar') ? base.slice(0, -4) : '';
  const part = rar.lastIndexOf('.part');
  if (part >= 0 && /^\d+$/.test(rar.slice(part + 5))) return true;
  return false;
}

export function archiveKind(name: string): ArchiveKind | null {
  const base = (name.split(/[\\/]/).pop() || name).toLowerCase();
  if (isMultiVolumeName(base)) return null;
  if (base.endsWith('.tar.gz') || base.endsWith('.tgz')) return 'tar.gz';
  if (base.endsWith('.tar.bz2') || base.endsWith('.tbz2') || base.endsWith('.tbz')) return 'tar.bz2';
  if (base.endsWith('.tar.xz') || base.endsWith('.txz')) return 'tar.xz';
  if (base.endsWith('.tar.zst')) return 'tar.zst';
  if (base.endsWith('.7z')) return '7z';
  if (base.endsWith('.zip')) return 'zip';
  if (base.endsWith('.rar')) return 'rar';
  if (base.endsWith('.tar')) return 'tar';
  if (base.endsWith('.gz')) return 'gz';
  if (base.endsWith('.bz2')) return 'bz2';
  if (base.endsWith('.xz')) return 'xz';
  if (base.endsWith('.zst')) return 'zst';
  return null;
}

export function isArchiveName(name: string): boolean {
  return isMultiVolumeName(name) || archiveKind(name) !== null;
}

export function archiveFolderStem(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() || fileName;
  const lower = base.toLowerCase();
  let end = base.length;
  for (const suffix of [...ARCHIVE_COMPOUND, ...ARCHIVE_SIMPLE]) {
    if (lower.endsWith(suffix)) {
      end = base.length - suffix.length;
      break;
    }
  }
  const stem = base.slice(0, end).trim().replace(/[. ]+$/, '');
  return stem && stem !== '.' && stem !== '..' ? stem : 'archive';
}

export function archiveOpensInBrowser(name: string): boolean {
  const kind = archiveKind(name);
  return kind === 'zip' || kind === 'tar' || kind === 'tar.gz';
}

export const PACK_FORMATS = ['zip', '7z', 'tar', 'tar.gz', 'tar.bz2', 'tar.xz', 'tar.zst'] as const;
export const SINGLE_PACK_FORMATS = ['gz', 'bz2', 'xz', 'zst'] as const;

export function safeZipName(name: string): string | null {
  const normalized = name.replace(/\\/g, '/');
  if (normalized.startsWith('/') || normalized.includes(':')) return null;
  const parts: string[] = [];
  for (const part of normalized.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' || part.includes('\0')) return null;
    parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}

export function imageMime(name: string): string {
  const ext = extensionOf(name);
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'svg') return 'image/svg+xml';
  return `image/${ext || 'png'}`;
}

export function canOpenInFolio(name: string): boolean {
  return OPEN_EXTENSIONS.has(extensionOf(name));
}

export function isTextName(name: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(name));
}

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

export function formatBytes(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '';
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 10 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

export function formatWhen(ms: number | null): string {
  if (ms == null) return '';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

export function isBrowserDrivePath(path: string): boolean {
  return path.startsWith('bdrive:');
}

export function joinPath(directory: string, name: string): string {
  if (isBrowserDrivePath(directory)) {
    const parsed = parseBrowserPath(directory);
    const next = parsed.rel ? `${parsed.rel}/${name}` : name;
    return `bdrive:${parsed.id}:${next}`;
  }
  if (directory.endsWith('\\') || directory.endsWith('/')) return `${directory}${name}`;
  const separator = directory.includes('\\') ? '\\' : '/';
  return `${directory}${separator}${name}`;
}

export function parentPath(path: string): string | null {
  if (isBrowserDrivePath(path)) {
    const parsed = parseBrowserPath(path);
    if (!parsed.rel) return null;
    const parts = parsed.rel.split('/').filter(Boolean);
    parts.pop();
    return `bdrive:${parsed.id}:${parts.join('/')}`;
  }
  const trimmed = path.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (index < 0) return null;
  const parent = trimmed.slice(0, index);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  if (!parent) return null;
  return parent;
}

export function baseName(path: string): string {
  if (isBrowserDrivePath(path)) {
    const rel = parseBrowserPath(path).rel;
    if (!rel) return path;
    return rel.split('/').pop() || rel;
  }
  const trimmed = path.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

function parseBrowserPath(path: string): { id: string; rel: string } {
  const match = /^bdrive:([^:]*):(.*)$/.exec(path);
  return { id: match?.[1] || '', rel: match?.[2] || '' };
}

function components(path: string): string[] {
  if (isBrowserDrivePath(path)) {
    const parsed = parseBrowserPath(path);
    return ['bdrive', parsed.id, ...parsed.rel.split('/').filter(Boolean)];
  }
  const normalized = path.replace(/\//g, '\\').replace(/\\+$/, '');
  return normalized.split('\\').filter(Boolean);
}

export function isInside(parent: string, child: string): boolean {
  const parentParts = components(parent);
  const childParts = components(child);
  if (parentParts.length === 0 || childParts.length < parentParts.length) return false;
  return parentParts.every((part, index) => part.toLowerCase() === childParts[index].toLowerCase());
}

export function destIsInsideSource(source: string, destDir: string, sourceIsDir: boolean): boolean {
  if (!sourceIsDir) return false;
  return isInside(source, destDir);
}

export function sortEntries(entries: DriveEntry[], key: SortKey, ascending: boolean): DriveEntry[] {
  const len = entries.length;
  if (len <= 1) return [...entries];
  const dir = ascending ? 1 : -1;
  // Schwartzian transform: precompute lowercased name / ext once in O(N) instead of O(N log N) localeCompare calls
  const decorated = new Array<{ entry: DriveEntry; lower: string; ext: string; num: number }>(len);
  for (let i = 0; i < len; i++) {
    const entry = entries[i];
    decorated[i] = {
      entry,
      lower: entry.name.toLowerCase(),
      ext: key === 'ext' ? extensionOf(entry.name) : '',
      num: key === 'size' ? (entry.size || 0) : key === 'date' ? (entry.modifiedMs || 0) : 0,
    };
  }
  decorated.sort((a, b) => {
    if (a.entry.directory !== b.entry.directory) return a.entry.directory ? -1 : 1;
    let diff = 0;
    if (key === 'size' || key === 'date') {
      diff = a.num - b.num;
    } else if (key === 'ext') {
      diff = a.ext < b.ext ? -1 : a.ext > b.ext ? 1 : 0;
    } else {
      diff = a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0;
    }
    if (diff === 0) {
      diff = a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0;
    }
    return diff * dir;
  });
  const out = new Array<DriveEntry>(len);
  for (let i = 0; i < len; i++) out[i] = decorated[i].entry;
  return out;
}

export function applySelection(
  names: string[],
  selected: string[],
  anchor: number,
  index: number,
  mode: 'replace' | 'toggle' | 'range',
): { selected: string[]; anchor: number; cursor: number } {
  if (mode === 'toggle') {
    const name = names[index];
    const next = new Set(selected);
    if (name && name !== '..') {
      if (next.has(name)) next.delete(name);
      else next.add(name);
    }
    return { selected: [...next], anchor: index, cursor: index };
  }
  if (mode === 'range') {
    const start = Math.min(anchor, index);
    const end = Math.max(anchor, index);
    const range = names.slice(start, end + 1).filter((name) => name !== '..');
    return { selected: range, anchor, cursor: index };
  }
  const name = names[index];
  return { selected: name && name !== '..' ? [name] : [], anchor: index, cursor: index };
}

export function pushHistory(history: string[], index: number, path: string): { history: string[]; index: number } {
  const base = history.slice(0, Math.max(0, index) + 1);
  if (base[base.length - 1] === path) return { history: base.length ? base : [path], index: Math.max(0, base.length - 1) };
  const next = [...base, path];
  return { history: next, index: next.length - 1 };
}

export function wildcardMatch(pattern: string, name: string): boolean {
  const source = (pattern || '*').toLowerCase().split('');
  const target = name.toLowerCase().split('');
  let patternIndex = 0;
  let nameIndex = 0;
  let star: number | null = null;
  let fallback = 0;
  while (nameIndex < target.length) {
    if (patternIndex < source.length && (source[patternIndex] === '?' || source[patternIndex] === target[nameIndex])) {
      patternIndex += 1;
      nameIndex += 1;
    } else if (patternIndex < source.length && source[patternIndex] === '*') {
      star = patternIndex;
      patternIndex += 1;
      fallback = nameIndex;
    } else if (star != null) {
      patternIndex = star + 1;
      fallback += 1;
      nameIndex = fallback;
    } else {
      return false;
    }
  }
  while (patternIndex < source.length && source[patternIndex] === '*') patternIndex += 1;
  return patternIndex === source.length;
}

export function renamedCopy(name: string, taken: Set<string>): string {
  const key = (value: string) => value.toLowerCase();
  if (!taken.has(key(name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let index = 2;
  let candidate = `${stem} (${index})${ext}`;
  while (taken.has(key(candidate)) && index < 10000) {
    index += 1;
    candidate = `${stem} (${index})${ext}`;
  }
  return candidate;
}

export function zipChildEntries(
  entries: Array<{ name: string; directory: boolean; size: number }>,
  prefix: string,
): DriveEntry[] {
  const normalizedPrefix = prefix.replace(/^\/+|\/+$/g, '');
  const lead = normalizedPrefix ? `${normalizedPrefix}/` : '';
  const map = new Map<string, DriveEntry>();
  for (const entry of entries) {
    let name = entry.name.replace(/\\/g, '/');
    if (name.endsWith('/')) name = name.slice(0, -1);
    if (!name || (lead && !name.startsWith(lead))) continue;
    const rest = lead ? name.slice(lead.length) : name;
    if (!rest) continue;
    const slash = rest.indexOf('/');
    if (slash === -1) {
      map.set(rest, {
        name: rest,
        directory: entry.directory,
        size: entry.directory ? null : entry.size,
        modifiedMs: null,
        readOnly: false,
      });
    } else if (!map.has(rest.slice(0, slash))) {
      map.set(rest.slice(0, slash), {
        name: rest.slice(0, slash),
        directory: true,
        size: null,
        modifiedMs: null,
        readOnly: false,
      });
    }
  }
  return [...map.values()];
}

export function zipFullName(prefix: string, name: string, directory: boolean): string {
  const lead = prefix.replace(/^\/+|\/+$/g, '');
  const base = lead ? `${lead}/${name}` : name;
  return directory ? `${base}/` : base;
}


export function selectByMask(
  names: string[],
  current: string[],
  mask: string,
  mode: 'add' | 'remove',
): string[] {
  const pattern = mask.trim();
  if (!pattern) return current;
  const set = new Set(current);
  for (const name of names) {
    if (name === '..') continue;
    if (wildcardMatch(pattern, name)) {
      if (mode === 'add') set.add(name);
      else set.delete(name);
    }
  }
  return names.filter((name) => name !== '..' && set.has(name));
}

export function invertSelection(names: string[], current: string[]): string[] {
  const set = new Set(current);
  return names.filter((name) => name !== '..' && !set.has(name));
}

export function selectAllEntries(names: string[]): string[] {
  return names.filter((name) => name !== '..');
}

export function isHiddenEntry(entry: DriveEntry): boolean {
  return Boolean(entry.hidden || entry.name.startsWith('.'));
}

export function compileQuickFilter(filter: string): (name: string) => boolean {
  const trimmed = filter.trim();
  if (!trimmed) return () => true;
  if (trimmed.includes('*') || trimmed.includes('?')) {
    const escaped = trimmed.replace(/[.+^$()|[\]\\{}]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    const re = new RegExp('^' + escaped + '$', 'i');
    return (name: string) => re.test(name);
  }
  const needle = trimmed.toLowerCase();
  return (name: string) => name.toLowerCase().includes(needle);
}

export function matchesQuickFilter(name: string, filter: string): boolean {
  return compileQuickFilter(filter)(name);
}

export function formatHexDump(bytes: Uint8Array, maxBytes = 64 * 1024): string {
  const limit = Math.min(bytes.length, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < limit; offset += 16) {
    const addr = offset.toString(16).padStart(8, '0');
    let hexPart = '';
    let asciiPart = '';
    for (let i = 0; i < 16; i += 1) {
      if (offset + i < limit) {
        const b = bytes[offset + i];
        hexPart += b.toString(16).padStart(2, '0') + ' ';
        asciiPart += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
      } else {
        hexPart += '   ';
      }
      if (i === 7) hexPart += ' ';
    }
    lines.push(`${addr}  ${hexPart} |${asciiPart}|`);
  }
  if (bytes.length > limit) {
    lines.push(`... (${bytes.length - limit} more bytes)`);
  }
  return lines.join('\n');
}

export interface FolderDiff {
  leftMarked: string[];
  rightMarked: string[];
}

export type SyncDirection = 'leftToRight' | 'rightToLeft' | 'twoWay';

export interface SyncAction {
  name: string;
  direction: 'leftToRight' | 'rightToLeft';
  reason: 'missing' | 'newer' | 'different';
  existsAtDest: boolean;
  selected: boolean;
}

const MTIME_TOLERANCE_MS = 2000;

export function compareFolders(left: DriveEntry[], right: DriveEntry[]): FolderDiff {
  const leftMap = new Map(left.filter((e) => !e.link).map((e) => [e.name.toLowerCase(), e]));
  const rightMap = new Map(right.filter((e) => !e.link).map((e) => [e.name.toLowerCase(), e]));
  const leftMarked: string[] = [];
  const rightMarked: string[] = [];

  for (const [key, l] of leftMap) {
    const r = rightMap.get(key);
    if (!r) {
      leftMarked.push(l.name);
      continue;
    }
    if (l.directory || r.directory) continue;
    const lm = l.modifiedMs ?? 0;
    const rm = r.modifiedMs ?? 0;
    const diffTime = Math.abs(lm - rm) > MTIME_TOLERANCE_MS;
    const diffSize = l.size !== r.size;
    if (diffTime) {
      if (lm > rm) leftMarked.push(l.name);
      else rightMarked.push(r.name);
    } else if (diffSize) {
      leftMarked.push(l.name);
      rightMarked.push(r.name);
    }
  }

  for (const [key, r] of rightMap) {
    if (!leftMap.has(key)) {
      rightMarked.push(r.name);
    }
  }

  return { leftMarked, rightMarked };
}

export function buildSyncPlan(
  left: DriveEntry[],
  right: DriveEntry[],
  mode: SyncDirection,
): SyncAction[] {
  const leftMap = new Map(left.filter((e) => !e.link).map((e) => [e.name.toLowerCase(), e]));
  const rightMap = new Map(right.filter((e) => !e.link).map((e) => [e.name.toLowerCase(), e]));
  const actions: SyncAction[] = [];

  if (mode === 'leftToRight' || mode === 'twoWay') {
    for (const [key, l] of leftMap) {
      const r = rightMap.get(key);
      if (!r) {
        actions.push({ name: l.name, direction: 'leftToRight', reason: 'missing', existsAtDest: false, selected: true });
      } else if (!l.directory && !r.directory) {
        const lm = l.modifiedMs ?? 0;
        const rm = r.modifiedMs ?? 0;
        if (lm - rm > MTIME_TOLERANCE_MS) {
          actions.push({ name: l.name, direction: 'leftToRight', reason: 'newer', existsAtDest: true, selected: true });
        } else if (Math.abs(lm - rm) <= MTIME_TOLERANCE_MS && l.size !== r.size) {
          actions.push({
            name: l.name,
            direction: 'leftToRight',
            reason: 'different',
            existsAtDest: true,
            selected: mode === 'leftToRight',
          });
        }
      }
    }
  }

  if (mode === 'rightToLeft' || mode === 'twoWay') {
    for (const [key, r] of rightMap) {
      const l = leftMap.get(key);
      if (!l) {
        actions.push({ name: r.name, direction: 'rightToLeft', reason: 'missing', existsAtDest: false, selected: true });
      } else if (!l.directory && !r.directory) {
        const lm = l.modifiedMs ?? 0;
        const rm = r.modifiedMs ?? 0;
        if (rm - lm > MTIME_TOLERANCE_MS) {
          actions.push({ name: r.name, direction: 'rightToLeft', reason: 'newer', existsAtDest: true, selected: true });
        } else if (mode === 'rightToLeft' && Math.abs(lm - rm) <= MTIME_TOLERANCE_MS && l.size !== r.size) {
          actions.push({ name: r.name, direction: 'rightToLeft', reason: 'different', existsAtDest: true, selected: true });
        }
      }
    }
  }

  return actions;
}

export type ViewMode = 'brief' | 'full' | 'thumbnails';

export type FileIconKind =
  | 'parent'
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'archive'
  | 'code'
  | 'audio'
  | 'video'
  | 'executable'
  | 'file';

export function rootPath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return '';
  // UNC path: \\server\share\sub -> \\server\share
  const unc = trimmed.match(/^(\\\\[^\\/]+[\\/][^\\/]+)/);
  if (unc) return unc[1];
  // Windows drive letter: C:\foo\bar -> C:\
  const win = trimmed.match(/^([A-Za-z]:)[\\/]?/);
  if (win) return `${win[1]}\\`;
  // POSIX absolute path: /foo/bar -> /
  if (trimmed.startsWith('/')) return '/';
  // Browser virtual drive root: root/sub -> root
  const firstSlash = trimmed.search(/[\\/]/);
  return firstSlash > 0 ? trimmed.slice(0, firstSlash) : trimmed;
}

const DOC_EXTS = new Set(['docx', 'docm', 'odt', 'rtf', 'txt', 'md', 'markdown', 'tmd', 'tmdx']);
const SHEET_EXTS = new Set(['xlsx', 'xlsm', 'csv', 'tsv', 'pmd', 'pmdx']);
const SLIDE_EXTS = new Set(['pptx', 'pptm', 'prd', 'prdx']);
const CODE_EXTS = new Set(['js', 'jsx', 'ts', 'tsx', 'json', 'html', 'htm', 'css', 'xml', 'yaml', 'yml', 'toml', 'rs', 'py', 'c', 'cpp', 'h', 'java', 'go', 'sh', 'ps1', 'bat', 'sql', 'log', 'ini', 'cfg']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'wma']);
const VIDEO_EXTS = new Set(['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'm4v']);
const EXEC_EXTS = new Set(['exe', 'msi', 'cmd', 'com', 'appimage', 'deb', 'rpm', 'dll', 'so']);

export function fileIconKind(name: string, directory: boolean): FileIconKind {
  if (name === '..') return 'parent';
  if (directory) return 'folder';
  const ext = extensionOf(name);
  if (ext === 'pdf') return 'pdf';
  if (isArchiveName(name)) return 'archive';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (DOC_EXTS.has(ext)) return 'document';
  if (SHEET_EXTS.has(ext)) return 'spreadsheet';
  if (SLIDE_EXTS.has(ext)) return 'presentation';
  if (CODE_EXTS.has(ext)) return 'code';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (EXEC_EXTS.has(ext)) return 'executable';
  return 'file';
}

export function formatVolumeOption(
  path: string,
  label: string,
  freeBytes: number | null,
  freeLabel: string,
): string {
  const parts = [path];
  if (label && label.toLowerCase() !== path.toLowerCase()) parts.push(`(${label})`);
  if (freeBytes != null) parts.push(`— ${freeLabel}`);
  return parts.join(' ');
}
