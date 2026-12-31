/**
 * Workaround for a subsetting bug in @pdf-lib/fontkit 1.1.1.
 *
 * TrueType "short" loca tables store glyph offsets divided by two, so every
 * glyph must start at an even offset. fontkit copies each glyph verbatim and
 * does not pad odd-length glyphs, so any glyph that follows an odd-length glyph
 * is read one byte early by PDF viewers: letters turn into empty boxes. Text
 * extraction still works because the ToUnicode map is intact, which is why the
 * bug is easy to miss.
 *
 * The fix pads every odd-length glyph with a zero byte, which keeps offsets
 * even and leaves the outlines untouched. Files stay subset (small).
 */
import fontkit from '@pdf-lib/fontkit';

function padGlyphs(subset: any): void {
  const proto = Object.getPrototypeOf(subset);
  if (!proto || proto.__folioEvenGlyphs || typeof proto._addGlyph !== 'function') return;
  const original = proto._addGlyph;
  proto._addGlyph = function (gid: number) {
    const before = this.glyf.length;
    const result = original.call(this, gid);
    const glyph = this.glyf[this.glyf.length - 1];
    if (this.glyf.length === before + 1 && glyph && glyph.length % 2 === 1) {
      const padded = new glyph.constructor(glyph.length + 1);
      padded.set(glyph, 0);
      this.glyf[this.glyf.length - 1] = padded;
      this.offset += 1;
    }
    return result;
  };
  proto.__folioEvenGlyphs = true;
}

/** fontkit with the subset padding fix applied to every subset it creates. */
export const safeFontkit = {
  ...fontkit,
  create(buffer: Uint8Array, postscriptName?: string) {
    const font: any = (fontkit as any).create(buffer, postscriptName);
    if (font && typeof font.createSubset === 'function') {
      const originalCreate = font.createSubset.bind(font);
      font.createSubset = () => {
        const subset = originalCreate();
        try {
          padGlyphs(subset);
        } catch {
          // If internals change, fall back to the original subset.
        }
        return subset;
      };
    }
    return font;
  },
};
