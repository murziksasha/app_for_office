import { FormatFilter, PathStatus, PlatformAdapter, PlatformFileResult, PlatformSaveResult, PortableInfo, SaveTarget } from './types';
import { FORMAT_MIME_TYPES } from './browser';
import { dropHitsTarget, emitHomeDrag, measureHomeDropTarget } from '../shell/dropTarget';

interface RustFilePayload {
  path: string;
  name: string;
  bytes: number[];
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, any>): Promise<T> {
  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__?.invoke) {
    return (window as any).__TAURI_INTERNALS__.invoke(cmd, args);
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function payloadToFile(res: RustFilePayload): PlatformFileResult {
  const ext = res.name.split('.').pop()?.toLowerCase() || '';
  const mime = FORMAT_MIME_TYPES[ext]?.mime || 'application/octet-stream';
  const file = new File([new Uint8Array(res.bytes)], res.name, { type: mime });
  return { file, name: res.name, path: res.path };
}

export class DesktopPlatformAdapter implements PlatformAdapter {
  readonly isDesktop = true;

  async pickFiles(): Promise<PlatformFileResult[]> {
    const rows = await tauriInvoke<RustFilePayload[]>('folio_pick_open');
    return (rows || []).map(payloadToFile);
  }

  async pickFile(): Promise<PlatformFileResult | null> {
    const files = await this.pickFiles();
    return files[0] ?? null;
  }

  async pickSaveTarget(fileName: string, filters: FormatFilter[]): Promise<SaveTarget | null> {
    const rustFilters = (filters || []).map((f) => ({
      name: f.extensions[0] ? `${f.label} (*.${f.extensions[0]})` : f.label,
      extensions: f.extensions,
    }));
    const pickedPath = await tauriInvoke<string | null>('folio_pick_save', {
      defaultName: fileName,
      filters: rustFilters,
    });
    if (!pickedPath) return null;
    return { path: pickedPath, name: pickedPath.split(/[\\/]/).pop() || fileName };
  }

  async pathStatus(path: string): Promise<PathStatus | null> {
    const status = await tauriInvoke<{
      exists: boolean;
      parent_exists: boolean;
      modified_ms: number | null;
      len: number | null;
    }>('folio_path_status', { path });
    return {
      exists: status.exists,
      parentExists: status.parent_exists,
      modifiedMs: status.modified_ms,
      len: status.len,
    };
  }

  async allowPath(path: string): Promise<void> {
    await tauriInvoke('folio_allow_path', { path });
  }

  async takeLaunchPaths(): Promise<string[]> {
    return tauriInvoke<string[]>('folio_take_launch_paths');
  }

  async choose(title: string, message: string, buttons: string[]): Promise<string | null> {
    return tauriInvoke<string | null>('folio_choose', { title, message, buttons });
  }

  async saveFile(
    data: Blob | ArrayBuffer | Uint8Array | string,
    fileName: string,
    format: string,
    options?: { handle?: FileSystemFileHandle; path?: string }
  ): Promise<PlatformSaveResult> {
    let targetPath = options?.path;

    // 1. If path is not set (e.g. Save As or new document), prompt user with native save dialog
    if (!targetPath) {
      const pickedPath = await tauriInvoke<string | null>('folio_pick_save', {
        defaultName: fileName,
        format,
      });

      if (!pickedPath) {
        // User cancelled save dialog
        return { success: false, newFileName: fileName };
      }
      targetPath = pickedPath;
    }

    // 2. Prepare byte payload
    let bytes: number[];
    if (data instanceof Blob) {
      const ab = await data.arrayBuffer();
      bytes = Array.from(new Uint8Array(ab));
    } else if (data instanceof ArrayBuffer) {
      bytes = Array.from(new Uint8Array(data));
    } else if (data instanceof Uint8Array) {
      bytes = Array.from(data);
    } else {
      bytes = Array.from(new TextEncoder().encode(String(data)));
    }

    // 3. Write via Rust folio_write command (validated by Rust process allow-list)
    await tauriInvoke('folio_write', {
      path: targetPath,
      bytes,
    });

    const newFileName = targetPath.split(/[\\/]/).pop() || fileName;
    return {
      success: true,
      path: targetPath,
      newFileName,
    };
  }

  async readFile(path: string): Promise<PlatformFileResult> {
    const res = await tauriInvoke<RustFilePayload>('folio_read', { path });
    const ext = res.name.split('.').pop()?.toLowerCase() || '';
    const mime = FORMAT_MIME_TYPES[ext]?.mime || 'application/octet-stream';
    const u8 = new Uint8Array(res.bytes);
    const file = new File([u8], res.name, { type: mime });

    return {
      file,
      name: res.name,
      path: res.path,
    };
  }

  async setWindowTitle(title: string): Promise<void> {
    try {
      if (typeof window !== 'undefined') {
        document.title = title;
      }
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().setTitle(title);
    } catch  {
      // In tests or non-window environments
      if (typeof document !== 'undefined') {
        document.title = title;
      }
    }
  }

  setupCloseGuard(isDirty: () => boolean, confirmClose?: () => Promise<boolean>): () => void {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const appWindow = getCurrentWindow();
        const stop = await appWindow.onCloseRequested(async (event) => {
          event.preventDefault();
          const allow = confirmClose ? await confirmClose() : !isDirty();
          if (allow) await appWindow.destroy();
        });
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      } catch  {
        if (disposed) return;
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
          if (isDirty()) {
            e.preventDefault();
            e.returnValue = 'You have unsaved changes.';
            return e.returnValue;
          }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        unlisten = () => window.removeEventListener('beforeunload', handleBeforeUnload);
      }
    })();

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }

  async userRegion(): Promise<string | null> {
    const region = await tauriInvoke<string>('folio_user_region');
    const trimmed = (region || '').trim();
    return trimmed || null;
  }

  setupFileDropHandler(onFiles: (files: PlatformFileResult[]) => void): () => void {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        const webview = getCurrentWebview();
        const stop = await webview.onDragDropEvent(async (event) => {
          if (event.payload.type === 'leave') {
            emitHomeDrag(false);
            return;
          }
          const box = measureHomeDropTarget();
          const ratio = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
          const hit = dropHitsTarget(event.payload.position, box, ratio);
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            emitHomeDrag(hit);
            return;
          }
          emitHomeDrag(false);
          if (event.payload.type !== 'drop' || !event.payload.paths?.length || !hit) return;
          const loaded: PlatformFileResult[] = [];
          for (const targetPath of event.payload.paths) {
            try {
              await this.allowPath(targetPath);
              loaded.push(await this.readFile(targetPath));
            } catch (err) {
              console.error('Failed to read dropped file in desktop:', err);
            }
          }
          if (loaded.length) onFiles(loaded);
        });
        if (disposed) {
          await stop();
        } else {
          unlisten = () => {
            void stop();
          };
        }
      } catch (err) {
        console.warn('Could not register Tauri file drop listener:', err);
      }
    })();

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }

  setupOpenRequestHandler(onOpen: (paths: string[]) => void): () => void {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stop = await listen<{ paths?: string[]; path?: string }>('folio://open-files', (event) => {
          const paths = event.payload?.paths || (event.payload?.path ? [event.payload.path] : []);
          if (paths.length) onOpen(paths);
        });
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      } catch (err) {
        console.warn('Could not register Tauri open-file listener:', err);
      }
    })();

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }

  async pickFontFiles(): Promise<PlatformFileResult[]> {
    const rows = await tauriInvoke<RustFilePayload[]>('folio_pick_fonts');
    return (rows || []).map(payloadToFile);
  }

  async fontList(): Promise<string> {
    return tauriInvoke<string>('folio_font_list');
  }

  async fontPut(indexJson: string, files: Array<{ fileName: string; bytes: Uint8Array }>): Promise<void> {
    await tauriInvoke('folio_font_put', {
      indexJson,
      files: files.map((file) => ({
        fileName: file.fileName,
        bytes: Array.from(file.bytes),
      })),
    });
  }

  async fontRead(fileName: string): Promise<Uint8Array> {
    const bytes = await tauriInvoke<number[]>('folio_font_read', { fileName });
    return new Uint8Array(bytes);
  }

  async fontRemove(family: string): Promise<void> {
    await tauriInvoke('folio_font_remove', { family });
  }

  async registerOpenPaths(paths: string[]): Promise<void> {
    await tauriInvoke('folio_register_window_paths', { paths });
  }

  async findPathOwner(path: string): Promise<string | null> {
    return tauriInvoke<string | null>('folio_find_path_owner', { path });
  }

  async focusWindow(label: string, path?: string): Promise<boolean> {
    return tauriInvoke<boolean>('folio_focus_window', { label, path: path ?? null });
  }

  async detachTab(payloadJson: string, title: string): Promise<string | null> {
    return tauriInvoke<string>('folio_detach_tab', { payloadJson, title });
  }

  async takeDetachedPayload(): Promise<string | null> {
    return tauriInvoke<string | null>('folio_take_window_payload');
  }

  async createAuxWindow(mode: string, title: string, payloadJson: string, fullscreen?: boolean): Promise<string | null> {
    return tauriInvoke<string>('folio_create_aux_window', {
      mode,
      title,
      payloadJson,
      fullscreen: Boolean(fullscreen),
    });
  }

  async emitSyncEvent(channel: string, payload: unknown): Promise<void> {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit('folio://sync', { channel, payload, id });
    } catch {
      // fallback silently
    }
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(`folio_sync_${channel}`);
        bc.postMessage({ payload, id });
        bc.close();
      }
    } catch {
      // ignore
    }
  }

  onSyncEvent(channel: string, handler: (payload: unknown) => void): () => void {
    const seen = new Set<string>();
    const deliver = (payload: unknown, id?: string) => {
      if (id) {
        if (seen.has(id)) return;
        seen.add(id);
        if (seen.size > 200) seen.clear();
      }
      handler(payload);
    };

    let unlistenTauri: (() => void) | undefined;
    let disposed = false;
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stop = await listen<{ channel: string; payload: unknown; id?: string }>('folio://sync', (ev) => {
          if (ev.payload?.channel === channel) deliver(ev.payload.payload, ev.payload.id);
        });
        if (disposed) {
          stop();
        } else {
          unlistenTauri = stop;
        }
      } catch {
        // ignore
      }
    })();

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(`folio_sync_${channel}`);
        bc.onmessage = (ev) => deliver(ev.data?.payload, ev.data?.id);
      }
    } catch {
      bc = null;
    }

    return () => {
      disposed = true;
      unlistenTauri?.();
      bc?.close();
    };
  }

  async ocrImageBytes(bytes: Uint8Array): Promise<string> {
    return tauriInvoke<string>('folio_ocr_image_bytes', { bytes: Array.from(bytes) });
  }

  async getPortableInfo(): Promise<PortableInfo> {
    return tauriInvoke<PortableInfo>('folio_portable_info');
  }

  async applyPortableAssociations(categories: string[]): Promise<PortableInfo> {
    return tauriInvoke<PortableInfo>('folio_portable_apply_associations', { categories });
  }

  async removePortableAssociations(): Promise<PortableInfo> {
    return tauriInvoke<PortableInfo>('folio_portable_remove_associations');
  }

  async openDataDirectory(): Promise<void> {
    await tauriInvoke('folio_open_data_dir');
  }
}

export const desktopAdapter = new DesktopPlatformAdapter();
