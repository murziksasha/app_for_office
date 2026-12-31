import React, { useEffect, useState, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import { createDocumentExtensions, defaultDocumentModel } from './model';
import type { CollabSession } from '../collab';
import { MarginRuler } from './MarginRuler';
import { formatMargin, mergePageSetup, mmToPx, PAGE_MM, pageSetupFromDoc, type PageSetup } from './pageSetup';
import { bandState } from './bandState';
import { X, Search } from 'lucide-react';
import { i18n, t } from '../i18n/instance';
import { FindPanel } from '../shell/FindPanel';
import { ContextMenu, getContextMenuItems } from '../shell/ContextMenu';
import { MiniToolbar } from '../shell/MiniToolbar';
import {
  formatPainter,
  applyDocumentFormat,
} from '../shell/formatPainter';
import {
  findNextIndex,
  findPreviousIndex,
  findTextRanges,
  replaceAll,
  replaceOne,
  type TextRange,
} from './findText';
import type { EditorFindRequest } from '../shell/tabSearch';
import { computeDocumentPagination, getPageAtPosition } from './pagination';
import { getHeadings, type HeadingItem } from './outline';
import { getSuggestions } from './spell/checker';
import { addUserWord } from './spell/userDictionary';
import type { DocumentComment, MarkupViewMode } from './extensions/review';

interface DocumentEditorProps {
  content: JSONContent;
  onChange: (doc: JSONContent) => void;
  zoom?: number;
  onEditorReady?: (editor: any) => void;
  onSaveShortcut?: () => void;
  findSignal?: number;
  findRequest?: EditorFindRequest | null;
  onFindRequestHandled?: () => void;
  onPageInfoChange?: (info: { page: number; totalPages: number }) => void;
  showOutline?: boolean;
  onToggleOutline?: () => void;
  collabSession?: CollabSession | null;
}

export const DocumentEditor: React.FC<DocumentEditorProps> = ({
  content,
  onChange,
  zoom = 100,
  onEditorReady,
  onSaveShortcut,
  findSignal = 0,
  findRequest = null,
  onFindRequestHandled,
  onPageInfoChange,
  showOutline = false,
  onToggleOutline,
  collabSession = null,
}) => {
  const onPageInfoChangeRef = useRef(onPageInfoChange);
  onPageInfoChangeRef.current = onPageInfoChange;

  const updatePageInfo = (ed: any) => {
    if (!ed || !ed.view) return;
    try {
      const setup = pageSetupFromDoc(ed.getJSON());
      const { gapPositions, totalPages } = computeDocumentPagination(
        ed.state.doc,
        setup,
        (offset) => {
          const dom = ed.view.nodeDOM(offset);
          return dom instanceof HTMLElement ? dom.offsetHeight : 0;
        }
      );
      const page = getPageAtPosition(gapPositions, ed.state.selection.from);
      setTotalPagesState(totalPages);
      onPageInfoChangeRef.current?.({ page, totalPages });
    } catch {
      // safe fallback
    }
  };
  const [showFind, setShowFind] = useState(false);
  const [findFocus, setFindFocus] = useState<'find' | 'replace'>('find');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [matchCase, setMatchCase] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const matchesRef = useRef<TextRange[]>([]);
  const [preview, setPreview] = useState<PageSetup | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; target: 'docText' | 'docTable'; spelling?: any } | null>(null);
  const [miniToolbarPos, setMiniToolbarPos] = useState<{ x: number; y: number } | null>(null);
  const [headings, setHeadings] = useState<HeadingItem[]>([]);
  const [footnotes, setFootnotes] = useState<Array<{ id: string; text: string }>>([]);
  const [comments, setComments] = useState<DocumentComment[]>([]);
  const [markupView, setMarkupViewState] = useState<MarkupViewMode>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [navTab, setNavTab] = useState<'headings' | 'pages' | 'search'>('headings');
  const [navSearchQuery, setNavSearchQuery] = useState('');
  const [totalPagesState, setTotalPagesState] = useState(1);

  const editor = useEditor({
    extensions: createDocumentExtensions({ collab: collabSession }),
    content: collabSession ? undefined : (content || defaultDocumentModel),
    onUpdate: ({ editor }) => {
      onChange(editor.getJSON());
      updatePageInfo(editor);
      setHeadings(getHeadings(editor.state.doc));
      setFootnotes(editor.state.doc.attrs.footnotes || []);
      setComments(editor.state.doc.attrs.comments || []);
      setMarkupViewState((editor.storage as any)?.folioReview?.markupView || 'all');
    },
    onTransaction: ({ editor }) => {
      setComments(editor.state.doc.attrs.comments || []);
      setMarkupViewState((editor.storage as any)?.folioReview?.markupView || 'all');
    },
    onSelectionUpdate: ({ editor }) => {
      bandState.setFocus(null);
      const painter = formatPainter.getState();
      if (painter.armed && painter.docPayload && !editor.state.selection.empty) {
        applyDocumentFormat(editor, painter.docPayload);
        formatPainter.didApply();
      }
      updatePageInfo(editor);
      if (editor.state.selection.empty) {
        setMiniToolbarPos(null);
      }
    },
  }, [collabSession]);

  useEffect(() => {
    if (editor) {
      bandState.setView(editor.view);
      if (onEditorReady) {
        onEditorReady(editor);
      }
      updatePageInfo(editor);
      setHeadings(getHeadings(editor.state.doc));
      setFootnotes(editor.state.doc.attrs.footnotes || []);
      setComments(editor.state.doc.attrs.comments || []);
    }
  }, [editor, onEditorReady]);

  // Seed empty Y.Doc fragment when entering a fresh collaborative session
  const initialContentRef = useRef(content);
  initialContentRef.current = content;
  useEffect(() => {
    if (!editor || !collabSession || !initialContentRef.current) return;
    const fragment = collabSession.ydoc.getXmlFragment('default');
    if (fragment.length === 0) {
      editor.commands.setContent(initialContentRef.current, { emitUpdate: false });
    }
  }, [editor, collabSession]);

  // Update editor content if content prop changes from outside (e.g. file switched)
  const prevContentRef = useRef<JSONContent | null>(null);
  useEffect(() => {
    if (collabSession) return;
    if (editor && content) {
      const currentJson = editor.getJSON();
      // Only setContent if different from internal editor content
      if (JSON.stringify(currentJson) !== JSON.stringify(content)) {
        editor.commands.setContent(content, { emitUpdate: false });
      }
      prevContentRef.current = content;
      setFootnotes(editor.state.doc.attrs.footnotes || []);
      setComments(editor.state.doc.attrs.comments || []);
    }
  }, [content, editor, collabSession]);

  const seenFindSignal = useRef(findSignal);
  const seenFindRequest = useRef(0);
  useEffect(() => {
    if (findSignal !== seenFindSignal.current) {
      seenFindSignal.current = findSignal;
      setShowFind(true);
      setFindFocus('find');
    }
  }, [findSignal]);

  useEffect(() => {
    if (!findRequest || !editor) return;
    if (seenFindRequest.current === findRequest.token) return;
    seenFindRequest.current = findRequest.token;
    setFindText(findRequest.query);
    setMatchCase(findRequest.matchCase);
    setShowFind(true);
    setFindFocus('find');
    const ranges = findTextRanges(editor.state.doc, findRequest.query, { matchCase: findRequest.matchCase });
    matchesRef.current = ranges;
    setMatchCount(ranges.length);
    if (ranges.length > 0) {
      setCurrentIndex(0);
      const match = ranges[0];
      editor.commands.setTextSelection({ from: match.from, to: match.to });
      editor.commands.scrollIntoView();
    } else {
      setCurrentIndex(-1);
    }
    onFindRequestHandled?.();
  }, [findRequest, editor, onFindRequestHandled]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-testid="tab-search-dialog"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFind(true);
        setFindFocus('find');
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowFind(true);
        setFindFocus('replace');
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        onSaveShortcut?.();
      }
      if (e.key === 'Escape') {
        if (showFind) setShowFind(false);
        setMiniToolbarPos(null);
        formatPainter.cancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showFind, onSaveShortcut]);

  const selectMatch = (idx: number, ranges: TextRange[]) => {
    if (!editor || !ranges[idx]) return;
    const match = ranges[idx];
    editor.commands.setTextSelection({ from: match.from, to: match.to });
    editor.commands.scrollIntoView();
  };

  const handleFind = () => {
    if (!editor || !findText) {
      setMatchCount(0);
      setCurrentIndex(-1);
      matchesRef.current = [];
      return;
    }
    const ranges = findTextRanges(editor.state.doc, findText, { matchCase });
    matchesRef.current = ranges;
    setMatchCount(ranges.length);
    if (ranges.length > 0) {
      setCurrentIndex(0);
      selectMatch(0, ranges);
    } else {
      setCurrentIndex(-1);
    }
  };

  const handleFindNext = () => {
    if (!editor || !findText) return;
    const ranges = findTextRanges(editor.state.doc, findText, { matchCase });
    matchesRef.current = ranges;
    setMatchCount(ranges.length);
    if (ranges.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const nextIdx = findNextIndex(ranges.length, currentIndex);
    setCurrentIndex(nextIdx);
    selectMatch(nextIdx, ranges);
  };

  const handleFindPrevious = () => {
    if (!editor || !findText) return;
    const ranges = findTextRanges(editor.state.doc, findText, { matchCase });
    matchesRef.current = ranges;
    setMatchCount(ranges.length);
    if (ranges.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const prevIdx = findPreviousIndex(ranges.length, currentIndex);
    setCurrentIndex(prevIdx);
    selectMatch(prevIdx, ranges);
  };

  const handleReplaceOne = () => {
    if (!editor || !findText) return;
    const ranges = findTextRanges(editor.state.doc, findText, { matchCase });
    if (ranges.length === 0) return;
    const targetIdx = currentIndex >= 0 && currentIndex < ranges.length ? currentIndex : 0;
    replaceOne(editor, ranges[targetIdx], replaceText);
    const newRanges = findTextRanges(editor.state.doc, findText, { matchCase });
    matchesRef.current = newRanges;
    setMatchCount(newRanges.length);
    if (newRanges.length > 0) {
      const nextIdx = targetIdx % newRanges.length;
      setCurrentIndex(nextIdx);
      selectMatch(nextIdx, newRanges);
    } else {
      setCurrentIndex(-1);
    }
  };

  const handleReplaceAll = () => {
    if (!editor || !findText) return;
    replaceAll(editor, findText, replaceText, { matchCase });
    const newRanges = findTextRanges(editor.state.doc, findText, { matchCase });
    matchesRef.current = newRanges;
    setMatchCount(newRanges.length);
    setCurrentIndex(-1);
  };

  const committed = pageSetupFromDoc(content);
  const display = preview ?? committed;
  const basePage = PAGE_MM[display.size];
  const isLandscape = display.orientation === 'landscape';
  const page = isLandscape
    ? { width: basePage.height, height: basePage.width }
    : basePage;
  const pageW = mmToPx(page.width);
  const pageH = mmToPx(page.height);
  const scale = zoom / 100;
  const visualW = pageW * scale;
  const visualH = pageH * scale;
  const lang = i18n.language;
  const marginText = (mm: number) => `${formatMargin(mm, lang)} ${lang.toLowerCase().startsWith('uk') ? t('ribbon.unitCm') : t('ribbon.unitIn')}`;

  const commitSetup = (partial: Partial<PageSetup>) => {
    editor?.commands.setPageSetup(partial);
    setPreview(null);
  };

  return (
    <div
      className="folio-document-workspace"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'row',
        height: '100%',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {showOutline && (
        <aside
          className="folio-outline-pane"
          data-testid="outline-pane"
          style={{
            width: 260,
            flexShrink: 0,
            borderRight: '1px solid var(--folio-border)',
            backgroundColor: 'var(--folio-panel)',
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            overflow: 'hidden',
            zIndex: 5,
          }}
        >
          {/* Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px',
              borderBottom: '1px solid var(--folio-border-light)',
              fontWeight: 600,
              fontSize: 13,
              color: 'var(--folio-ink)',
            }}
          >
            <span>{t('navPane.title') || t('document.headings')}</span>
            {onToggleOutline && (
              <button
                type="button"
                aria-label={t('settings.close')}
                onClick={onToggleOutline}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: 2,
                  color: 'var(--folio-ink-muted)',
                  borderRadius: 4,
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Navigation Tabs: Headings | Pages | Search */}
          <div
            style={{
              display: 'flex',
              borderBottom: '1px solid var(--folio-border-light)',
              backgroundColor: 'var(--folio-ribbon-bg, #f6f8fa)',
            }}
          >
            {[
              { id: 'headings', label: t('navPane.headings'), testId: 'nav-tab-headings' },
              { id: 'pages', label: t('navPane.pages'), testId: 'nav-tab-pages' },
              { id: 'search', label: t('navPane.search'), testId: 'nav-tab-search' },
            ].map((tab) => {
              const active = navTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={tab.testId}
                  onClick={() => setNavTab(tab.id as any)}
                  style={{
                    flex: 1,
                    padding: '8px 4px',
                    fontSize: 11,
                    fontWeight: active ? 600 : 400,
                    color: active ? 'var(--folio-teal, #0f6cbd)' : 'var(--folio-ink-muted, #57606a)',
                    border: 'none',
                    borderBottom: active ? '2px solid var(--folio-teal, #0f6cbd)' : '2px solid transparent',
                    background: 'none',
                    cursor: 'pointer',
                    textAlign: 'center',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
            {navTab === 'headings' && (
              headings.length === 0 ? (
                <div
                  className="folio-outline-empty"
                  style={{
                    padding: '16px 14px',
                    color: 'var(--folio-ink-muted)',
                    fontSize: 12,
                    fontStyle: 'italic',
                  }}
                >
                  {t('document.noHeadings')}
                </div>
              ) : (
                headings.map((item, idx) => (
                  <button
                    key={`${item.pos}-${idx}`}
                    type="button"
                    className="folio-outline-item"
                    data-heading-level={item.level}
                    data-heading-pos={item.pos}
                    onClick={() => {
                      if (editor) {
                        const posInside = Math.min(item.pos + 1, editor.state.doc.content.size);
                        editor.chain().focus().setTextSelection(posInside).scrollIntoView().run();
                      }
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      padding: '6px 14px',
                      paddingLeft: (item.level - 1) * 12 + 14,
                      fontSize: item.level === 1 ? 13 : item.level === 2 ? 12.5 : 12,
                      fontWeight: item.level === 1 ? 600 : item.level === 2 ? 500 : 400,
                      color: 'var(--folio-ink)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.text || `Heading ${item.level}`}
                  </button>
                ))
              )
            )}

            {navTab === 'pages' && (
              <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {Array.from({ length: Math.max(1, totalPagesState) }, (_, i) => i + 1).map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    data-testid={`nav-page-item-${pageNum}`}
                    onClick={() => {
                      if (editor?.view) {
                        const gapEls = editor.view.dom.querySelectorAll('.folio-page-gap');
                        if (pageNum === 1) {
                          editor.view.dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        } else if (gapEls[pageNum - 2]) {
                          (gapEls[pageNum - 2] as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--folio-border, #d0d7de)',
                      backgroundColor: 'var(--folio-ribbon-bg, #f6f8fa)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontSize: 12,
                      color: 'var(--folio-ink, #24292f)',
                    }}
                  >
                    <div
                      style={{
                        width: 24,
                        height: 32,
                        backgroundColor: 'var(--folio-panel)',
                        border: '1px solid var(--folio-border, #d0d7de)',
                        borderRadius: 2,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 10,
                        fontWeight: 600,
                        color: 'var(--folio-teal, #0f6cbd)',
                      }}
                    >
                      {pageNum}
                    </div>
                    <span>{t('navPane.pageNumber', { number: pageNum })}</span>
                  </button>
                ))}
              </div>
            )}

            {navTab === 'search' && (
              <div style={{ padding: '4px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    borderRadius: 4,
                    border: '1px solid var(--folio-border, #d0d7de)',
                    backgroundColor: 'var(--folio-panel)',
                  }}
                >
                  <Search size={14} color="var(--folio-ink-muted, #57606a)" />
                  <input
                    type="text"
                    value={navSearchQuery}
                    placeholder={t('navPane.searchPlaceholder')}
                    onChange={(e) => setNavSearchQuery(e.target.value)}
                    data-testid="nav-search-input"
                    style={{
                      border: 'none',
                      outline: 'none',
                      background: 'transparent',
                      width: '100%',
                      fontSize: 12,
                      color: 'var(--folio-ink, #24292f)',
                    }}
                  />
                  {navSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setNavSearchQuery('')}
                      style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0 }}
                    >
                      <X size={12} color="var(--folio-ink-muted, #57606a)" />
                    </button>
                  )}
                </div>

                {navSearchQuery.trim() ? (
                  (() => {
                    const matches = editor?.state?.doc ? findTextRanges(editor.state.doc, navSearchQuery.trim()) : [];
                    if (matches.length === 0) {
                      return (
                        <div style={{ padding: '12px 4px', fontSize: 12, color: 'var(--folio-ink-muted)', fontStyle: 'italic' }}>
                          {t('navPane.noResults')}
                        </div>
                      );
                    }
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)', fontWeight: 600, padding: '2px 4px' }}>
                          {matches.length} {matches.length === 1 ? 'match' : 'matches'}
                        </div>
                        {matches.slice(0, 50).map((range, idx) => {
                          const doc = editor.state.doc;
                          const start = Math.max(0, range.from - 20);
                          const end = Math.min(doc.content.size, range.to + 20);
                          const snippet = doc.textBetween(start, end, ' ', ' ');
                          return (
                            <button
                              key={idx}
                              type="button"
                              data-testid={`nav-search-match-${idx}`}
                              onClick={() => {
                                editor.chain().focus().setTextSelection({ from: range.from, to: range.to }).scrollIntoView().run();
                              }}
                              style={{
                                display: 'block',
                                width: '100%',
                                textAlign: 'left',
                                border: '1px solid var(--folio-border-light, #e1e4e8)',
                                borderRadius: 4,
                                backgroundColor: 'var(--folio-panel)',
                                padding: '6px 8px',
                                cursor: 'pointer',
                                fontSize: 11.5,
                                color: 'var(--folio-ink, #24292f)',
                                lineHeight: 1.4,
                              }}
                            >
                              ...{snippet}...
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()
                ) : (
                  <div style={{ padding: '12px 4px', fontSize: 12, color: 'var(--folio-ink-muted)', fontStyle: 'italic' }}>
                    {t('navPane.searchPlaceholder')}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      <div
        className="folio-doc-viewport"
        onMouseUp={() => {
          setTimeout(() => {
            if (editor && !editor.state.selection.empty && !contextMenu) {
              try {
                const { from, to } = editor.state.selection;
                const start = editor.view.coordsAtPos(from);
                const end = editor.view.coordsAtPos(to);
                setMiniToolbarPos({
                  x: (start.left + end.right) / 2,
                  y: Math.min(start.top, end.top),
                });
              } catch {
                setMiniToolbarPos(null);
              }
            } else {
              setMiniToolbarPos(null);
            }
          }, 20);
        }}
        onScroll={() => {
          setMiniToolbarPos(null);
        }}
        onContextMenu={(e) => {
        setMiniToolbarPos(null);
        const target = e.target as HTMLElement;
        if (target.closest('.ProseMirror')) {
          e.preventDefault();
          const isTable = editor?.isActive?.('table') || Boolean(target.closest('table'));
          const misElem = target.closest('.folio-misspelling') as HTMLElement | null;
          let spelling: any = undefined;
          if (misElem && editor) {
            const word = misElem.getAttribute('data-misspelled-word') || misElem.textContent || '';
            const suggestions = getSuggestions(word, i18n.language);
            spelling = {
              word,
              suggestions,
              onSelect: (replacement: string) => {
                try {
                  const pos = editor.view.posAtDOM(misElem, 0);
                  if (pos != null) {
                    editor.chain().focus().setTextSelection({ from: pos, to: pos + word.length }).insertContent(replacement).run();
                  }
                } catch {
                  // fallback
                }
              },
              onAdd: (w: string) => {
                addUserWord(w);
              },
            };
          }
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            target: isTable ? 'docTable' : 'docText',
            spelling,
          });
        }
      }}
      style={{
        flex: 1,
        overflow: 'auto',
        backgroundColor: 'var(--folio-bg)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '36px 16px',
        position: 'relative',
        ['--folio-page-break-label' as string]: `"${t('find.pageBreak')}"`,
      }}
    >
      {/* Find & Replace Floating Panel */}
      <FindPanel
        open={showFind}
        onClose={() => setShowFind(false)}
        initialFocus={findFocus}
        supportsReplace={true}
        findText={findText}
        setFindText={setFindText}
        replaceText={replaceText}
        setReplaceText={setReplaceText}
        matchCase={matchCase}
        setMatchCase={(mc) => {
          setMatchCase(mc);
          if (editor && findText) {
            const ranges = findTextRanges(editor.state.doc, findText, { matchCase: mc });
            matchesRef.current = ranges;
            setMatchCount(ranges.length);
            if (ranges.length > 0) {
              setCurrentIndex(0);
              selectMatch(0, ranges);
            } else {
              setCurrentIndex(-1);
            }
          }
        }}
        matchCount={matchCount}
        currentIndex={currentIndex}
        onFind={handleFind}
        onFindNext={handleFindNext}
        onFindPrevious={handleFindPrevious}
        onReplaceOne={handleReplaceOne}
        onReplaceAll={handleReplaceAll}
      />

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          commandIds={getContextMenuItems(contextMenu.target)}
          context={{ kind: 'document', editor, spelling: contextMenu.spelling }}
          onClose={() => setContextMenu(null)}
        />
      )}

      {miniToolbarPos && editor && !contextMenu && (
        <MiniToolbar
          editor={editor}
          position={miniToolbarPos}
          onClose={() => setMiniToolbarPos(null)}
        />
      )}

      <style>{`@page { size: ${display.size === 'a4' ? 'A4' : 'letter'} ${isLandscape ? 'landscape' : 'portrait'}; margin: ${display.marginTop}mm ${display.marginRight}mm ${display.marginBottom}mm ${display.marginLeft}mm; }`}</style>

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '0 auto 48px' }}>
        <div style={{ paddingTop: 30 }}>
          <MarginRuler
            axis="vertical"
            length={visualH}
            pageMm={page.height}
            startMm={display.marginTop}
            endMm={display.marginBottom}
            startLabel={t('ribbon.marginTop')}
            endLabel={t('ribbon.marginBottom')}
            startText={marginText(display.marginTop)}
            endText={marginText(display.marginBottom)}
            onPreview={(partial) => setPreview(mergePageSetup(committed, partial))}
            onCommit={commitSetup}
          />
        </div>
        <div style={{ width: visualW }}>
          <MarginRuler
            axis="horizontal"
            length={visualW}
            pageMm={page.width}
            startMm={display.marginLeft}
            endMm={display.marginRight}
            startLabel={t('ribbon.marginLeft')}
            endLabel={t('ribbon.marginRight')}
            startText={marginText(display.marginLeft)}
            endText={marginText(display.marginRight)}
            firstLineIndentPx={Number(editor?.getAttributes('paragraph')?.firstLineIndent || 0)}
            tabStopsMm={Array.isArray(editor?.state?.doc?.attrs?.tabStopsMm) ? editor.state.doc.attrs.tabStopsMm : []}
            onChangeFirstLineIndent={(px) => {
              const targetType = editor?.isActive('heading') ? 'heading' : 'paragraph';
              editor?.chain().updateAttributes(targetType, { firstLineIndent: px }).run();
            }}
            onToggleTabStopMm={(mm) => {
              if (!editor) return;
              const current: number[] = Array.isArray(editor.state.doc.attrs.tabStopsMm) ? editor.state.doc.attrs.tabStopsMm : [];
              const exists = current.some((v) => Math.abs(v - mm) <= 2);
              const next = exists ? current.filter((v) => Math.abs(v - mm) > 2) : [...current, mm].sort((a, b) => a - b);
              editor.view.dispatch(editor.state.tr.setDocAttribute('tabStopsMm', next));
            }}
            onPreview={(partial) => setPreview(mergePageSetup(committed, partial))}
            onCommit={commitSetup}
          />
          <div style={{ height: 8 }} />
          <div style={{ width: visualW, overflow: 'visible' }}>
            <div
              className="folio-paper-sheet"
              style={{
                width: pageW,
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }}
            >
              <div
                className="folio-prose"
                data-markup-view={markupView}
                style={
                  {
                    ['--folio-margin-top' as string]: `${mmToPx(display.marginTop)}px`,
                    ['--folio-margin-right' as string]: `${mmToPx(display.marginRight)}px`,
                    ['--folio-margin-bottom' as string]: `${mmToPx(display.marginBottom)}px`,
                    ['--folio-margin-left' as string]: `${mmToPx(display.marginLeft)}px`,
                    ['--folio-page-height' as string]: `${pageH}px`,
                    ['--folio-column-count' as string]: `${display.columns || 1}`,
                  } as React.CSSProperties
                }
              >
                <EditorContent editor={editor} />
              </div>
              {footnotes.length > 0 && (
                <div
                  className="folio-footnotes-area"
                  style={{
                    padding: `16px ${mmToPx(display.marginRight)}px 24px ${mmToPx(display.marginLeft)}px`,
                    borderTop: '1px solid #d8d3c8',
                    marginTop: 16,
                    background: '#ffffff',
                    color: '#1f2328',
                    boxShadow: 'var(--folio-shadow-paper)',
                    boxSizing: 'border-box',
                  }}
                >
                  <div style={{ fontSize: '11px', fontWeight: 600, color: '#57606a', marginBottom: 8 }}>
                    {t('document.footnote')}
                  </div>
                  {footnotes.map((fn) => (
                    <div
                      key={fn.id}
                      className="folio-footnote-item"
                      style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: '12px' }}
                    >
                      <span style={{ fontWeight: 600, minWidth: 20, color: 'var(--folio-teal)' }}>{fn.id}.</span>
                      <input
                        type="text"
                        className="folio-footnote-input"
                        data-footnote-id={fn.id}
                        value={fn.text}
                        placeholder={t('document.footnotePlaceholder') || 'Footnote text...'}
                        onChange={(e) => {
                          const val = e.target.value;
                          (editor?.commands as any)?.updateFootnoteText?.(fn.id, val);
                          setFootnotes((prev) =>
                            prev.map((item) => (item.id === fn.id ? { ...item, text: val } : item))
                          );
                        }}
                        style={{
                          flex: 1,
                          border: 'none',
                          borderBottom: '1px solid #e0deda',
                          padding: '2px 4px',
                          fontSize: '12px',
                          background: 'transparent',
                          outline: 'none',
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .folio-prose .ProseMirror {
          position: relative;
          outline: none;
          min-height: var(--folio-page-height, 1056px);
          padding: var(--folio-margin-top, 96px) var(--folio-margin-right, 96px) var(--folio-margin-bottom, 96px) var(--folio-margin-left, 96px);
          background: #ffffff;
          box-shadow: var(--folio-shadow-paper);
          border: 1px solid var(--folio-border-light);
          box-sizing: border-box;
          color: #1f2328;
          font-family: "Noto Serif", "Noto Sans", serif;
          font-synthesis: weight style;
          font-size: 11pt;
          line-height: 1.6;
          column-count: var(--folio-column-count, 1);
          column-gap: 24px;
        }
        .folio-header-top-band {
          position: absolute;
          top: 0;
          left: 0;
          right: 0;
          padding-left: var(--folio-margin-left, 96px);
          padding-right: var(--folio-margin-right, 96px);
          box-sizing: border-box;
          pointer-events: auto;
          user-select: text;
          z-index: 2;
        }
        .folio-footer-bottom-band {
          position: absolute;
          bottom: 0;
          left: 0;
          right: 0;
          padding-left: var(--folio-margin-left, 96px);
          padding-right: var(--folio-margin-right, 96px);
          box-sizing: border-box;
          pointer-events: auto;
          user-select: text;
          z-index: 2;
        }
        .folio-page-gap {
          margin-left: calc(-1 * var(--folio-margin-left, 96px));
          margin-right: calc(-1 * var(--folio-margin-right, 96px));
          user-select: none;
        }
        .folio-page-gap-end,
        .folio-page-gap-start {
          background: #ffffff;
          padding-left: var(--folio-margin-left, 96px);
          padding-right: var(--folio-margin-right, 96px);
          box-sizing: border-box;
          pointer-events: auto;
          user-select: text;
        }
        .folio-page-gap-desk {
          height: 28px;
          background: var(--folio-bg);
          pointer-events: none;
        }
        .folio-band-container {
          pointer-events: auto !important;
          user-select: text !important;
        }
        .folio-prose .ProseMirror p {
          margin-bottom: 0.8em;
        }
        .folio-prose .ProseMirror [data-style-name="Title"] {
          font-family: "Noto Serif", "Noto Sans", serif;
          font-size: 26pt !important;
          font-weight: 700 !important;
          line-height: 1.2;
          margin-top: 0.8em;
          margin-bottom: 0.4em;
        }
        .folio-prose .ProseMirror blockquote {
          border-left: 3px solid #c4c4c4;
          padding-left: 16px;
          margin-left: 0;
          margin-right: 0;
          color: #5c6370;
          font-style: italic;
        }
        .folio-prose .ProseMirror h1 {
          font-family: "Noto Serif", "Noto Sans", serif;
          font-size: 24pt;
          font-weight: 700;
          color: #1f2328;
          margin-top: 1em;
          margin-bottom: 0.4em;
        }
        .folio-prose .ProseMirror h2 {
          font-family: "Noto Serif", "Noto Sans", serif;
          font-size: 18pt;
          font-weight: 600;
          color: #1f2328;
          margin-top: 0.9em;
          margin-bottom: 0.3em;
        }
        .folio-prose .ProseMirror h3 {
          font-family: "Noto Serif", "Noto Sans", serif;
          font-size: 14pt;
          font-weight: 600;
          color: #1f2328;
          margin-top: 0.8em;
          margin-bottom: 0.3em;
        }
        .folio-prose .ProseMirror ul,
        .folio-prose .ProseMirror ol {
          padding-left: 28px;
          margin-bottom: 0.8em;
        }
        .folio-prose .ProseMirror li {
          margin-bottom: 0.2em;
        }
        .folio-prose .ProseMirror table {
          border-collapse: collapse;
          width: 100%;
          margin: 1.2em 0;
          table-layout: fixed;
        }
        .folio-prose .ProseMirror th,
        .folio-prose .ProseMirror td {
          border: 1px solid #d0d0d0;
          padding: 8px 12px;
          vertical-align: top;
          position: relative;
        }
        .folio-prose .ProseMirror th {
          background-color: #f5f5f5;
          font-weight: 600;
        }
        .folio-prose .ProseMirror hr {
          border: none;
          border-top: 1px solid #d0d0d0;
          margin: 1.5em 0;
        }
        .folio-prose .ProseMirror blockquote {
          border-left: 3px solid #c4c4c4;
          padding-left: 14px;
          color: #5c6370;
          margin: 1em 0;
        }
        .folio-prose .ProseMirror img {
          max-width: 100%;
          height: auto;
          border-radius: 2px;
          margin: 8px 0;
        }
        .folio-link {
          color: #0b5cab;
          text-decoration: underline;
          cursor: pointer;
        }
        .folio-page-break {
          break-after: page;
          page-break-after: always;
          height: 1px;
          border-top: 1px dashed #b0b0b0;
          margin: 24px 0;
          position: relative;
        }
        .folio-page-break::after {
          content: var(--folio-page-break-label, 'Page Break');
          position: absolute;
          top: -9px;
          right: 12px;
          font-size: 10px;
          font-weight: 600;
          color: #6b7280;
          background: #ffffff;
          padding: 0 4px;
        }
        @media print {
          .folio-page-break {
            border-top: none;
            margin: 0;
            height: 0;
          }
          .folio-page-break::after {
            display: none;
          }
        }
        .folio-misspelling {
          text-decoration: underline wavy #ef4444;
          text-decoration-skip-ink: none;
        }
        .folio-prose .ProseMirror p.is-editor-empty:first-child::before {
          color: var(--folio-ink-faint);
          content: attr(data-placeholder);
          float: left;
          height: 0;
          pointer-events: none;
        }
        .folio-track-ins {
          text-decoration: underline;
          text-decoration-color: #15803d;
          background: rgba(22, 163, 74, 0.12);
          color: #166534;
        }
        .folio-track-del {
          text-decoration: line-through;
          background: rgba(220, 38, 38, 0.12);
          color: #b91c1c;
        }
        .folio-prose[data-markup-view="simple"] .folio-track-del,
        .folio-prose[data-markup-view="none"] .folio-track-del {
          display: none;
        }
        .folio-prose[data-markup-view="none"] .folio-track-ins {
          text-decoration: none;
          background: transparent;
          color: inherit;
        }
        .folio-comment-anchor {
          background: rgba(250, 204, 21, 0.28);
          border-bottom: 2px solid #eab308;
        }
        .folio-section-break {
          border-top: 2px dashed #0f6cbd;
          margin: 20px 0;
          position: relative;
          height: 1px;
        }
        .folio-section-break::after {
          content: 'Section Break';
          position: absolute;
          top: -9px;
          left: 12px;
          font-size: 10px;
          font-weight: 600;
          color: #0f6cbd;
          background: #ffffff;
          padding: 0 6px;
        }
        .folio-equation-inline {
          display: inline-block;
          padding: 1px 6px;
          margin: 0 2px;
          border-radius: 3px;
          background: #f8fafc;
          border: 1px solid #cbd5e1;
          font-family: "Cambria Math", "Noto Serif", serif;
          font-style: italic;
        }
      `}</style>
      </div>
      {comments.length > 0 && markupView !== 'none' && (
        <aside
          data-testid="folio-comments-pane"
          className="no-print"
          style={{
            width: 260,
            borderLeft: '1px solid var(--folio-border)',
            background: 'var(--folio-panel)',
            padding: 12,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--folio-ink)', borderBottom: '1px solid var(--folio-border-light)', paddingBottom: 6 }}>
            {t('document.commentsTitle')} ({comments.length})
          </div>
          {comments.map((c) => (
            <div
              key={c.id}
              data-testid={`comment-card-${c.id}`}
              style={{
                padding: 10,
                borderRadius: 6,
                border: '1px solid var(--folio-border)',
                background: c.resolved ? 'var(--folio-bg)' : 'var(--folio-panel)',
                opacity: c.resolved ? 0.7 : 1,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                <strong style={{ color: 'var(--folio-ink)' }}>{c.author}</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => (editor?.commands as any)?.resolveDocumentComment?.(c.id, !c.resolved)}
                    style={{ background: 'none', border: 'none', color: 'var(--folio-teal)', cursor: 'pointer', fontSize: 11 }}
                  >
                    {c.resolved ? t('document.reopen') : t('document.resolve')}
                  </button>
                  <button
                    type="button"
                    onClick={() => (editor?.commands as any)?.deleteDocumentComment?.(c.id)}
                    style={{ background: 'none', border: 'none', color: 'var(--folio-ink-muted)', cursor: 'pointer', fontSize: 11 }}
                  >
                    ×
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--folio-ink)', whiteSpace: 'pre-wrap' }}>{c.text}</div>
              {(c.replies || []).map((r) => (
                <div key={r.id} style={{ paddingLeft: 8, borderLeft: '2px solid var(--folio-border)', fontSize: 11 }}>
                  <strong>{r.author}:</strong> {r.text}
                </div>
              ))}
              <div style={{ display: 'flex', gap: 4 }}>
                <input
                  type="text"
                  value={replyDrafts[c.id] || ''}
                  placeholder={t('document.replyPlaceholder')}
                  onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                  style={{
                    flex: 1,
                    fontSize: 11,
                    padding: '3px 6px',
                    borderRadius: 4,
                    border: '1px solid var(--folio-border)',
                    background: 'var(--folio-bg)',
                    color: 'var(--folio-ink)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const msg = replyDrafts[c.id] || '';
                    if (!msg.trim()) return;
                    (editor?.commands as any)?.replyDocumentComment?.(c.id, msg);
                    setReplyDrafts((prev) => ({ ...prev, [c.id]: '' }));
                  }}
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 4,
                    border: 'none',
                    background: 'var(--folio-accent)',
                    color: 'var(--folio-accent-contrast)',
                    cursor: 'pointer',
                  }}
                >
                  {t('document.reply')}
                </button>
              </div>
            </div>
          ))}
        </aside>
      )}
    </div>
  );
};

