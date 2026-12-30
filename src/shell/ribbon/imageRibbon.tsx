import React from 'react';
import { RotateCw, RotateCcw, FlipHorizontal, FlipVertical, SunMedium, Crop, FileImage, Copy, ZoomIn, ZoomOut } from 'lucide-react';
import { t } from '../../i18n/instance';
import { RibbonButton } from './RibbonButton';
import { RibbonGroup } from './RibbonGroup';
import { commandRow } from './shared';
import type { ImageEditorHandle } from '../../image/ImageViewer';

export function ImagePictureTab({ commands }: { commands?: React.RefObject<ImageEditorHandle | null> }) {
  const run = (fn: (handle: ImageEditorHandle) => void) => {
    const handle = commands?.current;
    if (handle) fn(handle);
  };
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.picture')}>
        <RibbonButton title={t('ribbon.rotateRight')} label={t('ribbon.rotateRight')} icon={<RotateCw size={16} />} onClick={() => run((handle) => handle.rotate(1))} />
        <RibbonButton title={t('ribbon.rotateLeft')} label={t('ribbon.rotateLeft')} icon={<RotateCcw size={16} />} onClick={() => run((handle) => handle.rotate(-1))} />
        <RibbonButton title={t('ribbon.flipHorizontal')} label={t('ribbon.flipHorizontal')} icon={<FlipHorizontal size={16} />} onClick={() => run((handle) => handle.flip('h'))} />
        <RibbonButton title={t('ribbon.flipVertical')} label={t('ribbon.flipVertical')} icon={<FlipVertical size={16} />} onClick={() => run((handle) => handle.flip('v'))} />
        <RibbonButton title={t('ribbon.crop')} label={t('ribbon.crop')} icon={<Crop size={16} />} onClick={() => run((handle) => handle.crop())} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.adjust')}>
        <RibbonButton title={t('ribbon.brighter')} label={t('ribbon.brighter')} icon={<SunMedium size={16} />} onClick={() => run((handle) => handle.brightness(12))} />
        <RibbonButton title={t('ribbon.darker')} label={t('ribbon.darker')} icon={<SunMedium size={16} />} onClick={() => run((handle) => handle.brightness(-12))} />
        <RibbonButton title={t('ribbon.copyPicture')} label={t('ribbon.copyPicture')} icon={<Copy size={16} />} onClick={() => run((handle) => handle.copy())} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.save')}>
        <RibbonButton title={t('ribbon.saveAsPng')} label={t('ribbon.saveAsPng')} icon={<FileImage size={16} />} onClick={() => run((handle) => handle.saveAs('png'))} />
        <RibbonButton title={t('ribbon.saveAsWebp')} label={t('ribbon.saveAsWebp')} icon={<FileImage size={16} />} onClick={() => run((handle) => handle.saveAs('webp'))} />
      </RibbonGroup>
    </>,
  );
}

export function ImageViewTab({ zoom, onZoomChange }: { zoom: number; onZoomChange: (zoom: number) => void }) {
  return commandRow(
    <RibbonGroup label={t('ribbon.zoom')}>
      <RibbonButton title={t('status.zoomOut')} icon={<ZoomOut size={16} />} onClick={() => onZoomChange(Math.max(25, zoom - 10))} />
      <RibbonButton title={t('status.zoomIn')} icon={<ZoomIn size={16} />} onClick={() => onZoomChange(Math.min(400, zoom + 10))} />
    </RibbonGroup>,
  );
}
