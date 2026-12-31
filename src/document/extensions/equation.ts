import { Node, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    equationNode: {
      insertEquation: (tex: string) => ReturnType;
    };
  }
}

export function formatMathDisplay(tex: string): string {
  return tex
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\pi/g, 'π')
    .replace(/\\theta/g, 'θ')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\sum/g, '∑')
    .replace(/\\int/g, '∫')
    .replace(/\\infty/g, '∞')
    .replace(/\\pm/g, '±')
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\le/g, '≤')
    .replace(/\\ge/g, '≥')
    .replace(/\\neq/g, '≠')
    .replace(/\\approx/g, '≈')
    .replace(/\^2/g, '²')
    .replace(/\^3/g, '³');
}

export const EquationNode = Node.create({
  name: 'equationNode',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      tex: {
        default: 'x^2 + y^2 = r^2',
        parseHTML: (el) => el.getAttribute('data-tex') || el.textContent || '',
        renderHTML: (attrs) => ({ 'data-tex': attrs.tex || '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-equation="true"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const tex = String(node.attrs.tex || '');
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-equation': 'true',
        class: 'folio-equation-inline',
      }),
      formatMathDisplay(tex),
    ];
  },

  addCommands() {
    return {
      insertEquation:
        (tex: string) =>
        ({ chain }) =>
          chain()
            .insertContent({ type: this.name, attrs: { tex } })
            .run(),
    };
  },
});

