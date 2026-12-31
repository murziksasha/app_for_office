import { safeZipName } from './model';

export interface TarEntry {
  name: string;
  directory: boolean;
  bytes: Uint8Array;
}

const BLOCK = 512;

function checksum(header: Uint8Array): number {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) sum += header[index];
  return sum;
}

function octal(value: number, length: number): string {
  return value.toString(8).padStart(length - 1, '0');
}

function writeString(header: Uint8Array, offset: number, text: string) {
  const bytes = new TextEncoder().encode(text);
  header.set(bytes.subarray(0, Math.min(bytes.length, header.length - offset)), offset);
}

export function buildTar(entries: TarEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const entry of entries) {
    const header = new Uint8Array(BLOCK);
    writeString(header, 0, entry.name);
    writeString(header, 100, '0000644');
    writeString(header, 108, '0000000');
    writeString(header, 116, '0000000');
    writeString(header, 124, octal(entry.directory ? 0 : entry.bytes.byteLength, 12));
    writeString(header, 136, octal(0, 12));
    header.fill(0x20, 148, 156);
    header[156] = entry.directory ? 53 : 48;
    writeString(header, 257, 'ustar');
    header[262] = 0;
    writeString(header, 263, '00');
    const sum = octal(checksum(header), 7);
    writeString(header, 148, sum);
    header[155] = 0;
    parts.push(header);
    if (!entry.directory && entry.bytes.byteLength) {
      parts.push(entry.bytes);
      const pad = (BLOCK - (entry.bytes.byteLength % BLOCK)) % BLOCK;
      if (pad) parts.push(new Uint8Array(pad));
    }
  }
  parts.push(new Uint8Array(BLOCK * 2));
  const size = parts.reduce((total, part) => total + part.byteLength, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function readOctal(header: Uint8Array, offset: number, length: number): number {
  const text = new TextDecoder().decode(header.subarray(offset, offset + length)).replace(/\0.*/, '').trim();
  if (!text) return 0;
  const value = parseInt(text, 8);
  return Number.isFinite(value) ? value : 0;
}

export function parseTar(bytes: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  while (offset + BLOCK <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (header.every((value) => value === 0)) break;
    const rawName = new TextDecoder().decode(header.subarray(0, 100)).replace(/\0.*/, '');
    const prefix = new TextDecoder().decode(header.subarray(345, 500)).replace(/\0.*/, '');
    const joined = prefix ? `${prefix}/${rawName}` : rawName;
    const size = readOctal(header, 124, 12);
    const type = header[156];
    const data = bytes.subarray(offset, offset + size);
    offset += size;
    const pad = (BLOCK - (size % BLOCK)) % BLOCK;
    offset += pad === BLOCK ? 0 : pad;
    const safe = safeZipName(joined);
    if (!safe) continue;
    const directory = type === 53 || joined.endsWith('/');
    if (type === 50 || type === 49) continue;
    entries.push({
      name: directory ? `${safe}/` : safe,
      directory,
      bytes: directory ? new Uint8Array() : data.slice(),
    });
  }
  return entries;
}

export async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') throw new Error('This archive format is available in the Folio desktop app.');
  const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('This archive format is available in the Folio desktop app.');
  const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
