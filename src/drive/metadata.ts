export type ExtendedFieldId =
  | 'attributes'
  | 'dimensions'
  | 'exifDate'
  | 'exifCamera'
  | 'audioTitle'
  | 'audioArtist'
  | 'audioDuration'
  | 'fileVersion';

export type CustomColumnFieldId = 'name' | 'ext' | 'size' | 'date' | ExtendedFieldId;

export interface CustomColumnSet {
  id: string;
  name: string;
  fields: CustomColumnFieldId[];
}

export interface FileMetadata {
  dimensions?: string;
  exifDate?: string;
  exifCamera?: string;
  audioTitle?: string;
  audioArtist?: string;
  audioDuration?: string;
  fileVersion?: string;
}

export const ALL_CUSTOM_FIELDS: CustomColumnFieldId[] = [
  'name',
  'ext',
  'size',
  'date',
  'attributes',
  'dimensions',
  'exifDate',
  'exifCamera',
  'audioTitle',
  'audioArtist',
  'audioDuration',
  'fileVersion',
];

export const BUILTIN_COLUMN_SETS: CustomColumnSet[] = [
  { id: 'standard', name: 'Standard', fields: ['name', 'ext', 'size', 'date'] },
  { id: 'attributes', name: 'Attributes', fields: ['name', 'ext', 'size', 'date', 'attributes'] },
  { id: 'photos', name: 'Photos', fields: ['name', 'ext', 'size', 'dimensions', 'exifCamera', 'exifDate'] },
  { id: 'audio', name: 'Audio', fields: ['name', 'ext', 'size', 'audioTitle', 'audioArtist', 'audioDuration'] },
  { id: 'executables', name: 'Executables', fields: ['name', 'ext', 'size', 'date', 'fileVersion'] },
];

export const LAZY_METADATA_FIELDS = new Set<CustomColumnFieldId>([
  'dimensions',
  'exifDate',
  'exifCamera',
  'audioTitle',
  'audioArtist',
  'audioDuration',
  'fileVersion',
]);

export function needsLazyMetadata(fields: CustomColumnFieldId[]): boolean {
  return fields.some((f) => LAZY_METADATA_FIELDS.has(f));
}

function readU16BE(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}
function readU16LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function readU32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function decodeAscii(b: Uint8Array, start: number, len: number): string {
  const end = Math.min(b.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    if (b[i] === 0) break;
    out += String.fromCharCode(b[i]);
  }
  return out.trim();
}

export function parseImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 16) return null;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes.length >= 24) {
    return { width: readU32BE(bytes, 16), height: readU32BE(bytes, 20) };
  }
  // GIF
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes.length >= 10) {
    return { width: readU16LE(bytes, 6), height: readU16LE(bytes, 8) };
  }
  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d && bytes.length >= 26) {
    const w = readU32LE(bytes, 18) | 0;
    const h = Math.abs(readU32LE(bytes, 22) | 0);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  // WebP (RIFF....WEBP)
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 &&
    bytes.length >= 30
  ) {
    const chunk = decodeAscii(bytes, 12, 4);
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      const w = readU16LE(bytes, 26) & 0x3fff;
      const h = readU16LE(bytes, 28) & 0x3fff;
      return { width: w, height: h };
    }
  }
  // JPEG (SOF0..SOF3)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = readU16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xc3) {
        const height = readU16BE(bytes, offset + 3);
        const width = readU16BE(bytes, offset + 5);
        return { width, height };
      }
      offset += segLen;
    }
  }
  return null;
}

export function parseJpegExif(bytes: Uint8Array): { camera?: string; date?: string } {
  if (bytes.length < 24 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return {};
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;
    if (marker === 0xda || marker === 0xd9) break;
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) break;
    if (marker === 0xe1 && decodeAscii(bytes, offset + 2, 6) === 'Exif') {
      const tiffStart = offset + 8;
      if (tiffStart + 8 > bytes.length) return {};
      const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
      const r16 = (p: number) => (le ? readU16LE(bytes, p) : readU16BE(bytes, p));
      const r32 = (p: number) => (le ? readU32LE(bytes, p) : readU32BE(bytes, p));
      const ifd0 = tiffStart + r32(tiffStart + 4);
      let make = '';
      let model = '';
      let date = '';
      const readIfd = (ifdOffset: number) => {
        if (ifdOffset + 2 > bytes.length) return 0;
        const count = r16(ifdOffset);
        let exifSubIfd = 0;
        for (let i = 0; i < count; i++) {
          const e = ifdOffset + 2 + i * 12;
          if (e + 12 > bytes.length) break;
          const tag = r16(e);
          const type = r16(e + 2);
          const num = r32(e + 4);
          const valPos = type === 2 && num <= 4 ? e + 8 : tiffStart + r32(e + 8);
          if (tag === 0x010f && type === 2) make = decodeAscii(bytes, valPos, num);
          else if (tag === 0x0110 && type === 2) model = decodeAscii(bytes, valPos, num);
          else if ((tag === 0x9003 || tag === 0x0132) && type === 2 && !date) {
            date = decodeAscii(bytes, valPos, num);
          } else if (tag === 0x8769) {
            exifSubIfd = tiffStart + r32(e + 8);
          }
        }
        return exifSubIfd;
      };
      const sub = readIfd(ifd0);
      if (sub > tiffStart) readIfd(sub);
      const camera = model && make && !model.toLowerCase().startsWith(make.toLowerCase())
        ? `${make} ${model}`
        : model || make;
      return {
        camera: camera || undefined,
        date: date || undefined,
      };
    }
    offset += segLen;
  }
  return {};
}

export function parseAudioTags(bytes: Uint8Array, ext: string): { title?: string; artist?: string; duration?: string } {
  const result: { title?: string; artist?: string; duration?: string } = {};
  // ID3v2
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    let pos = 10;
    const end = Math.min(bytes.length, 10 + tagSize);
    const version = bytes[3];
    while (pos + 10 <= end) {
      const frameId = decodeAscii(bytes, pos, 4);
      if (!frameId || !/^[A-Z0-9]{4}$/.test(frameId)) break;
      const frameSize =
        version === 4
          ? ((bytes[pos + 4] & 0x7f) << 21) |
            ((bytes[pos + 5] & 0x7f) << 14) |
            ((bytes[pos + 6] & 0x7f) << 7) |
            (bytes[pos + 7] & 0x7f)
          : readU32BE(bytes, pos + 4);
      if (frameSize <= 0 || pos + 10 + frameSize > end) break;
      if (frameId === 'TIT2' || frameId === 'TPE1') {
        const encoding = bytes[pos + 10];
        const payload = bytes.subarray(pos + 11, pos + 10 + frameSize);
        let text = '';
        if (encoding === 3) {
          text = new TextDecoder('utf-8').decode(payload).replace(/\0+$/g, '').trim();
        } else if (encoding === 1 || encoding === 2) {
          text = new TextDecoder('utf-16le').decode(payload).replace(/^\uFEFF|\0+$/g, '').trim();
        } else {
          text = decodeAscii(payload, 0, payload.length);
        }
        if (frameId === 'TIT2' && text) result.title = text;
        if (frameId === 'TPE1' && text) result.artist = text;
      }
      pos += 10 + frameSize;
    }
  }
  // WAV duration (RIFF....WAVE)
  if (
    ext === 'wav' &&
    bytes.length >= 44 &&
    decodeAscii(bytes, 0, 4) === 'RIFF' &&
    decodeAscii(bytes, 8, 4) === 'WAVE'
  ) {
    const byteRate = readU32LE(bytes, 28);
    const dataSize = readU32LE(bytes, 40);
    if (byteRate > 0 && dataSize > 0) {
      const secs = Math.round(dataSize / byteRate);
      result.duration = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    }
  }
  return result;
}

/**
 * Scan a Windows PE (.exe / .dll) buffer for VS_FIXEDFILEINFO signature 0xFEEF04BD
 * and extract the 4-part file version (major.minor.build.revision).
 */
export function parsePeFileVersion(bytes: Uint8Array): string | null {
  if (bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return null; // 'MZ'
  // Signature 0xFEEF04BD in little-endian: BD 04 EF FE
  for (let i = 0; i + 16 < bytes.length; i += 2) {
    if (bytes[i] === 0xbd && bytes[i + 1] === 0x04 && bytes[i + 2] === 0xef && bytes[i + 3] === 0xfe) {
      const ms = readU32LE(bytes, i + 8);
      const ls = readU32LE(bytes, i + 12);
      const major = (ms >>> 16) & 0xffff;
      const minor = ms & 0xffff;
      const build = (ls >>> 16) & 0xffff;
      const rev = ls & 0xffff;
      return `${major}.${minor}.${build}.${rev}`;
    }
  }
  return null;
}

export function extractFileMetadata(bytes: Uint8Array, name: string): FileMetadata {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const meta: FileMetadata = {};
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) {
    const dim = parseImageDimensions(bytes);
    if (dim) meta.dimensions = `${dim.width}×${dim.height}`;
    if (ext === 'jpg' || ext === 'jpeg') {
      const exif = parseJpegExif(bytes);
      if (exif.camera) meta.exifCamera = exif.camera;
      if (exif.date) meta.exifDate = exif.date;
    }
  } else if (['mp3', 'wav', 'flac', 'ogg', 'm4a'].includes(ext)) {
    const audio = parseAudioTags(bytes, ext);
    if (audio.title) meta.audioTitle = audio.title;
    if (audio.artist) meta.audioArtist = audio.artist;
    if (audio.duration) meta.audioDuration = audio.duration;
  } else if (ext === 'exe' || ext === 'dll') {
    const ver = parsePeFileVersion(bytes);
    if (ver) meta.fileVersion = ver;
  }
  return meta;
}
