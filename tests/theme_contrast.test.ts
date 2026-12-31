import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { THEME_TOKENS } from '../src/shell/theme';
import { themeStyleVars } from '../src/drive/settings';

function luminance(hex: string): number {
  const raw = hex.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  const channels = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function cssTokens(selector: string): Record<string, string> {
  const css = readFileSync(resolve(__dirname, '../src/styles/theme.css'), 'utf8');
  const start = css.indexOf(selector);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const block = css.slice(open + 1, close);
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/(--folio-[\w-]+):\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
  return tokens;
}

describe('Theme token contrast', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`${theme} text tokens meet WCAG AA on panels and background`, () => {
      const t = THEME_TOKENS[theme];
      for (const surface of ['--folio-panel', '--folio-bg', '--folio-ribbon-bg', '--folio-bg-subtle']) {
        expect(contrastRatio(t['--folio-ink'], t[surface]), `ink on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t['--folio-ink-muted'], t[surface]), `muted on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t['--folio-ink-faint'], t[surface]), `faint on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const kind of ['doc', 'sheet', 'slides', 'pdf']) {
        expect(
          contrastRatio(t[`--folio-badge-${kind}-color`], t[`--folio-badge-${kind}-bg`]),
          `${kind} badge`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t['--folio-amber'], t['--folio-amber-light'])).toBeGreaterThanOrEqual(4.5);
    });

    it(`${theme} inline tokens match theme.css`, () => {
      const css = cssTokens(theme === 'light' ? "[data-theme='light']" : "[data-theme='dark']");
      for (const [name, value] of Object.entries(THEME_TOKENS[theme])) {
        expect(css[name], name).toBe(value);
      }
    });
  }

  it('File drive themes keep readable text', () => {
    const fallback = THEME_TOKENS.light;
    for (const theme of ['classic-blue', 'dark-commander', 'high-contrast'] as const) {
      const vars = themeStyleVars({ theme } as never) as Record<string, string>;
      const ink = vars['--folio-ink'];
      const muted = vars['--folio-ink-muted'];
      for (const surface of ['--folio-bg', '--folio-panel', '--folio-ribbon-bg']) {
        expect(contrastRatio(ink, vars[surface]), `${theme} ink on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(muted, vars[surface]), `${theme} muted on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(vars['--folio-accent-contrast'], vars['--folio-accent']), `${theme} accent`).toBeGreaterThanOrEqual(4.5);
      const badgeBg = vars['--folio-badge-doc-bg'] ?? fallback['--folio-badge-doc-bg'];
      const badgeColor = vars['--folio-badge-doc-color'] ?? fallback['--folio-badge-doc-color'];
      expect(contrastRatio(badgeColor, badgeBg), `${theme} badge`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
