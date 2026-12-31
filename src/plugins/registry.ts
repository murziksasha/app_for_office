/**
 * Installed plugins and saved macros, plus the runtime that starts enabled
 * plugins in sandboxes and collects their ribbon buttons.
 */
import { get, set } from 'idb-keyval';
import type { EditorFacade } from '../extensions/facade';
import type { FolioPluginManifest, FolioPluginPermission } from './api';
import { loadPluginFromFiles, type PluginFileText } from './manifest';
import type { RibbonButtonRegistration } from './host';
import { PluginSandbox } from './sandbox';

export interface InstalledPlugin {
  manifest: FolioPluginManifest;
  code: string;
  enabled: boolean;
  installedAt: number;
}

export interface MacroRecord {
  id: string;
  name: string;
  code: string;
  updatedAt: number;
}

const PLUGINS_KEY = 'folio_plugins_v1';
const MACROS_KEY = 'folio_macros_v1';
const STORAGE_PREFIX = 'folio_plugin_storage:';

let memoryPlugins: InstalledPlugin[] | null = null;
let memoryMacros: MacroRecord[] | null = null;

async function readList<T>(key: string): Promise<T[] | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const value = await get<T[]>(key);
    return Array.isArray(value) ? value : [];
  } catch {
    return null;
  }
}

export async function listPlugins(): Promise<InstalledPlugin[]> {
  const stored = await readList<InstalledPlugin>(PLUGINS_KEY);
  if (stored) return stored;
  return memoryPlugins ? [...memoryPlugins] : [];
}

async function savePlugins(list: InstalledPlugin[]): Promise<void> {
  memoryPlugins = [...list];
  if (typeof indexedDB !== 'undefined') {
    try {
      await set(PLUGINS_KEY, list);
    } catch {
      // keep memory copy
    }
  }
  runtime.scheduleReload();
  emitChange();
}

export async function installPluginFiles(files: PluginFileText[]): Promise<InstalledPlugin> {
  const source = loadPluginFromFiles(files);
  const list = await listPlugins();
  const existing = list.find((p) => p.manifest.id === source.manifest.id);
  const record: InstalledPlugin = {
    manifest: source.manifest,
    code: source.code,
    enabled: existing ? existing.enabled : true,
    installedAt: Date.now(),
  };
  await savePlugins([...list.filter((p) => p.manifest.id !== source.manifest.id), record]);
  return record;
}

export async function setPluginEnabled(id: string, enabled: boolean): Promise<void> {
  const list = await listPlugins();
  await savePlugins(list.map((p) => (p.manifest.id === id ? { ...p, enabled } : p)));
}

export async function removePlugin(id: string): Promise<void> {
  const list = await listPlugins();
  await savePlugins(list.filter((p) => p.manifest.id !== id));
}

export async function listMacros(): Promise<MacroRecord[]> {
  const stored = await readList<MacroRecord>(MACROS_KEY);
  if (stored) return stored;
  return memoryMacros ? [...memoryMacros] : [];
}

async function saveMacros(list: MacroRecord[]): Promise<void> {
  memoryMacros = [...list];
  if (typeof indexedDB !== 'undefined') {
    try {
      await set(MACROS_KEY, list);
    } catch {
      // keep memory copy
    }
  }
  emitChange();
}

export async function saveMacro(macro: { id?: string; name: string; code: string }): Promise<MacroRecord> {
  const list = await listMacros();
  const id = macro.id || 'macro_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const record: MacroRecord = { id, name: macro.name.trim() || 'Macro', code: macro.code, updatedAt: Date.now() };
  await saveMacros([...list.filter((m) => m.id !== id), record]);
  return record;
}

export async function deleteMacro(id: string): Promise<void> {
  await saveMacros((await listMacros()).filter((m) => m.id !== id));
}

// ---- change events -------------------------------------------------------

const listeners = new Set<() => void>();
export function subscribeExtensions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function emitChange(): void {
  listeners.forEach((l) => l());
}

// ---- plugin storage ------------------------------------------------------

const memoryStorage = new Map<string, unknown>();
const pluginStorage = {
  get(owner: string, key: string): unknown {
    const k = STORAGE_PREFIX + owner + ':' + key;
    if (memoryStorage.has(k)) return memoryStorage.get(k);
    try {
      const raw = localStorage.getItem(k);
      return raw == null ? null : JSON.parse(raw);
    } catch {
      return null;
    }
  },
  set(owner: string, key: string, value: unknown): void {
    const k = STORAGE_PREFIX + owner + ':' + key;
    memoryStorage.set(k, value);
    try {
      localStorage.setItem(k, JSON.stringify(value));
    } catch {
      // memory only
    }
  },
};

// ---- reading plugin packages --------------------------------------------

async function desktopInvoke<T>(cmd: string): Promise<T> {
  const internals = (window as any).__TAURI_INTERNALS__;
  if (internals?.invoke) return internals.invoke(cmd);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd);
}

export async function readZipBytes(bytes: ArrayBuffer | Uint8Array): Promise<PluginFileText[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const files: PluginFileText[] = [];
  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    const path = entry.name.replace(/\\/g, '/');
    if (path.split('/').includes('..')) continue;
    if (!/\.(json|js|mjs|txt|md|css|html|svg)$/i.test(path)) continue;
    files.push({ path, text: await entry.async('string') });
  }
  return files;
}

export async function filesFromFileList(list: FileList | File[]): Promise<PluginFileText[]> {
  const files: PluginFileText[] = [];
  for (const file of Array.from(list)) {
    const path = ((file as any).webkitRelativePath as string) || file.name;
    if (/\.zip$/i.test(file.name)) return readZipBytes(await file.arrayBuffer());
    if (!/\.(json|js|mjs|txt|md|css|html|svg)$/i.test(path)) continue;
    files.push({ path, text: await file.text() });
  }
  return files;
}

/** Desktop: native folder picker. Returns null when cancelled. */
export async function pickPluginFolderDesktop(): Promise<PluginFileText[] | null> {
  return desktopInvoke<PluginFileText[] | null>('folio_plugins_pick_folder');
}

/** Desktop: native zip picker. Returns null when cancelled. */
export async function pickPluginZipDesktop(): Promise<PluginFileText[] | null> {
  return desktopInvoke<PluginFileText[] | null>('folio_plugins_pick_zip');
}

// ---- runtime -------------------------------------------------------------

export interface PluginStatus {
  id: string;
  state: 'running' | 'error';
  message?: string;
}

type ButtonListener = (buttons: RibbonButtonRegistration[]) => void;

class PluginRuntime {
  private facade: EditorFacade | null = null;
  private sandboxes = new Map<string, PluginSandbox>();
  private buttons: RibbonButtonRegistration[] = [];
  private statuses = new Map<string, PluginStatus>();
  private buttonListeners = new Set<ButtonListener>();
  private notifyHandler: ((message: string) => void) | null = null;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;

  attach(facade: EditorFacade, notify: (message: string) => void): void {
    this.facade = facade;
    this.notifyHandler = notify;
    void this.reload();
  }

  detach(): void {
    this.stopAll();
    this.facade = null;
  }

  onButtons(listener: ButtonListener): () => void {
    this.buttonListeners.add(listener);
    listener(this.buttons);
    return () => this.buttonListeners.delete(listener);
  }

  getButtons(): RibbonButtonRegistration[] {
    return this.buttons;
  }

  getStatus(id: string): PluginStatus | undefined {
    return this.statuses.get(id);
  }

  scheduleReload(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => void this.reload(), 50);
  }

  private emitButtons(): void {
    this.buttonListeners.forEach((l) => l(this.buttons));
    emitChange();
  }

  private stopAll(): void {
    this.sandboxes.forEach((s) => s.dispose());
    this.sandboxes.clear();
    this.buttons = [];
    this.statuses.clear();
  }

  async reload(): Promise<void> {
    if (!this.facade) return;
    const gen = ++this.generation;
    this.stopAll();
    const plugins = (await listPlugins()).filter((p) => p.enabled);
    for (const plugin of plugins) {
      if (gen !== this.generation) return;
      const id = plugin.manifest.id;
      const sandbox = new PluginSandbox({
        owner: id,
        permissions: plugin.manifest.permissions,
        facade: this.facade,
        storage: pluginStorage,
        notify: (message) => this.notifyHandler?.(plugin.manifest.name + ': ' + message),
        registerButton: (button) => {
          this.buttons = [...this.buttons.filter((b) => !(b.owner === button.owner && b.id === button.id)), button];
          this.emitButtons();
        },
        onLog: (_level, message) => {
          this.statuses.set(id, { id, state: 'error', message });
          emitChange();
        },
      });
      this.sandboxes.set(id, sandbox);
      try {
        await sandbox.load(plugin.code);
        if (!this.statuses.has(id)) this.statuses.set(id, { id, state: 'running' });
      } catch (err) {
        this.statuses.set(id, { id, state: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    }
    this.emitButtons();
  }

  async clickButton(owner: string, id: string): Promise<void> {
    const sandbox = this.sandboxes.get(owner);
    if (!sandbox) throw new Error('Plugin is not running.');
    await sandbox.invokeButton(id);
  }

  /** Runs a macro in a fresh sandbox with the chosen permissions. */
  async runMacro(code: string, permissions: FolioPluginPermission[]): Promise<unknown> {
    if (!this.facade) throw new Error('No editor is open.');
    const sandbox = new PluginSandbox({
      owner: 'macro',
      permissions,
      facade: this.facade,
      storage: pluginStorage,
      notify: (message) => this.notifyHandler?.(message),
    });
    try {
      return await sandbox.runMacro(code);
    } finally {
      sandbox.dispose();
    }
  }
}

export const runtime = new PluginRuntime();

/** Macros get every facade permission: the user wrote and started them. */
export const MACRO_PERMISSIONS: FolioPluginPermission[] = [
  'document:read',
  'document:write',
  'sheet:read',
  'sheet:write',
  'slides:read',
  'slides:write',
  'ui:notify',
  'storage',
];
