import React, { useEffect, useRef, useState } from 'react';
import type { WorkbookInstance } from '@fortune-sheet/react';
import { DraftItem, EditorState, DocumentKind, RecentItem, SlideElement } from '../../types';
import type { SlideCommandState, SlideEditorHandle } from '../../slides/SlideEditor';
import {
  autoSumSheet,
  clearSheetSelection,
  deleteSheetAxis,
  fillSheetSelection,
  freezeSheet,
  freezeSheetAtSelection,
  insertSheetAxis,
  mergeSheetSelection,
  setSheetBorder,
  setSheetFill,
  setSheetNumberFormat,
  setSheetPrintSetup,
  setSheetStyle,
  sortSheetSelection,
  toggleSheetFilter,
  toggleSheetMark,
  toggleSheetWrap,
  unfreezeSheet,
  unmergeSheetSelection,
  addSheetDataValidation,
  emitSheetUiAction,
  formatSelectionAsTable,
  runRemoveDuplicates,
  setActiveSheetProtected,
} from '../../spreadsheet/sheetCommands';
import { PrintSetupDialog } from '../../spreadsheet/PrintSetupDialog';
import { defaultPrintSetup } from '../../spreadsheet/sheetPrint';
import { clearFormatting } from '../../document/clearFormatting';
import { applyDocumentStyle } from '../../document/styles';
import {
  useFormatPainter,
  formatPainter,
  captureDocumentFormat,
  captureSheetFormat,
} from '../formatPainter';
import { RibbonGroup } from './RibbonGroup';
import { tabsFor, type RibbonTab } from './tabs';
import { RibbonButton, ribbonFieldStyle } from './RibbonButton';
import { LanguageButton } from '../LanguageButton';
import { i18n, t } from '../../i18n/instance';
import { Backstage } from '../Backstage';
import { LinkDialog } from '../LinkDialog';
import { CommandSearch } from '../CommandSearch';
import { QuickAccess } from '../QuickAccess';
import { handleKeyTipKey, TAB_KEY_TIPS, type KeyTipMode } from '../keyTips';
import type { JSONContent } from '@tiptap/core';
import { formatMargin, marginUnit, pageSetupFromDoc, parseMargin, type PageSetup } from '../../document/pageSetup';
import {
  Save,
  Printer,
  X,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Table as TableIcon,
  Image as ImageIcon,
  Link as LinkIcon,
  Minus,
  FilePlus,
  FolderOpen,
  SaveAll,
  FileText,
  Search,
  Highlighter,
  Indent as IndentIcon,
  Outdent as OutdentIcon,
  SeparatorHorizontal,
  Scissors,
  Copy,
  ClipboardPaste,
  Presentation,
  Type,
  Video,
  Square,
  Circle,
  Triangle,
  Trash2,
  ChevronUp,
  ChevronDown,
  WrapText,
  Eraser,
  Plus,
  Grid,
  LayoutGrid,
  Palette,
  BringToFront,
  SendToBack,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Paintbrush,
  Superscript,
  Subscript,
  RemoveFormatting,
  Merge,
  Split,
  Grid2x2,
  Pin,
  PinOff,
  ArrowDownAZ,
  ArrowDownZA,
  ListFilter,
  Sigma,
  SpellCheck,
  BarChart3,
  Calculator,
  Tag,
  GitBranch,
  MessageSquare,
  Columns,
  Lock,
  Eye,
  Sparkles,
} from 'lucide-react';

import { commandRow, useEditorTick, clip } from './shared';
import { FontPicker } from '../../fonts/FontPicker';
import { canonicalFamilyName, DEFAULT_SPREADSHEET_FONT } from '../../fonts/names';
import { FontSizeCombo, OfficeColorPicker, RibbonSplitMenu } from './RibbonPopovers';
const SHEET_FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];

function stepSheetSize(current: number, dir: 1 | -1): number {
  if (dir > 0) {
    return SHEET_FONT_SIZES.find((s) => s > current) ?? Math.min(72, current + 2);
  }
  return [...SHEET_FONT_SIZES].reverse().find((s) => s < current) ?? Math.max(6, current - 2);
}

function sheetFrom(apiRef?: React.RefObject<WorkbookInstance | null>) {
  return () => apiRef?.current || null;
}

export function SheetHome({
  api,
  onFind,
}: {
  api?: React.RefObject<WorkbookInstance | null>;
  onFind?: () => void;
}) {
  const book = sheetFrom(api);
  const painterState = useFormatPainter();
  const [sheetFont, setSheetFont] = React.useState(DEFAULT_SPREADSHEET_FONT);
  const [sheetSize, setSheetSize] = React.useState(11);
  React.useEffect(() => {
    const id = window.setInterval(() => {
      const sheet = book();
      const sel = sheet?.getSelection()?.[0];
      if (!sheet || !sel?.row?.length || !sel.column?.length) return;
      const row = Math.min(...sel.row);
      const column = Math.min(...sel.column);
      if (!Number.isSafeInteger(row) || row < 0 || !Number.isSafeInteger(column) || column < 0) return;
      let ff: unknown;
      let fs: unknown;
      try {
        ff = sheet.getCellValue(row, column, { type: 'ff' });
        fs = sheet.getCellValue(row, column, { type: 'fs' });
      } catch {
        return;
      }
      const name = typeof ff === 'string' && ff ? canonicalFamilyName(ff) : DEFAULT_SPREADSHEET_FONT;
      setSheetFont((prev) => (prev === name ? prev : name));
      if (typeof fs === 'number' && fs > 0) {
        setSheetSize((prev) => (prev === fs ? prev : fs));
      }
    }, 400);
    return () => window.clearInterval(id);
  }, [api]);
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.clipboard')}>
        <RibbonButton
          title={t('ribbon.formatPainter')}
          label={t('ribbon.formatPainter')}
          icon={<Paintbrush size={14} />}
          pressed={painterState.armed}
          onClick={() => {
            const sheet = book();
            const payload = captureSheetFormat(sheet);
            formatPainter.arm({ sheet: payload });
          }}
        />
        <RibbonButton title={t('ribbon.undoShort')} icon={<Undo2 size={16} />} onClick={() => book()?.handleUndo()} />
        <RibbonButton title={t('ribbon.redoShort')} icon={<Redo2 size={16} />} onClick={() => book()?.handleRedo()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.font')}>
        <FontPicker
          value={sheetFont}
          onChange={(family) => {
            const sheet = book();
            if (!sheet) return;
            const sel = sheet.getSelection()?.[0];
            if (!sel?.row?.length || !sel.column?.length) return;
            sheet.setCellFormatByRange('ff', family, { row: sel.row, column: sel.column });
            setSheetFont(family);
          }}
        />
        <FontSizeCombo
          title={t('ribbon.fontSize')}
          value={sheetSize}
          sizes={SHEET_FONT_SIZES}
          width={56}
          onChange={(val) => {
            const num = Number(val);
            const sheet = book();
            if (sheet && Number.isFinite(num)) {
              setSheetStyle(sheet, 'fs', num);
              setSheetSize(num);
            }
          }}
        />
        <RibbonButton
          title={t('ribbon.growFont')}
          label="A↑"
          onClick={() => {
            const next = stepSheetSize(sheetSize, 1);
            const sheet = book();
            if (sheet) {
              setSheetStyle(sheet, 'fs', next);
              setSheetSize(next);
            }
          }}
        />
        <RibbonButton
          title={t('ribbon.shrinkFont')}
          label="A↓"
          onClick={() => {
            const next = stepSheetSize(sheetSize, -1);
            const sheet = book();
            if (sheet) {
              setSheetStyle(sheet, 'fs', next);
              setSheetSize(next);
            }
          }}
        />
        <RibbonButton title={t('ribbon.bold')} icon={<Bold size={16} />} onClick={() => { const sheet = book(); if (sheet) toggleSheetMark(sheet, 'bl'); }} />
        <RibbonButton title={t('ribbon.italic')} icon={<Italic size={16} />} onClick={() => { const sheet = book(); if (sheet) toggleSheetMark(sheet, 'it'); }} />
        <RibbonButton title={t('ribbon.underline')} icon={<Underline size={16} />} onClick={() => { const sheet = book(); if (sheet) toggleSheetMark(sheet, 'un'); }} />
        <OfficeColorPicker
          title={t('ribbon.textColor')}
          value="#1f2328"
          icon={<Type size={14} />}
          testId="sheet-text-color-picker"
          onSelect={(color) => {
            const sheet = book();
            if (sheet && color) setSheetStyle(sheet, 'fc', color);
          }}
        />
        <OfficeColorPicker
          title={t('ribbon.fillColor')}
          value="#fff3bf"
          icon={<Palette size={14} />}
          allowNone
          noneLabel={t('ribbon.noShading')}
          testId="sheet-fill-color-picker"
          onSelect={(color) => {
            const sheet = book();
            if (sheet) setSheetFill(sheet, color);
          }}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.alignment')}>
        <RibbonButton title={t('ribbon.alignLeft')} icon={<AlignLeft size={16} />} onClick={() => { const sheet = book(); if (sheet) setSheetStyle(sheet, 'ht', 1); }} />
        <RibbonButton title={t('ribbon.alignCenter')} icon={<AlignCenter size={16} />} onClick={() => { const sheet = book(); if (sheet) setSheetStyle(sheet, 'ht', 0); }} />
        <RibbonButton title={t('ribbon.alignRight')} icon={<AlignRight size={16} />} onClick={() => { const sheet = book(); if (sheet) setSheetStyle(sheet, 'ht', 2); }} />
        <RibbonButton title={t('ribbon.wrap')} icon={<WrapText size={16} />} onClick={() => { const sheet = book(); if (sheet) toggleSheetWrap(sheet); }} />
        <RibbonButton title={t('ribbon.merge')} label={t('ribbon.merge')} icon={<Merge size={14} />} onClick={() => { const sheet = book(); if (sheet) mergeSheetSelection(sheet); }} />
        <RibbonButton title={t('ribbon.unmerge')} label={t('ribbon.unmerge')} icon={<Split size={14} />} onClick={() => { const sheet = book(); if (sheet) unmergeSheetSelection(sheet); }} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.number')}>
        <RibbonButton title={t('ribbon.general')} label={t('ribbon.general')} onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, 'General', 'g'); }} />
        <RibbonButton title={t('ribbon.number')} label="0.00" onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, '0.00', 'n'); }} />
        <RibbonButton title={t('ribbon.percent')} label="%" onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, '0%', 'n'); }} />
        <RibbonButton title={t('ribbon.thousands')} label={t('ribbon.thousands')} onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, '#,##0', 'n'); }} />
        <RibbonButton title={t('ribbon.currency')} label={t('ribbon.currency')} onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, '#,##0.00', 'n'); }} />
        <RibbonButton title={t('ribbon.date')} label={t('ribbon.date')} onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, 'yyyy-MM-dd', 'd'); }} />
        <RibbonButton title={t('ribbon.time')} label={t('ribbon.time')} onClick={() => { const sheet = book(); if (sheet) setSheetNumberFormat(sheet, 'hh:mm', 'd'); }} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.cells')}>
        <RibbonButton title={t('ribbon.insertRow')} label={t('ribbon.insertRow')} icon={<Plus size={14} />} onClick={() => { const sheet = book(); if (sheet) insertSheetAxis(sheet, 'row'); }} />
        <RibbonButton title={t('ribbon.insertColumn')} label={t('ribbon.insertColumn')} icon={<Plus size={14} />} onClick={() => { const sheet = book(); if (sheet) insertSheetAxis(sheet, 'column'); }} />
        <RibbonButton title={t('ribbon.deleteRow')} label={t('ribbon.deleteRow')} icon={<Trash2 size={14} />} onClick={() => { const sheet = book(); if (sheet) deleteSheetAxis(sheet, 'row'); }} />
        <RibbonButton title={t('ribbon.deleteColumn')} label={t('ribbon.deleteColumn')} icon={<Trash2 size={14} />} onClick={() => { const sheet = book(); if (sheet) deleteSheetAxis(sheet, 'column'); }} />
        <RibbonButton title={t('ribbon.clear')} label={t('ribbon.clear')} icon={<Eraser size={14} />} onClick={() => { const sheet = book(); if (sheet) clearSheetSelection(sheet); }} />
        <RibbonSplitMenu
          title={t('ribbon.borderAll')}
          label={t('ribbon.borderAll')}
          icon={<Grid2x2 size={14} />}
          onPrimary={() => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-all'); }}
          items={[
            { id: 'b-all', label: t('ribbon.borderAll'), onClick: () => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-all'); } },
            { id: 'b-outer', label: t('ribbon.borderOuter'), onClick: () => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-outside'); } },
            { id: 'b-thick-bot', label: t('ribbon.borderThickBottom'), onClick: () => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-bottom', '8'); } },
            { id: 'b-top-bot', label: t('ribbon.borderTopBottom'), onClick: () => { const sheet = book(); if (sheet) { setSheetBorder(sheet, 'border-top'); setSheetBorder(sheet, 'border-bottom'); } } },
            { id: 'b-none', label: t('ribbon.borderNone'), onClick: () => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-none'); } },
          ]}
        />
        <RibbonButton title={t('ribbon.borderNone')} label={t('ribbon.borderNone')} icon={<Square size={14} />} onClick={() => { const sheet = book(); if (sheet) setSheetBorder(sheet, 'border-none'); }} />
        <RibbonButton
          title={t('ribbon.conditionalFormatting')}
          label={t('ribbon.conditionalFormatting')}
          icon={<Sparkles size={14} />}
          onClick={() => emitSheetUiAction({ type: 'open-cf' })}
        />
        <RibbonSplitMenu
          title={t('ribbon.formatAsTable')}
          label={t('ribbon.formatAsTable')}
          icon={<TableIcon size={14} />}
          onPrimary={() => { const sheet = book(); if (sheet) formatSelectionAsTable(sheet, 'blue'); }}
          items={[
            { id: 'tbl-blue', label: 'Blue', onClick: () => { const sheet = book(); if (sheet) formatSelectionAsTable(sheet, 'blue'); } },
            { id: 'tbl-green', label: 'Green', onClick: () => { const sheet = book(); if (sheet) formatSelectionAsTable(sheet, 'green'); } },
            { id: 'tbl-slate', label: 'Slate', onClick: () => { const sheet = book(); if (sheet) formatSelectionAsTable(sheet, 'slate'); } },
          ]}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.editing')}>
        <RibbonButton
          title={t('ribbon.cellComment')}
          label={t('ribbon.cellComment')}
          icon={<MessageSquare size={14} />}
          onClick={() => emitSheetUiAction({ type: 'open-comment' })}
        />
        <RibbonButton large title={t('ribbon.find')} label={t('ribbon.find')} icon={<Search size={20} />} onClick={onFind} />
      </RibbonGroup>
    </>,
  );
}

export function SheetData({ api }: { api?: React.RefObject<WorkbookInstance | null> }) {
  const book = sheetFrom(api);
  return commandRow(
    <RibbonGroup label={t('ribbon.data')}>
      <RibbonButton title={t('ribbon.sortAsc')} label={t('ribbon.sortAsc')} icon={<ArrowDownAZ size={14} />} onClick={() => { const sheet = book(); if (sheet) sortSheetSelection(sheet, true); }} />
      <RibbonButton title={t('ribbon.sortDesc')} label={t('ribbon.sortDesc')} icon={<ArrowDownZA size={14} />} onClick={() => { const sheet = book(); if (sheet) sortSheetSelection(sheet, false); }} />
      <RibbonButton title={t('ribbon.filter')} label={t('ribbon.filter')} icon={<ListFilter size={14} />} onClick={() => { const sheet = book(); if (sheet) toggleSheetFilter(sheet); }} />
      <RibbonButton large title={t('ribbon.autoSum')} label={t('ribbon.autoSum')} icon={<Sigma size={22} />} onClick={() => { const sheet = book(); if (sheet) autoSumSheet(sheet); }} />
      <RibbonButton title={t('ribbon.fill')} label={t('ribbon.fill')} icon={<Plus size={14} />} onClick={() => { const sheet = book(); if (sheet) fillSheetSelection(sheet); }} />
      <RibbonButton title={t('ribbon.dataValidation')} label={t('ribbon.dataValidation')} icon={<List size={14} />} onClick={() => { const sheet = book(); if (sheet) addSheetDataValidation(sheet); }} />
      <RibbonButton
        title={t('ribbon.textToColumns')}
        label={t('ribbon.textToColumns')}
        icon={<Columns size={14} />}
        onClick={() => emitSheetUiAction({ type: 'open-text-to-columns' })}
      />
      <RibbonButton
        title={t('ribbon.removeDuplicates')}
        label={t('ribbon.removeDuplicates')}
        icon={<Eraser size={14} />}
        onClick={() => { const sheet = book(); if (sheet) runRemoveDuplicates(sheet); }}
      />
      <RibbonButton
        title={t('ribbon.protectSheet')}
        label={t('ribbon.protectSheet')}
        icon={<Lock size={14} />}
        onClick={() => {
          const sheet = book();
          if (sheet) {
            const cur = Boolean((sheet.getSheet?.() as any)?.protected);
            setActiveSheetProtected(sheet, !cur);
          }
          emitSheetUiAction({ type: 'toggle-protect-sheet' });
        }}
      />
    </RibbonGroup>,
  );
}

export function SheetFormulas({ api }: { api?: React.RefObject<WorkbookInstance | null> }) {
  const book = sheetFrom(api);
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.formulas')}>
        <RibbonButton
          large
          title={t('ribbon.insertFunction')}
          label={t('ribbon.insertFunction')}
          icon={<Calculator size={22} />}
          onClick={() => emitSheetUiAction({ type: 'open-function-wizard' })}
        />
        <RibbonButton
          large
          title={t('ribbon.autoSum')}
          label={t('ribbon.autoSum')}
          icon={<Sigma size={22} />}
          onClick={() => { const sheet = book(); if (sheet) autoSumSheet(sheet); }}
        />
        <RibbonButton
          title={t('ribbon.nameManager')}
          label={t('ribbon.nameManager')}
          icon={<Tag size={14} />}
          onClick={() => emitSheetUiAction({ type: 'open-name-manager' })}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.review')}>
        <RibbonButton
          title={t('ribbon.tracePrecedents')}
          label={t('ribbon.tracePrecedents')}
          icon={<GitBranch size={14} />}
          onClick={() => emitSheetUiAction({ type: 'toggle-trace-precedents' })}
        />
        <RibbonButton
          title={t('ribbon.showFormulas')}
          label={t('ribbon.showFormulas')}
          icon={<Eye size={14} />}
          onClick={() => emitSheetUiAction({ type: 'toggle-show-formulas' })}
        />
      </RibbonGroup>
    </>,
  );
}

export function SheetView({ api }: { api?: React.RefObject<WorkbookInstance | null> }) {
  const book = sheetFrom(api);
  return commandRow(
    <RibbonGroup label={t('ribbon.view')}>
      <RibbonButton title={t('ribbon.freezeRow')} label={t('ribbon.freezeRow')} icon={<Pin size={14} />} onClick={() => { const sheet = book(); if (sheet) freezeSheet(sheet, 'row'); }} />
      <RibbonButton title={t('ribbon.freezeColumn')} label={t('ribbon.freezeColumn')} icon={<Pin size={14} />} onClick={() => { const sheet = book(); if (sheet) freezeSheet(sheet, 'column'); }} />
      <RibbonButton title={t('ribbon.freezeSelection')} label={t('ribbon.freezeSelection')} icon={<Pin size={14} />} onClick={() => { const sheet = book(); if (sheet) freezeSheetAtSelection(sheet); }} />
      <RibbonButton title={t('ribbon.unfreeze')} label={t('ribbon.unfreeze')} icon={<PinOff size={14} />} onClick={() => { const sheet = book(); if (sheet) unfreezeSheet(sheet); }} />
    </RibbonGroup>,
  );
}

export function SheetInsert({ api }: { api?: React.RefObject<WorkbookInstance | null> }) {
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.insert')}>
        <RibbonButton
          large
          title={t('ribbon.pivotTable')}
          label={t('ribbon.pivotTable')}
          icon={<TableIcon size={22} />}
          onClick={() => emitSheetUiAction({ type: 'open-pivot' })}
        />
        <RibbonSplitMenu
          large
          title={t('ribbon.insertChart')}
          label={t('ribbon.insertChart')}
          icon={<BarChart3 size={22} />}
          onPrimary={() => emitSheetUiAction({ type: 'open-insert-chart', kind: 'column' })}
          items={[
            { id: 'c-col', label: t('ribbon.chartColumn'), onClick: () => emitSheetUiAction({ type: 'open-insert-chart', kind: 'column' }) },
            { id: 'c-bar', label: t('ribbon.chartBar'), onClick: () => emitSheetUiAction({ type: 'open-insert-chart', kind: 'bar' }) },
            { id: 'c-line', label: t('ribbon.chartLine'), onClick: () => emitSheetUiAction({ type: 'open-insert-chart', kind: 'line' }) },
            { id: 'c-pie', label: t('ribbon.chartPie'), onClick: () => emitSheetUiAction({ type: 'open-insert-chart', kind: 'pie' }) },
            { id: 'c-scatter', label: t('ribbon.chartScatter'), onClick: () => emitSheetUiAction({ type: 'open-insert-chart', kind: 'scatter' }) },
          ]}
        />
        <RibbonButton
          title={t('ribbon.cellComment')}
          label={t('ribbon.cellComment')}
          icon={<MessageSquare size={14} />}
          onClick={() => emitSheetUiAction({ type: 'open-comment' })}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.sheets')}>
        <RibbonButton large title={t('ribbon.newSheet')} label={t('ribbon.newSheet')} icon={<Plus size={22} />} onClick={() => api?.current?.addSheet()} />
      </RibbonGroup>
    </>,
  );
}

export function SheetLayout({ api }: { api?: React.RefObject<WorkbookInstance | null> }) {
  const [printSetupOpen, setPrintSetupOpen] = useState(false);
  const book = sheetFrom(api);
  let currentSetup = defaultPrintSetup;
  try {
    currentSetup = (book()?.getSheet?.() as any)?.printSetup || defaultPrintSetup;
  } catch {
    // FortuneSheet throws until its first sheet is mounted.
  }

  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.page')}>
        <RibbonButton
          large
          data-testid="folio-sheet-print-setup"
          title={t('ribbon.printSetup')}
          label={t('ribbon.printSetup')}
          icon={<Printer size={22} />}
          onClick={() => setPrintSetupOpen(true)}
        />
      </RibbonGroup>
      {printSetupOpen && (
        <PrintSetupDialog
          open={printSetupOpen}
          currentSetup={currentSetup}
          onConfirm={(setup) => {
            const sheet = book();
            if (sheet) setSheetPrintSetup(sheet, setup);
            setPrintSetupOpen(false);
          }}
          onCancel={() => setPrintSetupOpen(false)}
        />
      )}
    </>,
  );
}

