import { imageMime, blobFromBytes } from './bytes';

export interface PixelCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageEdit {
  quarterTurns?: number;
  flipH?: boolean;
  flipV?: boolean;
  brightness?: number;
  crop?: PixelCrop;
}

export interface EditedImage {
  bytes: Uint8Array;
  flattened: boolean;
}

function clampByte(value: number): number {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value;
}

function loadImage(bytes: Uint8Array, mime: string): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blobFromBytes(bytes, mime));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('unreadable'));
    };
    img.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, mime: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('encode'));
      else resolve(blob);
    }, mime, mime === 'image/jpeg' || mime === 'image/webp' ? 0.92 : undefined);
  });
}

/**
 * Pixel edits and format changes go through a canvas.
 * GIF and SVG become one still picture. An unchanged file keeps its original bytes.
 */
export async function editImageBytes(
  bytes: Uint8Array,
  sourceFormat: string,
  target: 'png' | 'jpg' | 'webp',
  edit: ImageEdit = {}
): Promise<EditedImage> {
  const turns = ((edit.quarterTurns || 0) % 4 + 4) % 4;
  const crop = edit.crop;
  const brightness = edit.brightness || 0;
  const identity = turns === 0 && !edit.flipH && !edit.flipV && !brightness && !crop;
  const sameFormat = sourceFormat === target || (sourceFormat === 'jpeg' && target === 'jpg');
  if (identity && sameFormat) {
    return { bytes: new Uint8Array(bytes), flattened: false };
  }

  const img = await loadImage(bytes, imageMime(sourceFormat));
  const sourceWidth = img.naturalWidth || img.width;
  const sourceHeight = img.naturalHeight || img.height;
  if (!sourceWidth || !sourceHeight) throw new Error('unreadable');

  let sx = 0;
  let sy = 0;
  let sw = sourceWidth;
  let sh = sourceHeight;
  if (crop && crop.width >= 1 && crop.height >= 1) {
    sx = Math.max(0, Math.min(sourceWidth - 1, Math.round(crop.x)));
    sy = Math.max(0, Math.min(sourceHeight - 1, Math.round(crop.y)));
    sw = Math.max(1, Math.min(sourceWidth - sx, Math.round(crop.width)));
    sh = Math.max(1, Math.min(sourceHeight - sy, Math.round(crop.height)));
  }

  const swapped = turns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = swapped ? sh : sw;
  canvas.height = swapped ? sw : sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('encode');
  ctx.save();
  if (turns === 1) {
    ctx.translate(canvas.width, 0);
    ctx.rotate(Math.PI / 2);
  } else if (turns === 2) {
    ctx.translate(canvas.width, canvas.height);
    ctx.rotate(Math.PI);
  } else if (turns === 3) {
    ctx.translate(0, canvas.height);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.translate(edit.flipH ? sw : 0, edit.flipV ? sh : 0);
  ctx.scale(edit.flipH ? -1 : 1, edit.flipV ? -1 : 1);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  ctx.restore();

  if (brightness) {
    const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const delta = Math.round((brightness / 100) * 255);
    const pixels = frame.data;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = clampByte(pixels[i] + delta);
      pixels[i + 1] = clampByte(pixels[i + 1] + delta);
      pixels[i + 2] = clampByte(pixels[i + 2] + delta);
    }
    ctx.putImageData(frame, 0, 0);
  }

  const blob = await canvasBlob(canvas, imageMime(target));
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    flattened: sourceFormat === 'gif' || sourceFormat === 'svg',
  };
}
