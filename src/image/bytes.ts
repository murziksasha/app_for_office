import type { SupportedFormat } from '../types';

/** 1×1 PNG. Blank picture tabs and tests use this instead of an empty buffer. */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export function tinyPngBytes(): Uint8Array {
  const bin = atob(TINY_PNG_BASE64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function blobFromBytes(bytes: Uint8Array, type: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type });
}

export function imageMime(format: SupportedFormat | string): string {
  if (format === 'jpg' || format === 'jpeg') return 'image/jpeg';
  if (format === 'gif') return 'image/gif';
  if (format === 'webp') return 'image/webp';
  if (format === 'svg') return 'image/svg+xml';
  if (format === 'bmp') return 'image/bmp';
  return 'image/png';
}

export function replaceExtension(fileName: string, format: string): string {
  const ext = format === 'jpeg' ? 'jpg' : format;
  const slash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const stem = base.replace(/\.[^/.]+$/, '') || base;
  const prefix = slash >= 0 ? fileName.slice(0, slash + 1) : '';
  return `${prefix}${stem}.${ext}`;
}

/** Display copy only. Stored bytes stay intact, and the picture is never parsed as HTML. */
export function svgDisplayBytes(bytes: Uint8Array): Uint8Array {
  const text = new TextDecoder().decode(bytes);
  const stripped = text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/(\s(?:xlink:)?href\s*=\s*['"])https?:[^'"]*(['"])/gi, '$1$2');
  return new TextEncoder().encode(stripped);
}
