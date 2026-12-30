export type ChecksumFormat = 'sfv' | 'md5' | 'sha1' | 'sha256';

export interface ChecksumEntry {
  filename: string;
  expected: string;
}

export interface ChecksumVerifyResult {
  filename: string;
  expected: string;
  actual: string | null;
  status: 'ok' | 'mismatch' | 'missing' | 'error';
  error?: string;
}

// --- CRC32 (IEEE 802.3) ---
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Hex(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

// --- MD5 (RFC 1321 pure JS) ---
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);

function rotl(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

export function md5Hex(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const padLen = ((56 - ((bytes.length + 1) % 64)) + 64) % 64;
  const total = bytes.length + 1 + padLen + 8;
  const msg = new Uint8Array(total);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(total - 8, bitLen >>> 0, true);
  view.setUint32(total - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < total; offset += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl(F, MD5_S[i])) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function subtleHex(alg: 'SHA-1' | 'SHA-256', bytes: Uint8Array): Promise<string> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest(alg, buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeChecksum(bytes: Uint8Array, format: ChecksumFormat): Promise<string> {
  switch (format) {
    case 'sfv':
      return crc32Hex(bytes);
    case 'md5':
      return md5Hex(bytes);
    case 'sha1':
      return subtleHex('SHA-1', bytes);
    case 'sha256':
      return subtleHex('SHA-256', bytes);
  }
}

export function detectChecksumFormat(filename: string): ChecksumFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.sfv')) return 'sfv';
  if (lower.endsWith('.md5')) return 'md5';
  if (lower.endsWith('.sha1') || lower.endsWith('.sha')) return 'sha1';
  if (lower.endsWith('.sha256')) return 'sha256';
  return null;
}

export function formatChecksumFile(
  entries: Array<{ filename: string; hash: string }>,
  format: ChecksumFormat,
): string {
  if (format === 'sfv') {
    return entries.map((e) => `${e.filename} ${e.hash.toUpperCase()}`).join('\n') + '\n';
  }
  return entries.map((e) => `${e.hash.toLowerCase()} *${e.filename}`).join('\n') + '\n';
}

export function parseChecksumFile(content: string, format: ChecksumFormat): ChecksumEntry[] {
  const entries: ChecksumEntry[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    if (format === 'sfv') {
      const m = /^(.+?)\s+([0-9a-fA-F]{8})$/.exec(line);
      if (m) {
        entries.push({ filename: m[1].trim(), expected: m[2].toUpperCase() });
      }
    } else {
      const hexLen = format === 'md5' ? 32 : format === 'sha1' ? 40 : 64;
      const re = new RegExp('^([0-9a-fA-F]{' + hexLen + '})\\s+\\*?(.+)$');
      const m = re.exec(line);
      if (m) {
        entries.push({ filename: m[2].trim(), expected: m[1].toLowerCase() });
      }
    }
  }
  return entries;
}
