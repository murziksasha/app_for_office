import {
  PortableInfo,
  DriveCollision,
  DriveChecksum,
  DriveEntry,
  DriveProgress,
  DriveSearchResult,
  ContentSearchMatch,
  DriveCommandOutput,
  DriveVolume,
  FormatFilter,
  PathStatus,
  PlatformAdapter,
  PlatformFileResult,
  PlatformSaveResult,
  SaveTarget,
  ArchiveInfo,
  ArchivePackExOptions,
  ArchiveTestResult,
  NetworkShareInfo,
  RemoteConnectResult,
  RemoteProfileConfig,
  ZipEntryInfo,
  ClipboardFilesInfo,
  RecycleBinItem,
  RecoveryKind,
} from './types';
import { FORMAT_MIME_TYPES } from './browser';
import { emitHomeDrag, homeSurfaceAcceptsDrop, measureHomeDropTarget } from '../shell/dropTarget';
import { t } from '../i18n/instance';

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

function bytesFromInvoke(value: ArrayBuffer | Uint8Array | number[]): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  return new Uint8Array(value);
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
    let unlistenWeb: (() => void) | undefined;
    let unlistenFolio: (() => void) | undefined;
    let disposed = false;
    let lastKey = '';
    let lastAt = 0;
    const take = async (phase: string, paths: string[]) => {
      if (phase === 'leave') {
        emitHomeDrag(false);
        return;
      }
      const home = homeSurfaceAcceptsDrop(measureHomeDropTarget());
      if (phase === 'enter' || phase === 'over') {
        emitHomeDrag(home);
        return;
      }
      emitHomeDrag(false);
      if (phase !== 'drop' || !home || !paths.length) return;
      const key = paths.join('\0');
      const now = Date.now();
      if (key === lastKey && now - lastAt < 1000) return;
      lastKey = key;
      lastAt = now;
      const loaded: PlatformFileResult[] = [];
      const failures: string[] = [];
      for (const targetPath of paths) {
        try {
          await this.allowPath(targetPath);
          loaded.push(await this.readFile(targetPath));
        } catch (err) {
          const name = targetPath.split(/[\\/]/).pop() || targetPath;
          const message = err instanceof Error && err.message ? err.message : t('dialog.couldNotOpen');
          failures.push(`${name}: ${message}`);
        }
      }
      if (loaded.length) onFiles(loaded);
      if (failures.length) {
        try {
          await this.choose(t('dialog.cannotOpen'), failures.join('\n'), ['OK']);
        } catch (err) {
          console.error('Failed to read dropped file in desktop:', err);
        }
      }
    };
    (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stopFolio = await listen<{ phase?: string; paths?: string[] }>('folio://file-drop', (event) => {
          const phase = event.payload?.phase || '';
          const paths = event.payload?.paths || [];
          return take(phase, paths);
        });
        if (disposed) {
          stopFolio();
        } else {
          unlistenFolio = stopFolio;
        }
      } catch {
        // Native folio://file-drop channel is optional when running under webview-only mocks.
      }
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');
        const stopWeb = await getCurrentWebview().onDragDropEvent((event) => {
          const paths = 'paths' in event.payload ? event.payload.paths : [];
          return take(event.payload.type, paths || []);
        });
        if (disposed) {
          stopWeb();
        } else {
          unlistenWeb = stopWeb;
        }
      } catch (err) {
        console.warn('Could not register Tauri file drop listener:', err);
      }
    })();

    return () => {
      disposed = true;
      if (unlistenWeb) void unlistenWeb();
      if (unlistenFolio) void unlistenFolio();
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

  async driveVolumes(): Promise<DriveVolume[] | null> {
    return tauriInvoke<DriveVolume[]>('folio_drive_volumes');
  }

  async drivePickFolder(): Promise<string | null> {
    return tauriInvoke<string | null>('folio_drive_pick_folder');
  }

  async drivePrepare(path: string): Promise<string> {
    return tauriInvoke<string>('folio_drive_prepare', { path });
  }

  async driveGrant(path: string): Promise<string> {
    return tauriInvoke<string>('folio_drive_grant', { path });
  }

  async driveAllowFile(path: string): Promise<string> {
    return tauriInvoke<string>('folio_drive_allow_file', { path });
  }

  async driveList(path: string): Promise<DriveEntry[]> {
    return tauriInvoke<DriveEntry[]>('folio_drive_list', { path });
  }

  async driveMkdir(path: string, name: string): Promise<void> {
    await tauriInvoke('folio_drive_mkdir', { path, name });
  }

  async driveCreateFile(path: string, name: string): Promise<void> {
    await tauriInvoke('folio_drive_create_file', { path, name });
  }

  async driveRename(path: string, name: string): Promise<void> {
    await tauriInvoke('folio_drive_rename', { path, name });
  }

  async driveCopy(sources: string[], destDir: string, collision: DriveCollision): Promise<void> {
    await tauriInvoke('folio_drive_copy', { sources, destDir, collision });
  }

  async driveMove(sources: string[], destDir: string, collision: DriveCollision): Promise<void> {
    await tauriInvoke('folio_drive_move', { sources, destDir, collision });
  }

  async driveCancel(): Promise<void> {
    await tauriInvoke('folio_drive_cancel');
  }

  async driveDelete(paths: string[], permanent: boolean): Promise<void> {
    await tauriInvoke('folio_drive_delete', { paths, permanent });
  }

  async driveSearch(root: string, pattern: string): Promise<DriveSearchResult> {
    return tauriInvoke<DriveSearchResult>('folio_drive_search', { root, pattern });
  }

  async driveSize(path: string): Promise<number> {
    return tauriInvoke<number>('folio_drive_size', { path });
  }

  async driveWriteFile(path: string, bytes: Uint8Array): Promise<void> {
    await tauriInvoke('folio_drive_write_file', { path, bytes: Array.from(bytes) });
  }

  async driveRead(path: string, maxBytes: number): Promise<Uint8Array> {
    const bytes = await tauriInvoke<ArrayBuffer | number[]>('folio_drive_read', { path, maxBytes });
    return bytesFromInvoke(bytes);
  }

  async driveZipList(path: string): Promise<ZipEntryInfo[]> {
    return tauriInvoke<ZipEntryInfo[]>('folio_drive_zip_list', { path });
  }

  async driveZipRead(path: string, name: string, maxBytes: number): Promise<Uint8Array> {
    const bytes = await tauriInvoke<ArrayBuffer | number[]>('folio_drive_zip_read', { path, name, maxBytes });
    return bytesFromInvoke(bytes);
  }

  async driveZipExtract(path: string, names: string[], destDir: string, collision: DriveCollision): Promise<void> {
    await tauriInvoke('folio_drive_zip_extract', { path, names, destDir, collision });
  }

  async driveZipAdd(path: string, prefix: string, sources: string[]): Promise<void> {
    await tauriInvoke('folio_drive_zip_add', { path, prefix, sources });
  }

  async driveZipRemove(path: string, names: string[]): Promise<void> {
    await tauriInvoke('folio_drive_zip_remove', { path, names });
  }

  async driveArchiveList(path: string, password?: string): Promise<ZipEntryInfo[]> {
    return tauriInvoke<ZipEntryInfo[]>('folio_drive_archive_list', { path, password: password ?? null });
  }

  async driveArchiveRead(path: string, name: string, maxBytes: number, password?: string): Promise<Uint8Array> {
    const bytes = await tauriInvoke<ArrayBuffer | number[]>('folio_drive_archive_read', { path, name, maxBytes, password: password ?? null });
    return bytesFromInvoke(bytes);
  }

  async driveArchiveExtract(
    path: string,
    names: string[],
    destDir: string,
    collision: DriveCollision,
    intoStem: boolean,
    password?: string,
  ): Promise<void> {
    await tauriInvoke('folio_drive_archive_extract', { path, names, destDir, collision, intoStem, password: password ?? null });
  }

  async driveArchivePack(destPath: string, sources: string[], password?: string): Promise<void> {
    await tauriInvoke('folio_drive_archive_pack', { dest: destPath, sources, password: password ?? null });
  }

  async driveArchivePackEx(destPath: string, sources: string[], options?: ArchivePackExOptions): Promise<void> {
    await tauriInvoke('folio_drive_archive_pack_ex', {
      dest: destPath,
      sources,
      password: options?.password ?? null,
      level: options?.level ?? null,
      comment: options?.comment ?? null,
      encryptNames: options?.encryptNames ?? false,
      volumeBytes: options?.volumeBytes ?? null,
    });
  }

  async driveArchiveTest(path: string, password?: string): Promise<ArchiveTestResult> {
    return tauriInvoke<ArchiveTestResult>('folio_drive_archive_test', { path, password: password ?? null });
  }

  async driveArchiveInfo(path: string, password?: string): Promise<ArchiveInfo> {
    return tauriInvoke<ArchiveInfo>('folio_drive_archive_info', { path, password: password ?? null });
  }

  async driveChecksum(path: string): Promise<DriveChecksum> {
    return tauriInvoke<DriveChecksum>('folio_drive_checksum', { path });
  }

  async driveBatchRename(items: Array<[string, string]>): Promise<void> {
    await tauriInvoke('folio_drive_batch_rename', { items });
  }

  async driveContentSearch(root: string, query: string): Promise<ContentSearchMatch[]> {
    return tauriInvoke<ContentSearchMatch[]>('folio_drive_content_search', { root, query });
  }

  async driveRunCommand(cwd: string, command: string): Promise<DriveCommandOutput> {
    return tauriInvoke<DriveCommandOutput>('folio_drive_run_command', { cwd, command });
  }

  async driveBranchList(root: string): Promise<DriveEntry[]> {
    return tauriInvoke<DriveEntry[]>('folio_drive_branch_list', { root });
  }

  async driveSetAttributes(paths: string[], readOnly: boolean | null, modifiedMs: number | null): Promise<void> {
    await tauriInvoke('folio_drive_set_attributes', { paths, readOnly, modifiedMs });
  }

  async driveSplitFile(source: string, destDir: string, chunkBytes: number): Promise<string[]> {
    return tauriInvoke<string[]>('folio_drive_split_file', { source, destDir, chunkBytes });
  }

  async driveCombineFiles(sources: string[], destPath: string): Promise<void> {
    await tauriInvoke('folio_drive_combine_files', { sources, destPath });
  }

  async driveRemoteSaveSecret(profileId: string, password: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_save_secret', { profileId, password });
  }

  async driveRemoteDeleteSecret(profileId: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_delete_secret', { profileId });
  }

  async driveRemoteConnect(config: RemoteProfileConfig, password?: string): Promise<RemoteConnectResult> {
    return tauriInvoke<RemoteConnectResult>('folio_drive_remote_connect', { config, password: password ?? null });
  }

  async driveRemoteDisconnect(sessionId: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_disconnect', { sessionId });
  }

  async driveRemoteList(sessionId: string, path: string): Promise<DriveEntry[]> {
    return tauriInvoke<DriveEntry[]>('folio_drive_remote_list', { sessionId, path });
  }

  async driveRemoteMkdir(sessionId: string, path: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_mkdir', { sessionId, path });
  }

  async driveRemoteDelete(sessionId: string, path: string, directory: boolean): Promise<void> {
    await tauriInvoke('folio_drive_remote_delete', { sessionId, path, directory });
  }

  async driveRemoteRename(sessionId: string, from: string, to: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_rename', { sessionId, from, to });
  }

  async driveRemoteDownload(sessionId: string, remotePath: string, localDestPath: string, resume = false): Promise<void> {
    await tauriInvoke('folio_drive_remote_download', { sessionId, remotePath, localDestPath, resume });
  }

  async driveRemoteUpload(sessionId: string, localSourcePath: string, remoteDestPath: string): Promise<void> {
    await tauriInvoke('folio_drive_remote_upload', { sessionId, localSourcePath, remoteDestPath });
  }

  async driveNetListShares(): Promise<NetworkShareInfo[]> {
    return tauriInvoke<NetworkShareInfo[]>('folio_drive_net_list_shares');
  }

  async driveNetMapDrive(letter: string, uncPath: string): Promise<void> {
    await tauriInvoke('folio_drive_net_map_drive', { letter, uncPath });
  }

  async driveClipboardCopy(paths: string[], cut: boolean): Promise<void> {
    await tauriInvoke('folio_drive_clipboard_copy', { paths, cut });
  }

  async driveClipboardRead(): Promise<ClipboardFilesInfo> {
    return tauriInvoke<ClipboardFilesInfo>('folio_drive_clipboard_read');
  }

  async driveClipboardPaste(destDir: string, collision: DriveCollision): Promise<number> {
    return tauriInvoke<number>('folio_drive_clipboard_paste', { destDir, collision });
  }

  async driveOpenExternal(path: string): Promise<void> {
    await tauriInvoke('folio_drive_open_external', { path });
  }

  async driveOpenWith(path: string): Promise<void> {
    await tauriInvoke('folio_drive_open_with', { path });
  }

  async driveCreateShortcut(target: string, destDir: string, name: string, description?: string): Promise<string> {
    return tauriInvoke<string>('folio_drive_create_shortcut', { target, destDir, name, description: description ?? null });
  }

  async driveShellContextMenu(paths: string[]): Promise<void> {
    await tauriInvoke('folio_drive_shell_context_menu', { paths });
  }

  async driveRecycleList(): Promise<RecycleBinItem[]> {
    return tauriInvoke<RecycleBinItem[]>('folio_drive_recycle_list');
  }

  async driveRecycleRestore(ids: string[]): Promise<number> {
    return tauriInvoke<number>('folio_drive_recycle_restore', { ids });
  }

  async driveRecycleEmpty(): Promise<void> {
    await tauriInvoke('folio_drive_recycle_empty');
  }

  async driveRecycleOpen(): Promise<void> {
    await tauriInvoke('folio_drive_recycle_open');
  }

  async driveSetDropActive(active: boolean): Promise<void> {
    await tauriInvoke('folio_drive_set_drop_active', { active });
  }

  async driveCopyDropped(paths: string[], destDir: string, collision: DriveCollision): Promise<number> {
    return tauriInvoke<number>('folio_drive_copy_dropped', { paths, destDir, collision });
  }

  async driveStartDragOut(paths: string[]): Promise<string> {
    return tauriInvoke<string>('folio_drive_start_drag_out', { paths });
  }

  onDriveExternalDrop(handler: (paths: string[]) => void): () => void {
    let active = true;
    let unlisten: (() => void) | null = null;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const stop = await listen<{ paths?: string[] }>('folio://drive-external-drop', (event) => {
          const paths = event.payload?.paths;
          if (active && Array.isArray(paths) && paths.length > 0) {
            handler(paths);
          }
        });
        if (!active) stop();
        else unlisten = stop;
      } catch {
        // ignore outside Tauri
      }
    })();
    return () => {
      active = false;
      unlisten?.();
    };
  }

  async recoveryWrite(kind: RecoveryKind, id: string, json: string): Promise<void> {
    await tauriInvoke('folio_recovery_write', { kind, id, json });
  }

  async recoveryRead(kind: RecoveryKind, id: string): Promise<string | null> {
    return tauriInvoke<string | null>('folio_recovery_read', { kind, id });
  }

  async recoveryList(kind: RecoveryKind): Promise<string[]> {
    return tauriInvoke<string[]>('folio_recovery_list', { kind });
  }

  async recoveryDelete(kind: RecoveryKind, id: string): Promise<void> {
    await tauriInvoke('folio_recovery_delete', { kind, id });
  }

  async driveSettingsRead(): Promise<string | null> {
    return tauriInvoke<string | null>('folio_drive_settings_read');
  }

  async driveSettingsWrite(json: string): Promise<void> {
    await tauriInvoke('folio_drive_settings_write', { json });
  }

  async driveNetUnmapDrive(letter: string): Promise<void> {
    await tauriInvoke('folio_drive_net_unmap_drive', { letter });
  }

  async listenDriveProgress(onProgress: (progress: DriveProgress) => void): Promise<() => void> {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<DriveProgress>('folio://drive-progress', (event) => onProgress(event.payload));
  }
}

export const desktopAdapter = new DesktopPlatformAdapter();
