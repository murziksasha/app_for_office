import { PlatformAdapter, PlatformFileResult, PlatformSaveResult, PortableInfo } from './types';
import { browserAdapter, FORMAT_MIME_TYPES, hasFileSystemAccess, hasSaveFilePicker, verifyPermission, downloadBlob } from './browser';
import { desktopAdapter } from './desktop';

export * from './types';
export { FORMAT_MIME_TYPES, hasFileSystemAccess, hasSaveFilePicker, verifyPermission, downloadBlob };

/**
 * Detects whether the app is executing inside the native Tauri desktop window.
 */
export function isDesktopPlatform(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Returns the active platform adapter (desktop if inside Tauri, browser otherwise).
 */
export function getPlatformAdapter(): PlatformAdapter {
  return isDesktopPlatform() ? desktopAdapter : browserAdapter;
}

/**
 * Uniform file picker across desktop (native dialog) and browser (FS Access / input).
 */
export async function pickFileToOpen(): Promise<PlatformFileResult | null> {
  return getPlatformAdapter().pickFile();
}

export async function pickFilesToOpen(): Promise<PlatformFileResult[]> {
  return getPlatformAdapter().pickFiles();
}

/**
 * Uniform file save across desktop (Rust commands / in-place) and browser (FS Access / download).
 */
export async function saveToFileSystem(
  data: Blob | ArrayBuffer | Uint8Array | string,
  fileName: string,
  format: string,
  options?: { handle?: FileSystemFileHandle; path?: string }
): Promise<PlatformSaveResult> {
  return getPlatformAdapter().saveFile(data, fileName, format, options);
}

/**
 * Uniform file reader by path (desktop only).
 */
export async function readFileFromPath(path: string): Promise<PlatformFileResult> {
  return getPlatformAdapter().readFile(path);
}

/**
 * Set window title (desktop native window title + browser document.title).
 */
export async function setWindowTitle(title: string): Promise<void> {
  return getPlatformAdapter().setWindowTitle(title);
}

/**
 * Set up window close guard for unsaved changes.
 */
export function setupCloseGuard(isDirty: () => boolean, confirmClose?: () => Promise<boolean>): () => void {
  return getPlatformAdapter().setupCloseGuard(isDirty, confirmClose);
}

/**
 * Set up file drop handling.
 */
export function setupFileDropHandler(onFiles: (files: PlatformFileResult[]) => void): () => void {
  return getPlatformAdapter().setupFileDropHandler(onFiles);
}

/**
 * Set up external open requests (single-instance / CLI args).
 */
export function setupOpenRequestHandler(onOpen: (paths: string[]) => void): () => void {
  return getPlatformAdapter().setupOpenRequestHandler(onOpen);
}

export function userRegion(): Promise<string | null> {
  return getPlatformAdapter().userRegion();
}

export function pickFontFiles(): Promise<PlatformFileResult[]> {
  return getPlatformAdapter().pickFontFiles();
}

export function registerOpenPaths(paths: string[]): Promise<void> {
  return getPlatformAdapter().registerOpenPaths(paths);
}

export function findPathOwner(path: string): Promise<string | null> {
  return getPlatformAdapter().findPathOwner(path);
}

export function focusWindow(label: string, path?: string): Promise<boolean> {
  return getPlatformAdapter().focusWindow(label, path);
}

export function detachTab(payloadJson: string, title: string): Promise<string | null> {
  return getPlatformAdapter().detachTab(payloadJson, title);
}

export function takeDetachedPayload(): Promise<string | null> {
  return getPlatformAdapter().takeDetachedPayload();
}

export function createAuxWindow(
  mode: string,
  title: string,
  payloadJson: string,
  fullscreen?: boolean
): Promise<string | null> {
  return getPlatformAdapter().createAuxWindow(mode, title, payloadJson, fullscreen);
}

export function emitSyncEvent(channel: string, payload: unknown): Promise<void> {
  return getPlatformAdapter().emitSyncEvent(channel, payload);
}

export function onSyncEvent(channel: string, handler: (payload: unknown) => void): () => void {
  return getPlatformAdapter().onSyncEvent(channel, handler);
}

export function ocrImageBytes(bytes: Uint8Array): Promise<string> {
  return getPlatformAdapter().ocrImageBytes(bytes);
}

export function getPortableInfo(): Promise<PortableInfo> {
  return getPlatformAdapter().getPortableInfo();
}

export function applyPortableAssociations(categories: string[]): Promise<PortableInfo> {
  return getPlatformAdapter().applyPortableAssociations(categories);
}

export function removePortableAssociations(): Promise<PortableInfo> {
  return getPlatformAdapter().removePortableAssociations();
}

export function openDataDirectory(): Promise<void> {
  return getPlatformAdapter().openDataDirectory();
}

