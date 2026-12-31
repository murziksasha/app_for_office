/** Autosave preferences, stored in localStorage under `folio_autosave`. */

export interface AutosaveSettings {
  /** Periodic and on-change recovery snapshots. */
  enabled: boolean;
  /** Seconds between periodic snapshots; also the longest wait after an edit. */
  intervalSec: number;
  /** Also write already-saved files back to their original path. */
  saveToOriginal: boolean;
}

export const AUTOSAVE_SETTINGS_KEY = 'folio_autosave';
export const AUTOSAVE_CHANGE_EVENT = 'folio-autosave-changed';
export const MIN_INTERVAL_SEC = 10;
export const MAX_INTERVAL_SEC = 3600;
export const DEFAULT_AUTOSAVE_SETTINGS: AutosaveSettings = {
  enabled: true,
  intervalSec: 60,
  saveToOriginal: false,
};

export function normalizeAutosaveSettings(raw: unknown): AutosaveSettings {
  const value = raw && typeof raw === 'object' ? (raw as Partial<Record<keyof AutosaveSettings, unknown>>) : {};
  const interval = Number(value.intervalSec);
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_AUTOSAVE_SETTINGS.enabled,
    intervalSec: Number.isFinite(interval)
      ? Math.min(MAX_INTERVAL_SEC, Math.max(MIN_INTERVAL_SEC, Math.round(interval)))
      : DEFAULT_AUTOSAVE_SETTINGS.intervalSec,
    saveToOriginal:
      typeof value.saveToOriginal === 'boolean' ? value.saveToOriginal : DEFAULT_AUTOSAVE_SETTINGS.saveToOriginal,
  };
}

export function readAutosaveSettings(): AutosaveSettings {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(AUTOSAVE_SETTINGS_KEY);
    return normalizeAutosaveSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_AUTOSAVE_SETTINGS };
  }
}

export function writeAutosaveSettings(next: Partial<AutosaveSettings>): AutosaveSettings {
  const merged = normalizeAutosaveSettings({ ...readAutosaveSettings(), ...next });
  try {
    localStorage.setItem(AUTOSAVE_SETTINGS_KEY, JSON.stringify(merged));
  } catch {
    // Storage may be unavailable; the in-memory value still applies for this session.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTOSAVE_CHANGE_EVENT, { detail: merged }));
  }
  return merged;
}

export function subscribeAutosaveSettings(listener: (settings: AutosaveSettings) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = () => listener(readAutosaveSettings());
  window.addEventListener(AUTOSAVE_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(AUTOSAVE_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
