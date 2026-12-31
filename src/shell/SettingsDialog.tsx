import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Settings, X } from 'lucide-react';
import { LanguageButton } from './LanguageButton';
import {
  APP_NAME,
  APP_VERSION,
  APP_TAGLINE,
  AUTHOR_NAME,
  AUTHOR_EMAIL,
  AUTHOR_PHONE,
  getAuthorPlace,
} from './about';
import { readThemePreference, setThemePreference, THEME_CHANGE_EVENT, type ThemePreference } from './theme';
import { getLocalAuthorName, setLocalAuthorName } from './author';
import { FontSettings } from '../fonts/FontSettings';
import { AiSettingsSection } from '../ai/AiSettingsSection';
import { PluginManagerSection } from '../plugins/PluginManager';
import { isCollabEnabled, setCollabEnabled, COLLAB_FLAG_EVENT } from '../collab';
import {
  MAX_INTERVAL_SEC,
  MIN_INTERVAL_SEC,
  readAutosaveSettings,
  writeAutosaveSettings,
  type AutosaveSettings,
} from '../recovery/settings';
import {
  applyPortableAssociations,
  getPortableInfo,
  isDesktopPlatform,
  openDataDirectory,
  removePortableAssociations,
  type PortableAssocCategoryStatus,
  type PortableInfo,
} from '../platform';
import {
  checkForUpdates,
  installPendingUpdate,
  isUpdaterSupported,
  type UpdateInfo,
} from '../platform/updater';

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'upToDate' }
  | { kind: 'available'; update: UpdateInfo }
  | { kind: 'installing'; percent: number | null }
  | { kind: 'error'; message: string };

const CATEGORY_LABEL_KEYS: Record<PortableAssocCategoryStatus['id'], string> = {
  documents: 'settings.assocDocuments',
  spreadsheets: 'settings.assocSpreadsheets',
  presentations: 'settings.assocPresentations',
  text: 'settings.assocText',
  pdf: 'settings.assocPdf',
  pictures: 'settings.assocPictures',
};

const STATE_LABEL_KEYS: Record<PortableAssocCategoryStatus['state'], string> = {
  current: 'settings.assocStateCurrent',
  other: 'settings.assocStateOther',
  partial: 'settings.assocStatePartial',
  none: 'settings.assocStateNone',
};

interface SettingsDialogProps {
  onClose: () => void;
  onOpenSync?: () => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({ onClose, onOpenSync }) => {
  const { i18n, t } = useTranslation();
  const currentLang = i18n.resolvedLanguage || i18n.language || '';
  const isUkrainian = currentLang.toLowerCase().startsWith('uk');
  const place = getAuthorPlace(currentLang);
  const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
  const [authorName, setAuthorName] = useState<string>(() => getLocalAuthorName());
  const [portableInfo, setPortableInfo] = useState<PortableInfo | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [assocBusy, setAssocBusy] = useState(false);
  const [autosave, setAutosave] = useState<AutosaveSettings>(() => readAutosaveSettings());
  const [assocStatus, setAssocStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [collabFlag, setCollabFlag] = useState<boolean>(() => isCollabEnabled());

  const [updateState, setUpdateState] = useState<UpdateState>({ kind: 'idle' });

  const handleCheckUpdates = async () => {
    setUpdateState({ kind: 'checking' });
    const result = await checkForUpdates();
    if (result.status === 'available') setUpdateState({ kind: 'available', update: result.update });
    else if (result.status === 'up-to-date') setUpdateState({ kind: 'upToDate' });
    else if (result.status === 'unsupported') setUpdateState({ kind: 'error', message: t('settings.updatesDesktopOnly') });
    else setUpdateState({ kind: 'error', message: result.message });
  };

  const handleInstallUpdate = async () => {
    setUpdateState({ kind: 'installing', percent: null });
    try {
      await installPendingUpdate(({ downloaded, total }) => {
        setUpdateState({
          kind: 'installing',
          percent: total ? Math.min(100, Math.round((downloaded / total) * 100)) : null,
        });
      });
    } catch (err) {
      setUpdateState({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  useEffect(() => {
    if (!isDesktopPlatform()) return;
    let cancelled = false;
    void getPortableInfo()
      .then((info) => {
        if (cancelled) return;
        setPortableInfo(info);
        if (info.isPortable) {
          setSelectedCategories(
            info.categories
              .filter((c) => c.state === 'current' || c.state === 'partial')
              .map((c) => c.id)
          );
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const sync = () => setTheme(readThemePreference());
    window.addEventListener(THEME_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    const syncCollab = () => setCollabFlag(isCollabEnabled());
    window.addEventListener(COLLAB_FLAG_EVENT, syncCollab);
    return () => window.removeEventListener(COLLAB_FLAG_EVENT, syncCollab);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('settings.title')}
      data-testid="settings-dialog"
      className="no-print"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(30, 32, 34, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        backdropFilter: 'blur(2px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="animate-fade-in"
        style={{
          width: '500px',
          maxWidth: '92vw',
          maxHeight: '90vh',
          backgroundColor: 'var(--folio-panel)',
          borderRadius: 'var(--folio-radius-lg)',
          boxShadow: 'var(--folio-shadow-paper)',
          border: '1px solid var(--folio-border)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px',
            backgroundColor: 'var(--folio-ribbon-bg)',
            borderBottom: '1px solid var(--folio-border-light)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Settings size={18} color="var(--folio-teal)" />
            <h2 style={{ fontSize: '16px', fontWeight: 650, color: 'var(--folio-ink)', margin: 0 }}>
              {t('settings.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('settings.close')}
            data-testid="settings-close-x"
            style={{
              background: 'none',
              border: 'none',
              padding: '4px',
              cursor: 'pointer',
              color: 'var(--folio-ink-muted)',
              borderRadius: 'var(--folio-radius-sm)',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* One Section List */}
        <div
          style={{
            padding: '20px 24px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '24px',
            userSelect: 'text',
          }}
        >
          {/* Section 1: About */}
          <section data-section="about" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: 'var(--folio-teal)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                margin: 0,
                paddingBottom: '6px',
                borderBottom: '1px solid var(--folio-border-light)',
              }}
            >
              {t('settings.about')}
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
                <span style={{ fontSize: '18px', fontWeight: 700, color: 'var(--folio-ink)' }}>
                  {APP_NAME}
                </span>
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--folio-ink-muted)' }}>
                  {APP_VERSION}
                </span>
                {portableInfo?.isPortable && (
                  <span
                    data-testid="settings-portable-badge"
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: '999px',
                      backgroundColor: 'var(--folio-accent-light)',
                      color: 'var(--folio-teal)',
                      border: '1px solid var(--folio-accent)',
                    }}
                  >
                    {t('settings.portableBadge')}
                  </span>
                )}
              </div>
              <p style={{ margin: 0, color: 'var(--folio-ink-muted)', fontSize: '13px', lineHeight: 1.45 }}>
                {APP_TAGLINE}
              </p>
            </div>

            <div
              style={{
                padding: '12px 14px',
                backgroundColor: 'var(--folio-bg)',
                borderRadius: 'var(--folio-radius-md)',
                border: '1px solid var(--folio-border-light)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                fontSize: '13px',
                color: 'var(--folio-ink)',
                userSelect: 'text',
              }}
            >
              <div style={{ fontWeight: 650 }}>{AUTHOR_NAME}</div>
              <div>
                <a
                  href={`mailto:${AUTHOR_EMAIL}`}
                  style={{
                    color: 'var(--folio-teal)',
                    textDecoration: 'underline',
                    userSelect: 'text',
                  }}
                >
                  {AUTHOR_EMAIL}
                </a>
              </div>
              <div style={{ userSelect: 'text' }}>{AUTHOR_PHONE}</div>
              <div style={{ userSelect: 'text' }}>{place}</div>
            </div>

            {portableInfo?.isPortable && portableInfo.dataDir && (
              <div
                data-testid="settings-portable-data-dir"
                style={{
                  padding: '10px 14px',
                  backgroundColor: 'var(--folio-bg)',
                  borderRadius: 'var(--folio-radius-md)',
                  border: '1px solid var(--folio-border-light)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--folio-ink)' }}>
                    {t('settings.portableDataFolder')}
                  </span>
                  <span
                    title={portableInfo.dataDir}
                    style={{
                      fontSize: '11px',
                      fontFamily: 'monospace',
                      color: 'var(--folio-ink-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      userSelect: 'text',
                    }}
                  >
                    {portableInfo.dataDir}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="settings-open-data-dir"
                  onClick={() => {
                    void openDataDirectory().catch(() => undefined);
                  }}
                  style={{
                    flexShrink: 0,
                    padding: '5px 10px',
                    borderRadius: 4,
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-panel)',
                    color: 'var(--folio-ink)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {t('settings.openDataFolder')}
                </button>
              </div>
            )}

            {isUpdaterSupported() && (
              <div
                data-testid="settings-updates"
                style={{
                  padding: '10px 14px',
                  backgroundColor: 'var(--folio-bg)',
                  borderRadius: 'var(--folio-radius-md)',
                  border: '1px solid var(--folio-border-light)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '12px',
                  color: 'var(--folio-ink)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                  <span data-testid="settings-update-status" role="status">
                    {updateState.kind === 'checking' && t('settings.updateChecking')}
                    {updateState.kind === 'upToDate' && t('settings.updateUpToDate')}
                    {updateState.kind === 'available' &&
                      t('settings.updateAvailable', { version: updateState.update.version })}
                    {updateState.kind === 'installing' &&
                      (updateState.percent === null
                        ? t('settings.updateInstalling')
                        : t('settings.updateDownloading', { percent: updateState.percent }))}
                    {updateState.kind === 'error' && t('settings.updateError', { message: updateState.message })}
                    {updateState.kind === 'idle' && t('settings.updatesHint')}
                  </span>
                  {updateState.kind === 'available' ? (
                    <button
                      type="button"
                      data-testid="settings-install-update"
                      onClick={() => {
                        void handleInstallUpdate();
                      }}
                      style={{
                        flexShrink: 0,
                        padding: '5px 10px',
                        borderRadius: 4,
                        border: '1px solid var(--folio-accent)',
                        background: 'var(--folio-accent)',
                        color: '#ffffff',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {t('settings.updateInstall')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="settings-check-updates"
                      disabled={updateState.kind === 'checking' || updateState.kind === 'installing'}
                      onClick={() => {
                        void handleCheckUpdates();
                      }}
                      style={{
                        flexShrink: 0,
                        padding: '5px 10px',
                        borderRadius: 4,
                        border: '1px solid var(--folio-border)',
                        background: 'var(--folio-panel)',
                        color: 'var(--folio-ink)',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {t('settings.checkForUpdates')}
                    </button>
                  )}
                </div>
                {updateState.kind === 'available' && updateState.update.notes && (
                  <p
                    data-testid="settings-update-notes"
                    style={{ margin: 0, whiteSpace: 'pre-wrap', color: 'var(--folio-ink-muted)' }}
                  >
                    {updateState.update.notes}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Section 2: General */}
          <section data-section="general" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: 'var(--folio-teal)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                margin: 0,
                paddingBottom: '6px',
                borderBottom: '1px solid var(--folio-border-light)',
              }}
            >
              {t('settings.general')}
            </h3>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 14px',
                backgroundColor: 'var(--folio-bg)',
                borderRadius: 'var(--folio-radius-md)',
                border: '1px solid var(--folio-border-light)',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--folio-ink)' }}>
                  {t('settings.language')}
                </span>
                <span style={{ fontSize: '12px', color: 'var(--folio-ink-muted)' }}>
                  {isUkrainian ? 'Українська' : 'English'}
                </span>
              </div>
              <LanguageButton />
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 14px',
                backgroundColor: 'var(--folio-bg)',
                borderRadius: 'var(--folio-radius-md)',
                border: '1px solid var(--folio-border-light)',
              }}
            >
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--folio-ink)' }}>
                {t('settings.appearance')}
              </span>
              <div role="radiogroup" aria-label={t('settings.appearance')} style={{ display: 'flex', gap: 4 }}>
                {([
                  ['system', t('settings.themeSystem')],
                  ['light', t('settings.themeLight')],
                  ['dark', t('settings.themeDark')],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={theme === value}
                    data-testid={`theme-${value}`}
                    onClick={() => {
                      setTheme(value);
                      setThemePreference(value);
                    }}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 4,
                      border: theme === value ? '1px solid var(--folio-accent)' : '1px solid var(--folio-border)',
                      background: theme === value ? 'var(--folio-accent-light)' : 'transparent',
                      color: 'var(--folio-ink)',
                      fontWeight: theme === value ? 650 : 500,
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 14px',
                backgroundColor: 'var(--folio-bg)',
                borderRadius: 'var(--folio-radius-md)',
                border: '1px solid var(--folio-border-light)',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--folio-ink)' }}>
                  {t('settings.authorName')}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--folio-ink-muted)' }}>
                  {t('settings.authorHint')}
                </span>
              </div>
              <input
                type="text"
                data-testid="settings-author-input"
                aria-label={t('settings.authorName')}
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                onBlur={() => setAuthorName(setLocalAuthorName(authorName))}
                style={{
                  width: 170,
                  padding: '5px 8px',
                  borderRadius: 4,
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-panel)',
                  color: 'var(--folio-ink)',
                  fontSize: 12,
                }}
              />
            </div>
          </section>

          <section data-section="autosave" data-testid="settings-autosave" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h3
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: 'var(--folio-teal)',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                margin: 0,
                paddingBottom: '6px',
                borderBottom: '1px solid var(--folio-border-light)',
              }}
            >
              {t('settings.autosave')}
            </h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--folio-ink)' }}>
              <input
                type="checkbox"
                data-testid="settings-autosave-enabled"
                checked={autosave.enabled}
                onChange={(e) => setAutosave(writeAutosaveSettings({ enabled: e.target.checked }))}
              />
              {t('settings.autosaveEnabled')}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--folio-ink)' }}>
              <span>{t('settings.autosaveInterval')}</span>
              <input
                type="number"
                min={MIN_INTERVAL_SEC}
                max={MAX_INTERVAL_SEC}
                step={5}
                data-testid="settings-autosave-interval"
                disabled={!autosave.enabled}
                value={autosave.intervalSec}
                onChange={(e) => setAutosave({ ...autosave, intervalSec: Number(e.target.value) })}
                onBlur={(e) => setAutosave(writeAutosaveSettings({ intervalSec: Number(e.target.value) }))}
                style={{
                  width: 80,
                  padding: '5px 8px',
                  borderRadius: 4,
                  border: '1px solid var(--folio-border)',
                  background: 'var(--folio-panel)',
                  color: 'var(--folio-ink)',
                  fontSize: 12,
                }}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, color: 'var(--folio-ink)' }}>
              <input
                type="checkbox"
                data-testid="settings-autosave-original"
                disabled={!autosave.enabled}
                checked={autosave.saveToOriginal}
                onChange={(e) => setAutosave(writeAutosaveSettings({ saveToOriginal: e.target.checked }))}
                style={{ marginTop: 3 }}
              />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {t('settings.autosaveOriginal')}
                <span style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{t('settings.autosaveOriginalHint')}</span>
              </span>
            </label>
          </section>

          {portableInfo?.isPortable && (
            <section data-section="file-associations" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <h3
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: 'var(--folio-teal)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  margin: 0,
                  paddingBottom: '6px',
                  borderBottom: '1px solid var(--folio-border-light)',
                }}
              >
                {t('settings.fileAssociations')}
              </h3>

              <p style={{ margin: 0, fontSize: '12px', color: 'var(--folio-ink-muted)', lineHeight: 1.45 }}>
                {t('settings.fileAssociationsHint')}
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {portableInfo.categories.map((cat) => {
                  const checked = selectedCategories.includes(cat.id);
                  return (
                    <label
                      key={cat.id}
                      data-testid={`portable-assoc-${cat.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        padding: '8px 12px',
                        backgroundColor: 'var(--folio-bg)',
                        borderRadius: 'var(--folio-radius-md)',
                        border: '1px solid var(--folio-border-light)',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const isChecked = e.target.checked;
                            setSelectedCategories((prev) =>
                              isChecked
                                ? prev.includes(cat.id)
                                  ? prev
                                  : [...prev, cat.id]
                                : prev.filter((id) => id !== cat.id)
                            );
                            setAssocStatus(null);
                          }}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', minWidth: 0 }}>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--folio-ink)' }}>
                            {t(CATEGORY_LABEL_KEYS[cat.id])}
                          </span>
                          <span style={{ fontSize: '11px', color: 'var(--folio-ink-muted)' }}>
                            {cat.extensions.map((ext) => `.${ext}`).join(', ')}
                          </span>
                        </div>
                      </div>
                      <span
                        data-testid={`portable-assoc-state-${cat.id}`}
                        style={{
                          flexShrink: 0,
                          fontSize: '11px',
                          fontWeight: 600,
                          color: cat.state === 'current' ? 'var(--folio-teal)' : 'var(--folio-ink-muted)',
                        }}
                      >
                        {t(STATE_LABEL_KEYS[cat.state])}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  data-testid="portable-assoc-apply"
                  disabled={assocBusy}
                  onClick={() => {
                    setAssocBusy(true);
                    setAssocStatus(null);
                    void applyPortableAssociations(selectedCategories)
                      .then((next) => {
                        setPortableInfo(next);
                        setSelectedCategories(
                          next.categories
                            .filter((c) => c.state === 'current' || c.state === 'partial')
                            .map((c) => c.id)
                        );
                        setAssocStatus({ kind: 'ok', text: t('settings.associationsApplied') });
                      })
                      .catch((err) => {
                        setAssocStatus({
                          kind: 'error',
                          text: err instanceof Error ? err.message : String(err),
                        });
                      })
                      .finally(() => setAssocBusy(false));
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 4,
                    border: 'none',
                    background: 'var(--folio-teal)',
                    color: 'var(--folio-accent-contrast, #ffffff)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: assocBusy ? 'wait' : 'pointer',
                    opacity: assocBusy ? 0.65 : 1,
                  }}
                >
                  {t('settings.applyAssociations')}
                </button>
                <button
                  type="button"
                  data-testid="portable-assoc-remove"
                  disabled={assocBusy}
                  onClick={() => {
                    setAssocBusy(true);
                    setAssocStatus(null);
                    void removePortableAssociations()
                      .then((next) => {
                        setPortableInfo(next);
                        setSelectedCategories([]);
                        setAssocStatus({ kind: 'ok', text: t('settings.associationsRemoved') });
                      })
                      .catch((err) => {
                        setAssocStatus({
                          kind: 'error',
                          text: err instanceof Error ? err.message : String(err),
                        });
                      })
                      .finally(() => setAssocBusy(false));
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 4,
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-panel)',
                    color: 'var(--folio-ink)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: assocBusy ? 'wait' : 'pointer',
                    opacity: assocBusy ? 0.65 : 1,
                  }}
                >
                  {t('settings.removeAllAssociations')}
                </button>
              </div>

              {assocStatus && (
                <div
                  data-testid="portable-assoc-feedback"
                  style={{
                    fontSize: '12px',
                    color: assocStatus.kind === 'error' ? '#c43e1c' : 'var(--folio-teal)',
                  }}
                >
                  {assocStatus.text}
                </div>
              )}
            </section>
          )}

          <section
            data-testid="settings-sync-collab-section"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              padding: '12px',
              borderRadius: 'var(--folio-radius-md)',
              border: '1px solid var(--folio-border)',
              backgroundColor: 'var(--folio-bg)',
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 600 }}>{t('sync.settingsTitle')}</div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '12px', color: 'var(--folio-ink-muted)' }}>
                {t('sync.settingsHint')}
              </span>
              {onOpenSync && (
                <button
                  type="button"
                  data-testid="settings-open-sync-btn"
                  onClick={() => {
                    onClose();
                    onOpenSync();
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 4,
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-panel)',
                    color: 'var(--folio-ink)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t('sync.openManager')}
                </button>
              )}
            </div>
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                fontSize: '12px',
                cursor: 'pointer',
                paddingTop: '6px',
                borderTop: '1px solid var(--folio-border-light)',
              }}
            >
              <input
                type="checkbox"
                data-testid="settings-collab-toggle"
                checked={collabFlag}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCollabEnabled(next);
                  setCollabFlag(next);
                }}
                style={{ marginTop: '2px' }}
              />
              <span>
                <strong>{t('collab.experimentalToggleLabel')}</strong>
                <div style={{ color: 'var(--folio-ink-muted)', fontSize: '11px' }}>
                  {t('collab.experimentalToggleHint')}
                </div>
              </span>
            </label>
          </section>

          <FontSettings />

          <AiSettingsSection />

          <PluginManagerSection />
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            backgroundColor: 'var(--folio-ribbon-bg)',
            borderTop: '1px solid var(--folio-border-light)',
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            data-testid="settings-close-button"
            style={{
              padding: '6px 18px',
              borderRadius: 'var(--folio-radius-md)',
              backgroundColor: 'var(--folio-teal)',
              color: 'var(--folio-accent-contrast, #ffffff)',
              border: 'none',
              fontSize: '13px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {t('settings.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

