import { describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import { detectFileType } from '../src/files/detect';
import { loadFileToEditor } from '../src/files/open';
import { saveEditorContent } from '../src/files/save';
import { applyEdit, blankTab, editorPayload, stampClean } from '../src/files/tabs';
import { saveFiltersForKind } from '../src/files/session';
import { svgDisplayBytes, tinyPngBytes } from '../src/image/bytes';
import { ImageViewer } from '../src/image/ImageViewer';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('picture files', () => {
  it('sniffs raster pictures and keeps SVG text out of the HTML parser', async () => {
    const png = tinyPngBytes();
    const pngBytes = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
    const pngHit = await detectFileType('scan.bin', pngBytes);
    expect(pngHit).toMatchObject({ kind: 'image', format: 'png' });

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(await detectFileType('photo.jpeg', jpeg.buffer)).toMatchObject({ kind: 'image', format: 'jpg' });

    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]);
    expect(await detectFileType('anim.dat', gif.buffer)).toMatchObject({ kind: 'image', format: 'gif' });

    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    expect(await detectFileType('shot.webp', webp.buffer)).toMatchObject({ kind: 'image', format: 'webp' });

    expect((await detectFileType('photo.jpg')).format).toBe('jpg');
    expect((await detectFileType('icon.svg')).format).toBe('svg');

    const svgPath = path.resolve(import.meta.dirname, '../fixtures/tiny.svg');
    const svg = fs.readFileSync(svgPath);
    const svgBytes = svg.buffer.slice(svg.byteOffset, svg.byteOffset + svg.byteLength) as ArrayBuffer;
    const opened = await loadFileToEditor(svgBytes, 'tiny.svg');
    expect(opened.kind).toBe('image');
    expect(opened.format).toBe('svg');
    expect(opened.isDirty).toBe(false);
    expect(opened.imageData?.length).toBe(svg.byteLength);

    const hostile = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><image href="https://example.test/a.png"/></svg>'
    );
    const shown = new TextDecoder().decode(svgDisplayBytes(hostile));
    expect(shown).not.toMatch(/<script/i);
    expect(shown).not.toContain('https://example.test');
    expect(shown).toContain('xmlns="http://www.w3.org/2000/svg"');

    await expect(loadFileToEditor(new TextEncoder().encode('<html></html>').buffer, 'notes.svg')).rejects.toThrow(/not a picture/);

    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(loadFileToEditor(ole.buffer, 'photo.png')).rejects.toThrow(/older binary Office|Legacy Office/);
  });

  it('saves the original PNG bytes and marks a later edit dirty', async () => {
    const png = tinyPngBytes();
    const pngBytes = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
    const state = await loadFileToEditor(pngBytes, 'dot.png');
    expect(editorPayload(state)).toBeNull();
    const saved = await saveEditorContent(state, { fileName: 'dot.png', format: 'png' });
    expect(saved.success).toBe(true);
    expect(Array.from(saved.bytes || [])).toEqual(Array.from(png));

    const edited = applyEdit(stampClean(state), { imageData: new Uint8Array([1, 2, 3, 4]) });
    expect(edited.isDirty).toBe(true);
    expect(edited.kind).toBe('image');

    const blank = blankTab('image', ['Picture1.png']);
    expect(blank.kind).toBe('image');
    expect(blank.format).toBe('png');
    expect(blank.fileName).toBe('Picture2.png');
    expect(blank.isDirty).toBe(false);
    expect(blank.documentContent).toBeUndefined();
  });

  it('offers PNG, JPEG, and WEBP, and keeps the current GIF name first', () => {
    const filters = saveFiltersForKind('image', 'gif').map((filter) => filter.format);
    expect(filters[0]).toBe('gif');
    expect(filters).toEqual(expect.arrayContaining(['png', 'jpg', 'webp', 'gif']));
    expect(filters).not.toContain('svg');
  });

  it('shows an SVG in an image element', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await act(async () => {
      root.render(
        <ImageViewer
          imageData={svg}
          format="svg"
          fileName="note.svg"
          zoom={100}
          onZoomChange={() => {}}
          onCommit={() => {}}
          onSave={() => {}}
          onPasteImage={() => {}}
        />
      );
    });
    expect(host.querySelector('[data-testid="image-viewer-img"]')).toBeTruthy();
    expect(host.querySelector('script')).toBeNull();
    expect(host.innerHTML).not.toContain('alert(1)');
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
