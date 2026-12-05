import React, { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/instance';
import type { PdfFormFieldInfo } from './pdfTools';

const backdropStyle: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.4)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1300,
};

const cardStyle: React.CSSProperties = {
  backgroundColor: 'var(--folio-panel, #ffffff)',
  color: 'var(--folio-ink, #1e293b)',
  border: '1px solid var(--folio-border, #cbd5e1)',
  borderRadius: 8,
  boxShadow: '0 16px 40px rgba(0,0,0,0.2)',
  padding: 16,
  width: 460,
  maxWidth: '94vw',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const btnPrimary: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: 'none',
  backgroundColor: 'var(--folio-accent, #0f6cbd)',
  color: '#fff',
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: 12,
};

const btnSecondary: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: '1px solid var(--folio-border, #cbd5e1)',
  backgroundColor: 'transparent',
  color: 'var(--folio-ink, #1e293b)',
  cursor: 'pointer',
  fontSize: 12,
};

export const PdfSignatureModal: React.FC<{
  open: boolean;
  onCancel: () => void;
  onApply: (pngDataUrl: string) => void;
}> = ({ open, onCancel, onApply }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [hasStroke, setHasStroke] = useState(false);

  useEffect(() => {
    if (!open) return;
    setHasStroke(false);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [open]);

  if (!open) return null;

  const posOf = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  return (
    <div style={backdropStyle} onClick={(e) => e.target === e.currentTarget && onCancel()} data-testid="pdf-signature-modal">
      <div style={cardStyle}>
        <strong style={{ fontSize: 15 }}>{t('pdf.signatureTitle')}</strong>
        <canvas
          ref={canvasRef}
          width={420}
          height={150}
          style={{
            border: '1px dashed var(--folio-border, #94a3b8)',
            borderRadius: 4,
            backgroundColor: '#ffffff',
            cursor: 'crosshair',
            touchAction: 'none',
          }}
          onPointerDown={(e) => {
            const ctx = e.currentTarget.getContext('2d');
            if (!ctx) return;
            drawingRef.current = true;
            const { x, y } = posOf(e);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#0f172a';
          }}
          onPointerMove={(e) => {
            if (!drawingRef.current) return;
            const ctx = e.currentTarget.getContext('2d');
            if (!ctx) return;
            const { x, y } = posOf(e);
            ctx.lineTo(x, y);
            ctx.stroke();
            setHasStroke(true);
          }}
          onPointerUp={() => {
            drawingRef.current = false;
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <button
            type="button"
            style={btnSecondary}
            onClick={() => {
              const c = canvasRef.current;
              c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
              setHasStroke(false);
            }}
          >
            {t('pdf.signatureClear')}
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={btnSecondary} onClick={onCancel}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              style={btnPrimary}
              disabled={!hasStroke}
              onClick={() => {
                const c = canvasRef.current;
                if (c) onApply(c.toDataURL('image/png'));
              }}
            >
              {t('pdf.signatureApply')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PdfFormsModal: React.FC<{
  open: boolean;
  fields: PdfFormFieldInfo[];
  onClose: () => void;
  onSaveValues: (values: Record<string, string | boolean>) => void;
}> = ({ open, fields, onClose, onSaveValues }) => {
  const [values, setValues] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.value]))
  );

  useEffect(() => {
    const initial: Record<string, string | boolean> = {};
    for (const f of fields) initial[f.name] = f.value;
    setValues(initial);
  }, [fields, open]);

  if (!open) return null;

  return (
    <div style={backdropStyle} onClick={(e) => e.target === e.currentTarget && onClose()} data-testid="pdf-forms-modal">
      <div style={cardStyle}>
        <strong style={{ fontSize: 15 }}>{t('pdf.formsTitle')}</strong>
        <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {fields.length === 0 && <div style={{ fontSize: 12, opacity: 0.7 }}>{t('pdf.formsNone')}</div>}
          {fields.map((f) => (
            <label key={f.name} style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12 }}>
              <span style={{ fontWeight: 600 }}>{f.name}</span>
              {f.kind === 'checkbox' ? (
                <input
                  type="checkbox"
                  checked={Boolean(values[f.name] ?? f.value)}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.checked }))}
                />
              ) : f.kind === 'dropdown' ? (
                <select
                  value={String(values[f.name] ?? f.value ?? '')}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  style={{ padding: 5, borderRadius: 4, border: '1px solid var(--folio-border)' }}
                >
                  {(f.options || []).map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={String(values[f.name] ?? f.value ?? '')}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  style={{ padding: 5, borderRadius: 4, border: '1px solid var(--folio-border)' }}
                />
              )}
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={btnSecondary} onClick={onClose}>
            {t('common.close')}
          </button>
          {fields.length > 0 && (
            <button type="button" style={btnPrimary} onClick={() => onSaveValues(values)}>
              {t('pdf.apply')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const PdfOcrModal: React.FC<{
  open: boolean;
  text: string;
  error?: string | null;
  running: boolean;
  onClose: () => void;
  onCreateDocument?: (text: string) => void;
}> = ({ open, text, error, running, onClose, onCreateDocument }) => {
  if (!open) return null;

  return (
    <div style={backdropStyle} onClick={(e) => e.target === e.currentTarget && onClose()} data-testid="pdf-ocr-modal">
      <div style={cardStyle}>
        <strong style={{ fontSize: 15 }}>{t('pdf.ocrTitle')}</strong>
        {running ? (
          <div style={{ fontSize: 13, padding: '16px 0' }}>{t('pdf.ocrRunning')}</div>
        ) : error ? (
          <div style={{ fontSize: 13, color: '#b45309', padding: '8px 0' }}>{error}</div>
        ) : (
          <textarea
            readOnly
            rows={8}
            value={text}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: 8,
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              fontSize: 12,
            }}
          />
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={btnSecondary} onClick={onClose}>
            {t('common.close')}
          </button>
          {!running && !error && text && (
            <>
              <button
                type="button"
                style={btnSecondary}
                onClick={() => void navigator.clipboard?.writeText?.(text)}
              >
                {t('pdf.ocrCopy')}
              </button>
              {onCreateDocument && (
                <button
                  type="button"
                  style={btnPrimary}
                  onClick={() => {
                    onCreateDocument(text);
                    onClose();
                  }}
                >
                  {t('pdf.ocrToDoc')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
