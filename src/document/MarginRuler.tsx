import React, { useRef } from 'react';
import type { PageSetup } from './pageSetup';

type MarginKey = 'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft';

interface MarginRulerProps {
  axis: 'horizontal' | 'vertical';
  length: number;
  pageMm: number;
  startMm: number;
  endMm: number;
  startLabel: string;
  endLabel: string;
  startText: string;
  endText: string;
  firstLineIndentPx?: number;
  tabStopsMm?: number[];
  onChangeFirstLineIndent?: (px: number) => void;
  onToggleTabStopMm?: (mm: number) => void;
  onPreview: (partial: Partial<PageSetup>) => void;
  onCommit: (partial: Partial<PageSetup>) => void;
}

export const MarginRuler: React.FC<MarginRulerProps> = ({
  axis,
  length,
  pageMm,
  startMm,
  endMm,
  startLabel,
  endLabel,
  startText,
  endText,
  firstLineIndentPx,
  tabStopsMm,
  onChangeFirstLineIndent,
  onToggleTabStopMm,
  onPreview,
  onCommit,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const startKey: MarginKey = axis === 'horizontal' ? 'marginLeft' : 'marginTop';
  const endKey: MarginKey = axis === 'horizontal' ? 'marginRight' : 'marginBottom';
  const startPct = pageMm > 0 ? (startMm / pageMm) * 100 : 0;
  const endPct = pageMm > 0 ? (endMm / pageMm) * 100 : 0;

  const mmFromPointer = (client: number, edge: 'start' | 'end') => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || pageMm <= 0) return 0;
    const span = axis === 'horizontal' ? rect.width : rect.height;
    const origin = axis === 'horizontal' ? rect.left : rect.top;
    const ratio = span > 0 ? (client - origin) / span : 0;
    const clamped = Math.min(1, Math.max(0, ratio));
    return edge === 'start' ? clamped * pageMm : (1 - clamped) * pageMm;
  };

  const beginDrag = (edge: 'start' | 'end') => (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const thumb = event.currentTarget;
    thumb.setPointerCapture(event.pointerId);
    const key = edge === 'start' ? startKey : endKey;
    const move = (ev: PointerEvent) => {
      const point = axis === 'horizontal' ? ev.clientX : ev.clientY;
      onPreview({ [key]: mmFromPointer(point, edge) });
    };
    const up = (ev: PointerEvent) => {
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', up);
      const point = axis === 'horizontal' ? ev.clientX : ev.clientY;
      onCommit({ [key]: mmFromPointer(point, edge) });
    };
    thumb.addEventListener('pointermove', move);
    thumb.addEventListener('pointerup', up);
  };

  const nudge = (edge: 'start' | 'end', current: number) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const dir =
      event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    const delta = edge === 'start' ? dir * step : -dir * step;
    const key = edge === 'start' ? startKey : endKey;
    onCommit({ [key]: current + delta });
  };

  const thumb = (edge: 'start' | 'end', pct: number, label: string, text: string, current: number) => (
    <button
      type="button"
      role="slider"
      aria-label={label}
      aria-orientation={axis}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, Math.round(pageMm))}
      aria-valuenow={Math.round(current)}
      aria-valuetext={text}
      title={text}
      className="folio-margin-thumb no-print"
      onPointerDown={beginDrag(edge)}
      onKeyDown={nudge(edge, current)}
      style={{
        position: 'absolute',
        width: 14,
        height: 14,
        padding: 0,
        borderRadius: 2,
        background: 'var(--folio-teal)',
        border: '2px solid #ffffff',
        boxShadow: '0 0 0 1px var(--folio-teal)',
        cursor: axis === 'horizontal' ? 'ew-resize' : 'ns-resize',
        touchAction: 'none',
        zIndex: 2,
        ...(axis === 'horizontal'
          ? { left: `calc(${pct}% - 7px)`, top: 4 }
          : { top: `calc(${pct}% - 7px)`, left: 4 }),
      }}
    />
  );

  return (
    <div
      ref={trackRef}
      className="folio-margin-ruler no-print"
      style={{
        position: 'relative',
        flex: '0 0 auto',
        width: axis === 'horizontal' ? length : 22,
        height: axis === 'horizontal' ? 22 : length,
        background: '#ffffff',
        border: '1px solid var(--folio-border)',
        borderRadius: 2,
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          position: 'absolute',
          background: 'rgba(15, 118, 110, 0.14)',
          ...(axis === 'horizontal'
            ? { left: 0, top: 0, bottom: 0, width: `${startPct}%` }
            : { top: 0, left: 0, right: 0, height: `${startPct}%` }),
        }}
      />
      <div
        style={{
          position: 'absolute',
          background: 'rgba(15, 118, 110, 0.14)',
          ...(axis === 'horizontal'
            ? { right: 0, top: 0, bottom: 0, width: `${endPct}%` }
            : { bottom: 0, left: 0, right: 0, height: `${endPct}%` }),
        }}
      />
      {thumb('start', startPct, startLabel, startText, startMm)}
      {thumb('end', 100 - endPct, endLabel, endText, endMm)}
      {axis === 'horizontal' && typeof firstLineIndentPx === 'number' && onChangeFirstLineIndent && (
        <button
          type="button"
          title="First Line Indent"
          aria-label="First Line Indent"
          data-testid="ruler-first-line-indent"
          onPointerDown={(event) => {
            event.preventDefault();
            const el = event.currentTarget;
            el.setPointerCapture(event.pointerId);
            const startX = event.clientX;
            const initial = firstLineIndentPx;
            const move = (ev: PointerEvent) => {
              const delta = ev.clientX - startX;
              onChangeFirstLineIndent(Math.max(0, Math.min(120, Math.round(initial + delta))));
            };
            const up = () => {
              el.removeEventListener('pointermove', move);
              el.removeEventListener('pointerup', up);
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
          }}
          style={{
            position: 'absolute',
            left: `calc(${startPct}% + ${firstLineIndentPx * (length / Math.max(1, pageMm * 3.7795))}px - 4px)`,
            top: 0,
            width: 8,
            height: 8,
            padding: 0,
            border: 'none',
            background: '#0f6cbd',
            clipPath: 'polygon(0 0, 100% 0, 50% 100%)',
            cursor: 'ew-resize',
            zIndex: 3,
          }}
        />
      )}
      {axis === 'horizontal' &&
        Array.isArray(tabStopsMm) &&
        tabStopsMm.map((mm) => {
          const pct = pageMm > 0 ? Math.min(98, Math.max(2, (mm / pageMm) * 100)) : 0;
          return (
            <button
              key={mm}
              type="button"
              title={`Tab stop ${mm}mm (click to remove)`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleTabStopMm?.(mm);
              }}
              style={{
                position: 'absolute',
                left: `calc(${pct}% - 3px)`,
                bottom: 1,
                width: 6,
                height: 6,
                padding: 0,
                border: 'none',
                borderLeft: '2px solid #475569',
                borderBottom: '2px solid #475569',
                background: 'transparent',
                cursor: 'pointer',
                zIndex: 3,
              }}
            />
          );
        })}
      {axis === 'horizontal' && onToggleTabStopMm && (
        <div
          data-testid="ruler-tab-track"
          onDoubleClick={(e) => {
            const rect = trackRef.current?.getBoundingClientRect();
            if (!rect || pageMm <= 0) return;
            const mm = Math.round(((e.clientX - rect.left) / rect.width) * pageMm);
            if (mm > startMm && mm < pageMm - endMm) onToggleTabStopMm(mm);
          }}
          style={{ position: 'absolute', inset: 0, zIndex: 1 }}
        />
      )}
    </div>
  );
};
