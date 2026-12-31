import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { documentExtensions } from '../src/document/model';
import { handleClipboardImagePaste, insertClipboardRaster } from '../src/document/extensions/clipboardImage';
import {
  MAX_CLIPBOARD_IMAGE_BYTES,
  centeredSlideImageBox,
  clipboardRasterFile,
  clipboardRasterFromFile,
  fittedPixelSize,
  rasterPixelSize,
} from '../src/media/clipboardRaster';

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function pngBytes(): Uint8Array<ArrayBuffer> {
  const binary = atob(PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function fileItem(file: File) {
  return {
    kind: 'file',
    type: file.type,
    getAsFile: () => file,
  };
}

describe('clipboard pictures', () => {
  const editors: Editor[] = [];

  afterEach(() => {
    editors.splice(0).forEach((editor) => editor.destroy());
  });

  it('reads a PNG size and fits it on a page', () => {
    expect(rasterPixelSize(pngBytes())).toEqual({ width: 1, height: 1 });
    expect(fittedPixelSize(2000, 1000)).toEqual({ width: 624, height: 312 });
    expect(centeredSlideImageBox(1600, 900, 16 / 9)).toEqual({ x: 15, y: 15, width: 70, height: 70 });
  });

  it('reads a JPEG size from the SOF marker', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x20, 0x00, 0x30, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9,
    ]);
    expect(rasterPixelSize(jpeg)).toEqual({ width: 48, height: 32 });
  });

  it('refuses SVG and pictures over 8 MB', () => {
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'mark.svg', {
      type: 'image/svg+xml',
    });
    const huge = { size: MAX_CLIPBOARD_IMAGE_BYTES + 1, type: 'image/png' } as File;
    expect(clipboardRasterFile({ items: [fileItem(svg)] })).toEqual({ ok: false, reason: 'rejected' });
    expect(clipboardRasterFile({ items: [fileItem(huge)] })).toEqual({ ok: false, reason: 'rejected' });
    expect(clipboardRasterFile({ items: [] })).toEqual({ ok: false, reason: 'none' });
  });

  it('turns a PNG file into a data URL', async () => {
    const file = new File([pngBytes()], 'shot.png', { type: 'image/png' });
    const image = await clipboardRasterFromFile(file);
    expect(image?.src).toBe(`data:image/png;base64,${PNG_BASE64}`);
    expect(image?.width).toBe(1);
    expect(image?.height).toBe(1);
  });

  it('does not keep a WebP file when it cannot be converted', async () => {
    const webp = new Uint8Array(16);
    webp.set([0x52, 0x49, 0x46, 0x46, 8, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
    const file = new File([webp], 'shot.webp', { type: 'image/webp' });
    expect(await clipboardRasterFromFile(file)).toBeNull();
  });

  it('pastes a PNG data URL into the document', async () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: documentExtensions,
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    editors.push(editor);
    const file = new File([pngBytes()], 'shot.png', { type: 'image/png' });
    const event = {
      clipboardData: { items: [fileItem(file)] },
      preventDefault: () => undefined,
    } as unknown as ClipboardEvent;

    expect(handleClipboardImagePaste(editor, event)).toBe(true);
    expect(await insertClipboardRaster(editor, file)).toBe(true);

    const image = editor.getJSON().content?.flatMap((node) => node.content ?? []).find((node) => node.type === 'image');
    expect(image && 'attrs' in image ? image.attrs?.src : undefined).toBe(`data:image/png;base64,${PNG_BASE64}`);
  });
});
