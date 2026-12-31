import { Image } from '@tiptap/extension-image';

export type ImageWrapMode = 'inline' | 'square' | 'behind' | 'inFront';

export const FolioImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => {
          const w = element.getAttribute('width') || element.style.width;
          if (!w) return null;
          const n = parseInt(w, 10);
          return Number.isFinite(n) && n > 0 ? n : null;
        },
        renderHTML: (attrs) => {
          if (!attrs.width) return {};
          return { width: String(attrs.width), style: `width: ${attrs.width}px` };
        },
      },
      height: {
        default: null,
        parseHTML: (element) => {
          const h = element.getAttribute('height') || element.style.height;
          if (!h) return null;
          const n = parseInt(h, 10);
          return Number.isFinite(n) && n > 0 ? n : null;
        },
        renderHTML: (attrs) => (attrs.height ? { height: String(attrs.height) } : {}),
      },
      wrapMode: {
        default: 'inline' as ImageWrapMode,
        parseHTML: (element) => (element.getAttribute('data-wrap-mode') as ImageWrapMode) || 'inline',
        renderHTML: (attrs) => {
          const mode = (attrs.wrapMode as ImageWrapMode) || 'inline';
          if (mode === 'inline') return { 'data-wrap-mode': 'inline' };
          const floatCss =
            mode === 'square'
              ? 'float: left; margin: 4px 12px 8px 0;'
              : mode === 'behind'
                ? 'opacity: 0.85; position: relative; z-index: 0;'
                : 'position: relative; z-index: 4; box-shadow: 0 4px 12px rgba(0,0,0,0.12);';
          return {
            'data-wrap-mode': mode,
            style: `${attrs.width ? `width: ${attrs.width}px; ` : ''}${floatCss}`,
          };
        },
      },
    };
  },
});

