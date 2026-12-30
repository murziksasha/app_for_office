export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1251' | 'ibm866' | 'koi8-u';

export const TEXT_ENCODINGS: Array<{ id: TextEncoding; label: string }> = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'utf-16le', label: 'UTF-16 LE' },
  { id: 'utf-16be', label: 'UTF-16 BE' },
  { id: 'windows-1251', label: 'CP1251 (Windows)' },
  { id: 'ibm866', label: 'CP866 (DOS)' },
  { id: 'koi8-u', label: 'KOI8-U' },
];

export function detectEncoding(bytes: Uint8Array): TextEncoding {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  }
  return 'utf-8';
}

export function decodeText(bytes: Uint8Array, encoding: TextEncoding): string {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    if (encoding === 'utf-16le' || encoding === 'utf-16be') {
      let out = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        const code = encoding === 'utf-16le' ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
        out += String.fromCharCode(code);
      }
      return out;
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
}

const reverseMaps = new Map<TextEncoding, Map<string, number>>();

function singleByteReverseMap(encoding: TextEncoding): Map<string, number> {
  const cached = reverseMaps.get(encoding);
  if (cached) return cached;
  const map = new Map<string, number>();
  const single = new Uint8Array(1);
  for (let b = 0; b < 256; b += 1) {
    single[0] = b;
    const ch = decodeText(single, encoding);
    if (ch && !map.has(ch)) map.set(ch, b);
  }
  reverseMaps.set(encoding, map);
  return map;
}

export function encodeText(text: string, encoding: TextEncoding): Uint8Array {
  if (encoding === 'utf-8') {
    return new TextEncoder().encode(text);
  }
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const out = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (encoding === 'utf-16le') {
        out[i * 2] = code & 0xff;
        out[i * 2 + 1] = (code >> 8) & 0xff;
      } else {
        out[i * 2] = (code >> 8) & 0xff;
        out[i * 2 + 1] = code & 0xff;
      }
    }
    return out;
  }
  const map = singleByteReverseMap(encoding);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    if (code < 0x80) out[i] = code;
    else out[i] = map.get(ch) ?? 0x3f; // '?'
  }
  return out;
}
