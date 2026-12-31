import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { t } from '../../i18n/instance';
import { ribbonFieldStyle } from './RibbonButton';

const THEME_COLOR_COLUMNS: string[][] = [
  ['#ffffff', '#f2f2f2', '#d9d9d9', '#bfbfbf', '#7f7f7f', '#404040'],
  ['#000000', '#7f7f7f', '#595959', '#3f3f3f', '#262626', '#0d0d0d'],
  ['#eeece1', '#ddd9c3', '#c4bd97', '#938953', '#494429', '#1d1b10'],
  ['#1f497d', '#c6d9f0', '#8db3e2', '#548dd4', '#17365d', '#0f243e'],
  ['#4f81bd', '#dbe5f1', '#b8cce4', '#95b3d7', '#365f91', '#244061'],
  ['#c0504d', '#f2dcdb', '#e5b9b7', '#d99694', '#953734', '#632423'],
  ['#9bbb59', '#ebf1dd', '#d7e3bc', '#c3d69b', '#76923c', '#4f6128'],
  ['#8064a2', '#e5e0ec', '#ccc1d9', '#b2a2c7', '#5f497a', '#3f3151'],
  ['#4bacc6', '#dbeef3', '#b7dde8', '#92cddc', '#31859b', '#205867'],
  ['#f79646', '#fdeada', '#fbd5b5', '#fac08f', '#e36c09', '#974806'],
];

const STANDARD_COLORS = [
  '#c00000',
  '#ff0000',
  '#ffc000',
  '#ffff00',
  '#92d050',
  '#00b050',
  '#00b0f0',
  '#0070c0',
  '#002060',
  '#7030a0',
];

function useClickOutside(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, open, onClose]);
}

export interface OfficeColorPickerProps {
  value?: string;
  title: string;
  icon: React.ReactNode;
  allowNone?: boolean;
  noneLabel?: string;
  disabled?: boolean;
  testId?: string;
  onSelect: (color: string | null) => void;
}

export const OfficeColorPicker: React.FC<OfficeColorPickerProps> = ({
  value = '#1f2328',
  title,
  icon,
  allowNone = false,
  noneLabel,
  disabled = false,
  testId,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [recentColor, setRecentColor] = useState(value || '#1f2328');
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapRef, open, () => setOpen(false));

  const activeBar = value || recentColor || '#1f2328';

  const pick = (color: string | null) => {
    if (color) setRecentColor(color);
    onSelect(color);
    setOpen(false);
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          height: 28,
          borderRadius: 4,
          border: '1px solid transparent',
          opacity: disabled ? 0.35 : 1,
        }}
      >
        <button
          type="button"
          title={title}
          aria-label={title}
          data-testid={testId}
          disabled={disabled}
          onClick={() => onSelect(activeBar)}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: 28,
            padding: '2px 5px',
            background: 'transparent',
            border: 'none',
            borderRadius: '4px 0 0 4px',
            color: 'var(--folio-ink)',
            cursor: disabled ? 'default' : 'pointer',
          }}
        >
          {icon}
          <span
            style={{
              width: 14,
              height: 3,
              borderRadius: 1,
              backgroundColor: activeBar,
              marginTop: 1,
              border: '1px solid rgba(0,0,0,0.15)',
            }}
          />
        </button>
        <button
          type="button"
          title={title}
          aria-label={`${title} palette`}
          data-testid={testId ? `${testId}-dropdown` : undefined}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          style={{
            height: 28,
            padding: '0 2px',
            background: 'transparent',
            border: 'none',
            borderRadius: '0 4px 4px 0',
            color: 'var(--folio-ink-muted)',
            cursor: disabled ? 'default' : 'pointer',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <ChevronDown size={11} />
        </button>
      </div>
      {open && (
        <div
          data-testid={testId ? `${testId}-popover` : 'office-color-popover'}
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
            width: 216,
          }}
        >
          {allowNone && (
            <button
              type="button"
              onClick={() => pick(null)}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: '5px 8px',
                marginBottom: 6,
                borderRadius: 4,
                border: '1px solid var(--folio-border)',
                background: 'var(--folio-bg)',
                color: 'var(--folio-ink)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {noneLabel || t('ribbon.automaticColor')}
            </button>
          )}
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--folio-ink-muted)', marginBottom: 4 }}>
            {t('ribbon.themeColors')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 3, marginBottom: 8 }}>
            {THEME_COLOR_COLUMNS[0].map((_, rowIdx) =>
              THEME_COLOR_COLUMNS.map((col, colIdx) => {
                const hex = col[rowIdx];
                return (
                  <button
                    key={`${rowIdx}-${colIdx}`}
                    type="button"
                    title={hex}
                    aria-label={hex}
                    onClick={() => pick(hex)}
                    style={{
                      width: 16,
                      height: 16,
                      padding: 0,
                      borderRadius: 2,
                      backgroundColor: hex,
                      border: '1px solid rgba(0,0,0,0.18)',
                      cursor: 'pointer',
                    }}
                  />
                );
              })
            )}
          </div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--folio-ink-muted)', marginBottom: 4 }}>
            {t('ribbon.standardColors')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 3, marginBottom: 8 }}>
            {STANDARD_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                title={hex}
                aria-label={hex}
                onClick={() => pick(hex)}
                style={{
                  width: 16,
                  height: 16,
                  padding: 0,
                  borderRadius: 2,
                  backgroundColor: hex,
                  border: '1px solid rgba(0,0,0,0.18)',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 6,
              borderTop: '1px solid var(--folio-border-light)',
              fontSize: 11,
              color: 'var(--folio-ink)',
              cursor: 'pointer',
            }}
          >
            <span>{t('ribbon.moreColors')}</span>
            <input
              type="color"
              aria-label={t('ribbon.moreColors')}
              value={activeBar}
              onChange={(e) => pick(e.target.value)}
              style={{ width: 22, height: 22, border: 'none', padding: 0, background: 'transparent', cursor: 'pointer' }}
            />
          </label>
        </div>
      )}
    </div>
  );
};

export interface TableGridPickerProps {
  disabled?: boolean;
  title: string;
  label: string;
  icon: React.ReactNode;
  onInsert: (rows: number, cols: number) => void;
}

export const TableGridPicker: React.FC<TableGridPickerProps> = ({
  disabled = false,
  title,
  label,
  icon,
  onInsert,
}) => {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 3 });
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapRef, open, () => setOpen(false));

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'stretch' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
        <button
          type="button"
          title={title}
          aria-label={label}
          disabled={disabled}
          data-testid="ribbon-table-insert"
          onClick={() => onInsert(3, 3)}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            minWidth: 58,
            height: 48,
            padding: '4px 8px 0',
            borderRadius: '4px 4px 0 0',
            backgroundColor: 'transparent',
            color: 'var(--folio-ink)',
            fontSize: 11,
            fontWeight: 500,
            cursor: disabled ? 'default' : 'pointer',
          }}
        >
          {icon}
          <span>{label}</span>
        </button>
        <button
          type="button"
          title={title}
          aria-label={`${label} grid`}
          disabled={disabled}
          data-testid="ribbon-table-grid-trigger"
          onClick={() => setOpen((v) => !v)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: 20,
            padding: 0,
            borderRadius: '0 0 4px 4px',
            backgroundColor: open ? 'var(--folio-teal-light)' : 'transparent',
            color: 'var(--folio-ink-muted)',
            cursor: disabled ? 'default' : 'pointer',
          }}
        >
          <ChevronDown size={11} />
        </button>
      </div>
      {open && (
        <div
          data-testid="ribbon-table-grid-popover"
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
            width: 214,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--folio-ink)', marginBottom: 6 }}>
            {t('ribbon.insertTableGrid', { rows: hover.rows, cols: hover.cols })}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 16px)', gap: 3 }}>
            {Array.from({ length: 8 }).map((_, rIdx) =>
              Array.from({ length: 10 }).map((__, cIdx) => {
                const r = rIdx + 1;
                const c = cIdx + 1;
                const active = r <= hover.rows && c <= hover.cols;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    aria-label={`${r}x${c}`}
                    data-testid={`table-grid-cell-${r}x${c}`}
                    onMouseEnter={() => setHover({ rows: r, cols: c })}
                    onFocus={() => setHover({ rows: r, cols: c })}
                    onClick={() => {
                      setOpen(false);
                      onInsert(r, c);
                    }}
                    style={{
                      width: 16,
                      height: 16,
                      padding: 0,
                      borderRadius: 2,
                      border: active ? '1px solid var(--folio-accent)' : '1px solid var(--folio-border)',
                      background: active ? 'var(--folio-accent-light)' : 'var(--folio-bg)',
                      cursor: 'pointer',
                    }}
                  />
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export interface RibbonSplitMenuItem {
  id: string;
  label: string;
  onClick: () => void;
}

export const RibbonSplitMenu: React.FC<{
  title: string;
  label?: string;
  icon: React.ReactNode;
  large?: boolean;
  disabled?: boolean;
  testId?: string;
  onPrimary: () => void;
  items: RibbonSplitMenuItem[];
}> = ({ title, label, icon, large = false, disabled = false, testId, onPrimary, items }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapRef, open, () => setOpen(false));

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'stretch' }}>
      <div style={{ display: 'flex', flexDirection: large ? 'column' : 'row', alignItems: 'center', opacity: disabled ? 0.35 : 1 }}>
        <button
          type="button"
          title={title}
          data-testid={testId}
          disabled={disabled}
          onClick={onPrimary}
          style={{
            display: 'flex',
            flexDirection: large ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: large ? 2 : 4,
            minWidth: large ? 50 : undefined,
            height: large ? 48 : 28,
            padding: large ? '4px 6px' : '4px 6px',
            borderRadius: 4,
            background: 'transparent',
            color: 'var(--folio-ink)',
            fontSize: 11,
            fontWeight: 500,
            cursor: disabled ? 'default' : 'pointer',
          }}
        >
          {icon}
          {!large && label ? <span>{label}</span> : null}
        </button>
        <button
          type="button"
          title={title}
          aria-label={`${title} options`}
          data-testid={testId ? `${testId}-menu` : undefined}
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            height: large ? 20 : 28,
            padding: '0 4px',
            borderRadius: 4,
            background: open ? 'var(--folio-teal-light)' : 'transparent',
            color: 'var(--folio-ink)',
            fontSize: 11,
            fontWeight: 500,
            cursor: disabled ? 'default' : 'pointer',
          }}
        >
          {large && label ? <span>{label}</span> : null}
          <ChevronDown size={11} />
        </button>
      </div>
      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 4,
            minWidth: 180,
            zIndex: 400,
            background: 'var(--folio-panel)',
            border: '1px solid var(--folio-border)',
            borderRadius: 6,
            boxShadow: 'var(--folio-shadow-popup)',
            padding: '4px 0',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              style={{
                padding: '7px 12px',
                textAlign: 'left',
                background: 'transparent',
                border: 'none',
                color: 'var(--folio-ink)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const FontSizeCombo: React.FC<{
  value: string | number;
  sizes: Array<string | number>;
  title: string;
  disabled?: boolean;
  width?: number;
  onChange: (value: string) => void;
}> = ({ value, sizes, title, disabled = false, width = 60, onChange }) => {
  const display = String(value).replace(/pt$/i, '');
  const [text, setText] = useState(display);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapRef, open, () => setOpen(false));

  useEffect(() => {
    setText(display);
  }, [display]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw.trim());
    if (!Number.isFinite(parsed) || parsed < 6 || parsed > 200) {
      setText(display);
      return;
    }
    const hasUnit = String(sizes[0] ?? '').endsWith('pt');
    onChange(hasUnit ? `${parsed}pt` : String(parsed));
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
      <input
        type="text"
        aria-label={title}
        title={title}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => commit(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit(text);
            setOpen(false);
          }
        }}
        style={{
          ...ribbonFieldStyle,
          width: width - 18,
          borderRadius: '4px 0 0 4px',
          borderRight: 'none',
        }}
      />
      <button
        type="button"
        aria-label={`${title} list`}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        style={{
          ...ribbonFieldStyle,
          width: 18,
          padding: 0,
          borderRadius: '0 4px 4px 0',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: disabled ? 'default' : 'pointer',
        }}
      >
        <ChevronDown size={11} />
      </button>
      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 2,
            width: 72,
            maxHeight: 220,
            overflowY: 'auto',
            zIndex: 400,
            background: 'var(--folio-panel)',
            border: '1px solid var(--folio-border)',
            borderRadius: 4,
            boxShadow: 'var(--folio-shadow-popup)',
            display: 'flex',
            flexDirection: 'column',
            padding: '2px 0',
          }}
        >
          {sizes.map((sz) => {
            const label = String(sz).replace(/pt$/i, '');
            return (
              <button
                key={String(sz)}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onChange(String(sz));
                }}
                style={{
                  padding: '4px 8px',
                  textAlign: 'left',
                  background: label === display ? 'var(--folio-accent-light)' : 'transparent',
                  border: 'none',
                  fontSize: 12,
                  color: 'var(--folio-ink)',
                  cursor: 'pointer',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const DocumentFormatDialog: React.FC<{
  mode: 'font' | 'paragraph';
  editor: any;
  onClose: () => void;
}> = ({ mode, editor, onClose }) => {
  const attrs = editor?.getAttributes?.('textStyle') || {};
  const paraAttrs = editor?.getAttributes?.('paragraph') || editor?.getAttributes?.('heading') || {};
  const [fontSize, setFontSize] = useState(String(attrs.fontSize || '11pt').replace(/pt$/i, ''));
  const [color, setColor] = useState<string>(attrs.color || '#1f2328');
  const [bold, setBold] = useState(Boolean(editor?.isActive?.('bold')));
  const [italic, setItalic] = useState(Boolean(editor?.isActive?.('italic')));
  const [underline, setUnderline] = useState(Boolean(editor?.isActive?.('underline')));
  const [strike, setStrike] = useState(Boolean(editor?.isActive?.('strike')));

  const [align, setAlign] = useState<string>(paraAttrs.textAlign || 'left');
  const [lineSpacing, setLineSpacing] = useState<string>(String(paraAttrs.lineSpacing || '1.15'));
  const [indent, setIndent] = useState<number>(Number(paraAttrs.indent || 0));
  const [spaceBefore, setSpaceBefore] = useState<number>(Number(paraAttrs.spaceBefore || 0));
  const [spaceAfter, setSpaceAfter] = useState<number>(Number(paraAttrs.spaceAfter || 0));
  const [firstLineIndent, setFirstLineIndent] = useState<number>(Number(paraAttrs.firstLineIndent || 0));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const apply = () => {
    if (!editor) {
      onClose();
      return;
    }
    if (mode === 'font') {
      const chain = editor.chain().focus();
      const parsedSize = parseFloat(fontSize);
      if (Number.isFinite(parsedSize) && parsedSize >= 6 && parsedSize <= 144) {
        chain.setFontSize(`${parsedSize}pt`);
      }
      chain.setColor(color);
      if (bold !== Boolean(editor.isActive('bold'))) chain.toggleBold();
      if (italic !== Boolean(editor.isActive('italic'))) chain.toggleItalic();
      if (underline !== Boolean(editor.isActive('underline'))) chain.toggleUnderline();
      if (strike !== Boolean(editor.isActive('strike'))) chain.toggleStrike();
      chain.run();
    } else {
      const targetType = editor.isActive('heading') ? 'heading' : 'paragraph';
      editor
        .chain()
        .focus()
        .setTextAlign(align)
        .setLineSpacing(lineSpacing)
        .updateAttributes(targetType, {
          indent: Math.max(0, Math.min(8, indent)),
          spaceBefore: Math.max(0, spaceBefore),
          spaceAfter: Math.max(0, spaceAfter),
          firstLineIndent: Math.max(0, firstLineIndent),
        })
        .run();
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="document-format-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        backgroundColor: 'rgba(15, 23, 42, 0.35)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 400,
          maxWidth: '92vw',
          background: 'var(--folio-panel)',
          border: '1px solid var(--folio-border)',
          borderRadius: 8,
          boxShadow: 'var(--folio-shadow-popup)',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 650, color: 'var(--folio-ink)' }}>
            {mode === 'font' ? t('ribbon.fontDialogTitle') : t('ribbon.paragraphDialogTitle')}
          </h3>
          <button
            type="button"
            aria-label={t('settings.close')}
            onClick={onClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--folio-ink-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        {mode === 'font' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.fontSize')} (pt)</span>
              <input
                type="number"
                min={6}
                max={144}
                value={fontSize}
                onChange={(e) => setFontSize(e.target.value)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.textColor')}</span>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 13 }}>
              <label><input type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} /> {t('ribbon.boldShort')}</label>
              <label><input type="checkbox" checked={italic} onChange={(e) => setItalic(e.target.checked)} /> {t('ribbon.italicShort')}</label>
              <label><input type="checkbox" checked={underline} onChange={(e) => setUnderline(e.target.checked)} /> {t('ribbon.underlineShort')}</label>
              <label><input type="checkbox" checked={strike} onChange={(e) => setStrike(e.target.checked)} /> {t('ribbon.strike')}</label>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.alignment')}</span>
              <select value={align} onChange={(e) => setAlign(e.target.value)} style={{ ...ribbonFieldStyle, width: 140 }}>
                <option value="left">{t('ribbon.alignLeft')}</option>
                <option value="center">{t('ribbon.alignCenter')}</option>
                <option value="right">{t('ribbon.alignRight')}</option>
                <option value="justify">{t('ribbon.alignJustify')}</option>
              </select>
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.lineSpacing')}</span>
              <input
                type="text"
                value={lineSpacing}
                onChange={(e) => setLineSpacing(e.target.value)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.indentLevel')}</span>
              <input
                type="number"
                min={0}
                max={8}
                value={indent}
                onChange={(e) => setIndent(Number(e.target.value) || 0)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.spacingBefore')}</span>
              <input
                type="number"
                min={0}
                max={72}
                value={spaceBefore}
                onChange={(e) => setSpaceBefore(Number(e.target.value) || 0)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.spacingAfter')}</span>
              <input
                type="number"
                min={0}
                max={72}
                value={spaceAfter}
                onChange={(e) => setSpaceAfter(Number(e.target.value) || 0)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
              <span>{t('ribbon.firstLineIndent')}</span>
              <input
                type="number"
                min={0}
                max={120}
                value={firstLineIndent}
                onChange={(e) => setFirstLineIndent(Number(e.target.value) || 0)}
                style={{ ...ribbonFieldStyle, width: 90 }}
              />
            </label>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '6px 14px',
              borderRadius: 4,
              border: '1px solid var(--folio-border)',
              background: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            {t('buttons.cancel')}
          </button>
          <button
            type="button"
            data-testid="format-dialog-apply"
            onClick={apply}
            style={{
              padding: '6px 14px',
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
      </div>
    </div>
  );
};
