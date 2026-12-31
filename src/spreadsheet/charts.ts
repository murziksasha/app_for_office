import type { FortuneSheetData } from './adapters';

export type SheetChartKind = 'column' | 'bar' | 'line' | 'pie' | 'scatter';

export interface SheetChartModel {
  id: string;
  kind: SheetChartKind;
  title: string;
  rangeRef: string; // e.g. "A1:C5"
  x: number; // px relative to sheet viewport
  y: number;
  width: number;
  height: number;
}

export interface ChartSeries {
  name: string;
  values: number[];
  color: string;
}

export interface ExtractedChartData {
  categories: string[];
  series: ChartSeries[];
}

const CHART_PALETTE = ['#0f6cbd', '#107c41', '#c43e1c', '#8764b8', '#0099bc', '#ca5010'];

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseChartRangeRef(
  ref: string
): { r0: number; r1: number; c0: number; c1: number } | null {
  const clean = ref.replace(/\$/g, '').split('!').pop()?.trim() || '';
  const m = clean.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
  if (!m) return null;
  const r0 = Math.max(0, Number(m[2]) - 1);
  const r1 = Math.max(0, Number(m[4]) - 1);
  const c0 = Math.max(0, colIndex(m[1]));
  const c1 = Math.max(0, colIndex(m[3]));
  return {
    r0: Math.min(r0, r1),
    r1: Math.max(r0, r1),
    c0: Math.min(c0, c1),
    c1: Math.max(c0, c1),
  };
}

export function extractChartSeries(sheet: FortuneSheetData | undefined, rangeRef: string): ExtractedChartData {
  const bounds = parseChartRangeRef(rangeRef);
  if (!sheet || !bounds) return { categories: [], series: [] };

  const data = sheet.data || [];
  const { r0, r1, c0, c1 } = bounds;
  const rowCount = r1 - r0 + 1;
  const colCount = c1 - c0 + 1;

  if (rowCount < 1 || colCount < 1) return { categories: [], series: [] };

  const numAt = (r: number, c: number): number => {
    const cell = data[r]?.[c];
    if (!cell) return 0;
    if (typeof cell.v === 'number' && Number.isFinite(cell.v)) return cell.v;
    const str = String(cell.m ?? cell.v ?? '').replace(/,/g, '').trim();
    const n = Number(str);
    return Number.isFinite(n) ? n : 0;
  };

  const strAt = (r: number, c: number): string => {
    const cell = data[r]?.[c];
    if (!cell) return '';
    return String(cell.m ?? cell.v ?? '');
  };

  // Detect if top row is text headers
  let hasHeaderRow = false;
  if (rowCount > 1) {
    for (let c = c0; c <= c1; c++) {
      const cell = data[r0]?.[c];
      if (cell && typeof cell.v === 'string' && !/^-?\d+(\.\d+)?$/.test(cell.v.trim())) {
        hasHeaderRow = true;
        break;
      }
    }
  }

  const startDataRow = hasHeaderRow ? r0 + 1 : r0;
  const hasCatCol = colCount > 1;
  const firstSeriesCol = hasCatCol ? c0 + 1 : c0;

  const categories: string[] = [];
  for (let r = startDataRow; r <= r1; r++) {
    categories.push(hasCatCol ? strAt(r, c0) || `${r - startDataRow + 1}` : `${r - startDataRow + 1}`);
  }

  const series: ChartSeries[] = [];
  for (let c = firstSeriesCol; c <= c1; c++) {
    const name = hasHeaderRow ? strAt(r0, c) || `Series ${c - firstSeriesCol + 1}` : `Series ${c - firstSeriesCol + 1}`;
    const values: number[] = [];
    for (let r = startDataRow; r <= r1; r++) {
      values.push(numAt(r, c));
    }
    series.push({
      name,
      values,
      color: CHART_PALETTE[(c - firstSeriesCol) % CHART_PALETTE.length],
    });
  }

  return { categories, series };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderChartSvgMarkup(
  chart: SheetChartModel,
  extracted: ExtractedChartData,
  width = 420,
  height = 250
): string {
  const { categories, series } = extracted;
  const padL = 44;
  const padR = 16;
  const padT = 32;
  const padB = 34;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const allVals = series.flatMap((s) => s.values);
  const maxVal = Math.max(1, ...allVals);
  const minVal = Math.min(0, ...allVals);
  const span = Math.max(1e-6, maxVal - minVal);

  let body = `<rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#ffffff" stroke="#d1d5db"/>`;
  body += `<text x="${width / 2}" y="20" text-anchor="middle" font-size="13" font-weight="600" fill="#1f2328" font-family="sans-serif">${escapeXml(chart.title || 'Chart')}</text>`;

  if (categories.length === 0 || series.length === 0) {
    body += `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-size="12" fill="#64748b" font-family="sans-serif">No numeric data in ${escapeXml(chart.rangeRef)}</text>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;
  }

  if (chart.kind === 'pie') {
    const vals = series[0].values.map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0) || 1;
    const cx = width * 0.4;
    const cy = padT + plotH / 2;
    const rad = Math.min(plotW, plotH) * 0.42;
    let angle = -Math.PI / 2;
    vals.forEach((v, idx) => {
      const slice = (v / total) * Math.PI * 2;
      const x1 = cx + rad * Math.cos(angle);
      const y1 = cy + rad * Math.sin(angle);
      const x2 = cx + rad * Math.cos(angle + slice);
      const y2 = cy + rad * Math.sin(angle + slice);
      const largeArc = slice > Math.PI ? 1 : 0;
      const color = CHART_PALETTE[idx % CHART_PALETTE.length];
      if (vals.length === 1) {
        body += `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${color}"/>`;
      } else {
        body += `<path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${rad} ${rad} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${color}" stroke="#ffffff" stroke-width="1"/>`;
      }
      angle += slice;
      const ly = padT + 14 + idx * 16;
      if (ly < height - 10) {
        body += `<rect x="${width * 0.72}" y="${ly - 9}" width="10" height="10" rx="2" fill="${color}"/>`;
        body += `<text x="${width * 0.72 + 14}" y="${ly}" font-size="10" fill="#334155" font-family="sans-serif">${escapeXml(categories[idx] || '')}</text>`;
      }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;
  }

  // Gridlines & axes for column, bar, line, scatter
  for (let g = 0; g <= 4; g++) {
    const gy = padT + (plotH * g) / 4;
    const val = Math.round((maxVal - (span * g) / 4) * 100) / 100;
    body += `<line x1="${padL}" y1="${gy}" x2="${padL + plotW}" y2="${gy}" stroke="#e5e7eb" stroke-width="1"/>`;
    if (chart.kind !== 'bar') {
      body += `<text x="${padL - 5}" y="${gy + 3}" text-anchor="end" font-size="9" fill="#64748b" font-family="sans-serif">${val}</text>`;
    }
  }

  if (chart.kind === 'bar') {
    const groupH = plotH / categories.length;
    const barH = Math.max(4, (groupH * 0.7) / series.length);
    categories.forEach((cat, rIdx) => {
      const cy = padT + rIdx * groupH + groupH * 0.15;
      body += `<text x="${padL - 4}" y="${cy + barH * 0.8}" text-anchor="end" font-size="9" fill="#334155" font-family="sans-serif">${escapeXml(cat.slice(0, 8))}</text>`;
      series.forEach((s, sIdx) => {
        const v = Math.max(0, s.values[rIdx] || 0);
        const bw = (v / Math.max(1, maxVal)) * plotW;
        body += `<rect x="${padL}" y="${cy + sIdx * barH}" width="${bw.toFixed(1)}" height="${(barH - 1).toFixed(1)}" fill="${s.color}" rx="1"/>`;
      });
    });
  } else if (chart.kind === 'column') {
    const groupW = plotW / categories.length;
    const barW = Math.max(4, (groupW * 0.7) / series.length);
    const zeroY = padT + ((maxVal - 0) / span) * plotH;
    categories.forEach((cat, cIdx) => {
      const gx = padL + cIdx * groupW + groupW * 0.15;
      body += `<text x="${padL + (cIdx + 0.5) * groupW}" y="${height - 16}" text-anchor="middle" font-size="9" fill="#334155" font-family="sans-serif">${escapeXml(cat.slice(0, 10))}</text>`;
      series.forEach((s, sIdx) => {
        const v = s.values[cIdx] || 0;
        const vy = padT + ((maxVal - v) / span) * plotH;
        const top = Math.min(vy, zeroY);
        const h = Math.max(1, Math.abs(zeroY - vy));
        body += `<rect x="${(gx + sIdx * barW).toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(2, barW - 1).toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color}" rx="1"/>`;
      });
    });
  } else {
    // line or scatter
    categories.forEach((cat, cIdx) => {
      const px = padL + ((cIdx + 0.5) / categories.length) * plotW;
      body += `<text x="${px.toFixed(1)}" y="${height - 16}" text-anchor="middle" font-size="9" fill="#334155" font-family="sans-serif">${escapeXml(cat.slice(0, 10))}</text>`;
    });
    series.forEach((s) => {
      const pts = s.values.map((v, idx) => {
        const px = padL + ((idx + 0.5) / categories.length) * plotW;
        const py = padT + ((maxVal - v) / span) * plotH;
        return { px, py };
      });
      if (chart.kind === 'line' && pts.length > 1) {
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.px.toFixed(1)} ${p.py.toFixed(1)}`).join(' ');
        body += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"/>`;
      }
      pts.forEach((p) => {
        body += `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="3.5" fill="${s.color}"/>`;
      });
    });
  }

  // Bottom compact legend
  let lx = padL;
  series.forEach((s) => {
    body += `<rect x="${lx}" y="${height - 10}" width="8" height="8" rx="1" fill="${s.color}"/>`;
    body += `<text x="${lx + 11}" y="${height - 3}" font-size="9" fill="#475569" font-family="sans-serif">${escapeXml(s.name)}</text>`;
    lx += Math.min(90, 22 + s.name.length * 6);
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`;
}

