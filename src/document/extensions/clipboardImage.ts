import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { t } from '../../i18n/instance';
import { clipboardRasterFile, clipboardRasterFromFile } from '../../media/clipboardRaster';

export async function insertClipboardRaster(editor: Editor, file: File): Promise<boolean> {
  const image = await clipboardRasterFromFile(file);
  if (!image || editor.isDestroyed) return false;
  return editor.chain().focus().setImage({ src: image.src, alt: t('ribbon.pastedPicture') }).run();
}

/** Takes a raster clipboard file and stores it as a data URL on the image node. */
export function handleClipboardImagePaste(editor: Editor, event: ClipboardEvent): boolean {
  const pick = clipboardRasterFile(event.clipboardData);
  if (!pick.ok) {
    if (pick.reason === 'rejected') event.preventDefault();
    return pick.reason === 'rejected';
  }
  event.preventDefault();
  void insertClipboardRaster(editor, pick.file);
  return true;
}

export const ClipboardImage = Extension.create({
  name: 'clipboardImage',

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('clipboardImage'),
        props: {
          handlePaste(_view, event) {
            return handleClipboardImagePaste(editor, event);
          },
        },
      }),
    ];
  },
});
