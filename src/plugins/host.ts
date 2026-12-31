/**
 * Host side of the plugin RPC. Validates every message, enforces the
 * permission manifest, and forwards allowed calls to the editor facade.
 */
import type { EditorFacade } from '../extensions/facade';
import type { FolioPluginKind, FolioPluginPermission } from './api';

export const RPC_TAG = 'folio-plugin-rpc';

export interface RpcRequest {
  tag: typeof RPC_TAG;
  type: 'call';
  id: number;
  method: string;
  args: unknown[];
}

export interface RpcResponse {
  tag: typeof RPC_TAG;
  type: 'result';
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

export interface RibbonButtonRegistration {
  owner: string;
  id: string;
  label: string;
  title?: string;
  kinds?: FolioPluginKind[];
}

export interface RpcHostOptions {
  owner: string;
  permissions: readonly FolioPluginPermission[];
  facade: EditorFacade;
  registerButton?: (button: RibbonButtonRegistration) => void;
  notify?: (message: string) => void;
  storage?: {
    get(owner: string, key: string): unknown;
    set(owner: string, key: string, value: unknown): void;
  };
}

/** Method -> permission required. Methods not listed are rejected. */
export const METHOD_PERMISSIONS: Record<string, FolioPluginPermission | null> = {
  'app.getActive': null,
  'document.getText': 'document:read',
  'document.getSelection': 'document:read',
  'document.replaceSelection': 'document:write',
  'document.insertText': 'document:write',
  'document.appendText': 'document:write',
  'document.replaceAll': 'document:write',
  'sheet.getSelection': 'sheet:read',
  'sheet.getCell': 'sheet:read',
  'sheet.getRange': 'sheet:read',
  'sheet.getSheetNames': 'sheet:read',
  'sheet.setCell': 'sheet:write',
  'sheet.setCells': 'sheet:write',
  'sheet.setRange': 'sheet:write',
  'slides.getOutline': 'slides:read',
  'slides.getActiveIndex': 'slides:read',
  'slides.addSlides': 'slides:write',
  'ribbon.addButton': 'ui:ribbon',
  'ui.notify': 'ui:notify',
  'storage.get': 'storage',
  'storage.set': 'storage',
};

export class PermissionError extends Error {
  constructor(method: string, permission: string) {
    super('Permission denied: ' + method + ' requires "' + permission + '".');
    this.name = 'PermissionError';
  }
}

export function isRpcRequest(data: unknown): data is RpcRequest {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return d.tag === RPC_TAG && d.type === 'call' && typeof d.id === 'number' && typeof d.method === 'string' && Array.isArray(d.args);
}

const MAX_TEXT = 1_000_000;

function str(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(name + ' must be a string.');
  if (value.length > MAX_TEXT) throw new Error(name + ' is too long.');
  return value;
}

function int(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    throw new Error(name + ' must be a non-negative integer.');
  }
  return value;
}

function cellValue(value: unknown): string | number | null {
  if (value == null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return value.slice(0, 32_000);
  if (typeof value === 'boolean') return String(value);
  throw new Error('Cell values must be strings, numbers, or null.');
}

const KINDS: FolioPluginKind[] = ['document', 'spreadsheet', 'presentation', 'pdf', 'image', 'none'];

/** Executes one RPC call. Throws on permission or validation errors. */
export async function handleRpcCall(options: RpcHostOptions, method: string, args: unknown[]): Promise<unknown> {
  if (!Object.prototype.hasOwnProperty.call(METHOD_PERMISSIONS, method)) {
    throw new Error('Unknown plugin method: ' + method);
  }
  const needed = METHOD_PERMISSIONS[method];
  if (needed && !options.permissions.includes(needed)) throw new PermissionError(method, needed);
  const f = options.facade;
  switch (method) {
    case 'app.getActive':
      return f.activeInfo();
    case 'document.getText':
      return f.documentText();
    case 'document.getSelection':
      return f.documentSelection();
    case 'document.replaceSelection':
      f.replaceDocumentSelection(str(args[0], 'text'));
      return undefined;
    case 'document.insertText':
      f.insertDocumentText(str(args[0], 'text'));
      return undefined;
    case 'document.appendText':
      f.appendDocumentText(str(args[0], 'text'));
      return undefined;
    case 'document.replaceAll':
      f.replaceDocumentText(str(args[0], 'text'));
      return undefined;
    case 'sheet.getSelection':
      return f.sheetSelection();
    case 'sheet.getCell':
      return f.sheetCell(int(args[0], 'row'), int(args[1], 'column'));
    case 'sheet.getRange':
      return f.sheetRangeValues(str(args[0], 'range'));
    case 'sheet.getSheetNames':
      return f.sheetNames();
    case 'sheet.setCell':
      f.setSheetCell(int(args[0], 'row'), int(args[1], 'column'), cellValue(args[2]));
      return undefined;
    case 'sheet.setCells': {
      if (!Array.isArray(args[0])) throw new Error('writes must be an array.');
      if (args[0].length > 100_000) throw new Error('Too many cells.');
      f.setSheetCells(
        args[0].map((w: any) => ({ row: int(w?.row, 'row'), column: int(w?.column, 'column'), value: cellValue(w?.value) }))
      );
      return undefined;
    }
    case 'sheet.setRange': {
      if (!Array.isArray(args[1])) throw new Error('values must be a 2D array.');
      f.setSheetRange(
        str(args[0], 'range'),
        args[1].map((row: any) => (Array.isArray(row) ? row.map(cellValue) : []))
      );
      return undefined;
    }
    case 'slides.getOutline':
      return f.slidesOutline();
    case 'slides.getActiveIndex':
      return f.activeSlideIndex();
    case 'slides.addSlides': {
      if (!Array.isArray(args[0])) throw new Error('slides must be an array.');
      if (args[0].length > 200) throw new Error('Too many slides.');
      return f.appendSlides(
        args[0].map((s: any) => ({
          title: typeof s?.title === 'string' ? s.title.slice(0, 500) : '',
          bullets: Array.isArray(s?.bullets) ? s.bullets.map((b: unknown) => String(b).slice(0, 2000)) : [],
          notes: typeof s?.notes === 'string' ? s.notes.slice(0, 10_000) : undefined,
        }))
      );
    }
    case 'ribbon.addButton': {
      const b: any = args[0];
      if (!b || typeof b !== 'object') throw new Error('Button must be an object.');
      const id = str(b.id, 'button.id').slice(0, 64);
      if (!id) throw new Error('button.id is required.');
      const label = str(b.label, 'button.label').slice(0, 60);
      const kinds = Array.isArray(b.kinds) ? b.kinds.filter((k: unknown) => KINDS.includes(k as FolioPluginKind)) : undefined;
      options.registerButton?.({
        owner: options.owner,
        id,
        label,
        title: typeof b.title === 'string' ? b.title.slice(0, 200) : undefined,
        kinds,
      });
      return undefined;
    }
    case 'ui.notify': {
      const message = str(args[0], 'message').slice(0, 2000);
      if (options.notify) options.notify(message);
      else f.notify(message);
      return undefined;
    }
    case 'storage.get':
      return options.storage?.get(options.owner, str(args[0], 'key')) ?? null;
    case 'storage.set': {
      const key = str(args[0], 'key');
      const json = JSON.stringify(args[1] ?? null);
      if (json.length > 100_000) throw new Error('Stored value is too large.');
      options.storage?.set(options.owner, key, JSON.parse(json));
      return undefined;
    }
  }
  throw new Error('Unknown plugin method: ' + method);
}

/** Turns a request message into a response message. */
export async function respondToRpc(options: RpcHostOptions, request: RpcRequest): Promise<RpcResponse> {
  try {
    const value = await handleRpcCall(options, request.method, request.args);
    const safe = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    return { tag: RPC_TAG, type: 'result', id: request.id, ok: true, value: safe };
  } catch (err) {
    return { tag: RPC_TAG, type: 'result', id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
