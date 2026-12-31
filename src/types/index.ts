import type { JSONContent } from '@tiptap/core';
import type { DefinedName } from '../spreadsheet/names';

export type DocumentKind = 'document' | 'spreadsheet' | 'presentation' | 'pdf' | 'image';
export type SupportedDocumentKind = 'document' | 'spreadsheet' | 'presentation';
export type RecentFileRecord = RecentItem;
export type RecoveredDraft = DraftItem;

export type SupportedFormat =
  | 'docx'
  | 'odt'
  | 'rtf'
  | 'txt'
  | 'md'
  | 'html'
  | 'xlsx'
  | 'csv'
  | 'tsv'
  | 'pptx'
  | 'tmdx'
  | 'pmdx'
  | 'prdx'
  | 'pdf'
  | 'png'
  | 'jpg'
  | 'gif'
  | 'webp'
  | 'svg'
  | 'bmp';

export interface ImportWarning {
  item: string;
  reason: string;
}

export interface ImportReport {
  fileName: string;
  format: SupportedFormat | string;
  importedAt: string;
  fallbackUsed?: boolean;
  warnings: ImportWarning[];
  skippedFeatures: string[];
}

export interface FileMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
}

export interface VersionSnapshot {
  id: string;
  fileKey: string;
  fileName: string;
  kind: DocumentKind;
  format: SupportedFormat;
  savedAt: number;
  author: string;
  summary: string;
  content: any;
}

export interface RecentItem {
  id: string;
  name: string;
  kind: DocumentKind;
  format: SupportedFormat;
  lastOpened: number;
  pinned?: boolean;
  handle?: FileSystemFileHandle;
  path?: string;
}

export interface DraftItem {
  id: string;
  name: string;
  kind: DocumentKind;
  format: SupportedFormat;
  content: any;
  updatedAt: number;
  path?: string;
  cleanHash?: string;
  diskStamp?: { modifiedMs: number; len: number } | null;
  importReport?: ImportReport | null;
  requiresSaveCopy?: boolean;
}

export type SlideShapeKind =
  | 'rect'
  | 'roundRect'
  | 'ellipse'
  | 'triangle'
  | 'line'
  | 'arrow'
  | 'star'
  | 'callout'
  | 'diamond';

export interface SlideTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;
  fontFamily?: string;
  color?: string;
}

export interface SlideParagraph {
  runs: SlideTextRun[];
  align?: 'left' | 'center' | 'right';
  bullet?: 'none' | 'disc' | 'number';
}

export interface SlideTableCell {
  text: string;
  fill?: string;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export type SlideTransitionKind = 'none' | 'fade' | 'push' | 'wipe' | 'split';

export type SlideAnimationEffect = 'appear' | 'fadeIn' | 'flyIn' | 'zoom';

export interface SlideAnimationItem {
  id: string;
  elementId: string;
  effect: SlideAnimationEffect;
  order: number;
  trigger: 'onClick' | 'withPrevious';
}

export interface SlideMaster {
  id: string;
  name: string;
  background?: string;
  accentColor?: string;
  footerText?: string;
  showSlideNumber?: boolean;
}

// Slide model
export interface SlideElement {
  id: string;
  type: 'text' | 'image' | 'rect' | 'video' | 'table';
  shape?: SlideShapeKind;
  x: number; // percentage or pt (0-100% or px)
  y: number;
  width: number;
  height: number;
  rotation?: number; // degrees
  opacity?: number; // 0..1
  shadow?: boolean;
  groupId?: string;
  // text properties
  text?: string;
  paragraphs?: SlideParagraph[];
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  // image properties
  src?: string;
  // shape properties
  fill?: string;
  borderColor?: string;
  borderWidth?: number;
  // table properties
  rows?: string[][];
  tableCells?: SlideTableCell[][];
}

export interface Slide {
  id: string;
  title?: string;
  background?: string;
  elements: SlideElement[];
  notes?: string;
  transition?: {
    type: SlideTransitionKind;
    durationMs?: number;
  };
  animations?: SlideAnimationItem[];
  masterId?: string;
}

export interface PresentationModel {
  title: string;
  slides: Slide[];
  slideSize?: '16:9' | '16:10' | '4:3';
  masters?: SlideMaster[];
  schemaVersion?: number;
}

export interface EditorState {
  id?: string;
  kind: DocumentKind;
  fileName: string;
  format: SupportedFormat;
  filePath?: string;
  path?: string;
  fileHandle?: FileSystemFileHandle;
  isDirty: boolean;
  dirty?: boolean;
  cleanHash?: string;
  contentHash?: string;
  diskStamp?: { modifiedMs: number; len: number } | null;
  lastSavedAt?: Date;
  importReport?: ImportReport | null;
  requiresSaveCopy?: boolean;
  historyEpoch?: number;
  metadata?: FileMetadata;
  // Payload for document, spreadsheet, presentation, pdf, or image
  documentContent?: JSONContent; // Tiptap JSON
  spreadsheetData?: any[]; // FortuneSheet sheets
  /** Workbook names. Absent means the book has no names, including drafts saved as a sheet array. */
  spreadsheetNames?: DefinedName[];
  presentationData?: PresentationModel;
  pdfData?: Uint8Array;
  imageData?: Uint8Array;
}
