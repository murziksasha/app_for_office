import type React from 'react';
import { ALL_CUSTOM_FIELDS, type CustomColumnFieldId, type CustomColumnSet } from './metadata';
import type { StartMenuItem, UserButton } from './userCommands';

export type DriveThemeId = 'default' | 'classic-blue' | 'dark-commander' | 'high-contrast';

export type DriveColumnId = 'name' | 'ext' | 'size' | 'date';

export interface DriveColumnConfig {
  id: DriveColumnId;
  visible: boolean;
  width: number; // fr units (e.g. 1.4, 0.4, 0.6, 1.0)
}

export type ButtonBarId =
  | 'f3'
  | 'f4'
  | 'f5'
  | 'f6'
  | 'f7'
  | 'f8'
  | 'exit'
  | 'extract'
  | 'pack'
  | 'batchRename'
  | 'checksum'
  | 'search';

export type HotkeyAction =
  | 'view'
  | 'edit'
  | 'copy'
  | 'move'
  | 'mkdir'
  | 'del'
  | 'search'
  | 'swapPanes'
  | 'quickView'
  | 'treeView'
  | 'branchView'
  | 'multiRename'
  | 'remoteConnect';

export type DriveHotkeys = Record<HotkeyAction, string>;

export interface DriveSettings {
  theme: DriveThemeId;
  accentColor: string;
  fontFamily: 'system' | 'monospace' | 'sans';
  fontSize: number;
  columns: DriveColumnConfig[];
  buttonBar: ButtonBarId[];
  hotkeys: DriveHotkeys;
  userButtons: UserButton[];
  startMenu: StartMenuItem[];
  customColumnSets: CustomColumnSet[];
}

export const HOTKEY_ACTIONS: HotkeyAction[] = [
  'view',
  'edit',
  'copy',
  'move',
  'mkdir',
  'del',
  'search',
  'swapPanes',
  'quickView',
  'treeView',
  'branchView',
  'multiRename',
  'remoteConnect',
];

export const ALL_BUTTON_BAR_IDS: ButtonBarId[] = [
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'f8',
  'exit',
  'extract',
  'pack',
  'batchRename',
  'checksum',
  'search',
];

export const DEFAULT_DRIVE_SETTINGS: DriveSettings = {
  theme: 'default',
  accentColor: '',
  fontFamily: 'system',
  fontSize: 12,
  columns: [
    { id: 'name', visible: true, width: 1.4 },
    { id: 'ext', visible: true, width: 0.4 },
    { id: 'size', visible: true, width: 0.6 },
    { id: 'date', visible: true, width: 1.0 },
  ],
  buttonBar: [...ALL_BUTTON_BAR_IDS],
  hotkeys: {
    view: 'F3',
    edit: 'F4',
    copy: 'F5',
    move: 'F6',
    mkdir: 'F7',
    del: 'F8',
    search: 'Alt+F7',
    swapPanes: 'Ctrl+U',
    quickView: 'Ctrl+Q',
    treeView: 'Ctrl+F8',
    branchView: 'Ctrl+B',
    multiRename: 'Ctrl+M',
    remoteConnect: 'Ctrl+F',
  },
  userButtons: [],
  startMenu: [],
  customColumnSets: [],
};

export const SETTINGS_STORAGE_KEY = 'folio_drive_settings_v1';
export const SETTINGS_EXPORT_FORMAT = 'folio-drive-settings';

const VALID_THEMES = new Set<DriveThemeId>(['default', 'classic-blue', 'dark-commander', 'high-contrast']);
const VALID_FONTS = new Set(['system', 'monospace', 'sans']);
const VALID_COLS = new Set<DriveColumnId>(['name', 'ext', 'size', 'date']);
const VALID_BUTTONS = new Set<ButtonBarId>(ALL_BUTTON_BAR_IDS);

// ---------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS']);

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  del: 'Delete',
  delete: 'Delete',
  ins: 'Insert',
  insert: 'Insert',
  space: 'Space',
  ' ': 'Space',
  spacebar: 'Space',
  pgup: 'PageUp',
  pageup: 'PageUp',
  pgdn: 'PageDown',
  pagedown: 'PageDown',
  left: 'ArrowLeft',
  arrowleft: 'ArrowLeft',
  right: 'ArrowRight',
  arrowright: 'ArrowRight',
  up: 'ArrowUp',
  arrowup: 'ArrowUp',
  down: 'ArrowDown',
  arrowdown: 'ArrowDown',
  return: 'Enter',
  enter: 'Enter',
  backspace: 'Backspace',
  home: 'Home',
  end: 'End',
  tab: 'Tab',
  plus: '+',
  comma: ',',
};

function canonicalKey(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower.toUpperCase();
  if (raw.length === 1) return raw.toUpperCase();
  return null;
}

/** Canonical form: modifiers in Ctrl, Alt, Shift order, then the key (e.g. "Ctrl+Shift+F"). Null if invalid. */
export function normalizeHotkey(combo: string): string | null {
  if (typeof combo !== 'string') return null;
  let text = combo.trim();
  if (!text) return null;
  // Allow "+" itself as the key ("Ctrl++").
  let keyRaw: string;
  let modParts: string[];
  if (text === '+') {
    keyRaw = '+';
    modParts = [];
  } else if (text.endsWith('++')) {
    keyRaw = '+';
    modParts = text.slice(0, -2).split('+');
  } else {
    const parts = text.split('+').map((p) => p.trim());
    keyRaw = parts.pop() ?? '';
    modParts = parts;
  }
  if (!keyRaw) return null;
  let ctrl = false;
  let alt = false;
  let shift = false;
  for (const mod of modParts) {
    const m = mod.toLowerCase();
    if (m === 'ctrl' || m === 'control' || m === 'cmd' || m === 'meta') ctrl = true;
    else if (m === 'alt') alt = true;
    else if (m === 'shift') shift = true;
    else return null;
  }
  const key = canonicalKey(keyRaw);
  if (!key) return null;
  return [...(ctrl ? ['Ctrl'] : []), ...(alt ? ['Alt'] : []), ...(shift ? ['Shift'] : []), key].join('+');
}

/** Canonical combo for a keyboard event, or null for modifier-only presses. */
export function hotkeyFromEvent(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const key = event.key === ' ' ? 'Space' : canonicalKey(event.key);
  if (!key) return null;
  return [
    ...(event.ctrlKey || event.metaKey ? ['Ctrl'] : []),
    ...(event.altKey ? ['Alt'] : []),
    ...(event.shiftKey ? ['Shift'] : []),
    key,
  ].join('+');
}

export function matchesHotkey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, combo: string): boolean {
  const want = normalizeHotkey(combo);
  if (!want) return false;
  return hotkeyFromEvent(event) === want;
}

/** Combos the File drive uses for navigation or fixed commands; they cannot be reassigned. */
export const RESERVED_HOTKEYS: string[] = [
  'Tab', 'Shift+Tab', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Enter', 'Escape', 'Backspace', 'Insert', 'Space', 'Delete',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Shift+PageUp', 'Shift+PageDown',
  'F2', 'Shift+F2', 'Shift+F4', 'Shift+F6', 'Shift+F8', 'Alt+F4', 'Alt+F5', 'Alt+F9', 'Alt+Enter', 'Alt+F1', 'Alt+F2',
  'Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowDown',
  'Ctrl+T', 'Ctrl+W', 'Ctrl+D', 'Ctrl+H', 'Ctrl+S', 'Ctrl+A', 'Ctrl+Shift+F',
  'Ctrl+F1', 'Ctrl+F2', 'Ctrl+Shift+F1', 'Ctrl+F3', 'Ctrl+F4', 'Ctrl+F5', 'Ctrl+F6',
  'Ctrl+ArrowLeft', 'Ctrl+ArrowRight', 'Ctrl+\\', 'Ctrl+PageUp', 'Ctrl+,',
  '+', '-', '*',
].map((c) => normalizeHotkey(c) ?? c);

export type HotkeyIssue =
  | { kind: 'invalid'; action: HotkeyAction }
  | { kind: 'duplicate'; action: HotkeyAction; other: HotkeyAction; combo: string }
  | { kind: 'reserved'; action: HotkeyAction; combo: string };

export function validateHotkeys(hotkeys: DriveHotkeys): HotkeyIssue[] {
  const issues: HotkeyIssue[] = [];
  const seen = new Map<string, HotkeyAction>();
  for (const action of HOTKEY_ACTIONS) {
    const combo = normalizeHotkey(hotkeys[action] ?? '');
    if (!combo) {
      issues.push({ kind: 'invalid', action });
      continue;
    }
    if (RESERVED_HOTKEYS.includes(combo)) issues.push({ kind: 'reserved', action, combo });
    const other = seen.get(combo);
    if (other) issues.push({ kind: 'duplicate', action, other, combo });
    else seen.set(combo, action);
  }
  return issues;
}

/** Returns the configurable action bound to this event, if any. */
export function findHotkeyAction(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, hotkeys: DriveHotkeys): HotkeyAction | null {
  const combo = hotkeyFromEvent(event);
  if (!combo) return null;
  for (const action of HOTKEY_ACTIONS) {
    if (normalizeHotkey(hotkeys[action]) === combo) return action;
  }
  return null;
}

/** True when the event is one of the built-in default combos of a configurable action (used to suppress a default that was rebound). */
export function isDefaultHotkeyOfConfigurableAction(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  return findHotkeyAction(event, DEFAULT_DRIVE_SETTINGS.hotkeys) !== null;
}

// ---------------------------------------------------------------------------
// Sanitize / persistence / import-export
// ---------------------------------------------------------------------------

export function sanitizeDriveSettings(raw: unknown): DriveSettings {
  const defaults = (): DriveSettings => structuredClone(DEFAULT_DRIVE_SETTINGS);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults();
  const obj = raw as Record<string, unknown>;
  const theme: DriveThemeId = VALID_THEMES.has(obj.theme as DriveThemeId) ? (obj.theme as DriveThemeId) : 'default';
  const accentColor = typeof obj.accentColor === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(obj.accentColor.trim()) ? obj.accentColor.trim() : '';
  const fontFamily = VALID_FONTS.has(String(obj.fontFamily)) ? (obj.fontFamily as DriveSettings['fontFamily']) : 'system';
  const fontSize = typeof obj.fontSize === 'number' && Number.isFinite(obj.fontSize) && obj.fontSize >= 10 && obj.fontSize <= 18 ? Math.round(obj.fontSize) : 12;

  let columns = defaults().columns;
  if (Array.isArray(obj.columns)) {
    const seen = new Set<DriveColumnId>();
    const parsed: DriveColumnConfig[] = [];
    for (const item of obj.columns) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      const id = c.id as DriveColumnId;
      if (!VALID_COLS.has(id) || seen.has(id)) continue;
      seen.add(id);
      parsed.push({
        id,
        visible: id === 'name' ? true : c.visible !== false,
        width: typeof c.width === 'number' && Number.isFinite(c.width) && c.width >= 0.2 && c.width <= 4 ? Number(c.width.toFixed(2)) : 1,
      });
    }
    for (const def of DEFAULT_DRIVE_SETTINGS.columns) {
      if (!seen.has(def.id)) parsed.push({ ...def });
    }
    columns = parsed;
  }

  let buttonBar = [...ALL_BUTTON_BAR_IDS];
  if (Array.isArray(obj.buttonBar)) {
    buttonBar = [...new Set(obj.buttonBar.filter((b): b is ButtonBarId => VALID_BUTTONS.has(b as ButtonBarId)))];
  }

  const hotkeys: DriveHotkeys = { ...DEFAULT_DRIVE_SETTINGS.hotkeys };
  if (obj.hotkeys && typeof obj.hotkeys === 'object') {
    const hk = obj.hotkeys as Record<string, unknown>;
    for (const action of HOTKEY_ACTIONS) {
      const value = hk[action];
      const normalized = typeof value === 'string' ? normalizeHotkey(value) : null;
      if (normalized) hotkeys[action] = normalized;
    }
  }
  // Drop conflicting bindings back to defaults so a hand-edited file can never make a key ambiguous.
  if (validateHotkeys(hotkeys).length) {
    const candidate = { ...hotkeys };
    for (const action of HOTKEY_ACTIONS) {
      const issues = validateHotkeys(candidate);
      if (!issues.some((i) => i.action === action || (i.kind === 'duplicate' && i.other === action))) continue;
      candidate[action] = DEFAULT_DRIVE_SETTINGS.hotkeys[action];
    }
    for (const action of HOTKEY_ACTIONS) hotkeys[action] = candidate[action];
    if (validateHotkeys(hotkeys).length) Object.assign(hotkeys, DEFAULT_DRIVE_SETTINGS.hotkeys);
  }

  const validFieldSet = new Set<string>(ALL_CUSTOM_FIELDS);
  const userButtons: UserButton[] = Array.isArray(obj.userButtons)
    ? obj.userButtons
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .map((b, idx) => ({
          id: typeof b.id === 'string' && b.id.trim() ? b.id.trim() : `btn-${idx}`,
          label: typeof b.label === 'string' ? b.label.slice(0, 60) : '',
          icon: typeof b.icon === 'string' ? b.icon.slice(0, 8) : '⚡',
          tooltip: typeof b.tooltip === 'string' ? b.tooltip.slice(0, 160) : '',
          command: typeof b.command === 'string' ? b.command.slice(0, 300) : '',
          params: typeof b.params === 'string' ? b.params.slice(0, 300) : '',
          startPath: typeof b.startPath === 'string' ? b.startPath.slice(0, 300) : '',
        }))
        .filter((b) => b.command.trim().length > 0)
    : [];

  const startMenu: StartMenuItem[] = Array.isArray(obj.startMenu)
    ? obj.startMenu
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m, idx) => ({
          id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `menu-${idx}`,
          label: typeof m.label === 'string' ? m.label.slice(0, 80) : '',
          submenu: typeof m.submenu === 'string' ? m.submenu.slice(0, 60) : '',
          hotkey: typeof m.hotkey === 'string' ? normalizeHotkey(m.hotkey) ?? '' : '',
          command: typeof m.command === 'string' ? m.command.slice(0, 300) : '',
          params: typeof m.params === 'string' ? m.params.slice(0, 300) : '',
          startPath: typeof m.startPath === 'string' ? m.startPath.slice(0, 300) : '',
        }))
        .filter((m) => m.label.trim().length > 0 && m.command.trim().length > 0)
    : [];

  const customColumnSets: CustomColumnSet[] = Array.isArray(obj.customColumnSets)
    ? obj.customColumnSets
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s, idx) => {
          const rawFields = Array.isArray(s.fields)
            ? s.fields.filter((f): f is CustomColumnFieldId => typeof f === 'string' && validFieldSet.has(f))
            : [];
          const dedup = [...new Set<CustomColumnFieldId>(['name', ...rawFields])];
          return {
            id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `cset-${idx}`,
            name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 60) : `Custom ${idx + 1}`,
            fields: dedup,
          };
        })
    : [];

  return { theme, accentColor, fontFamily, fontSize, columns, buttonBar, hotkeys, userButtons, startMenu, customColumnSets };
}

export function loadDriveSettings(): DriveSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return structuredClone(DEFAULT_DRIVE_SETTINGS);
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_DRIVE_SETTINGS);
    return sanitizeDriveSettings(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_DRIVE_SETTINGS);
  }
}

export function saveDriveSettings(settings: DriveSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function exportSettingsJson(settings: DriveSettings): string {
  return JSON.stringify({ format: SETTINGS_EXPORT_FORMAT, version: 1, ...settings }, null, 2);
}

export class SettingsImportError extends Error {
  constructor(public readonly code: 'parse' | 'shape' | 'format') {
    super(code);
  }
}

/** Parses exported settings JSON. Throws SettingsImportError for malformed input; unknown values are sanitized. */
export function importSettingsJson(json: string): DriveSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SettingsImportError('parse');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new SettingsImportError('shape');
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== undefined && obj.format !== SETTINGS_EXPORT_FORMAT) throw new SettingsImportError('format');
  const known = ['theme', 'accentColor', 'fontFamily', 'fontSize', 'columns', 'buttonBar', 'hotkeys'];
  if (!known.some((k) => k in obj)) throw new SettingsImportError('shape');
  return sanitizeDriveSettings(obj);
}

export function themeStyleVars(settings: DriveSettings): React.CSSProperties {
  const base: Record<string, string> = {};
  if (settings.theme === 'classic-blue') {
    base['--folio-bg'] = '#000080';
    base['--folio-panel'] = '#000066';
    base['--folio-ribbon-bg'] = '#000055';
    base['--folio-ink'] = '#ffff55';
    base['--folio-ink-muted'] = '#aaaaaa';
    base['--folio-border'] = '#55ffff';
    base['--folio-border-light'] = '#00aaaa';
    base['--folio-accent'] = '#00aaaa';
    base['--folio-accent-contrast'] = '#000000';
    base['--folio-hover'] = 'rgba(85, 255, 255, 0.18)';
    base['--folio-bg-alt'] = '#000066';
    base['--folio-bg-subtle'] = '#000055';
    base['--folio-ink-faint'] = '#c8c8c8';
    base['--folio-badge-doc-bg'] = '#00004d';
    base['--folio-badge-doc-color'] = '#ffff55';
    base['--folio-badge-sheet-bg'] = '#00004d';
    base['--folio-badge-sheet-color'] = '#ffff55';
    base['--folio-badge-slides-bg'] = '#00004d';
    base['--folio-badge-slides-color'] = '#ffff55';
    base['--folio-badge-pdf-bg'] = '#00004d';
    base['--folio-badge-pdf-color'] = '#ffff55';
    base['--folio-amber'] = '#ffff55';
    base['--folio-amber-light'] = '#00004d';
  } else if (settings.theme === 'dark-commander') {
    base['--folio-bg'] = '#18181b';
    base['--folio-panel'] = '#27272a';
    base['--folio-ribbon-bg'] = '#202024';
    base['--folio-ink'] = '#f4f4f5';
    base['--folio-ink-muted'] = '#a1a1aa';
    base['--folio-border'] = '#3f3f46';
    base['--folio-border-light'] = '#2e2e33';
    base['--folio-accent'] = '#3b82f6';
    base['--folio-accent-contrast'] = '#0b1220';
    base['--folio-hover'] = 'rgba(255, 255, 255, 0.08)';
    base['--folio-bg-alt'] = '#121214';
    base['--folio-bg-subtle'] = '#202024';
    base['--folio-ink-faint'] = '#a1a1aa';
  } else if (settings.theme === 'high-contrast') {
    base['--folio-bg'] = '#000000';
    base['--folio-panel'] = '#0a0a0a';
    base['--folio-ribbon-bg'] = '#111111';
    base['--folio-ink'] = '#ffffff';
    base['--folio-ink-muted'] = '#e5e5e5';
    base['--folio-border'] = '#ffffff';
    base['--folio-border-light'] = '#888888';
    base['--folio-accent'] = '#facc15';
    base['--folio-accent-contrast'] = '#000000';
    base['--folio-hover'] = 'rgba(255, 255, 255, 0.2)';
    base['--folio-bg-alt'] = '#000000';
    base['--folio-bg-subtle'] = '#111111';
    base['--folio-ink-faint'] = '#ffffff';
    base['--folio-badge-doc-bg'] = '#000000';
    base['--folio-badge-doc-color'] = '#ffffff';
    base['--folio-badge-sheet-bg'] = '#000000';
    base['--folio-badge-sheet-color'] = '#ffffff';
    base['--folio-badge-slides-bg'] = '#000000';
    base['--folio-badge-slides-color'] = '#ffffff';
    base['--folio-badge-pdf-bg'] = '#000000';
    base['--folio-badge-pdf-color'] = '#ffffff';
  }
  if (settings.accentColor) {
    base['--folio-accent'] = settings.accentColor;
  }
  if (settings.fontFamily === 'monospace') {
    base.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  } else if (settings.fontFamily === 'sans') {
    base.fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  }
  return base as React.CSSProperties;
}
