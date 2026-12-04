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
import { clipboardRasterFromFile } from '../../media/clipboardRaster';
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
  Check,
  MessageSquare,
} from 'lucide-react';

import { commandRow, useEditorTick, clip } from './shared';
import { FontPicker } from '../../fonts/FontPicker';
import { canonicalFamilyName, DEFAULT_DOCUMENT_FONT } from '../../fonts/names';
import { bandState } from '../../document/bandState';
import {
  DocumentFormatDialog,
  FontSizeCombo,
  OfficeColorPicker,
  RibbonSplitMenu,
  TableGridPicker,
} from './RibbonPopovers';
const DOC_FONT_SIZES = ['8pt', '9pt', '10pt', '11pt', '12pt', '14pt', '16pt', '18pt', '20pt', '24pt', '28pt', '36pt', '48pt', '72pt'];

function stepDocSize(current: string, dir: 1 | -1): string {
  const num = parseFloat(String(current).replace(/pt$/i, '')) || 11;
  const nums = DOC_FONT_SIZES.map((s) => parseFloat(s));
  if (dir > 0) {
    const next = nums.find((n) => n > num);
    return `${next ?? Math.min(144, Math.round(num + 2))}pt`;
  }
  const prev = [...nums].reverse().find((n) => n < num);
  return `${prev ?? Math.max(6, Math.round(num - 2))}pt`;
}

async function pastePlainText(editor: any) {
  if (!editor) return;
  try {
    const text = await navigator.clipboard?.readText?.();
    if (text) {
      editor.chain().focus().insertContent(text).run();
      return;
    }
  } catch {
    // fallback to execCommand below
  }
  clip(editor, 'paste');
}

export function DocumentHome({
  editor,
  onFind,
  keyTipMode,
}: {
  editor: any;
  onFind?: () => void;
  keyTipMode?: KeyTipMode;
}) {
  useEditorTick(editor);
  const painterState = useFormatPainter();
  const [bandFont, setBandFont] = useState<string | null>(null);
  const [dialogMode, setDialogMode] = useState<'font' | 'paragraph' | null>(null);
  const [moreStylesOpen, setMoreStylesOpen] = useState(false);
  useEffect(() => bandState.subscribe((focus) => {
    setBandFont(focus ? canonicalFamilyName(focus.marks.fontFamily) || DEFAULT_DOCUMENT_FONT : null);
  }), []);
  const markOn = (name: string, attrs?: Record<string, unknown>) => Boolean(editor?.isActive?.(name, attrs));
  const alignOn = (align: string) => Boolean(editor?.isActive?.({ textAlign: align }));
  const fontSize = editor?.getAttributes('textStyle')?.fontSize || '11pt';
  const textColor = editor?.getAttributes('textStyle')?.color || '#1f2328';
  const highlightColor = editor?.getAttributes('highlight')?.color || '#fef08a';
  const fontFamily = bandFont || canonicalFamilyName(editor?.getAttributes('textStyle')?.fontFamily) || DEFAULT_DOCUMENT_FONT;
  const currentStyleAttr = editor?.getAttributes('paragraph')?.styleName || editor?.getAttributes('heading')?.styleName || editor?.getAttributes('blockquote')?.styleName;
  const styleName = currentStyleAttr || (markOn('heading', { level: 1 })
    ? 'Heading 1'
    : markOn('heading', { level: 2 })
      ? 'Heading 2'
      : markOn('heading', { level: 3 })
        ? 'Heading 3'
        : 'Paragraph');

  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.clipboard')}>
        <RibbonSplitMenu
          large
          title={t('ribbon.paste')}
          label={t('ribbon.paste')}
          icon={<ClipboardPaste size={22} />}
          disabled={!editor}
          onPrimary={() => clip(editor, 'paste')}
          items={[
            { id: 'paste-default', label: t('ribbon.pasteDefault'), onClick: () => clip(editor, 'paste') },
            { id: 'paste-plain', label: t('ribbon.pastePlainText'), onClick: () => void pastePlainText(editor) },
          ]}
        />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <RibbonButton title={t('ribbon.cut')} label={t('ribbon.cut')} icon={<Scissors size={14} />} disabled={!editor} onClick={() => clip(editor, 'cut')} />
          <RibbonButton title={t('ribbon.copy')} label={t('ribbon.copy')} icon={<Copy size={14} />} disabled={!editor} onClick={() => clip(editor, 'copy')} />
        </div>
        <RibbonButton
          title={t('ribbon.formatPainter')}
          label={t('ribbon.formatPainter')}
          icon={<Paintbrush size={14} />}
          pressed={painterState.armed}
          disabled={!editor}
          onClick={() => {
            const payload = captureDocumentFormat(editor);
            formatPainter.arm({ doc: payload });
          }}
        />
        <RibbonButton title={t('ribbon.undo')} icon={<Undo2 size={16} />} disabled={!editor?.can().undo()} onClick={() => editor.chain().focus().undo().run()} />
        <RibbonButton title={t('ribbon.redo')} icon={<Redo2 size={16} />} disabled={!editor?.can().redo()} onClick={() => editor.chain().focus().redo().run()} />
      </RibbonGroup>
      <RibbonGroup
        label={t('ribbon.font')}
        onLaunchDialog={() => setDialogMode('font')}
        dialogTitle={t('ribbon.dialogLauncher', { group: t('ribbon.font') })}
      >
        <FontPicker
          value={fontFamily}
          disabled={!editor}
          onChange={(family) => {
            if (bandState.getFocus()) {
              bandState.setFontFamily(family);
              setBandFont(family);
              return;
            }
            editor.chain().focus().setFontFamily(family).run();
          }}
        />
        <FontSizeCombo
          title={t('ribbon.fontSize')}
          value={fontSize}
          sizes={DOC_FONT_SIZES}
          disabled={!editor}
          onChange={(val) => editor.chain().focus().setFontSize(val).run()}
        />
        <RibbonButton
          title={t('ribbon.growFont')}
          label="A↑"
          disabled={!editor}
          onClick={() => editor.chain().focus().setFontSize(stepDocSize(fontSize, 1)).run()}
        />
        <RibbonButton
          title={t('ribbon.shrinkFont')}
          label="A↓"
          disabled={!editor}
          onClick={() => editor.chain().focus().setFontSize(stepDocSize(fontSize, -1)).run()}
        />
        <RibbonButton
          title={t('ribbon.bold')}
          icon={<Bold size={16} />}
          pressed={markOn('bold')}
          disabled={!editor}
          keyTip={keyTipMode === 'commands' ? 'B' : undefined}
          onClick={() => editor.chain().focus().toggleBold().run()}
        />
        <RibbonButton
          title={t('ribbon.italic')}
          icon={<Italic size={16} />}
          pressed={markOn('italic')}
          disabled={!editor}
          keyTip={keyTipMode === 'commands' ? 'I' : undefined}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        />
        <RibbonButton
          title={t('ribbon.underline')}
          icon={<Underline size={16} />}
          pressed={markOn('underline')}
          disabled={!editor}
          keyTip={keyTipMode === 'commands' ? 'U' : undefined}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        />
        <RibbonButton title={t('ribbon.strike')} icon={<Strikethrough size={16} />} pressed={markOn('strike')} disabled={!editor} onClick={() => editor.chain().focus().toggleStrike().run()} />
        <RibbonButton
          title={t('ribbon.superscript')}
          icon={<Superscript size={16} />}
          pressed={markOn('superscript')}
          disabled={!editor}
          onClick={() => editor.chain().focus().toggleSuperscript().run()}
        />
        <RibbonButton
          title={t('ribbon.subscript')}
          icon={<Subscript size={16} />}
          pressed={markOn('subscript')}
          disabled={!editor}
          onClick={() => editor.chain().focus().toggleSubscript().run()}
        />
        <RibbonButton
          title={t('ribbon.clearFormatting')}
          icon={<RemoveFormatting size={16} />}
          disabled={!editor}
          onClick={() => clearFormatting(editor)}
        />
        <OfficeColorPicker
          title={t('ribbon.textColor')}
          value={textColor}
          icon={<Type size={14} />}
          allowNone
          noneLabel={t('ribbon.automaticColor')}
          disabled={!editor}
          testId="doc-text-color-picker"
          onSelect={(color) => {
            if (!color) editor.chain().focus().unsetColor().run();
            else editor.chain().focus().setColor(color).run();
          }}
        />
        <OfficeColorPicker
          title={t('ribbon.highlight')}
          value={highlightColor}
          icon={<Highlighter size={14} />}
          allowNone
          noneLabel={t('ribbon.noShading')}
          disabled={!editor}
          testId="doc-highlight-picker"
          onSelect={(color) => {
            if (!color) editor.chain().focus().unsetHighlight().run();
            else editor.chain().focus().setHighlight({ color }).run();
          }}
        />
      </RibbonGroup>
      <RibbonGroup
        label={t('ribbon.paragraph')}
        onLaunchDialog={() => setDialogMode('paragraph')}
        dialogTitle={t('ribbon.dialogLauncher', { group: t('ribbon.paragraph') })}
      >
        <RibbonButton title={t('ribbon.alignLeft')} icon={<AlignLeft size={16} />} pressed={alignOn('left')} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('left').run()} />
        <RibbonButton title={t('ribbon.alignCenter')} icon={<AlignCenter size={16} />} pressed={alignOn('center')} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('center').run()} />
        <RibbonButton title={t('ribbon.alignRight')} icon={<AlignRight size={16} />} pressed={alignOn('right')} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('right').run()} />
        <RibbonButton title={t('ribbon.alignJustify')} icon={<AlignJustify size={16} />} pressed={alignOn('justify')} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('justify').run()} />
        <RibbonButton title={t('ribbon.bullets')} icon={<List size={16} />} pressed={markOn('bulletList')} disabled={!editor} onClick={() => editor.chain().focus().toggleBulletList().run()} />
        <RibbonButton title={t('ribbon.numbered')} icon={<ListOrdered size={16} />} pressed={markOn('orderedList')} disabled={!editor} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
        <RibbonButton title={t('ribbon.outdent')} icon={<OutdentIcon size={16} />} disabled={!editor} onClick={() => editor.chain().focus().outdent().run()} />
        <RibbonButton title={t('ribbon.indent')} icon={<IndentIcon size={16} />} disabled={!editor} onClick={() => editor.chain().focus().indent().run()} />
        <select
          aria-label={t('ribbon.lineSpacing')}
          title={t('ribbon.lineSpacing')}
          value={editor?.getAttributes('paragraph')?.lineSpacing || '1.15'}
          disabled={!editor}
          onChange={(e) => editor?.chain().focus().setLineSpacing(e.target.value).run()}
          style={{ ...ribbonFieldStyle, width: 62 }}
        >
          <option value="1">1.0</option>
          <option value="1.15">1.15</option>
          <option value="1.5">1.5</option>
          <option value="2">2.0</option>
        </select>
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.styles')} layout="gallery">
        <StyleChip name="Paragraph" active={styleName === 'Paragraph' || styleName === 'Normal'} onClick={() => applyDocumentStyle(editor, 'Normal')} />
        <StyleChip name="Title" active={styleName === 'Title'} onClick={() => applyDocumentStyle(editor, 'Title')} style={{ fontSize: 16, fontWeight: 700 }} />
        <StyleChip name="Heading 1" active={styleName === 'Heading 1'} onClick={() => applyDocumentStyle(editor, 'Heading 1')} style={{ fontSize: 14, fontWeight: 700 }} />
        <StyleChip name="Heading 2" active={styleName === 'Heading 2'} onClick={() => applyDocumentStyle(editor, 'Heading 2')} style={{ fontSize: 13, fontWeight: 700 }} />
        <StyleChip name="Heading 3" active={styleName === 'Heading 3'} onClick={() => applyDocumentStyle(editor, 'Heading 3')} style={{ fontSize: 12, fontWeight: 650, color: 'var(--folio-teal)' }} />
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            title={t('ribbon.styles')}
            aria-label={`${t('ribbon.styles')} more`}
            onClick={() => setMoreStylesOpen((v) => !v)}
            style={{
              height: 52,
              width: 24,
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              background: 'var(--folio-panel)',
              color: 'var(--folio-ink-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <ChevronDown size={14} />
          </button>
          {moreStylesOpen && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                marginTop: 4,
                padding: 8,
                display: 'flex',
                gap: 6,
                zIndex: 400,
                background: 'var(--folio-panel)',
                border: '1px solid var(--folio-border)',
                borderRadius: 6,
                boxShadow: 'var(--folio-shadow-popup)',
              }}
            >
              <StyleChip name="Subtitle" active={styleName === 'Subtitle'} onClick={() => { setMoreStylesOpen(false); applyDocumentStyle(editor, 'Subtitle'); }} style={{ fontSize: 13, color: '#5c6370' }} />
              <StyleChip name="Quote" active={styleName === 'Quote'} onClick={() => { setMoreStylesOpen(false); applyDocumentStyle(editor, 'Quote'); }} style={{ fontStyle: 'italic' }} />
              <StyleChip name="Emphasis" active={markOn('italic')} onClick={() => { setMoreStylesOpen(false); applyDocumentStyle(editor, 'Emphasis'); }} style={{ fontStyle: 'italic' }} />
            </div>
          )}
        </div>
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.editing')}>
        <RibbonButton large title={t('ribbon.find')} label={t('ribbon.find')} icon={<Search size={20} />} disabled={!editor} onClick={onFind} />
      </RibbonGroup>
      {dialogMode && <DocumentFormatDialog mode={dialogMode} editor={editor} onClose={() => setDialogMode(null)} />}
    </>,
  );
}

function StyleChip({
  name,
  active,
  onClick,
  style,
}: {
  name: string;
  active: boolean;
  onClick: () => void;
  style?: React.CSSProperties;
}) {
  const labels: Record<string, string> = {
    Paragraph: t('ribbon.paragraph'),
    Normal: t('ribbon.styleNormal'),
    Title: t('ribbon.styleTitle'),
    Subtitle: t('ribbon.styleSubtitle'),
    'Heading 1': t('ribbon.heading1'),
    'Heading 2': t('ribbon.heading2'),
    'Heading 3': t('ribbon.heading3'),
    Quote: t('ribbon.styleQuote'),
    Emphasis: t('ribbon.styleEmphasis'),
  };
  const shown = labels[name] || name;
  return (
    <button
      type="button"
      title={shown}
      onClick={onClick}
      style={{
        minWidth: 84,
        height: 52,
        padding: '4px 8px',
        borderRadius: 4,
        border: active ? '1px solid var(--folio-teal)' : '1px solid var(--folio-border)',
        background: active ? 'var(--folio-accent-tint)' : 'var(--folio-panel)',
        color: 'var(--folio-ink)',
        fontSize: 12,
        ...style,
      }}
    >
      {shown}
    </button>
  );
}

export function DocumentReferences({ editor }: { editor: any }) {
  return commandRow(
    <RibbonGroup label={t('ribbon.references')}>
      <RibbonButton
        large
        title={t('ribbon.toc')}
        label={t('ribbon.toc')}
        icon={<FileText size={22} />}
        disabled={!editor}
        onClick={() => editor.chain().focus().insertTableOfContents().run()}
      />
      <RibbonButton
        title={t('ribbon.footnote')}
        label={t('ribbon.footnote')}
        icon={<FilePlus size={16} />}
        disabled={!editor}
        onClick={() => (editor.commands as any)?.addFootnote()}
      />
    </RibbonGroup>,
  );
}

export function DocumentInsert({ editor, onInsertLink }: { editor: any; onInsertLink: () => void }) {
  useEditorTick(editor);
  const inTable = Boolean(editor?.isActive('table'));
  const [symbolOpen, setSymbolOpen] = useState(false);
  const [eqOpen, setEqOpen] = useState(false);
  const [eqInput, setEqInput] = useState('E = mc^2');
  const COMMON_SYMBOLS = ['©', '®', '™', '§', '°', '±', '×', '÷', '≠', '≤', '≥', '≈', '∞', '∑', '√', 'π', 'α', 'β', '→', '←', '•', '—'];

  const insertImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file || !editor) return;
      void clipboardRasterFromFile(file).then((image) => {
        if (!image || !editor) return;
        editor.chain().focus().setImage({ src: image.src, alt: t('ribbon.pastedPicture') }).run();
      });
    };
    input.click();
  };

  const insertLink = () => {
    if (!editor) return;
    onInsertLink();
  };

  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.tables')}>
        <TableGridPicker
          title={t('ribbon.tableHint')}
          label={t('ribbon.table')}
          icon={<TableIcon size={22} />}
          disabled={!editor}
          onInsert={(rows, cols) => editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()}
        />
        {inTable && (
          <>
            <RibbonButton title={t('ribbon.addRow')} label={t('ribbon.row')} icon={<Plus size={14} />} onClick={() => editor.chain().focus().addRowAfter().run()} />
            <RibbonButton title={t('ribbon.addColumn')} label={t('ribbon.column')} icon={<Plus size={14} />} onClick={() => editor.chain().focus().addColumnAfter().run()} />
            <RibbonButton title={t('ribbon.deleteTable')} label={t('ribbon.delete')} icon={<Trash2 size={14} />} onClick={() => editor.chain().focus().deleteTable().run()} />
          </>
        )}
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.illustrations')}>
        <RibbonButton large title={t('ribbon.picture')} label={t('ribbon.picture')} icon={<ImageIcon size={22} />} disabled={!editor} onClick={insertImage} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.links')}>
        <RibbonButton title={t('ribbon.link')} label={t('ribbon.link')} icon={<LinkIcon size={16} />} disabled={!editor} onClick={insertLink} />
        <RibbonButton title={t('ribbon.divider')} label={t('ribbon.divider')} icon={<Minus size={16} />} disabled={!editor} onClick={() => editor.chain().focus().setHorizontalRule().run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.pages')}>
        <RibbonButton title={t('ribbon.pageBreak')} label={t('ribbon.pageBreak')} icon={<SeparatorHorizontal size={16} />} disabled={!editor} onClick={() => editor.chain().focus().setPageBreak().run()} />
        <RibbonButton title={t('ribbon.sectionBreak')} label={t('ribbon.sectionBreak')} icon={<LayoutGrid size={16} />} disabled={!editor} onClick={() => (editor.commands as any)?.insertSectionBreak?.({ orientation: 'portrait', columns: 1 })} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.symbol')}>
        <div style={{ position: 'relative' }}>
          <RibbonButton title={t('ribbon.symbol')} label={t('ribbon.symbol')} icon={<Sigma size={16} />} disabled={!editor} onClick={() => setSymbolOpen((v) => !v)} />
          {symbolOpen && (
            <div
              data-testid="doc-symbol-popover"
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                marginTop: 4,
                zIndex: 400,
                background: 'var(--folio-panel)',
                border: '1px solid var(--folio-border)',
                borderRadius: 6,
                boxShadow: 'var(--folio-shadow-popup)',
                padding: 8,
                width: 196,
                display: 'grid',
                gridTemplateColumns: 'repeat(6, 28px)',
                gap: 4,
              }}
            >
              {COMMON_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setSymbolOpen(false);
                    editor.chain().focus().insertContent(sym).run();
                  }}
                  style={{
                    height: 28,
                    border: '1px solid var(--folio-border)',
                    borderRadius: 4,
                    background: 'var(--folio-bg)',
                    color: 'var(--folio-ink)',
                    fontSize: 14,
                    cursor: 'pointer',
                  }}
                >
                  {sym}
                </button>
              ))}
            </div>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <RibbonButton title={t('ribbon.equation')} label={t('ribbon.equation')} icon={<Type size={16} />} disabled={!editor} onClick={() => setEqOpen((v) => !v)} />
          {eqOpen && (
            <div
              data-testid="doc-equation-popover"
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                marginTop: 4,
                zIndex: 400,
                background: 'var(--folio-panel)',
                border: '1px solid var(--folio-border)',
                borderRadius: 6,
                boxShadow: 'var(--folio-shadow-popup)',
                padding: 10,
                width: 240,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--folio-ink)' }}>{t('document.insertEquationTitle')}</div>
              <input
                type="text"
                value={eqInput}
                onChange={(e) => setEqInput(e.target.value)}
                placeholder={t('document.equationPlaceholder')}
                style={{ ...ribbonFieldStyle, width: '100%' }}
              />
              <button
                type="button"
                data-testid="doc-equation-insert-btn"
                onClick={() => {
                  setEqOpen(false);
                  (editor.commands as any)?.insertEquation?.(eqInput);
                }}
                style={{
                  padding: '5px 10px',
                  borderRadius: 4,
                  border: 'none',
                  background: 'var(--folio-accent)',
                  color: 'var(--folio-accent-contrast)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('buttons.ok')}
              </button>
            </div>
          )}
        </div>
      </RibbonGroup>
    </>,
  );
}

export function DocumentReview({ editor }: { editor: any }) {
  useEditorTick(editor);
  const [commentText, setCommentText] = useState('');
  const [commentOpen, setCommentOpen] = useState(false);
  const storage = editor?.storage?.folioReview || { trackChanges: false, markupView: 'all' };

  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.tracking')}>
        <RibbonButton
          large
          title={t('ribbon.trackChanges')}
          label={t('ribbon.trackChanges')}
          icon={<FileText size={22} />}
          pressed={Boolean(storage.trackChanges)}
          disabled={!editor}
          onClick={() => (editor?.commands as any)?.toggleTrackChanges?.()}
        />
        <select
          aria-label={t('ribbon.markupView')}
          title={t('ribbon.markupView')}
          value={storage.markupView || 'all'}
          disabled={!editor}
          onChange={(e) => (editor?.commands as any)?.setMarkupView?.(e.target.value)}
          style={ribbonFieldStyle}
        >
          <option value="all">{t('ribbon.allMarkup')}</option>
          <option value="simple">{t('ribbon.simpleMarkup')}</option>
          <option value="none">{t('ribbon.noMarkup')}</option>
        </select>
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.changes')}>
        <RibbonButton title={t('ribbon.acceptChange')} label={t('ribbon.acceptChange')} icon={<Check size={14} />} disabled={!editor} onClick={() => (editor?.commands as any)?.acceptRevisionAtSelection?.()} />
        <RibbonButton title={t('ribbon.rejectChange')} label={t('ribbon.rejectChange')} icon={<X size={14} />} disabled={!editor} onClick={() => (editor?.commands as any)?.rejectRevisionAtSelection?.()} />
        <RibbonButton title={t('ribbon.acceptAll')} label={t('ribbon.acceptAll')} icon={<Check size={14} />} disabled={!editor} onClick={() => (editor?.commands as any)?.acceptAllRevisions?.()} />
        <RibbonButton title={t('ribbon.rejectAll')} label={t('ribbon.rejectAll')} icon={<X size={14} />} disabled={!editor} onClick={() => (editor?.commands as any)?.rejectAllRevisions?.()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.comments')}>
        <div style={{ position: 'relative' }}>
          <RibbonButton
            large
            title={t('ribbon.newComment')}
            label={t('ribbon.newComment')}
            icon={<MessageSquare size={22} />}
            disabled={!editor}
            onClick={() => setCommentOpen((v) => !v)}
          />
          {commentOpen && (
            <div
              data-testid="doc-new-comment-popover"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                marginTop: 4,
                zIndex: 400,
                background: 'var(--folio-panel)',
                border: '1px solid var(--folio-border)',
                borderRadius: 6,
                boxShadow: 'var(--folio-shadow-popup)',
                padding: 10,
                width: 240,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <input
                type="text"
                data-testid="doc-new-comment-input"
                placeholder={t('document.commentPlaceholder')}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && commentText.trim()) {
                    (editor?.commands as any)?.addDocumentComment?.(commentText);
                    setCommentText('');
                    setCommentOpen(false);
                  }
                }}
                style={{ ...ribbonFieldStyle, width: '100%' }}
              />
              <button
                type="button"
                data-testid="doc-new-comment-submit"
                onClick={() => {
                  (editor?.commands as any)?.addDocumentComment?.(commentText || 'Comment');
                  setCommentText('');
                  setCommentOpen(false);
                }}
                style={{
                  padding: '5px 10px',
                  borderRadius: 4,
                  border: 'none',
                  background: 'var(--folio-accent)',
                  color: 'var(--folio-accent-contrast)',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t('ribbon.newComment')}
              </button>
            </div>
          )}
        </div>
      </RibbonGroup>
    </>,
  );
}

export function DocumentLayout({
  editor,
  documentContent,
  zoom,
  onZoomChange,
}: {
  editor: any;
  documentContent?: JSONContent;
  zoom: number;
  onZoomChange: (zoom: number) => void;
}) {
  const setup = pageSetupFromDoc(documentContent);
  const commit = (partial: Partial<PageSetup>) => {
    editor?.commands.setPageSetup(partial);
  };
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.page')}>
        <select
          aria-label={t('ribbon.pageSize')}
          value={setup.size}
          onChange={(e) => commit({ size: e.target.value as PageSetup['size'] })}
          style={ribbonFieldStyle}
        >
          <option value="letter">{t('ribbon.letter')}</option>
          <option value="a4">{t('ribbon.a4')}</option>
        </select>
        <select
          aria-label={t('ribbon.orientation')}
          value={setup.orientation || 'portrait'}
          onChange={(e) => commit({ orientation: e.target.value as PageSetup['orientation'] })}
          style={ribbonFieldStyle}
        >
          <option value="portrait">{t('ribbon.portrait')}</option>
          <option value="landscape">{t('ribbon.landscape')}</option>
        </select>
        <select
          aria-label={t('ribbon.columns')}
          value={String(setup.columns || 1)}
          onChange={(e) => commit({ columns: parseInt(e.target.value, 10) as PageSetup['columns'] })}
          style={ribbonFieldStyle}
        >
          <option value="1">{t('ribbon.columnOne')}</option>
          <option value="2">{t('ribbon.columnTwo')}</option>
          <option value="3">{t('ribbon.columnThree')}</option>
        </select>
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.margins')}>
        <MarginField label={t('ribbon.marginTop')} mm={setup.marginTop} onCommit={(marginTop) => commit({ marginTop })} />
        <MarginField label={t('ribbon.marginBottom')} mm={setup.marginBottom} onCommit={(marginBottom) => commit({ marginBottom })} />
        <MarginField label={t('ribbon.marginLeft')} mm={setup.marginLeft} onCommit={(marginLeft) => commit({ marginLeft })} />
        <MarginField label={t('ribbon.marginRight')} mm={setup.marginRight} onCommit={(marginRight) => commit({ marginRight })} />
      </RibbonGroup>
      <ZoomGroup zoom={zoom} onZoomChange={onZoomChange} />
    </>,
  );
}

function MarginField({ label, mm, onCommit }: { label: string; mm: number; onCommit: (mm: number) => void }) {
  const lang = i18n.language;
  const [text, setText] = useState(formatMargin(mm, lang));
  useEffect(() => {
    setText(formatMargin(mm, lang));
  }, [mm, lang]);
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, color: 'var(--folio-ink-muted)' }}>
      {label}
      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input
          aria-label={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const parsed = parseMargin(text, i18n.language);
            if (parsed == null) setText(formatMargin(mm, i18n.language));
            else onCommit(parsed);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          style={{ ...ribbonFieldStyle, width: 64 }}
        />
        <span>{marginUnit(lang) === 'cm' ? t('ribbon.unitCm') : t('ribbon.unitIn')}</span>
      </span>
    </label>
  );
}

function ZoomGroup({ zoom, onZoomChange }: { zoom: number; onZoomChange: (zoom: number) => void }) {
  return (
    <RibbonGroup label={t('ribbon.zoom')}>
      {[75, 100, 125, 150].map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => onZoomChange(value)}
          style={{
            padding: '3px 8px',
            borderRadius: 4,
            backgroundColor: zoom === value ? 'var(--folio-teal)' : 'var(--folio-bg)',
            color: zoom === value ? 'white' : 'var(--folio-ink)',
            fontSize: 12,
            fontWeight: 500,
          }}
        >
          {value}%
        </button>
      ))}
    </RibbonGroup>
  );
}

export function DocumentView({
  editor,
  showOutline,
  onToggleOutline,
  zoom,
  onZoomChange,
}: {
  editor?: any;
  showOutline?: boolean;
  onToggleOutline?: () => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
}) {
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.view')}>
        <RibbonButton
          large
          title={t('document.headings')}
          label={t('document.headings')}
          icon={<ListFilter size={22} />}
          pressed={showOutline}
          onClick={onToggleOutline}
        />
        <RibbonButton
          title={t('ribbon.spellCheck')}
          label={t('ribbon.spellCheck')}
          icon={<SpellCheck size={16} />}
          disabled={!editor}
          onClick={() => editor?.commands?.toggleSpellCheck?.()}
        />
      </RibbonGroup>
      <ZoomGroup zoom={zoom} onZoomChange={onZoomChange} />
    </>,
  );
}

export function TableTab({ editor }: { editor: any }) {
  useEditorTick(editor);
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.rows')}>
        <RibbonButton title={t('ribbon.addRowAbove')} label={t('ribbon.addRowAbove')} icon={<Plus size={14} />} disabled={!editor} onClick={() => editor.chain().focus().addRowBefore().run()} />
        <RibbonButton title={t('ribbon.addRowBelow')} label={t('ribbon.addRowBelow')} icon={<Plus size={14} />} disabled={!editor} onClick={() => editor.chain().focus().addRowAfter().run()} />
        <RibbonButton title={t('ribbon.deleteRow')} label={t('ribbon.deleteRow')} icon={<Trash2 size={14} />} disabled={!editor} onClick={() => editor.chain().focus().deleteRow().run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.columns')}>
        <RibbonButton title={t('ribbon.addColumnLeft')} label={t('ribbon.addColumnLeft')} icon={<Plus size={14} />} disabled={!editor} onClick={() => editor.chain().focus().addColumnBefore().run()} />
        <RibbonButton title={t('ribbon.addColumnRight')} label={t('ribbon.addColumnRight')} icon={<Plus size={14} />} disabled={!editor} onClick={() => editor.chain().focus().addColumnAfter().run()} />
        <RibbonButton title={t('ribbon.deleteColumn')} label={t('ribbon.deleteColumn')} icon={<Trash2 size={14} />} disabled={!editor} onClick={() => editor.chain().focus().deleteColumn().run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.tables')}>
        <RibbonButton title={t('ribbon.mergeCells')} label={t('ribbon.mergeCells')} icon={<Merge size={14} />} disabled={!editor} onClick={() => editor.chain().focus().mergeCells().run()} />
        <RibbonButton title={t('ribbon.splitCell')} label={t('ribbon.splitCell')} icon={<Split size={14} />} disabled={!editor} onClick={() => editor.chain().focus().splitCell().run()} />
        <RibbonButton title={t('ribbon.deleteTable')} label={t('ribbon.deleteTable')} icon={<Trash2 size={14} />} disabled={!editor} onClick={() => editor.chain().focus().deleteTable().run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.shading')}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <OfficeColorPicker
            title={t('ribbon.shading')}
            icon={<Palette size={14} />}
            allowNone
            noneLabel={t('ribbon.noShading')}
            disabled={!editor}
            testId="doc-table-shading-picker"
            onSelect={(color) => {
              editor?.chain?.().focus?.().setCellAttribute?.('backgroundColor', color)?.run?.();
            }}
          />
        </div>
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.cellAlignment')}>
        <RibbonButton
          title={t('ribbon.valignTop')}
          icon={<AlignStartVertical size={14} />}
          disabled={!editor}
          onClick={() => editor?.chain?.().focus?.().setCellAttribute?.('verticalAlign', 'top')?.run?.()}
        />
        <RibbonButton
          title={t('ribbon.valignCenter')}
          icon={<AlignCenterVertical size={14} />}
          disabled={!editor}
          onClick={() => editor?.chain?.().focus?.().setCellAttribute?.('verticalAlign', 'middle')?.run?.()}
        />
        <RibbonButton
          title={t('ribbon.valignBottom')}
          icon={<AlignEndVertical size={14} />}
          disabled={!editor}
          onClick={() => editor?.chain?.().focus?.().setCellAttribute?.('verticalAlign', 'bottom')?.run?.()}
        />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.tablePresets')}>
        <RibbonButton
          title={t('ribbon.tablePlain')}
          label={t('ribbon.tablePlain')}
          disabled={!editor}
          onClick={() => {
            editor?.chain?.().focus?.().setCellAttribute?.('backgroundColor', null)?.setCellAttribute?.('borderColor', '#d0d0d0')?.run?.();
          }}
        />
        <RibbonButton
          title={t('ribbon.tableAccentHeader')}
          label={t('ribbon.tableAccentHeader')}
          disabled={!editor}
          onClick={() => {
            editor?.chain?.().focus?.().setCellAttribute?.('backgroundColor', '#deecf9')?.setCellAttribute?.('borderColor', '#0f6cbd')?.run?.();
          }}
        />
        <RibbonButton
          title={t('ribbon.tableBanded')}
          label={t('ribbon.tableBanded')}
          disabled={!editor}
          onClick={() => {
            editor?.chain?.().focus?.().setCellAttribute?.('backgroundColor', '#f1f5f9')?.setCellAttribute?.('borderColor', '#94a3b8')?.run?.();
          }}
        />
      </RibbonGroup>
    </>,
  );
}

export function PictureTab({ editor }: { editor: any }) {
  useEditorTick(editor);
  const currentWrap = editor?.getAttributes?.('image')?.wrapMode || 'inline';
  return commandRow(
    <>
      <RibbonGroup label={t('ribbon.alignment')}>
        <RibbonButton title={t('ribbon.alignPictureLeft')} label={t('ribbon.alignPictureLeft')} icon={<AlignLeft size={16} />} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('left').run()} />
        <RibbonButton title={t('ribbon.alignPictureCenter')} label={t('ribbon.alignPictureCenter')} icon={<AlignCenter size={16} />} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('center').run()} />
        <RibbonButton title={t('ribbon.alignPictureRight')} label={t('ribbon.alignPictureRight')} icon={<AlignRight size={16} />} disabled={!editor} onClick={() => editor.chain().focus().setTextAlign('right').run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.wrapTextMode')}>
        <RibbonButton title={t('ribbon.wrapInline')} label={t('ribbon.wrapInline')} pressed={currentWrap === 'inline'} disabled={!editor} onClick={() => editor.chain().focus().updateAttributes('image', { wrapMode: 'inline' }).run()} />
        <RibbonButton title={t('ribbon.wrapSquare')} label={t('ribbon.wrapSquare')} pressed={currentWrap === 'square'} disabled={!editor} onClick={() => editor.chain().focus().updateAttributes('image', { wrapMode: 'square' }).run()} />
        <RibbonButton title={t('ribbon.wrapBehind')} label={t('ribbon.wrapBehind')} pressed={currentWrap === 'behind'} disabled={!editor} onClick={() => editor.chain().focus().updateAttributes('image', { wrapMode: 'behind' }).run()} />
        <RibbonButton title={t('ribbon.wrapInFront')} label={t('ribbon.wrapInFront')} pressed={currentWrap === 'inFront'} disabled={!editor} onClick={() => editor.chain().focus().updateAttributes('image', { wrapMode: 'inFront' }).run()} />
      </RibbonGroup>
      <RibbonGroup label={t('ribbon.picture')}>
        {[160, 320, 480].map((px) => (
          <RibbonButton
            key={px}
            title={`${px}px`}
            label={`${px}px`}
            disabled={!editor}
            onClick={() => editor.chain().focus().updateAttributes('image', { width: px }).run()}
          />
        ))}
        <RibbonButton title={t('ribbon.deletePicture')} label={t('ribbon.deletePicture')} icon={<Trash2 size={16} />} disabled={!editor} onClick={() => editor.chain().focus().deleteSelection().run()} />
      </RibbonGroup>
    </>,
  );
}

