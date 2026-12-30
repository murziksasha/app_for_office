export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'folio_theme';
export const THEME_CHANGE_EVENT = 'folio-theme-change';

export function readThemePreference(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): ThemePreference {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    // Storage can be blocked. The interface still follows the system theme.
  }
  return 'system';
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemDark ? 'dark' : 'light';
}


/**
 * Surface and text tokens for each theme. They are written as inline custom
 * properties on <html> so the palette follows the resolved app theme even if a
 * stylesheet rule for [data-theme] is missing, overridden or not matched by the
 * webview. Accent tokens are intentionally not set here: they depend on the
 * open file kind (data-folio-kind) and on File drive themes.
 */
export const THEME_TOKENS: Record<ResolvedTheme, Record<string, string>> = {
  light: {
    '--folio-bg': '#f3f3f3',
    '--folio-bg-alt': '#e8e8e8',
    '--folio-bg-subtle': '#f3f3f3',
    '--folio-panel': '#ffffff',
    '--folio-ribbon-bg': '#fafafa',
    '--folio-ribbon-border': '#d6d6d6',
    '--folio-ink': '#242424',
    '--folio-ink-muted': '#616161',
    '--folio-ink-faint': '#6b6b6b',
    '--folio-border': '#d1d1d1',
    '--folio-border-light': '#ececec',
    '--folio-amber': '#8a5a00',
    '--folio-amber-light': '#fff4ce',
    '--folio-badge-doc-bg': '#e0f2fe',
    '--folio-badge-doc-color': '#0369a1',
    '--folio-badge-sheet-bg': '#dcfce7',
    '--folio-badge-sheet-color': '#15803d',
    '--folio-badge-slides-bg': '#ffedd5',
    '--folio-badge-slides-color': '#c2410c',
    '--folio-badge-pdf-bg': '#fee2e2',
    '--folio-badge-pdf-color': '#b91c1c',
  },
  dark: {
    '--folio-bg': '#1f1f1f',
    '--folio-bg-alt': '#161616',
    '--folio-bg-subtle': '#252525',
    '--folio-panel': '#2b2b2b',
    '--folio-ribbon-bg': '#2b2b2b',
    '--folio-ribbon-border': '#3f3f3f',
    '--folio-ink': '#f3f3f3',
    '--folio-ink-muted': '#d0d0d0',
    '--folio-ink-faint': '#9d9d9d',
    '--folio-border': '#454545',
    '--folio-border-light': '#3a3a3a',
    '--folio-amber': '#fde047',
    '--folio-amber-light': '#3f3508',
    '--folio-badge-doc-bg': '#0e3a5f',
    '--folio-badge-doc-color': '#7cc0f7',
    '--folio-badge-sheet-bg': '#0e3b1c',
    '--folio-badge-sheet-color': '#54b054',
    '--folio-badge-slides-bg': '#5a2416',
    '--folio-badge-slides-color': '#f5997a',
    '--folio-badge-pdf-bg': '#4a1515',
    '--folio-badge-pdf-color': '#f87171',
  },
};

function applyThemeTokens(resolved: ResolvedTheme): void {
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(THEME_TOKENS[resolved])) {
    style.setProperty(name, value);
  }
}

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyTheme(preference: ThemePreference, systemDark = systemPrefersDark()): ResolvedTheme {
  const resolved = resolveTheme(preference, systemDark);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePreference = preference;
    document.documentElement.style.colorScheme = resolved;
    applyThemeTokens(resolved);
  }
  return resolved;
}

export function applyStoredTheme(): ResolvedTheme {
  return applyTheme(readThemePreference());
}

export function setThemePreference(preference: ThemePreference): ResolvedTheme {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // The choice still applies for this visit.
  }
  const resolved = applyTheme(preference);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }
  return resolved;
}

export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => onChange();
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}
