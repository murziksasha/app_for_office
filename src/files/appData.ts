import { get, set } from 'idb-keyval';
import { isDesktopPlatform } from '../platform';

/**
 * JSON documents shared by the Start screen, Backstage and the file manager.
 * Desktop: `<app data>/folio-state/<name>` through Tauri (portable builds use their own data folder).
 * Browser: IndexedDB, with a localStorage fallback when IndexedDB is unavailable.
 */
export type AppDataName = 'recent_files.json' | 'user_templates.json';

async function desktopInvoke<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function readLocal(name: string): unknown {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(`folio_appdata_${name}`) : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocal(name: string, value: unknown): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(`folio_appdata_${name}`, JSON.stringify(value));
  } catch {
    // quota or private mode
  }
}

export async function readAppData<T>(name: AppDataName): Promise<T | null> {
  if (isDesktopPlatform()) {
    try {
      const raw = await desktopInvoke<string | null>('folio_app_state_read', { name });
      if (raw != null) return JSON.parse(raw) as T;
      return null;
    } catch (err) {
      console.warn('Failed to read app data', name, err);
    }
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      const value = await get<T>(`folio_appdata_${name}`);
      if (value !== undefined) return value;
    } catch {
      // fall through
    }
  }
  return readLocal(name) as T | null;
}

export async function writeAppData(name: AppDataName, value: unknown): Promise<void> {
  if (isDesktopPlatform()) {
    try {
      await desktopInvoke('folio_app_state_write', { name, json: JSON.stringify(value) });
      return;
    } catch (err) {
      console.warn('Failed to write app data', name, err);
    }
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      await set(`folio_appdata_${name}`, value);
      return;
    } catch {
      // fall through
    }
  }
  writeLocal(name, value);
}

const listeners = new Map<string, Set<() => void>>();

export function notifyAppDataChanged(name: AppDataName): void {
  listeners.get(name)?.forEach((fn) => {
    try {
      fn();
    } catch {
      // listener errors must not break writers
    }
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('folio-app-data', { detail: { name } }));
  }
}

export function onAppDataChanged(name: AppDataName, listener: () => void): () => void {
  let set_ = listeners.get(name);
  if (!set_) {
    set_ = new Set();
    listeners.set(name, set_);
  }
  set_.add(listener);
  return () => {
    set_!.delete(listener);
  };
}
