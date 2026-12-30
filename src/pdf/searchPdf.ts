import * as pdfjsLib from 'pdfjs-dist';

// pdf.js 6 calls Map.prototype.getOrInsertComputed. Node 24 and some WebViews do not have it yet.
function ensureMapUpsert(): void {
  const install = (proto: { has: (key: any) => boolean; get: (key: any) => any; set: (key: any, value: any) => any }) => {
    const target = proto as { getOrInsertComputed?: (key: unknown, callback: (key: unknown) => unknown) => unknown };
    if (typeof target.getOrInsertComputed === 'function') return;
    Object.defineProperty(target, 'getOrInsertComputed', {
      configurable: true,
      writable: true,
      value(key: unknown, callback: (key: unknown) => unknown) {
        if (this.has(key)) return this.get(key);
        const value = callback(key);
        this.set(key, value);
        return value;
      },
    });
  };
  install(Map.prototype);
  install(WeakMap.prototype);
}

/** Page numbers (1-based) whose text contains the query. Unreadable PDFs throw. */
export async function searchPdfPages(pdfBytes: Uint8Array, query: string, matchCase = false): Promise<number[]> {
  const trimmed = query.trim();
  if (!trimmed || !pdfBytes || pdfBytes.length === 0) return [];
  ensureMapUpsert();
  const doc = await pdfjsLib.getDocument({
    data: pdfBytes.slice(0),
    useSystemFonts: true,
  }).promise;
  try {
    const needle = matchCase ? trimmed : trimmed.toLowerCase();
    const pages: number[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = (content.items || [])
        .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
        .join(' ');
      const hay = matchCase ? text : text.toLowerCase();
      if (hay.includes(needle)) pages.push(pageNumber);
    }
    return pages;
  } finally {
    await doc.loadingTask.destroy();
  }
}
