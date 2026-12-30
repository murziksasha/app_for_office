/** Raster pictures pasted or inserted locally. SVG is refused. WebP is stored as PNG. */

export const MAX_CLIPBOARD_IMAGE_BYTES = 8 * 1024 * 1024;

export interface RasterImage {
  src: string;
  width: number;
  height: number;
}

export type RasterKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp';

export interface ClipboardPick {
  ok: true;
  file: File;
}

export interface ClipboardMiss {
  ok: false;
  reason: 'none' | 'rejected';
}

type ClipboardItemLike = {
  kind?: string;
  type?: string;
  getAsFile: () => File | null;
};

type ClipboardDataLike = {
  items?: ArrayLike<ClipboardItemLike> | null;
};

export function sniffRasterKind(bytes: Uint8Array): RasterKind | null {
  if (bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'gif';
  }
  if (bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return 'webp';
  }
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
  return null;
}

export function rasterPixelSize(bytes: Uint8Array): { width: number; height: number } | null {
  const kind = sniffRasterKind(bytes);
  if (kind === 'png') return pngSize(bytes);
  if (kind === 'jpeg') return jpegSize(bytes);
  if (kind === 'gif') return gifSize(bytes);
  if (kind === 'webp') return webpSize(bytes);
  if (kind === 'bmp') return bmpSize(bytes);
  return null;
}

export function fittedPixelSize(
  width: number,
  height: number,
  maxWidth = 624,
  maxHeight = 900
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 48, height: 48 };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Percent box on a slide. `slideAspect` is width / height (16/9, 16/10, or 4/3). */
export function centeredSlideImageBox(
  pixelWidth: number,
  pixelHeight: number,
  slideAspect: number
): { x: number; y: number; width: number; height: number } {
  if (pixelWidth <= 0 || pixelHeight <= 0 || slideAspect <= 0) {
    return { x: 25, y: 25, width: 50, height: 50 };
  }
  const imageAspect = pixelWidth / pixelHeight;
  const maxW = 70;
  const maxH = 70;
  let width = maxW;
  let height = (width * slideAspect) / imageAspect;
  if (height > maxH) {
    height = maxH;
    width = (height * imageAspect) / slideAspect;
  }
  width = Math.min(maxW, Math.max(8, width));
  height = Math.min(maxH, Math.max(8, height));
  return {
    x: (100 - width) / 2,
    y: (100 - height) / 2,
    width,
    height,
  };
}

export function clipboardRasterFile(data: ClipboardDataLike | null): ClipboardPick | ClipboardMiss {
  if (!data?.items) return { ok: false, reason: 'none' };
  const items = Array.from(data.items);
  let rejected = false;
  for (const item of items) {
    const type = (item.type || '').toLowerCase();
    if (!type.startsWith('image/')) continue;
    if (item.kind && item.kind !== 'file') continue;
    if (type === 'image/svg+xml') {
      rejected = true;
      continue;
    }
    const file = item.getAsFile();
    if (!file) continue;
    if (file.size > MAX_CLIPBOARD_IMAGE_BYTES) {
      rejected = true;
      continue;
    }
    return { ok: true, file };
  }
  return { ok: false, reason: rejected ? 'rejected' : 'none' };
}

export async function clipboardRasterFromFile(file: File): Promise<RasterImage | null> {
  if (file.size > MAX_CLIPBOARD_IMAGE_BYTES) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CLIPBOARD_IMAGE_BYTES) return null;
  const kind = sniffRasterKind(bytes);
  if (!kind) return null;
  if (kind === 'webp') return webpToPng(bytes);
  const size = rasterPixelSize(bytes) ?? { width: 0, height: 0 };
  const mime =
    kind === 'jpeg' ? 'image/jpeg' : kind === 'gif' ? 'image/gif' : kind === 'bmp' ? 'image/bmp' : 'image/png';
  return {
    src: `data:${mime};base64,${bytesToBase64(bytes)}`,
    width: size.width,
    height: size.height,
  };
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!plausiblePixelSize(width, height)) return null;
  return { width, height };
}

function bmpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 26) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getInt32(18, true);
  const height = Math.abs(view.getInt32(22, true));
  if (!plausiblePixelSize(width, height)) return null;
  return { width, height };
}

function gifSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  if (!plausiblePixelSize(width, height)) return null;
  return { width, height };
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) {
      offset += 2;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (!plausiblePixelSize(width, height)) return null;
      return { width, height };
    }
    offset += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk === 'VP8X' && bytes.length >= 30) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    if (!plausiblePixelSize(width, height)) return null;
    return { width, height };
  }
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    if (!plausiblePixelSize(width, height)) return null;
    return { width, height };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    if (!plausiblePixelSize(width, height)) return null;
    return { width, height };
  }
  return null;
}

function plausiblePixelSize(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= 20000 && height <= 20000;
}

async function webpToPng(bytes: Uint8Array): Promise<RasterImage | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/webp' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close?.();
      return null;
    }
    context.drawImage(bitmap, 0, 0);
    const width = bitmap.width;
    const height = bitmap.height;
    bitmap.close?.();
    const src = canvas.toDataURL('image/png');
    if (!src.startsWith('data:image/png;base64,')) return null;
    const comma = src.indexOf(',');
    const encoded = src.slice(comma + 1);
    if (Math.floor((encoded.length * 3) / 4) > MAX_CLIPBOARD_IMAGE_BYTES) return null;
    return { src, width, height };
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
