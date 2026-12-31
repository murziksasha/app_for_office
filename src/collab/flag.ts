const COLLAB_FLAG_KEY = 'folio:experimental:collab';
export const COLLAB_FLAG_EVENT = 'folio:collab-flag-change';

/**
 * Experimental collaborative editing feature flag.
 * Defaults to OFF (false) until explicitly enabled in Settings.
 */
export function isCollabEnabled(): boolean {
  try {
    return localStorage.getItem(COLLAB_FLAG_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setCollabEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.setItem(COLLAB_FLAG_KEY, 'true');
    } else {
      localStorage.removeItem(COLLAB_FLAG_KEY);
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(COLLAB_FLAG_EVENT, { detail: { enabled } }));
  }
}
