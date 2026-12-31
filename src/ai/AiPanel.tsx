import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditorFacade, FacadeKind } from '../extensions/facade';
import { prepareAction, TRANSLATE_TARGETS, type AiActionId, type PreparedAction, type TranslateTarget } from './actions';
import { AI_SETTINGS_EVENT, readAiSettings, type AiSettings } from './settings';
import { streamChat, type ChatMessage } from './transport';

interface AiPanelProps {
  facade: EditorFacade;
  kind: FacadeKind;
  onClose: () => void;
  onOpenSettings: () => void;
}

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
}

interface Preview {
  action: PreparedAction;
  text: string;
  streaming: boolean;
}

const smallButton: React.CSSProperties = {
  padding: '4px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

const primaryButton: React.CSSProperties = {
  ...smallButton,
  background: 'var(--folio-teal)',
  color: 'var(--folio-accent-contrast, #fff)',
  border: 'none',
  fontWeight: 600,
};

export function useAiSettings(): AiSettings {
  const [settings, setSettings] = useState<AiSettings>(() => readAiSettings());
  useEffect(() => {
    const sync = () => setSettings(readAiSettings());
    window.addEventListener(AI_SETTINGS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(AI_SETTINGS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return settings;
}

export const AiPanel: React.FC<AiPanelProps> = ({ facade, kind, onClose, onOpenSettings }) => {
  const { t } = useTranslation();
  const settings = useAiSettings();
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [translateTarget, setTranslateTarget] = useState<TranslateTarget>('en');
  const [applied, setApplied] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [messages, preview]);

  const errorText = (err: unknown): string => {
    const message = err instanceof Error ? err.message : String(err);
    if (message === 'empty') return t('ai.errEmpty');
    if (message === 'wrongKind') return t('ai.errWrongKind');
    if (message === 'noFormula') return t('ai.errNoFormula');
    if (message === 'cancelled') return t('ai.cancelled');
    return message;
  };

  const run = async (id: AiActionId, prompt?: string) => {
    if (busy) return;
    setError(null);
    setApplied(null);
    let action: PreparedAction;
    try {
      const history: ChatMessage[] = messages.map((m) => ({ role: m.role, content: m.content }));
      action = prepareAction(id, facade, { prompt, target: translateTarget, history, includeContext: settings.includeContext });
    } catch (err) {
      setError(errorText(err));
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    if (id === 'chat') {
      setMessages((prev) => [...prev, { role: 'user', content: prompt || '' }, { role: 'assistant', content: '' }]);
    } else {
      setPreview({ action, text: '', streaming: true });
    }
    try {
      const reply = await streamChat(settings, action.messages, {
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (id === 'chat') {
            setMessages((prev) => {
              const next = [...prev];
              next[next.length - 1] = { role: 'assistant', content: full };
              return next;
            });
          } else {
            setPreview({ action, text: full, streaming: true });
          }
        },
      });
      if (id !== 'chat') setPreview({ action, text: action.preview(reply), streaming: false });
      else if (!reply.trim()) {
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = { role: 'assistant', content: t('ai.emptyReply') };
          return next;
        });
      }
    } catch (err) {
      setError(errorText(err));
      if (id !== 'chat') setPreview(null);
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const send = () => {
    const text = input.trim();
    if (!text) return;
    setInput('');
    void run('chat', text);
  };

  const applyPreview = () => {
    if (!preview?.action.apply || preview.streaming) return;
    try {
      preview.action.apply(preview.text);
      setPreview(null);
      setApplied(t('ai.applied'));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const configured = settings.baseUrl.trim() !== '' && settings.model.trim() !== '';

  return (
    <aside
      className="no-print"
      data-testid="ai-panel"
      aria-label={t('ai.panelTitle')}
      style={{
        flex: '0 0 340px',
        position: 'relative',
        zIndex: 20,
        maxWidth: '40vw',
        display: 'flex',
        flexDirection: 'column',
        borderLeft: '1px solid var(--folio-border)',
        background: 'var(--folio-panel)',
        color: 'var(--folio-ink)',
        minHeight: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid var(--folio-border-light)' }}>
        <strong style={{ fontSize: 13 }}>{t('ai.panelTitle')}</strong>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" style={smallButton} onClick={onOpenSettings} data-testid="ai-open-settings">
            {t('ai.settings')}
          </button>
          <button type="button" style={smallButton} onClick={onClose} aria-label={t('ai.close')} data-testid="ai-close">
            ×
          </button>
        </div>
      </div>

      {!configured && (
        <div style={{ padding: 12, fontSize: 12 }} data-testid="ai-not-configured">
          {t('ai.notConfigured')}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '8px 12px', borderBottom: '1px solid var(--folio-border-light)' }}>
        {kind === 'document' && (
          <>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-summarize" onClick={() => void run('summarize')}>
              {t('ai.summarize')}
            </button>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-rewrite" onClick={() => void run('rewrite')}>
              {t('ai.rewrite')}
            </button>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-shorten" onClick={() => void run('shorten')}>
              {t('ai.shorten')}
            </button>
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-translate" onClick={() => void run('translate')}>
                {t('ai.translate')}
              </button>
              <select
                aria-label={t('ai.translateTo')}
                data-testid="ai-translate-target"
                value={translateTarget}
                onChange={(e) => setTranslateTarget(e.target.value as TranslateTarget)}
                style={{ fontSize: 12 }}
              >
                {TRANSLATE_TARGETS.map((lang) => (
                  <option key={lang.id} value={lang.id}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </span>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-continue" onClick={() => void run('continue')}>
              {t('ai.continue')}
            </button>
          </>
        )}
        {kind === 'spreadsheet' && (
          <>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-formula" onClick={() => void run('formula', input)}>
              {t('ai.formula')}
            </button>
            <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-explain" onClick={() => void run('explainFormula')}>
              {t('ai.explainFormula')}
            </button>
          </>
        )}
        {kind === 'presentation' && (
          <button type="button" style={smallButton} disabled={busy || !input.trim()} data-testid="ai-action-slides" onClick={() => void run('slidesDraft', input)}>
            {t('ai.slidesDraft')}
          </button>
        )}
        {(kind === 'spreadsheet' || kind === 'presentation') && (
          <button type="button" style={smallButton} disabled={busy} data-testid="ai-action-summarize" onClick={() => void run('summarize')}>
            {t('ai.summarize')}
          </button>
        )}
      </div>

      <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="ai-messages">
        {messages.length === 0 && !preview && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('ai.chatHint')}</p>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            data-role={m.role}
            style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '92%',
              padding: '6px 10px',
              borderRadius: 8,
              fontSize: 12,
              whiteSpace: 'pre-wrap',
              background: m.role === 'user' ? 'var(--folio-ribbon-bg)' : 'transparent',
              border: m.role === 'assistant' ? '1px solid var(--folio-border-light)' : 'none',
            }}
          >
            {m.content || (busy ? '…' : '')}
          </div>
        ))}
        {preview && (
          <div data-testid="ai-preview" style={{ border: '1px solid var(--folio-teal)', borderRadius: 6, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
              {t('ai.previewTitle', { action: t('ai.action_' + preview.action.id) })}
              {preview.action.target ? ' · ' + (preview.action.target === 'whole' ? t('ai.targetWhole') : preview.action.target === 'selection' ? t('ai.targetSelection') : preview.action.target) : ''}
            </div>
            <textarea
              data-testid="ai-preview-text"
              readOnly={!preview.action.apply || preview.streaming}
              value={preview.text}
              onChange={(e) => setPreview({ ...preview, text: e.target.value })}
              style={{ minHeight: 140, fontSize: 12, fontFamily: 'inherit', resize: 'vertical', background: 'var(--folio-panel)', color: 'var(--folio-ink)', border: '1px solid var(--folio-border)' }}
            />
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button type="button" style={smallButton} data-testid="ai-preview-discard" onClick={() => setPreview(null)}>
                {preview.action.apply ? t('ai.discard') : t('ai.close')}
              </button>
              {preview.action.apply && (
                <button type="button" style={primaryButton} data-testid="ai-preview-apply" disabled={preview.streaming || !preview.text.trim()} onClick={applyPreview}>
                  {t('ai.apply')}
                </button>
              )}
            </div>
            {preview.action.apply && <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{t('ai.undoHint')}</div>}
          </div>
        )}
        {applied && <div data-testid="ai-applied" style={{ fontSize: 12, color: 'var(--folio-teal)' }}>{applied}</div>}
        {error && <div data-testid="ai-error" role="alert" style={{ fontSize: 12, color: '#c43e1c' }}>{error}</div>}
      </div>

      <div style={{ display: 'flex', gap: 6, padding: 10, borderTop: '1px solid var(--folio-border-light)' }}>
        <textarea
          data-testid="ai-input"
          value={input}
          placeholder={kind === 'spreadsheet' ? t('ai.inputSheetPlaceholder') : kind === 'presentation' ? t('ai.inputSlidesPlaceholder') : t('ai.inputPlaceholder')}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={2}
          style={{ flex: 1, fontSize: 12, resize: 'none', fontFamily: 'inherit', background: 'var(--folio-panel)', color: 'var(--folio-ink)', border: '1px solid var(--folio-border)', borderRadius: 4 }}
        />
        {busy ? (
          <button type="button" style={smallButton} data-testid="ai-stop" onClick={() => abortRef.current?.abort()}>
            {t('ai.stop')}
          </button>
        ) : (
          <button type="button" style={primaryButton} data-testid="ai-send" disabled={!input.trim() || !configured} onClick={send}>
            {t('ai.send')}
          </button>
        )}
      </div>
    </aside>
  );
};
