import type { DriveEntry } from './model';
import { joinPath } from './model';

export type CopyNamesMode = 'names' | 'paths' | 'details';

export function quoteForCmd(value: string): string {
  if (!value) return '';
  return /\s/.test(value) ? `"${value}"` : value;
}

export function appendToCommandLine(current: string, token: string): string {
  const q = quoteForCmd(token);
  if (!q) return current;
  if (!current.trim()) return q;
  return current.endsWith(' ') ? `${current}${q}` : `${current} ${q}`;
}

export function formatCopiedNames(
  entries: DriveEntry[],
  basePath: string,
  mode: CopyNamesMode,
): string {
  if (mode === 'names') {
    return entries.map((e) => e.name).join('\n');
  }
  if (mode === 'paths') {
    return entries.map((e) => joinPath(basePath, e.name)).join('\n');
  }
  return entries
    .map((e) => {
      const sizeStr = e.directory ? '<DIR>' : e.size != null ? String(e.size) : '';
      const dateStr = e.modifiedMs ? new Date(e.modifiedMs).toISOString() : '';
      const attrs = [e.directory ? 'd' : '-', e.readOnly ? 'r' : '-', e.hidden ? 'h' : '-'].join('');
      return `${e.name}\t${sizeStr}\t${dateStr}\t${attrs}`;
    })
    .join('\n');
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportFileList(
  entries: DriveEntry[],
  basePath: string,
  format: 'txt' | 'csv',
): string {
  if (format === 'csv') {
    const header = 'Name,Type,Size,Modified,Attributes,FullPath';
    const rows = entries.map((e) => {
      const type = e.directory ? 'Folder' : 'File';
      const size = e.size != null ? String(e.size) : '';
      const date = e.modifiedMs ? new Date(e.modifiedMs).toISOString() : '';
      const attrs = [e.directory ? 'd' : '-', e.readOnly ? 'r' : '-', e.hidden ? 'h' : '-'].join('');
      const full = joinPath(basePath, e.name);
      return [e.name, type, size, date, attrs, full].map(csvEscape).join(',');
    });
    return [header, ...rows].join('\r\n') + '\r\n';
  }
  const lines = [`Directory: ${basePath}`, `Items: ${entries.length}`, ''];
  for (const e of entries) {
    const size = e.directory ? '<DIR>'.padStart(12) : (e.size != null ? String(e.size) : '').padStart(12);
    const date = e.modifiedMs ? new Date(e.modifiedMs).toISOString().slice(0, 19).replace('T', ' ') : ''.padEnd(19);
    lines.push(`${date}  ${size}  ${e.name}`);
  }
  return lines.join('\n') + '\n';
}

// --- Base64 & UUEncode ---

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const b64 = btoa(binary);
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join('\n') + '\n';
}

export function decodeBase64(text: string): Uint8Array {
  const cleaned = text.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function uuChar(val: number): string {
  const v = val & 0x3f;
  return String.fromCharCode(v === 0 ? 96 : v + 32);
}

function uuVal(ch: number): number {
  if (ch === 96) return 0;
  return (ch - 32) & 0x3f;
}

export function encodeUue(bytes: Uint8Array, filename: string): string {
  const lines: string[] = [`begin 644 ${filename}`];
  for (let i = 0; i < bytes.length; i += 45) {
    const chunk = bytes.subarray(i, Math.min(i + 45, bytes.length));
    let line = uuChar(chunk.length);
    for (let j = 0; j < chunk.length; j += 3) {
      const b0 = chunk[j];
      const b1 = j + 1 < chunk.length ? chunk[j + 1] : 0;
      const b2 = j + 2 < chunk.length ? chunk[j + 2] : 0;
      line += uuChar(b0 >> 2);
      line += uuChar(((b0 & 0x03) << 4) | (b1 >> 4));
      line += uuChar(((b1 & 0x0f) << 2) | (b2 >> 6));
      line += uuChar(b2 & 0x3f);
    }
    lines.push(line);
  }
  lines.push('`');
  lines.push('end');
  return lines.join('\n') + '\n';
}

export function decodeUue(text: string): { filename: string; bytes: Uint8Array } {
  const lines = text.split(/\r?\n/);
  let filename = 'decoded.bin';
  let started = false;
  const out: number[] = [];
  for (const raw of lines) {
    if (!started) {
      const m = /^begin\s+[0-7]{3,4}\s+(.+)$/.exec(raw.trim());
      if (m) {
        filename = m[1].trim();
        started = true;
      }
      continue;
    }
    if (raw.trim() === 'end') break;
    if (!raw || raw === '`' || raw === ' ') continue;
    const len = uuVal(raw.charCodeAt(0));
    if (len === 0) continue;
    let pos = 1;
    let decoded = 0;
    while (decoded < len && pos + 3 < raw.length) {
      const c0 = uuVal(raw.charCodeAt(pos));
      const c1 = uuVal(raw.charCodeAt(pos + 1));
      const c2 = uuVal(raw.charCodeAt(pos + 2));
      const c3 = uuVal(raw.charCodeAt(pos + 3));
      pos += 4;
      if (decoded < len) { out.push(((c0 << 2) | (c1 >> 4)) & 0xff); decoded++; }
      if (decoded < len) { out.push((((c1 & 0x0f) << 4) | (c2 >> 2)) & 0xff); decoded++; }
      if (decoded < len) { out.push((((c2 & 0x03) << 6) | c3) & 0xff); decoded++; }
    }
  }
  if (!started) throw new Error('Invalid UUE header (missing begin line).');
  return { filename, bytes: new Uint8Array(out) };
}
