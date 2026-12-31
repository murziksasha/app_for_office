import type { JSONContent } from '@tiptap/core';
import type { PresentationModel, SupportedDocumentKind } from '../types';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function nodeText(node: JSONContent | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(nodeText).join('');
}

interface DocLine {
  text: string;
  heading: number;
  table?: boolean;
  bullet?: boolean;
}

function docLines(doc: JSONContent): DocLine[] {
  const out: DocLine[] = [];
  const walk = (node: JSONContent, bullet = false) => {
    if (out.length > 40) return;
    if (node.type === 'table') {
      for (const row of node.content || []) {
        out.push({ text: (row.content || []).map(nodeText).join('   '), heading: 0, table: true });
      }
      return;
    }
    if (node.type === 'heading' || node.type === 'paragraph') {
      out.push({ text: nodeText(node), heading: node.type === 'heading' ? Number(node.attrs?.level || 1) : 0, bullet });
      return;
    }
    const isBullet = node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList';
    for (const child of node.content || []) walk(child, bullet || isBullet);
  };
  walk(doc);
  return out;
}

function svgWrap(inner: string, w: number, h: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function docThumb(content: JSONContent): string {
  const W = 160;
  const H = 210;
  let y = 22;
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#ffffff"/>`, `<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#cbd5e1"/>`];
  for (const line of docLines(content)) {
    if (y > H - 10) break;
    const text = line.text.trim();
    if (!text) {
      y += 6;
      continue;
    }
    if (line.table) {
      parts.push(`<rect x="14" y="${y - 7}" width="${W - 28}" height="11" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.5"/>`);
      parts.push(`<text x="17" y="${y + 1}" font-size="5.5" font-family="sans-serif" fill="#334155">${esc(text.slice(0, 48))}</text>`);
      y += 12;
      continue;
    }
    const size = line.heading === 1 ? 11 : line.heading ? 8 : 6;
    const weight = line.heading ? 'bold' : 'normal';
    const x = line.bullet ? 22 : 14;
    if (line.bullet) parts.push(`<circle cx="18" cy="${y - 2}" r="1.3" fill="#475569"/>`);
    const maxChars = Math.floor((W - x - 12) / (size * 0.5));
    const chunks = line.heading ? [text] : text.match(new RegExp(`.{1,${Math.max(10, maxChars)}}(\\s|$)`, 'g')) || [text];
    for (const chunk of chunks.slice(0, 3)) {
      parts.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" font-family="sans-serif" fill="${line.heading ? '#0f766e' : '#334155'}">${esc(chunk.trim().slice(0, maxChars + 6))}</text>`);
      y += size + 3;
      if (y > H - 10) break;
    }
    if (line.heading) y += 2;
  }
  return svgWrap(parts.join(''), W, H);
}

function colName(i: number): string {
  return String.fromCharCode(65 + i);
}

function sheetThumb(content: unknown): string {
  const sheets = Array.isArray(content) ? content : ((content as { sheets?: unknown[] })?.sheets ?? []);
  const first = (sheets[0] || {}) as { data?: unknown[][]; celldata?: Array<{ r: number; c: number; v: unknown }> };
  const grid: string[][] = [];
  if (Array.isArray(first.data)) {
    first.data.forEach((row, r) => {
      grid[r] = (row || []).map((c) => cellText(c));
    });
  } else if (Array.isArray(first.celldata)) {
    for (const item of first.celldata) {
      grid[item.r] = grid[item.r] || [];
      grid[item.r][item.c] = cellText(item.v);
    }
  }
  const W = 220;
  const H = 160;
  const cols = 5;
  const rows = 9;
  const left = 16;
  const top = 12;
  const cw = (W - left) / cols;
  const rh = (H - top) / rows;
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="#ffffff"/>`, `<rect x="0" y="0" width="${W}" height="${top}" fill="#f1f5f9"/>`, `<rect x="0" y="0" width="${left}" height="${H}" fill="#f1f5f9"/>`];
  for (let c = 0; c < cols; c++) {
    parts.push(`<text x="${left + c * cw + cw / 2}" y="9" font-size="6" text-anchor="middle" font-family="sans-serif" fill="#64748b">${colName(c)}</text>`);
  }
  for (let r = 0; r < rows; r++) {
    parts.push(`<text x="${left / 2}" y="${top + r * rh + rh / 2 + 2}" font-size="6" text-anchor="middle" font-family="sans-serif" fill="#64748b">${r + 1}</text>`);
    for (let c = 0; c < cols; c++) {
      const x = left + c * cw;
      const y = top + r * rh;
      const value = grid[r]?.[c] ?? '';
      const fill = r === 0 && value ? '#e0f2fe' : '#ffffff';
      parts.push(`<rect x="${x}" y="${y}" width="${cw}" height="${rh}" fill="${fill}" stroke="#e2e8f0" stroke-width="0.5"/>`);
      if (value) {
        parts.push(`<text x="${x + 2}" y="${y + rh / 2 + 2.5}" font-size="6" font-weight="${r === 0 ? 'bold' : 'normal'}" font-family="sans-serif" fill="#1e293b">${esc(value.slice(0, 9))}</text>`);
      }
    }
  }
  return svgWrap(parts.join(''), W, H);
}

function cellText(c: unknown): string {
  if (c == null) return '';
  if (typeof c !== 'object') return String(c);
  const cell = c as { m?: unknown; v?: unknown; f?: string };
  if (cell.m != null && cell.m !== '') return String(cell.m);
  if (cell.v != null && typeof cell.v !== 'object') return String(cell.v);
  if (cell.v && typeof cell.v === 'object') {
    const inner = cell.v as { m?: unknown; v?: unknown };
    if (inner.m != null) return String(inner.m);
    if (inner.v != null) return String(inner.v);
  }
  return cell.f ? String(cell.f) : '';
}

function slideThumb(content: PresentationModel, index: number, x: number, y: number, w: number, h: number): string {
  const s = content.slides?.[index];
  if (!s) return '';
  const parts = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(s.background || '#ffffff')}" stroke="#cbd5e1" stroke-width="0.5"/>`];
  for (const el of s.elements || []) {
    const ex = x + (el.x / 100) * w;
    const ey = y + (el.y / 100) * h;
    const ew = (el.width / 100) * w;
    const eh = (el.height / 100) * h;
    if (el.type === 'text') {
      const size = Math.max(3, ((el.fontSize || 18) / 18) * (w / 40));
      const lines = String(el.text || (el.paragraphs || []).map((para) => (para.runs || []).map((r) => r.text).join('')).join('\n')).split('\n');
      const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
      const tx = anchor === 'middle' ? ex + ew / 2 : anchor === 'end' ? ex + ew : ex;
      lines.slice(0, 4).forEach((line, i) => {
        parts.push(`<text x="${tx}" y="${ey + size * (i + 1)}" font-size="${size}" text-anchor="${anchor}" font-weight="${el.bold ? 'bold' : 'normal'}" font-family="sans-serif" fill="${esc(el.color || '#1e293b')}">${esc(line.slice(0, 60))}</text>`);
      });
    } else if (el.type === 'image' && el.src) {
      parts.push(`<image href="${esc(el.src)}" x="${ex}" y="${ey}" width="${ew}" height="${eh}" preserveAspectRatio="xMidYMid slice"/>`);
    } else {
      parts.push(`<rect x="${ex}" y="${ey}" width="${ew}" height="${eh}" fill="${esc(el.fill || '#e2e8f0')}"/>`);
    }
  }
  return parts.join('');
}

function presentationThumb(content: PresentationModel): string {
  const W = 240;
  const H = 150;
  const parts = [`<rect width="${W}" height="${H}" fill="#f8fafc"/>`, slideThumb(content, 0, 6, 6, 228, 100)];
  for (let i = 1; i < Math.min(4, content.slides?.length || 0); i++) {
    parts.push(slideThumb(content, i, 6 + (i - 1) * 78, 112, 72, 34));
  }
  return svgWrap(parts.join(''), W, H);
}

/** SVG data URL preview rendered from the template model (no external images needed). */
export function templateThumbnail(kind: SupportedDocumentKind, content: unknown): string {
  try {
    if (kind === 'document') return docThumb((content as JSONContent) || { type: 'doc' });
    if (kind === 'spreadsheet') return sheetThumb(content);
    if (kind === 'presentation') return presentationThumb((content as PresentationModel) || { title: '', slides: [] });
  } catch {
    // fall through to a plain page
  }
  return svgWrap('<rect width="160" height="210" fill="#ffffff" stroke="#cbd5e1"/>', 160, 210);
}
