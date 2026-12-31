import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PresentationModel, Slide } from '../types';
import { exportPdf } from '../pdf/exportPdf';

function slideHeading(slide: Slide, index: number): string {
  const title = slide.title?.trim();
  if (title) return title;
  const firstText = slide.elements.find((el) => el.type === 'text' && el.text?.trim())?.text?.trim();
  if (firstText) return firstText.split(/\r?\n/)[0].slice(0, 80);
  return `Slide ${index + 1}`;
}

export function exportNotesMarkdown(model: PresentationModel): string {
  const lines: string[] = [];
  const docTitle = model.title?.trim() || 'Presentation';
  lines.push(`# ${docTitle}`, '');
  model.slides.forEach((slide, index) => {
    lines.push(`## ${index + 1}. ${slideHeading(slide, index)}`);
    const notes = slide.notes?.trim();
    lines.push(notes ? notes : '_No speaker notes._');
    lines.push('');
  });
  return lines.join('\n');
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i += 1) {
      if (line.length + 1 + words[i].length <= maxChars) {
        line += ` ${words[i]}`;
      } else {
        out.push(line);
        line = words[i];
      }
    }
    out.push(line);
  }
  return out;
}

export async function exportHandoutPdf(
  model: PresentationModel,
  fileName: string,
  options: { slidesPerPage: 1 | 2 | 3; includeNotes: boolean },
): Promise<Uint8Array> {
  const { bytes: slidePdfBytes } = await exportPdf({
    kind: 'presentation',
    fileName,
    format: 'pptx',
    isDirty: false,
    presentationData: model,
  });

  const srcDoc = await PDFDocument.load(slidePdfBytes);
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);
  const bold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612; // Letter portrait
  const pageHeight = 792;
  const margin = 36;
  const perPage = options.slidesPerPage;
  const slotHeight = (pageHeight - margin * 2 - (perPage - 1) * 16) / perPage;

  const total = srcDoc.getPageCount();
  for (let start = 0; start < total; start += perPage) {
    const outPage = outDoc.addPage([pageWidth, pageHeight]);
    for (let slot = 0; slot < perPage && start + slot < total; slot += 1) {
      const slideIdx = start + slot;
      const srcPage = srcDoc.getPage(slideIdx);
      const embedded = await outDoc.embedPage(srcPage);
      const { width: sw, height: sh } = srcPage.getSize();

      const slotTop = pageHeight - margin - slot * (slotHeight + 16);
      const slideMaxW = options.includeNotes ? 270 : pageWidth - margin * 2;
      const slideMaxH = slotHeight - 16;
      const scale = Math.min(slideMaxW / sw, slideMaxH / sh);
      const drawW = sw * scale;
      const drawH = sh * scale;
      const drawY = slotTop - drawH;

      outPage.drawPage(embedded, {
        x: margin,
        y: drawY,
        width: drawW,
        height: drawH,
      });
      outPage.drawRectangle({
        x: margin,
        y: drawY,
        width: drawW,
        height: drawH,
        borderColor: rgb(0.75, 0.78, 0.82),
        borderWidth: 0.75,
      });

      if (options.includeNotes) {
        const textX = margin + slideMaxW + 16;
        const slide = model.slides[slideIdx];
        const title = `${slideIdx + 1}. ${slideHeading(slide, slideIdx)}`;
        outPage.drawText(title.slice(0, 50), {
          x: textX,
          y: slotTop - 12,
          size: 10,
          font: bold,
          color: rgb(0.15, 0.17, 0.2),
        });
        const notes = slide?.notes?.trim() || '';
        const lines = notes ? wrapText(notes, 48) : [];
        let cursorY = slotTop - 28;
        for (const line of lines) {
          if (cursorY < slotTop - slotHeight + 6) break;
          outPage.drawText(line, {
            x: textX,
            y: cursorY,
            size: 9,
            font,
            color: rgb(0.28, 0.31, 0.36),
          });
          cursorY -= 12;
        }
      }
    }
  }

  return new Uint8Array(await outDoc.save());
}
