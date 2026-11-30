import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { EditorState, SupportedFormat } from '../types';
import { t } from '../i18n/instance';
import { clipboardRasterFile, sniffRasterKind, MAX_CLIPBOARD_IMAGE_BYTES } from '../media/clipboardRaster';
import { blobFromBytes, imageMime, replaceExtension, svgDisplayBytes } from './bytes';
import { editImageBytes, type PixelCrop } from './raster';

export interface ImageEditorHandle {
  rotate(direction: 1 | -1): void;
  flip(axis: 'h' | 'v'): void;
  brightness(delta: number): void;
  crop(): void;
  copy(): void;
  saveAs(format: 'png' | 'webp'): void;
}

interface ImageViewerProps {
  imageData: Uint8Array;
  format: SupportedFormat;
  fileName: string;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onCommit: (partial: Partial<EditorState>) => void;
  onSave: () => void;
  onPasteImage: (bytes: Uint8Array, format: SupportedFormat) => void;
}

function rasterFormat(kind: string): SupportedFormat {
  if (kind === 'jpeg') return 'jpg';
  if (kind === 'gif' || kind === 'webp' || kind === 'bmp' || kind === 'png') return kind;
  return 'png';
}

export const ImageViewer = forwardRef<ImageEditorHandle, ImageViewerProps>(function ImageViewer(
  { imageData, format, fileName, zoom, onZoomChange, onCommit, onSave, onPasteImage },
  ref
) {
  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const cropRef = useRef<PixelCrop | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [url, setUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [crop, setCrop] = useState<PixelCrop | null>(null);
  const bytesRef = useRef(imageData);
  const formatRef = useRef(format);
  const nameRef = useRef(fileName);
  bytesRef.current = imageData;
  formatRef.current = format;
  nameRef.current = fileName;
  cropRef.current = crop;

  useEffect(() => {
    if (!imageData || imageData.length === 0) {
      setUrl('');
      return;
    }
    const shown = format === 'svg' ? svgDisplayBytes(imageData) : imageData;
    const next = URL.createObjectURL(blobFromBytes(shown, imageMime(format)));
    setUrl(next);
    setCrop(null);
    return () => URL.revokeObjectURL(next);
  }, [imageData, format]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const step = event.deltaY < 0 ? 10 : -10;
      onZoomChange(Math.min(400, Math.max(25, zoom + step)));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [onZoomChange, zoom]);

  const pointInImage = (event: React.PointerEvent): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const box = img.getBoundingClientRect();
    const width = img.naturalWidth || box.width;
    const height = img.naturalHeight || box.height;
    if (!box.width || !box.height || !width || !height) return null;
    const x = ((event.clientX - box.left) / box.width) * width;
    const y = ((event.clientY - box.top) / box.height) * height;
    return {
      x: Math.max(0, Math.min(width, x)),
      y: Math.max(0, Math.min(height, y)),
    };
  };

  const commitEdited = (bytes: Uint8Array, nextFormat: 'png' | 'jpg' | 'webp', flattened: boolean) => {
    const changed = nextFormat !== formatRef.current;
    onCommit({
      imageData: bytes,
      format: nextFormat,
      fileName: replaceExtension(nameRef.current, nextFormat),
      ...(changed ? { filePath: undefined, fileHandle: undefined, path: undefined } : {}),
    });
    setNotice(flattened ? t('ribbon.imageFlattened') : '');
  };

  const runEdit = async (
    target: 'png' | 'jpg' | 'webp',
    edit: Parameters<typeof editImageBytes>[3]
  ) => {
    try {
      const result = await editImageBytes(bytesRef.current, formatRef.current, target, edit);
      commitEdited(result.bytes, target, result.flattened);
    } catch {
      setNotice(t('ribbon.imageUnreadable'));
    }
  };

  useImperativeHandle(ref, () => ({
    rotate(direction) {
      void runEdit('png', { quarterTurns: direction === 1 ? 1 : 3 });
    },
    flip(axis) {
      void runEdit('png', axis === 'h' ? { flipH: true } : { flipV: true });
    },
    brightness(delta) {
      void runEdit('png', { brightness: delta });
    },
    crop() {
      const selection = cropRef.current;
      if (!selection || selection.width < 1 || selection.height < 1) {
        setNotice(t('ribbon.cropEmpty'));
        return;
      }
      void runEdit('png', { crop: selection });
    },
    async copy() {
      try {
        const png =
          formatRef.current === 'png'
            ? bytesRef.current
            : (await editImageBytes(bytesRef.current, formatRef.current, 'png', {})).bytes;
        const blob = blobFromBytes(png, 'image/png');
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
          setNotice(t('ribbon.imageUnreadable'));
          return;
        }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setNotice('');
      } catch {
        setNotice(t('ribbon.imageUnreadable'));
      }
    },
    saveAs(target) {
      if (formatRef.current === target) {
        onSave();
        return;
      }
      void (async () => {
        try {
          const result = await editImageBytes(bytesRef.current, formatRef.current, target, {});
          commitEdited(result.bytes, target, result.flattened);
          onSave();
        } catch {
          setNotice(t('ribbon.imageUnreadable'));
        }
      })();
    },
  }));

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const picked = clipboardRasterFile(event.clipboardData);
      if (!picked.ok) {
        if (picked.reason === 'rejected') setNotice(t('ribbon.pastePictureRejected'));
        return;
      }
      event.preventDefault();
      void picked.file.arrayBuffer().then((buffer) => {
        const raw = new Uint8Array(buffer);
        if (raw.byteLength === 0 || raw.byteLength > MAX_CLIPBOARD_IMAGE_BYTES) {
          setNotice(t('ribbon.pastePictureRejected'));
          return;
        }
        const kind = sniffRasterKind(raw);
        if (!kind) {
          setNotice(t('ribbon.pastePictureRejected'));
          return;
        }
        onPasteImage(raw, rasterFormat(kind));
      });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onPasteImage]);

  const cropStyle = (): React.CSSProperties | null => {
    const img = imgRef.current;
    if (!crop || !img) return null;
    const width = img.naturalWidth || img.getBoundingClientRect().width;
    const height = img.naturalHeight || img.getBoundingClientRect().height;
    if (!width || !height) return null;
    return {
      left: `${(crop.x / width) * 100}%`,
      top: `${(crop.y / height) * 100}%`,
      width: `${(crop.width / width) * 100}%`,
      height: `${(crop.height / height) * 100}%`,
    };
  };

  return (
    <div
      ref={frameRef}
      data-testid="image-viewer"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--folio-bg)',
      }}
    >
      {notice && (
        <div data-testid="image-notice" style={{ padding: '8px 16px', color: 'var(--folio-ink)', fontSize: 13 }}>
          {notice}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'grid', placeItems: 'center', padding: 24 }}>
        {url && (
          <div
            style={{ position: 'relative', display: 'inline-block', transform: `scale(${zoom / 100})`, transformOrigin: 'center center' }}
            onPointerDown={(event) => {
              const start = pointInImage(event);
              if (!start) return;
              dragRef.current = start;
              setCrop({ x: start.x, y: start.y, width: 0, height: 0 });
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const start = dragRef.current;
              const point = pointInImage(event);
              if (!start || !point) return;
              setCrop({
                x: Math.min(start.x, point.x),
                y: Math.min(start.y, point.y),
                width: Math.abs(point.x - start.x),
                height: Math.abs(point.y - start.y),
              });
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
          >
            <img
              ref={imgRef}
              src={url}
              alt={fileName}
              draggable={false}
              data-testid="image-viewer-img"
              style={{ display: 'block', maxWidth: '80vw', maxHeight: '70vh', userSelect: 'none' }}
            />
            {crop && crop.width >= 1 && crop.height >= 1 && (
              <div
                data-testid="image-crop"
                style={{
                  position: 'absolute',
                  border: '1px solid var(--folio-teal)',
                  background: 'rgba(15, 118, 110, 0.15)',
                  pointerEvents: 'none',
                  ...cropStyle(),
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
});
