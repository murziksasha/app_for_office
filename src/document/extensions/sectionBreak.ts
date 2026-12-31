import { Node, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    sectionBreak: {
      insertSectionBreak: (attrs?: { orientation?: 'portrait' | 'landscape'; columns?: 1 | 2 | 3 }) => ReturnType;
    };
  }
}

export const SectionBreak = Node.create({
  name: 'sectionBreak',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      orientation: {
        default: 'portrait',
        parseHTML: (el) => (el.getAttribute('data-orientation') === 'landscape' ? 'landscape' : 'portrait'),
        renderHTML: (attrs) => ({ 'data-orientation': attrs.orientation || 'portrait' }),
      },
      columns: {
        default: 1,
        parseHTML: (el) => {
          const val = parseInt(el.getAttribute('data-columns') || '1', 10);
          return val === 2 || val === 3 ? val : 1;
        },
        renderHTML: (attrs) => ({ 'data-columns': String(attrs.columns || 1) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-section-break="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-section-break': 'true',
        class: 'folio-section-break',
      }),
    ];
  },

  addCommands() {
    return {
      insertSectionBreak:
        (attrs) =>
        ({ chain }) =>
          chain()
            .insertContent([
              { type: this.name, attrs: { orientation: attrs?.orientation || 'portrait', columns: attrs?.columns || 1 } },
              { type: 'paragraph' },
            ])
            .run(),
    };
  },
});

