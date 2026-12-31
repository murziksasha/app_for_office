import React, { useMemo, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { t } from '../i18n/instance';
import { computeDocumentDiff, extractDiffBlocks, summarizeDiff } from './diff';

export interface DiffModalProps {
  currentName: string;
  currentDoc: JSONContent;
  canCompareDisk: boolean;
  onLoadDisk: () => Promise<{ name: string; doc: JSONContent }>;
  onPickOther: () => Promise<{ name: string; doc: JSONContent } | null>;
  onClose: () => void;
}

export const DiffModal: React.FC<DiffModalProps> = ({
  currentName,
  currentDoc,
  canCompareDisk,
  onLoadDisk,
  onPickOther,
  onClose,
}) => {
  const [baseline, setBaseline] = useState<{ name: string; doc: JSONContent } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const hunks = useMemo(() => {
    if (!baseline) return [];
    return computeDocumentDiff(extractDiffBlocks(baseline.doc), extractDiffBlocks(currentDoc));
  }, [baseline, currentDoc]);

  const summary = useMemo(() => summarizeDiff(hunks), [hunks]);

  const compareDisk = async () => {
    setLoading(true);
    setError('');
    try {
      setBaseline(await onLoadDisk());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const compareOther = async () => {
    setLoading(true);
    setError('');
    try {
      const picked = await onPickOther();
      if (picked) setBaseline(picked);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('diff.title')}
      data-testid="diff-modal"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 'min(760px, calc(100vw - 32px))',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--folio-panel)',
          color: 'var(--folio-ink)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          padding: 20,
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('diff.title')}</h2>
          <div style={{ display: 'flex', gap: 8 }}>
            {canCompareDisk && (
              <button type="button" disabled={loading} onClick={() => void compareDisk()} style={btnStyle}>
                {t('diff.compareSaved')}
              </button>
            )}
            <button type="button" disabled={loading} onClick={() => void compareOther()} style={btnStyle}>
              {t('diff.pickFile')}
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--folio-danger, #c93c37)' }}>
            {error}
          </p>
        )}

        {!baseline && !loading && (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--folio-ink-muted)' }}>
            {t('diff.emptyPrompt', { name: currentName })}
          </p>
        )}

        {baseline && (
          <>
            <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', display: 'flex', gap: 12 }}>
              <span>{t('diff.comparing', { base: baseline.name, current: currentName })}</span>
              <span>+{summary.added}</span>
              <span>−{summary.removed}</span>
              <span>={summary.unchanged}</span>
            </div>
            <div
              style={{
                flex: 1,
                overflow: 'auto',
                border: '1px solid var(--folio-border)',
                borderRadius: 6,
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                background: 'var(--folio-bg)',
              }}
            >
              {hunks.length === 0 ? (
                <span style={{ fontSize: 13, color: 'var(--folio-ink-muted)' }}>{t('diff.identical')}</span>
              ) : (
                hunks.map((hunk, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 4,
                      fontSize: 13,
                      lineHeight: 1.45,
                      whiteSpace: 'pre-wrap',
                      background:
                        hunk.op === 'insert'
                          ? 'rgba(34, 197, 94, 0.14)'
                          : hunk.op === 'delete'
                            ? 'rgba(239, 68, 68, 0.14)'
                            : 'transparent',
                    }}
                  >
                    <strong style={{ marginRight: 8 }}>
                      {hunk.op === 'insert' ? '+' : hunk.op === 'delete' ? '−' : ' '}
                    </strong>
                    {hunk.text}
                  </div>
                ))
              )}
            </div>
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose} style={btnStyle}>
            {t('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

const btnStyle: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-bg)',
  color: 'var(--folio-ink)',
  fontSize: 13,
  cursor: 'pointer',
};
