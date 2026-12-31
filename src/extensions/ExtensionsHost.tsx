import { createPortal } from 'react-dom';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkbookInstance } from '@fortune-sheet/react';
import type { EditorState, PresentationModel } from '../types';
import type { SlideEditorHandle } from '../slides/SlideEditor';
import { EditorFacade, type EditorHost, type FacadeKind } from './facade';
import { AiPanel, useAiSettings } from '../ai/AiPanel';
import { runtime } from '../plugins/registry';
import { MacroEditor } from '../plugins/PluginManager';
import type { RibbonButtonRegistration } from '../plugins/host';

export type SlideEditorHandleWithReplace = SlideEditorHandle & {
  replacePresentation?: (next: PresentationModel) => void;
  getPresentation?: () => PresentationModel;
};

interface ExtensionsHostProps {
  tabsRef: React.RefObject<EditorState[]>;
  activeRef: React.RefObject<string | null>;
  activeTab: EditorState | null;
  documentEditor: any;
  sheetApi: React.RefObject<WorkbookInstance | null>;
  slideCommands: React.RefObject<SlideEditorHandle | null>;
  slideIndex: number;
  commitContent: (tabId: string, partial: Partial<EditorState>) => void;
  onOpenSettings: () => void;
}

const barButton: React.CSSProperties = {
  padding: '2px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

export const ExtensionsHost: React.FC<ExtensionsHostProps> = (props) => {
  const { t } = useTranslation();
  const ai = useAiSettings();
  const [aiOpen, setAiOpen] = useState(false);
  const [macrosOpen, setMacrosOpen] = useState(false);
  const [buttons, setButtons] = useState<RibbonButtonRegistration[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const host = useMemo<EditorHost>(
    () => ({
      getActiveTab: () => {
        const p = propsRef.current;
        const id = p.activeRef.current;
        return (id && (p.tabsRef.current || []).find((tab) => tab.id === id)) || null;
      },
      getDocumentEditor: () => propsRef.current.documentEditor,
      getWorkbook: () => propsRef.current.sheetApi.current,
      getSlides: () => {
        const p = propsRef.current;
        const handle = p.slideCommands.current as SlideEditorHandleWithReplace | null;
        const id = p.activeRef.current;
        const tab = (id && (p.tabsRef.current || []).find((item) => item.id === id)) || null;
        return {
          presentation: handle?.getPresentation?.() || tab?.presentationData || null,
          index: p.slideIndex,
          apply: handle?.replacePresentation
            ? (next: PresentationModel) => {
                handle.replacePresentation!(next);
                return true;
              }
            : null,
        };
      },
      replaceActiveContent: (partial) => {
        const p = propsRef.current;
        const id = p.activeRef.current;
        if (id) p.commitContent(id, partial);
      },
    }),
    []
  );
  const facade = useMemo(() => new EditorFacade(host), [host]);

  useEffect(() => {
    runtime.attach(facade, (message) => setToast(message));
    const off = runtime.onButtons(setButtons);
    return () => {
      off();
      runtime.detach();
    };
  }, [facade]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  const kind: FacadeKind = props.activeTab ? (props.activeTab.kind as FacadeKind) : 'none';
  const visibleButtons = buttons.filter((b) => !b.kinds || b.kinds.length === 0 || b.kinds.includes(kind));
  const showAi = ai.enabled && Boolean(props.activeTab);

  const clickPluginButton = async (button: RibbonButtonRegistration) => {
    try {
      await runtime.clickButton(button.owner, button.id);
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <>
      {props.activeTab && (
        <div
          className="no-print"
          data-testid="extensions-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 12px',
            borderBottom: '1px solid var(--folio-border-light)',
            background: 'var(--folio-ribbon-bg)',
            flexWrap: 'wrap',
          }}
        >
          {ai.enabled && (
            <button type="button" style={barButton} data-testid="ai-toggle" aria-pressed={aiOpen} onClick={() => setAiOpen((v) => !v)}>
              {t('ai.toggle')}
            </button>
          )}
          <button type="button" style={barButton} data-testid="macros-open" onClick={() => setMacrosOpen(true)}>
            {t('macros.toggle')}
          </button>
          {visibleButtons.length > 0 && <span style={{ width: 1, height: 16, background: 'var(--folio-border)' }} />}
          {visibleButtons.map((button) => (
            <button
              key={button.owner + ':' + button.id}
              type="button"
              style={barButton}
              title={button.title}
              data-testid={'plugin-button-' + button.owner + '-' + button.id}
              onClick={() => void clickPluginButton(button)}
            >
              {button.label}
            </button>
          ))}
        </div>
      )}
      {showAi && aiOpen && (
        <AiPanelSlot facade={facade} kind={kind} onClose={() => setAiOpen(false)} onOpenSettings={props.onOpenSettings} />
      )}
      {macrosOpen && <MacroEditor onClose={() => setMacrosOpen(false)} />}
      {toast && (
        <div
          role="status"
          data-testid="extensions-toast"
          className="no-print"
          style={{
            position: 'fixed',
            right: 16,
            bottom: 40,
            zIndex: 1200,
            padding: '8px 12px',
            borderRadius: 6,
            background: 'var(--folio-ink)',
            color: 'var(--folio-panel)',
            fontSize: 12,
            maxWidth: 360,
            whiteSpace: 'pre-wrap',
          }}
        >
          {toast}
        </div>
      )}
    </>
  );
};

/**
 * The AI panel is rendered through a portal into the workspace row so it sits
 * beside the editor. Falls back to a fixed panel when the workspace is absent.
 */
const AiPanelSlot: React.FC<{ facade: EditorFacade; kind: FacadeKind; onClose: () => void; onOpenSettings: () => void }> = (props) => {
  const [target, setTarget] = useState<Element | null>(null);
  useEffect(() => {
    setTarget(document.querySelector('.folio-workspace'));
  }, []);
  const panel = <AiPanel {...props} />;
  if (!target) return null;
  return createPortalSafe(panel, target);
};

function createPortalSafe(node: React.ReactNode, target: Element) {
  return createPortal(node, target);
}
