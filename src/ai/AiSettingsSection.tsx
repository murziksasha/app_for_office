import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AI_PRESETS,
  clearApiKey,
  hasApiKey,
  isValidBaseUrl,
  keyStorageKind,
  readAiSettings,
  saveApiKey,
  writeAiSettings,
  type AiSettings,
} from '../ai/settings';
import { listModels } from '../ai/transport';

const inputStyle: React.CSSProperties = {
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  width: '100%',
  boxSizing: 'border-box',
};

const buttonStyle: React.CSSProperties = {
  padding: '5px 10px',
  borderRadius: 4,
  border: '1px solid var(--folio-border)',
  background: 'var(--folio-panel)',
  color: 'var(--folio-ink)',
  fontSize: 12,
  cursor: 'pointer',
};

export const AiSettingsSection: React.FC = () => {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<AiSettings>(() => readAiSettings());
  const [keyInput, setKeyInput] = useState('');
  const [keyStored, setKeyStored] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = keyStorageKind() === 'keychain';

  useEffect(() => {
    void hasApiKey().then(setKeyStored);
  }, []);

  const update = (patch: Partial<AiSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      writeAiSettings(next);
      return next;
    });
  };

  const choosePreset = (id: string) => {
    const preset = AI_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    if (preset.id === 'custom') update({ preset: id });
    else update({ preset: id, protocol: preset.protocol, baseUrl: preset.baseUrl, model: preset.model });
  };

  const saveKey = async () => {
    try {
      await saveApiKey(keyInput);
      setKeyInput('');
      setKeyStored(await hasApiKey());
      setStatus({ kind: 'ok', text: t('ai.keySaved') });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const removeKey = async () => {
    await clearApiKey();
    setKeyStored(await hasApiKey());
    setStatus({ kind: 'ok', text: t('ai.keyRemoved') });
  };

  const test = async () => {
    if (!isValidBaseUrl(settings.baseUrl)) {
      setStatus({ kind: 'error', text: t('ai.invalidUrl') });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const models = await listModels(settings, { apiKeyOverride: keyInput || undefined });
      setStatus({
        kind: 'ok',
        text: models.length ? t('ai.testOkModels', { count: models.length, models: models.slice(0, 5).join(', ') }) : t('ai.testOk'),
      });
    } catch (err) {
      setStatus({ kind: 'error', text: t('ai.testFailed', { message: err instanceof Error ? err.message : String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section data-section="ai" data-testid="ai-settings" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 14, color: 'var(--folio-ink)' }}>{t('ai.settingsTitle')}</h3>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        <input
          type="checkbox"
          data-testid="ai-enabled"
          checked={settings.enabled}
          onChange={(e) => update({ enabled: e.target.checked })}
        />
        {t('ai.enable')}
      </label>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('ai.privacyHint')}</p>
      {settings.enabled && (
        <>
          <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t('ai.preset')}
            <select data-testid="ai-preset" style={inputStyle} value={settings.preset} onChange={(e) => choosePreset(e.target.value)}>
              {AI_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === 'custom' ? t('ai.presetCustom') : p.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t('ai.protocol')}
            <select
              data-testid="ai-protocol"
              style={inputStyle}
              value={settings.protocol}
              onChange={(e) => update({ protocol: e.target.value === 'anthropic' ? 'anthropic' : 'openai', preset: 'custom' })}
            >
              <option value="openai">{t('ai.protocolOpenai')}</option>
              <option value="anthropic">{t('ai.protocolAnthropic')}</option>
            </select>
          </label>
          <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t('ai.baseUrl')}
            <input
              data-testid="ai-base-url"
              style={inputStyle}
              value={settings.baseUrl}
              placeholder="http://localhost:11434/v1"
              onChange={(e) => update({ baseUrl: e.target.value, preset: settings.preset })}
            />
          </label>
          <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t('ai.model')}
            <input data-testid="ai-model" style={inputStyle} value={settings.model} onChange={(e) => update({ model: e.target.value })} />
          </label>
          <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {t('ai.apiKey')}
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                data-testid="ai-api-key"
                type="password"
                autoComplete="off"
                style={inputStyle}
                value={keyInput}
                placeholder={keyStored ? t('ai.keyStoredPlaceholder') : t('ai.keyPlaceholder')}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <button type="button" style={buttonStyle} data-testid="ai-save-key" disabled={!keyInput.trim()} onClick={() => void saveKey()}>
                {t('ai.saveKey')}
              </button>
              {keyStored && (
                <button type="button" style={buttonStyle} data-testid="ai-remove-key" onClick={() => void removeKey()}>
                  {t('ai.removeKey')}
                </button>
              )}
            </div>
          </label>
          <p data-testid="ai-key-storage" style={{ margin: 0, fontSize: 12, color: desktop ? 'var(--folio-ink-muted)' : '#a15c00' }}>
            {desktop ? t('ai.keyStorageDesktop') : t('ai.keyStorageBrowser')}
            {keyStored ? ' ' + t('ai.keyIsStored') : ''}
          </p>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <input type="checkbox" checked={settings.includeContext} onChange={(e) => update({ includeContext: e.target.checked })} />
            {t('ai.includeContext')}
          </label>
          <div>
            <button type="button" style={buttonStyle} data-testid="ai-test" disabled={busy} onClick={() => void test()}>
              {busy ? t('ai.testing') : t('ai.test')}
            </button>
          </div>
        </>
      )}
      {status && (
        <div data-testid="ai-settings-status" style={{ fontSize: 12, color: status.kind === 'error' ? '#c43e1c' : 'var(--folio-teal)' }}>
          {status.text}
        </div>
      )}
    </section>
  );
};
