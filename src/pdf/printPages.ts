import * as pdfjsLib from 'pdfjs-dist';

export interface RenderedPrintPage {
  url: string;
  widthPt: number;
  heightPt: number;
}

/** Renders every page of a PDF to PNG data URLs for printing. */
export async function renderPdfForPrint(bytes: Uint8Array, scale = 2): Promise<RenderedPrintPage[]> {
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
  const pages: RenderedPrintPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport } as any).promise;
    pages.push({ url: canvas.toDataURL('image/png'), widthPt: base.width, heightPt: base.height });
  }
  return pages;
}

/**
 * Prints rendered PDF pages through the webview/system print dialog.
 * Each page gets its own @page size so mixed orientations print correctly.
 */
export function printRenderedPages(pages: RenderedPrintPage[], onDone: () => void): void {
  const root = document.createElement('div');
  root.className = 'folio-print-root folio-print-pdf-job';
  const style = document.createElement('style');
  const rules: string[] = [];
  pages.forEach((page, index) => {
    const w = (page.widthPt / 72).toFixed(3);
    const h = (page.heightPt / 72).toFixed(3);
    rules.push('@page folioPage' + index + ' { size: ' + w + 'in ' + h + 'in; margin: 0; }');
    const img = document.createElement('img');
    img.src = page.url;
    img.alt = '';
    img.className = 'folio-print-pdf-page';
    img.style.width = w + 'in';
    img.style.height = h + 'in';
    img.style.display = 'block';
    img.style.setProperty('page', 'folioPage' + index);
    img.style.breakAfter = index === pages.length - 1 ? 'auto' : 'page';
    img.style.pageBreakAfter = index === pages.length - 1 ? 'auto' : 'always';
    root.appendChild(img);
  });
  style.textContent = rules.join('\n');
  document.head.appendChild(style);
  document.body.appendChild(root);

  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    delete document.body.dataset.folioPrint;
    root.remove();
    style.remove();
    window.removeEventListener('afterprint', cleanup);
    onDone();
  };

  const start = async () => {
    const images = Array.from(root.querySelectorAll('img'));
    await Promise.all(images.map((img) => (img.complete ? Promise.resolve() : new Promise((res) => { img.onload = res; img.onerror = res; }))));
    document.body.dataset.folioPrint = 'extra';
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Some webviews never fire afterprint; clean up lazily.
    setTimeout(cleanup, 60_000);
  };
  void start();
}
