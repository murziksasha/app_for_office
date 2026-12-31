import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktopPlatform } from '../platform';
import {
  deleteMacro,
  filesFromFileList,
  installPluginFiles,
  listMacros,
  saveMacro,
  listPlugins,
  MACRO_PERMISSIONS,
  pickPluginFolderDesktop,
  pickPluginZipDesktop,
  removePlugin,
  runtime,
  setPluginEnabled,
  subscribeExtensions,
  type InstalledPlugin,
  type MacroRecord,
} from '../plugins/registry';

const buttonStyle: React.CSSProperties = {
  padding: '5px 10px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

function useExtensionChanges(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeExtensions(() => setTick((n) => n + 1)), []);
  return tick;
}

export const PluginManagerSection: React.FC = () => {
  const { t } = useTranslation();
  const tick = useExtensionChanges();
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([]);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const desktop = isDesktopPlatform();

  useEffect(() => {
    void listPlugins().then(setPlugins);
  }, [tick]);

  const install = async (loader: () => Promise<import('../plugins/manifest').PluginFileText[] | null>) => {
    setStatus(null);
    try {
      const files = await loader();
      if (!files) return;
      const record = await installPluginFiles(files);
      setStatus({ kind: 'ok', text: t('plugins.installed', { name: record.manifest.name }) });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const onBrowserFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files;
    const files = list ? Array.from(list) : [];
    event.target.value = '';
    if (files.length) void install(() => filesFromFileList(files));
  };

  return (
    <section data-section="plugins" data-testid="plugin-manager" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 14, color: 'var(--folio-ink)' }}>{t('plugins.title')}</h3>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('plugins.hint')}</p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button
          type="button"
          style={buttonStyle}
          data-testid="plugin-install-folder"
          onClick={() => (desktop ? void install(pickPluginFolderDesktop) : folderInput.current?.click())}
        >
          {t('plugins.installFolder')}
        </button>
        <button
          type="button"
          style={buttonStyle}
          data-testid="plugin-install-zip"
          onClick={() => (desktop ? void install(pickPluginZipDesktop) : zipInput.current?.click())}
        >
          {t('plugins.installZip')}
        </button>
        <input
          ref={folderInput}
          type="file"
          multiple
          style={{ display: 'none' }}
          data-testid="plugin-folder-input"
          onChange={onBrowserFiles}
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        />
        <input ref={zipInput} type="file" accept=".zip" style={{ display: 'none' }} data-testid="plugin-zip-input" onChange={onBrowserFiles} />
      </div>
      {plugins.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }} data-testid="plugin-empty">
          {t('plugins.none')}
        </div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {plugins.map((plugin) => {
            const state = runtime.getStatus(plugin.manifest.id);
            return (
              <li
                key={plugin.manifest.id}
                data-testid={'plugin-row-' + plugin.manifest.id}
                style={{ border: '1px solid var(--folio-border-light)', borderRadius: 6, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>
                    {plugin.manifest.name} <span style={{ fontWeight: 400, color: 'var(--folio-ink-muted)' }}>{plugin.manifest.version}</span>
                  </span>
                  <span style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      style={buttonStyle}
                      data-testid={'plugin-toggle-' + plugin.manifest.id}
                      onClick={() => void setPluginEnabled(plugin.manifest.id, !plugin.enabled)}
                    >
                      {plugin.enabled ? t('plugins.disable') : t('plugins.enable')}
                    </button>
                    <button type="button" style={buttonStyle} data-testid={'plugin-remove-' + plugin.manifest.id} onClick={() => void removePlugin(plugin.manifest.id)}>
                      {t('plugins.remove')}
                    </button>
                  </span>
                </div>
                {plugin.manifest.description && <div style={{ fontSize: 12 }}>{plugin.manifest.description}</div>}
                <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>
                  {t('plugins.permissions')}: {plugin.manifest.permissions.length ? plugin.manifest.permissions.join(', ') : t('plugins.noPermissions')}
                </div>
                <div style={{ fontSize: 11, color: state?.state === 'error' ? '#c43e1c' : 'var(--folio-ink-muted)' }}>
                  {!plugin.enabled ? t('plugins.disabled') : state?.state === 'error' ? t('plugins.error', { message: state.message || '' }) : t('plugins.enabled')}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {status && (
        <div data-testid="plugin-status" style={{ fontSize: 12, color: status.kind === 'error' ? '#c43e1c' : 'var(--folio-teal)' }}>
          {status.text}
        </div>
      )}
    </section>
  );
};

const SAMPLE_MACRO = "// folio is the plugin API. Example:\nconst text = await folio.document.getText();\nawait folio.ui.notify(String(text.split(/\\s+/).filter(Boolean).length));\n";

export const MacroEditor: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation();
  const tick = useExtensionChanges();
  const [macros, setMacros] = useState<MacroRecord[]>([]);
  const [currentId, setCurrentId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [code, setCode] = useState(SAMPLE_MACRO);
  const [output, setOutput] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    void listMacros().then(setMacros);
  }, [tick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const select = useCallback((macro: MacroRecord) => {
    setCurrentId(macro.id);
    setName(macro.name);
    setCode(macro.code);
    setOutput(null);
  }, []);

  const save = async () => {
    const record = await saveMacro({ id: currentId, name: name || t('macros.untitled'), code });
    setCurrentId(record.id);
    setOutput({ kind: 'ok', text: t('macros.saved') });
  };

  const run = async () => {
    setRunning(true);
    setOutput(null);
    try {
      const value = await runtime.runMacro(code, MACRO_PERMISSIONS);
      setOutput({ kind: 'ok', text: t('macros.finished') + (value === undefined ? '' : ' ' + JSON.stringify(value)) });
    } catch (err) {
      setOutput({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('macros.title')}
      data-testid="macro-editor"
      className="no-print"
      style={{ position: 'fixed', inset: 0, background: 'rgba(30,32,34,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div style={{ width: 760, maxWidth: '94vw', height: 480, maxHeight: '90vh', background: 'var(--folio-panel)', color: 'var(--folio-ink)', borderRadius: 8, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--folio-border-light)', display: 'flex', justifyContent: 'space-between' }}>
          <strong>{t('macros.title')}</strong>
          <button type="button" style={buttonStyle} onClick={onClose} aria-label={t('macros.close')}>
            ×
          </button>
        </div>
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <div style={{ width: 200, borderRight: '1px solid var(--folio-border-light)', padding: 8, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button
              type="button"
              style={buttonStyle}
              data-testid="macro-new"
              onClick={() => {
                setCurrentId(undefined);
                setName('');
                setCode(SAMPLE_MACRO);
                setOutput(null);
              }}
            >
              {t('macros.new')}
            </button>
            {macros.map((macro) => (
              <div key={macro.id} style={{ display: 'flex', gap: 4 }}>
                <button type="button" style={{ ...buttonStyle, flex: 1, textAlign: 'left', fontWeight: macro.id === currentId ? 700 : 400 }} onClick={() => select(macro)}>
                  {macro.name}
                </button>
                <button type="button" style={buttonStyle} aria-label={t('macros.delete')} onClick={() => void deleteMacro(macro.id).then(() => currentId === macro.id && setCurrentId(undefined))}>
                  ×
                </button>
              </div>
            ))}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: 10, gap: 8, minWidth: 0 }}>
            <input
              data-testid="macro-name"
              value={name}
              placeholder={t('macros.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
              style={{ padding: '5px 8px', fontSize: 12, border: '1px solid var(--folio-border)', borderRadius: 4, background: 'var(--folio-panel)', color: 'var(--folio-ink)' }}
            />
            <textarea
              data-testid="macro-code"
              value={code}
              spellCheck={false}
              onChange={(e) => setCode(e.target.value)}
              style={{ flex: 1, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, padding: 8, border: '1px solid var(--folio-border)', borderRadius: 4, background: 'var(--folio-panel)', color: 'var(--folio-ink)', resize: 'none' }}
            />
            <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{t('macros.hint')}</div>
            {output && (
              <div data-testid="macro-output" style={{ fontSize: 12, color: output.kind === 'error' ? '#c43e1c' : 'var(--folio-teal)', whiteSpace: 'pre-wrap' }}>
                {output.text}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button type="button" style={buttonStyle} data-testid="macro-save" onClick={() => void save()}>
                {t('macros.save')}
              </button>
              <button
                type="button"
                data-testid="macro-run"
                disabled={running}
                onClick={() => void run()}
                style={{ ...buttonStyle, background: 'var(--folio-teal)', color: 'var(--folio-accent-contrast, #fff)', border: 'none', fontWeight: 600 }}
              >
                {running ? t('macros.running') : t('macros.run')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
