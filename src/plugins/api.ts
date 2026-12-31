/**
 * Folio plugin API, version 1.
 *
 * Plugins and macros run inside a sandboxed iframe and talk to Folio through
 * an asynchronous RPC facade. This file is the published contract: it has no
 * runtime imports, so plugin authors can copy it for editor completion.
 *
 * Every method returns a Promise. Calls that need a permission the plugin did
 * not declare in its manifest are rejected with a PermissionError.
 */

export const FOLIO_PLUGIN_API_VERSION = 1 as const;

export type FolioPluginPermission =
  | 'document:read'
  | 'document:write'
  | 'sheet:read'
  | 'sheet:write'
  | 'slides:read'
  | 'slides:write'
  | 'ui:ribbon'
  | 'ui:notify'
  | 'storage';

export type FolioPluginKind = 'document' | 'spreadsheet' | 'presentation' | 'pdf' | 'image' | 'none';

/** folio-plugin.json */
export interface FolioPluginManifest {
  /** Unique id: lowercase letters, digits, "-" and "_". */
  id: string;
  name: string;
  version: string;
  /** Plugin API version the plugin targets. Only 1 is supported. */
  apiVersion: 1;
  /** Entry script, relative to the manifest. Defaults to "plugin.js". */
  main?: string;
  description?: string;
  author?: string;
  permissions: FolioPluginPermission[];
}

export interface FolioRibbonButton {
  id: string;
  label: string;
  /** Optional tooltip. */
  title?: string;
  /** Show the button only for these file kinds. Default: all. */
  kinds?: FolioPluginKind[];
  onClick: () => void | Promise<void>;
}

export interface FolioDocumentSelection {
  from: number;
  to: number;
  text: string;
  empty: boolean;
}

export interface FolioSheetCell {
  row: number;
  column: number;
  /** A1 address, e.g. "B3". */
  address: string;
  value: string;
  formula: string | null;
}

export interface FolioSheetSelection {
  sheetName: string;
  /** "A1" or "A1:C4". */
  range: string;
  row: number;
  column: number;
  rows: number;
  columns: number;
  values: string[][];
}

export interface FolioSheetWrite {
  row: number;
  column: number;
  /** Text, number, or a formula starting with "=". null clears the cell. */
  value: string | number | null;
}

export interface FolioSlideSummary {
  index: number;
  title: string;
  texts: string[];
  notes: string;
}

export interface FolioNewSlide {
  title: string;
  bullets?: string[];
  notes?: string;
}

export interface FolioPluginApi {
  readonly apiVersion: 1;
  readonly pluginId: string;
  app: {
    getActive(): Promise<{ kind: FolioPluginKind; fileName: string }>;
  };
  document: {
    getText(): Promise<string>;
    getSelection(): Promise<FolioDocumentSelection>;
    /** Replaces the selection, or inserts at the cursor when it is empty. One undo step. */
    replaceSelection(text: string): Promise<void>;
    insertText(text: string): Promise<void>;
    appendText(text: string): Promise<void>;
    replaceAll(text: string): Promise<void>;
  };
  sheet: {
    getSelection(): Promise<FolioSheetSelection>;
    getCell(row: number, column: number): Promise<FolioSheetCell>;
    /** Values of a range such as "A1:B4". */
    getRange(ref: string): Promise<string[][]>;
    getSheetNames(): Promise<string[]>;
    setCell(row: number, column: number, value: string | number | null): Promise<void>;
    /** Writes several cells as one undo step. */
    setCells(writes: FolioSheetWrite[]): Promise<void>;
    setRange(ref: string, values: (string | number | null)[][]): Promise<void>;
  };
  slides: {
    getOutline(): Promise<FolioSlideSummary[]>;
    getActiveIndex(): Promise<number>;
    /** Appends slides at the end as one undo step. */
    addSlides(slides: FolioNewSlide[]): Promise<number>;
  };
  ribbon: {
    addButton(button: FolioRibbonButton): Promise<void>;
  };
  ui: {
    notify(message: string): Promise<void>;
  };
  /** Per-plugin key/value storage (JSON values). */
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
  };
}

declare global {
  /** Available inside plugin and macro sandboxes. */
  const folio: FolioPluginApi;
}
