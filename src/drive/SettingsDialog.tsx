import React, { useRef, useState } from 'react';
import { t } from '../i18n/instance';
import {
  ALL_BUTTON_BAR_IDS,
  DEFAULT_DRIVE_SETTINGS,
  HOTKEY_ACTIONS,
  SettingsImportError,
  exportSettingsJson,
  hotkeyFromEvent,
  importSettingsJson,
  sanitizeDriveSettings,
  validateHotkeys,
  type ButtonBarId,
  type DriveColumnId,
  type DriveSettings,
  type DriveThemeId,
  type HotkeyAction,
} from './settings';

interface SettingsDialogProps {
  settings: DriveSettings;
  onSave: (next: DriveSettings) => void;
  onClose: () => void;
}

import { ALL_CUSTOM_FIELDS, type CustomColumnFieldId } from './metadata';

type TabId = 'appearance' | 'columns' | 'customColumns' | 'hotkeys' | 'buttons' | 'userTools' | 'importExport';

const ACTION_LABEL_KEYS: Record<HotkeyAction, string> = {
  view: 'drive.view',
  edit: 'drive.edit',
  copy: 'drive.copy',
  move: 'drive.move',
  mkdir: 'drive.newFolder',
  del: 'drive.delete',
  search: 'drive.search',
  swapPanes: 'drive.actionSwapPanes',
  quickView: 'drive.actionQuickView',
  treeView: 'drive.actionTreeView',
  branchView: 'drive.actionBranchView',
  multiRename: 'drive.batchRename',
  remoteConnect: 'drive.actionRemoteConnect',
};

const BUTTON_LABEL_KEYS: Record<ButtonBarId, string> = {
  f3: 'drive.view',
  f4: 'drive.edit',
  f5: 'drive.copy',
  f6: 'drive.move',
  f7: 'drive.newFolder',
  f8: 'drive.delete',
  exit: 'drive.exit',
  extract: 'drive.extract',
  pack: 'drive.saveArchive',
  batchRename: 'drive.batchRename',
  checksum: 'drive.checksum',
  search: 'drive.search',
};

const COLUMN_LABEL_KEYS: Record<DriveColumnId, string> = {
  name: 'drive.name',
  ext: 'drive.ext',
  size: 'drive.size',
  date: 'drive.date',
};

function moveItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({ settings, onSave, onClose }) => {
  const [draft, setDraft] = useState<DriveSettings>(() => structuredClone(settings));
  const [tab, setTab] = useState<TabId>('appearance');
  const [jsonText, setJsonText] = useState(() => exportSettingsJson(settings));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const issues = validateHotkeys(draft.hotkeys);
  const issueFor = (action: HotkeyAction) =>
    issues.find((i) => i.action === action || (i.kind === 'duplicate' && i.other === action));

  const toggleButton = (id: ButtonBarId) => {
    const exists = draft.buttonBar.includes(id);
    setDraft({ ...draft, buttonBar: exists ? draft.buttonBar.filter((b) => b !== id) : [...draft.buttonBar, id] });
  };

  const applyImportText = (text: string) => {
    try {
      const imported = importSettingsJson(text);
      setDraft(imported);
      setJsonText(exportSettingsJson(imported));
      setError(null);
      setNotice(t('drive.importDone'));
    } catch (err) {
      const code = err instanceof SettingsImportError ? err.code : 'parse';
      setNotice(null);
      setError(t(code === 'parse' ? 'drive.importErrorParse' : code === 'format' ? 'drive.importErrorFormat' : 'drive.importErrorShape'));
    }
  };

  const downloadExport = () => {
    const blob = new Blob([exportSettingsJson(draft)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'folio-drive-settings.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const save = () => {
    if (issues.length) {
      setTab('hotkeys');
      return;
    }
    onSave(sanitizeDriveSettings(draft));
    onClose();
  };

  return (
    <div
      data-testid="drive-settings-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={t('drive.settingsTitle')}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 95 }}
    >
      <div style={{ width: 680, maxWidth: '94vw', maxHeight: '86vh', display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--folio-panel, var(--folio-bg))', color: 'var(--folio-ink)', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 16, fontSize: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 15 }}>{t('drive.settingsTitle')}</strong>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.close')}</button>
        </div>

        <div role="tablist" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid var(--folio-border-light)', paddingBottom: 8 }}>
          {([
            ['appearance', t('drive.settingsAppearance')],
            ['columns', t('drive.settingsColumns')],
            ['hotkeys', t('drive.settingsHotkeys')],
            ['buttons', t('drive.settingsButtons')],
            ['importExport', t('drive.settingsImportExport')],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`drive-settings-tab-${id}`}
              onClick={() => {
                setTab(id);
                if (id === 'importExport') setJsonText(exportSettingsJson(draft));
              }}
              style={tab === id ? pBtn : qBtn}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ flex: 1, minHeight: 220, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {tab === 'appearance' && (
            <>
              <label>
                {t('drive.themeLabel')}
                <select
                  data-testid="drive-settings-theme"
                  value={draft.theme}
                  onChange={(e) => setDraft({ ...draft, theme: e.target.value as DriveThemeId })}
                  style={inp}
                >
                  <option value="default">{t('drive.themeDefault')}</option>
                  <option value="classic-blue">{t('drive.themeClassicBlue')}</option>
                  <option value="dark-commander">{t('drive.themeDark')}</option>
                  <option value="high-contrast">{t('drive.themeHighContrast')}</option>
                </select>
              </label>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
                <label style={{ flex: 1 }}>
                  {t('drive.accentColorLabel')}
                  <input
                    data-testid="drive-settings-accent"
                    value={draft.accentColor}
                    onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                    placeholder="#2563eb"
                    style={inp}
                  />
                </label>
                <input
                  type="color"
                  aria-label={t('drive.accentColorLabel')}
                  value={/^#[0-9a-fA-F]{6}$/.test(draft.accentColor) ? draft.accentColor : '#2563eb'}
                  onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                  style={{ width: 36, height: 28, padding: 0, border: '1px solid var(--folio-border)' }}
                />
                <button type="button" onClick={() => setDraft({ ...draft, accentColor: '' })} style={qBtn}>
                  {t('drive.accentReset')}
                </button>
              </div>
              <label>
                {t('drive.fontFamilyLabel')}
                <select
                  data-testid="drive-settings-font"
                  value={draft.fontFamily}
                  onChange={(e) => setDraft({ ...draft, fontFamily: e.target.value as DriveSettings['fontFamily'] })}
                  style={inp}
                >
                  <option value="system">{t('drive.fontSystem')}</option>
                  <option value="monospace">{t('drive.fontMonospace')}</option>
                  <option value="sans">{t('drive.fontSans')}</option>
                </select>
              </label>
              <label>
                {t('drive.fontSizeLabel')} ({draft.fontSize}px)
                <input
                  data-testid="drive-settings-fontsize"
                  type="range"
                  min={10}
                  max={18}
                  value={draft.fontSize}
                  onChange={(e) => setDraft({ ...draft, fontSize: Number(e.target.value) })}
                  style={{ width: '100%' }}
                />
              </label>
            </>
          )}

          {tab === 'columns' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.columnsHint')}</div>
              {draft.columns.map((col, idx) => (
                <div key={col.id} data-testid={`drive-column-${col.id}`} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6, border: '1px solid var(--folio-border-light)', borderRadius: 4 }}>
                  <input
                    type="checkbox"
                    aria-label={t(COLUMN_LABEL_KEYS[col.id])}
                    data-testid={`drive-column-visible-${col.id}`}
                    checked={col.visible}
                    disabled={col.id === 'name'}
                    onChange={(e) => {
                      const cols = draft.columns.map((c, i) => (i === idx ? { ...c, visible: e.target.checked } : c));
                      setDraft({ ...draft, columns: cols });
                    }}
                  />
                  <strong style={{ width: 90 }}>{t(COLUMN_LABEL_KEYS[col.id])}</strong>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {t('drive.columnWidth')}:
                    <input
                      type="number"
                      step={0.1}
                      min={0.2}
                      max={4}
                      data-testid={`drive-column-width-${col.id}`}
                      value={col.width}
                      onChange={(e) => {
                        const val = Math.max(0.2, Math.min(4, Number(e.target.value) || 1));
                        const cols = draft.columns.map((c, i) => (i === idx ? { ...c, width: val } : c));
                        setDraft({ ...draft, columns: cols });
                      }}
                      style={{ ...inp, width: 70, marginTop: 0 }}
                    />
                  </label>
                  <button type="button" aria-label={t('drive.moveUp')} data-testid={`drive-column-up-${col.id}`} disabled={idx === 0} onClick={() => setDraft({ ...draft, columns: moveItem(draft.columns, idx, -1) })} style={qBtn}>↑</button>
                  <button type="button" aria-label={t('drive.moveDown')} disabled={idx === draft.columns.length - 1} onClick={() => setDraft({ ...draft, columns: moveItem(draft.columns, idx, 1) })} style={qBtn}>↓</button>
                </div>
              ))}
            </div>
          )}

          {tab === 'hotkeys' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.hotkeysHint')}</div>
              {HOTKEY_ACTIONS.map((action) => {
                const issue = issueFor(action);
                let issueText = '';
                if (issue?.kind === 'invalid') issueText = t('drive.hotkeyInvalid');
                else if (issue?.kind === 'reserved') issueText = t('drive.hotkeyReserved', { combo: issue.combo });
                else if (issue?.kind === 'duplicate') {
                  const other = issue.action === action ? issue.other : issue.action;
                  issueText = t('drive.hotkeyDuplicate', { action: t(ACTION_LABEL_KEYS[other]) });
                }
                return (
                  <div key={action} style={{ display: 'grid', gridTemplateColumns: '180px 1fr auto', gap: 8, alignItems: 'center' }}>
                    <span>{t(ACTION_LABEL_KEYS[action])}</span>
                    <div>
                      <input
                        data-testid={`drive-hotkey-${action}`}
                        value={draft.hotkeys[action]}
                        readOnly
                        placeholder={t('drive.hotkeyPress')}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab') return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.key === 'Escape') return;
                          const combo = hotkeyFromEvent(e.nativeEvent);
                          if (!combo) return;
                          setDraft({ ...draft, hotkeys: { ...draft.hotkeys, [action]: combo } });
                        }}
                        style={{ ...inp, marginTop: 0, border: `1px solid ${issue ? 'var(--folio-danger, #dc2626)' : 'var(--folio-border)'}` }}
                      />
                      {issueText && <div data-testid={`drive-hotkey-issue-${action}`} style={{ color: 'var(--folio-danger, #dc2626)', fontSize: 11 }}>{issueText}</div>}
                    </div>
                    <button
                      type="button"
                      title={t('drive.resetDefaults')}
                      onClick={() => setDraft({ ...draft, hotkeys: { ...draft.hotkeys, [action]: DEFAULT_DRIVE_SETTINGS.hotkeys[action] } })}
                      style={qBtn}
                    >
                      ↺
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'buttons' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ color: 'var(--folio-ink-muted)' }}>{t('drive.buttonsHint')}</div>
              {[...draft.buttonBar, ...ALL_BUTTON_BAR_IDS.filter((id) => !draft.buttonBar.includes(id))].map((id) => {
                const idx = draft.buttonBar.indexOf(id);
                const shown = idx >= 0;
                return (
                  <div key={id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6, border: '1px solid var(--folio-border-light)', borderRadius: 4, opacity: shown ? 1 : 0.6 }}>
                    <input type="checkbox" data-testid={`drive-btnbar-${id}`} checked={shown} onChange={() => toggleButton(id)} />
                    <span style={{ flex: 1 }}>{t(BUTTON_LABEL_KEYS[id])}</span>
                    <button type="button" aria-label={t('drive.moveUp')} data-testid={`drive-btnbar-up-${id}`} disabled={!shown || idx === 0} onClick={() => setDraft({ ...draft, buttonBar: moveItem(draft.buttonBar, idx, -1) })} style={qBtn}>↑</button>
                    <button type="button" aria-label={t('drive.moveDown')} disabled={!shown || idx === draft.buttonBar.length - 1} onClick={() => setDraft({ ...draft, buttonBar: moveItem(draft.buttonBar, idx, 1) })} style={qBtn}>↓</button>
                  </div>
                );
              })}
            </div>
          )}

  
        {tab === 'customColumns' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.customColumnsHint')}</span>
              <button
                type="button"
                data-testid="drive-settings-add-colset"
                onClick={() =>
                  setDraft({
                    ...draft,
                    customColumnSets: [
                      ...draft.customColumnSets,
                      { id: `cset-${Date.now()}`, name: `Custom ${draft.customColumnSets.length + 1}`, fields: ['name', 'ext', 'size', 'attributes'] },
                    ],
                  })
                }
              >
                + {t('drive.addColumnSet')}
              </button>
            </div>
            {draft.customColumnSets.map((set, idx) => (
              <div key={set.id} style={{ border: '1px solid var(--folio-border)', borderRadius: 6, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="text"
                    value={set.name}
                    onChange={(e) => {
                      const next = [...draft.customColumnSets];
                      next[idx] = { ...set, name: e.target.value };
                      setDraft({ ...draft, customColumnSets: next });
                    }}
                    style={{ flex: 1, padding: '3px 6px' }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, customColumnSets: draft.customColumnSets.filter((_, i) => i !== idx) })
                    }
                  >
                    {t('drive.delete')}
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11 }}>
                  {ALL_CUSTOM_FIELDS.map((field) => {
                    const checked = set.fields.includes(field);
                    return (
                      <label key={field} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={field === 'name'}
                          onChange={() => {
                            const nextFields: CustomColumnFieldId[] = checked
                              ? set.fields.filter((f) => f !== field)
                              : [...set.fields, field];
                            const next = [...draft.customColumnSets];
                            next[idx] = { ...set, fields: nextFields };
                            setDraft({ ...draft, customColumnSets: next });
                          }}
                        />
                        {field}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'userTools' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: 12 }}>{t('drive.userButtonsTitle')}</strong>
                <button
                  type="button"
                  data-testid="drive-settings-add-userbtn"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      userButtons: [
                        ...draft.userButtons,
                        { id: `ubtn-${Date.now()}`, label: 'Tool', icon: '⚡', tooltip: '', command: '', params: '%P%N', startPath: '' },
                      ],
                    })
                  }
                >
                  + {t('drive.addUserButton')}
                </button>
              </div>
              <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)', marginBottom: 6 }}>
                {t('drive.placeholdersHint')}
              </div>
              {draft.userButtons.map((btn, idx) => (
                <div key={btn.id} style={{ display: 'grid', gridTemplateColumns: '44px 1fr 1fr 1fr auto', gap: 4, marginBottom: 4 }}>
                  <input
                    type="text"
                    value={btn.icon}
                    placeholder="⚡"
                    onChange={(e) => {
                      const next = [...draft.userButtons];
                      next[idx] = { ...btn, icon: e.target.value };
                      setDraft({ ...draft, userButtons: next });
                    }}
                  />
                  <input
                    type="text"
                    value={btn.label}
                    placeholder="Label"
                    onChange={(e) => {
                      const next = [...draft.userButtons];
                      next[idx] = { ...btn, label: e.target.value };
                      setDraft({ ...draft, userButtons: next });
                    }}
                  />
                  <input
                    type="text"
                    value={btn.command}
                    placeholder="Command"
                    onChange={(e) => {
                      const next = [...draft.userButtons];
                      next[idx] = { ...btn, command: e.target.value };
                      setDraft({ ...draft, userButtons: next });
                    }}
                  />
                  <input
                    type="text"
                    value={btn.params}
                    placeholder="%P %N %S"
                    onChange={(e) => {
                      const next = [...draft.userButtons];
                      next[idx] = { ...btn, params: e.target.value };
                      setDraft({ ...draft, userButtons: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, userButtons: draft.userButtons.filter((_, i) => i !== idx) })}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: 12 }}>{t('drive.startMenuTitle')}</strong>
                <button
                  type="button"
                  data-testid="drive-settings-add-startitem"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      startMenu: [
                        ...draft.startMenu,
                        { id: `sm-${Date.now()}`, label: 'Action', submenu: '', hotkey: '', command: '', params: '%P%N', startPath: '' },
                      ],
                    })
                  }
                >
                  + {t('drive.addStartMenuItem')}
                </button>
              </div>
              {draft.startMenu.map((item, idx) => (
                <div key={item.id} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr 1fr 80px auto', gap: 4, marginBottom: 4 }}>
                  <input
                    type="text"
                    value={item.label}
                    placeholder="Label"
                    onChange={(e) => {
                      const next = [...draft.startMenu];
                      next[idx] = { ...item, label: e.target.value };
                      setDraft({ ...draft, startMenu: next });
                    }}
                  />
                  <input
                    type="text"
                    value={item.submenu}
                    placeholder="Submenu"
                    onChange={(e) => {
                      const next = [...draft.startMenu];
                      next[idx] = { ...item, submenu: e.target.value };
                      setDraft({ ...draft, startMenu: next });
                    }}
                  />
                  <input
                    type="text"
                    value={item.command}
                    placeholder="Command"
                    onChange={(e) => {
                      const next = [...draft.startMenu];
                      next[idx] = { ...item, command: e.target.value };
                      setDraft({ ...draft, startMenu: next });
                    }}
                  />
                  <input
                    type="text"
                    value={item.params}
                    placeholder="%P %N %S"
                    onChange={(e) => {
                      const next = [...draft.startMenu];
                      next[idx] = { ...item, params: e.target.value };
                      setDraft({ ...draft, startMenu: next });
                    }}
                  />
                  <input
                    type="text"
                    value={item.hotkey}
                    placeholder="Alt+1"
                    onChange={(e) => {
                      const next = [...draft.startMenu];
                      next[idx] = { ...item, hotkey: e.target.value };
                      setDraft({ ...draft, startMenu: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, startMenu: draft.startMenu.filter((_, i) => i !== idx) })}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'importExport' && (
            <>
              <textarea
                data-testid="drive-settings-json"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                rows={12}
                spellCheck={false}
                style={{ width: '100%', fontFamily: 'monospace', fontSize: 11, padding: 8, borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)' }}
              />
              {error && <div data-testid="drive-settings-import-error" style={{ color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
              {notice && <div data-testid="drive-settings-import-notice" style={{ color: 'var(--folio-ink-muted)' }}>{notice}</div>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" data-testid="drive-settings-import" onClick={() => applyImportText(jsonText)} style={qBtn}>{t('drive.importJson')}</button>
                <button type="button" data-testid="drive-settings-import-file" onClick={() => fileRef.current?.click()} style={qBtn}>{t('drive.importJsonFile')}</button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  data-testid="drive-settings-import-input"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    void file.text().then((text) => {
                      setJsonText(text);
                      applyImportText(text);
                    });
                  }}
                />
                <button type="button" data-testid="drive-settings-export" onClick={downloadExport} style={qBtn}>{t('drive.exportJson')}</button>
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--folio-border-light)', paddingTop: 8 }}>
          <button
            type="button"
            data-testid="drive-settings-reset"
            onClick={() => {
              const def = structuredClone(DEFAULT_DRIVE_SETTINGS);
              setDraft(def);
              setJsonText(exportSettingsJson(def));
              setError(null);
              setNotice(null);
            }}
            style={qBtn}
          >
            {t('drive.resetDefaults')}
          </button>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {issues.length > 0 && <span style={{ color: 'var(--folio-danger, #dc2626)' }}>{t('drive.hotkeyFixConflicts')}</span>}
            <button type="button" onClick={onClose} style={qBtn}>{t('drive.cancel')}</button>
            <button type="button" data-testid="drive-settings-save" disabled={issues.length > 0} onClick={save} style={{ ...pBtn, opacity: issues.length ? 0.5 : 1 }}>
              {t('drive.settingsSave')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const inp: React.CSSProperties = { width: '100%', padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, marginTop: 2 };
const qBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
