/**
 * Update checks for the desktop app (tauri-plugin-updater + tauri-plugin-process).
 *
 * The shell calls this module; editors never do. Plugins are loaded lazily so the
 * browser build never touches them. Updates are only checked when the user asks.
 */

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  date?: string;
  notes?: string;
}

export type UpdateCheckResult =
  | { status: 'unsupported' }
  | { status: 'up-to-date' }
  | { status: 'available'; update: UpdateInfo }
  | { status: 'error'; message: string };

export interface UpdateProgress {
  downloaded: number;
  total: number | null;
}

interface PendingUpdate {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  downloadAndInstall(onEvent?: (event: DownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

let pending: PendingUpdate | null = null;

export function isUpdaterSupported(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (!isUpdaterSupported()) return { status: 'unsupported' };
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    if (pending) {
      await pending.close().catch(() => undefined);
      pending = null;
    }
    const update = (await check()) as PendingUpdate | null;
    if (!update) return { status: 'up-to-date' };
    pending = update;
    return {
      status: 'available',
      update: {
        version: update.version,
        currentVersion: update.currentVersion,
        date: update.date,
        notes: update.body,
      },
    };
  } catch (err) {
    return { status: 'error', message: errorMessage(err) };
  }
}

/** Downloads and installs the update found by the last check, then restarts Folio. */
export async function installPendingUpdate(onProgress?: (progress: UpdateProgress) => void): Promise<void> {
  if (!pending) throw new Error('No update is pending.');
  let downloaded = 0;
  let total: number | null = null;
  await pending.downloadAndInstall((event) => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? null;
      downloaded = 0;
    } else if (event.event === 'Progress') {
      downloaded += event.data.chunkLength;
    }
    onProgress?.({ downloaded, total });
  });
  pending = null;
  // On Windows the installer exits the app itself; on macOS and Linux Folio restarts here.
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

export async function discardPendingUpdate(): Promise<void> {
  if (!pending) return;
  await pending.close().catch(() => undefined);
  pending = null;
}
