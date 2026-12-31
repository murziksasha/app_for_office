import React, { useRef } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import type { FortuneSheetData } from './adapters';
import {
  extractChartSeries,
  renderChartSvgMarkup,
  type SheetChartKind,
  type SheetChartModel,
} from './charts';

interface SheetChartOverlayProps {
  sheet: FortuneSheetData | undefined;
  charts: SheetChartModel[];
  onChangeChart: (updated: SheetChartModel) => void;
  onDeleteChart: (id: string) => void;
}

export const SheetChartOverlay: React.FC<SheetChartOverlayProps> = ({
  sheet,
  charts,
  onChangeChart,
  onDeleteChart,
}) => {
  const dragState = useRef<{
    id: string;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  if (!charts.length) return null;

  const onPointerMove = (e: React.PointerEvent) => {
    const st = dragState.current;
    if (!st) return;
    const chart = charts.find((c) => c.id === st.id);
    if (!chart) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (st.mode === 'move') {
      onChangeChart({ ...chart, x: Math.max(20, st.origX + dx), y: Math.max(20, st.origY + dy) });
    } else {
      onChangeChart({
        ...chart,
        width: Math.max(220, st.origW + dx),
        height: Math.max(150, st.origH + dy),
      });
    }
  };

  const onPointerUp = () => {
    dragState.current = null;
  };

  const copyChart = async (chart: SheetChartModel, svg: string) => {
    const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    try {
      const html = `<img src="${dataUrl}" alt="${chart.title.replace(/"/g, '&quot;')}" width="${chart.width}" height="${chart.height}" />`;
      if (navigator.clipboard && 'write' in navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([chart.title], { type: 'text/plain' }),
          }),
        ]);
        return;
      }
      await navigator.clipboard?.writeText?.(dataUrl);
    } catch {
      // Clipboard may be restricted in headless mode
    }
  };

  return (
    <div
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 40 }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      data-testid="sheet-charts-layer"
    >
      {charts.map((chart) => {
        const extracted = extractChartSeries(sheet, chart.rangeRef);
        const svg = renderChartSvgMarkup(chart, extracted, chart.width, chart.height);
        const svgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
        return (
          <div
            key={chart.id}
            data-testid={`sheet-chart-${chart.id}`}
            style={{
              position: 'absolute',
              left: chart.x,
              top: chart.y,
              width: chart.width,
              height: chart.height + 26,
              pointerEvents: 'auto',
              backgroundColor: 'var(--folio-panel, #ffffff)',
              border: '1px solid var(--folio-border, #cbd5e1)',
              borderRadius: 6,
              boxShadow: '0 6px 20px rgba(0,0,0,0.14)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              userSelect: 'none',
            }}
          >
            <div
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                dragState.current = {
                  id: chart.id,
                  mode: 'move',
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: chart.x,
                  origY: chart.y,
                  origW: chart.width,
                  origH: chart.height,
                };
              }}
              style={{
                height: 26,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 6px',
                backgroundColor: 'var(--folio-hover, #f1f5f9)',
                borderBottom: '1px solid var(--folio-border, #e2e8f0)',
                cursor: 'move',
                fontSize: 11,
                gap: 4,
              }}
            >
              <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {chart.title} ({chart.rangeRef})
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <select
                  aria-label="Chart kind"
                  value={chart.kind}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => onChangeChart({ ...chart, kind: e.target.value as SheetChartKind })}
                  style={{ fontSize: 10, padding: '1px 3px', borderRadius: 3 }}
                >
                  <option value="column">Col</option>
                  <option value="bar">Bar</option>
                  <option value="line">Line</option>
                  <option value="pie">Pie</option>
                  <option value="scatter">XY</option>
                </select>
                <button
                  type="button"
                  title="Copy Chart"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void copyChart(chart, svg)}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 2 }}
                >
                  <Copy size={12} />
                </button>
                <button
                  type="button"
                  title="Delete Chart"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onDeleteChart(chart.id)}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 2 }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <img
              src={svgDataUrl}
              alt={chart.title}
              draggable={false}
              style={{ width: chart.width, height: chart.height, display: 'block' }}
            />
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                dragState.current = {
                  id: chart.id,
                  mode: 'resize',
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: chart.x,
                  origY: chart.y,
                  origW: chart.width,
                  origH: chart.height,
                };
              }}
              style={{
                position: 'absolute',
                right: 0,
                bottom: 0,
                width: 12,
                height: 12,
                cursor: 'nwse-resize',
                background: 'linear-gradient(135deg, transparent 50%, #94a3b8 50%)',
              }}
            />
          </div>
        );
      })}
    </div>
  );
};
