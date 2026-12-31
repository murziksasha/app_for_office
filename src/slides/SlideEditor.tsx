import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  PresentationModel,
  Slide,
  SlideAnimationEffect,
  SlideAnimationItem,
  SlideElement,
  SlideMaster,
  SlideShapeKind,
  SlideTransitionKind,
} from '../types';
import { createSlideLayout, type SlideLayoutType } from './pptxAdapter';
import { parseRichTableHtmlForSlide } from './model';
import {
  Box,
  ResizeDir,
  minPercents,
  moveBox,
  resizeBox,
  alignBoxes,
  distributeBoxes,
  reorder,
  snapBox,
  type Alignment,
  type DistributionAxis,
  type ZOrderAction,
} from './geometry';
import { VIDEO_MSG, bytesToBase64, probeVideoPlayable, sniffMp4 } from './videoFile';
import { Plus, Trash2, Copy, ChevronUp, ChevronDown, Play, Pause } from 'lucide-react';
import { t } from '../i18n/instance';
import { FindPanel } from '../shell/FindPanel';
import { ContextMenu, getContextMenuItems } from '../shell/ContextMenu';
import { findInPresentation, findNextIndex, findPreviousIndex, type SlideMatch } from './findSlides';
import type { EditorFindRequest } from '../shell/tabSearch';
import { applyPalette } from './palettes';
import { cssFamily } from '../fonts/names';
import {
  centeredSlideImageBox,
  clipboardRasterFile,
  clipboardRasterFromFile,
} from '../media/clipboardRaster';

export interface SlideEditorHandle {
  addSlide: (layout?: SlideLayoutType) => void;
  duplicateSlide: () => void;
  deleteSlide: () => void;
  moveSlide: (direction: 'up' | 'down') => void;
  addText: () => void;
  addImage: () => void;
  addVideo: () => void;
  addShape: (shape?: SlideShapeKind) => void;
  addTable: (rows?: number, cols?: number) => void;
  addTableRow: () => void;
  addTableColumn: () => void;
  deleteTableRow: () => void;
  deleteTableColumn: () => void;
  setSlideSize: (size: '16:9' | '16:10' | '4:3') => void;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  duplicateSelected?: () => void;
  patchSelected: (updates: Partial<SlideElement>) => void;
  groupSelected?: () => void;
  ungroupSelected?: () => void;
  setSlideTransition?: (type: SlideTransitionKind, durationMs?: number) => void;
  applyTransitionToAll?: (type: SlideTransitionKind, durationMs?: number) => void;
  addElementAnimation?: (effect: SlideAnimationEffect, trigger?: 'onClick' | 'withPrevious') => void;
  clearElementAnimations?: () => void;
  toggleMasterView?: () => void;
  updateMaster?: (updates: Partial<SlideMaster>) => void;
  alignSelected?: (alignment: Alignment) => void;
  distributeSelected?: (axis: DistributionAxis) => void;
  reorderSelected?: (action: ZOrderAction) => void;
  bringForward?: () => void;
  sendBackward?: () => void;
  bringToFront?: () => void;
  sendToBack?: () => void;
  toggleSnapToGrid?: () => void;
  setSnapToGrid?: (snap: boolean) => void;
  setViewMode?: (mode: 'normal' | 'sorter') => void;
  toggleViewMode?: () => void;
  applyPalette?: (paletteName: 'paper' | 'ink' | 'teal') => void;
  /** Current presentation model (used by the AI assistant and plugins). */
  getPresentation?: () => PresentationModel;
  /** Replaces the presentation as one undo step (used by the AI assistant and plugins). */
  replacePresentation?: (next: PresentationModel) => void;
}

export interface SlideCommandState {
  canUndo: boolean;
  canRedo?: boolean;
  slideCount: number;
  slideIndex: number;
  element: Pick<
    SlideElement,
    | 'id'
    | 'type'
    | 'shape'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'align'
    | 'fill'
    | 'borderColor'
    | 'borderWidth'
    | 'rows'
    | 'rotation'
    | 'opacity'
    | 'shadow'
    | 'groupId'
  > | null;
  selectedCount?: number;
  canAlign?: boolean;
  canDistribute?: boolean;
  canReorder?: boolean;
  canGroup?: boolean;
  canUngroup?: boolean;
  snapToGrid?: boolean;
  viewMode?: 'normal' | 'sorter';
  editingMaster?: boolean;
  activeMaster?: SlideMaster;
  slideTransition?: Slide['transition'];
  slideAnimations?: SlideAnimationItem[];
  slideSize?: '16:9' | '16:10' | '4:3';
}

export const emptySlideCommandState: SlideCommandState = {
  canUndo: false,
  canRedo: false,
  slideCount: 0,
  slideIndex: 0,
  element: null,
  slideSize: '16:9',
};

interface SlideEditorProps {
  presentation: PresentationModel;
  onChange: (presentation: PresentationModel) => void;
  onSaveShortcut?: () => void;
  onActiveSlideChange?: (index: number) => void;
  onSelectionChange?: (state: SlideCommandState) => void;
  findSignal?: number;
  findRequest?: EditorFindRequest | null;
  onFindRequestHandled?: () => void;
}

interface HistorySnapshot {
  presentation: PresentationModel;
  slideIndex: number;
  selectedId: string | null;
}

interface Gesture {
  id: string;
  elementType: SlideElement['type'];
  mode: 'move' | 'resize' | 'rotate';
  dir?: ResizeDir;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  orig: Box;
  origRotation: number;
  origBoxes: Record<string, Box>;
  dragged: boolean;
  wasSelected: boolean;
  canvasW: number;
  canvasH: number;
  beforePresentation: PresentationModel;
}

const RESIZE_DIRS: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

function resizeCursor(dir: ResizeDir): string {
  if (dir === 'n' || dir === 's') return 'ns-resize';
  if (dir === 'e' || dir === 'w') return 'ew-resize';
  if (dir === 'nw' || dir === 'se') return 'nwse-resize';
  return 'nesw-resize';
}

function resizeHandleStyle(dir: ResizeDir): React.CSSProperties {
  const edge = 8;
  const corner = 10;
  const base: React.CSSProperties = {
    position: 'absolute',
    zIndex: dir.length === 2 ? 4 : 3,
    touchAction: 'none',
    cursor: resizeCursor(dir),
  };
  if (dir.length === 2) {
    return {
      ...base,
      width: corner,
      height: corner,
      background: 'var(--folio-teal)',
      border: '1px solid #fff',
      top: dir.includes('n') ? -1 : undefined,
      bottom: dir.includes('s') ? -1 : undefined,
      left: dir.includes('w') ? -1 : undefined,
      right: dir.includes('e') ? -1 : undefined,
    };
  }
  if (dir === 'n' || dir === 's') {
    return {
      ...base,
      left: corner,
      right: corner,
      height: edge,
      top: dir === 'n' ? 0 : undefined,
      bottom: dir === 's' ? 0 : undefined,
    };
  }
  return {
    ...base,
    top: corner,
    bottom: corner,
    width: edge,
    left: dir === 'w' ? 0 : undefined,
    right: dir === 'e' ? 0 : undefined,
  };
}

function boxOf(elem: SlideElement): Box {
  return { x: elem.x, y: elem.y, width: elem.width, height: elem.height };
}

export const SlideEditor = React.forwardRef<SlideEditorHandle, SlideEditorProps>(function SlideEditor(
  { presentation, onChange, onSaveShortcut, onActiveSlideChange, onSelectionChange, findSignal = 0, findRequest = null, onFindRequestHandled },
  ref,
) {
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [selectedElementIds, setSelectedElementIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);
  const [historyTick, setHistoryTick] = useState(0);
  const [editingMaster, setEditingMaster] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [viewMode, setViewMode] = useState<'normal' | 'sorter'>('normal');
  const [activeGuides, setActiveGuides] = useState<{ vertical: boolean; horizontal: boolean }>({
    vertical: false,
    horizontal: false,
  });

  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const matchesRef = useRef<SlideMatch[]>([]);
  const seenFindSignal = useRef(findSignal);
  const seenFindRequest = useRef(0);
  const onFindRequestHandledRef = useRef(onFindRequestHandled);
  onFindRequestHandledRef.current = onFindRequestHandled;

  useEffect(() => {
    if (findSignal !== seenFindSignal.current) {
      seenFindSignal.current = findSignal;
      setShowFind(true);
    }
  }, [findSignal]);

  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const presentationRef = useRef(presentation);
  const gesturingRef = useRef(false);
  const gestureRef = useRef<Gesture | null>(null);
  const onChangeRef = useRef(onChange);
  const indexRef = useRef(activeSlideIndex);
  const playheadsRef = useRef<Record<string, number>>({});
  const urlCacheRef = useRef<Map<string, string>>(new Map());
  const pendingEditRef = useRef<string | null>(null);
  const stopGestureRef = useRef<(() => void) | null>(null);

  onChangeRef.current = onChange;
  indexRef.current = activeSlideIndex;

  useEffect(() => {
    if (!gesturingRef.current) presentationRef.current = presentation;
  }, [presentation]);

  useEffect(() => {
    onActiveSlideChange?.(activeSlideIndex);
  }, [activeSlideIndex, onActiveSlideChange]);

  useEffect(() => {
    const cache = urlCacheRef.current;
    return () => {
      stopGestureRef.current?.();
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, []);

  const slides = presentation.slides || [];
  const currentSlide = slides[activeSlideIndex] || slides[0];
  const slideSize = presentation.slideSize || '16:9';
  const canvasWidth = 960;
  const canvasHeight = slideSize === '4:3' ? 720 : slideSize === '16:10' ? 600 : 540;

  const pushUndoSnapshot = (snapshot?: HistorySnapshot) => {
    const entry = snapshot || {
      presentation: JSON.parse(JSON.stringify(presentationRef.current)) as PresentationModel,
      slideIndex: indexRef.current,
      selectedId: selectedElementId,
    };
    const nextStack = [...undoStackRef.current.slice(-39), entry];
    undoStackRef.current = nextStack;
    redoStackRef.current = [];
    setHistoryTick((t) => t + 1);
  };

  const commitModel = (updated: PresentationModel, recordUndo = true) => {
    if (recordUndo && !gesturingRef.current) {
      pushUndoSnapshot();
    }
    presentationRef.current = updated;
    onChangeRef.current(updated);
  };

  const commit = (nextSlides: Slide[], recordUndo = true) => {
    commitModel({ ...presentationRef.current, slides: nextSlides }, recordUndo);
  };

  const mapActive = (recipe: (elements: SlideElement[]) => SlideElement[], recordUndo = true) => {
    const idx = indexRef.current;
    const next = (presentationRef.current.slides || []).map((slide, i) =>
      i === idx ? { ...slide, elements: recipe(slide.elements) } : slide
    );
    commit(next, recordUndo);
  };

  const clearUndo = () => {
    // Kept as no-op alias for legacy calls since commit() now automatically records multi-step undo
  };

  const applyUndo = () => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current = [
      ...redoStackRef.current,
      {
        presentation: JSON.parse(JSON.stringify(presentationRef.current)) as PresentationModel,
        slideIndex: indexRef.current,
        selectedId: selectedElementId,
      },
    ];
    setHistoryTick((t) => t + 1);
    presentationRef.current = prev.presentation;
    onChangeRef.current(prev.presentation);
    setActiveSlideIndex(Math.min(prev.slideIndex, Math.max(0, prev.presentation.slides.length - 1)));
    setSelectedElementId(prev.selectedId);
    setSelectedElementIds(prev.selectedId ? [prev.selectedId] : []);
    setEditingId(null);
  };

  const applyRedo = () => {
    const nextEntry = redoStackRef.current.pop();
    if (!nextEntry) return;
    undoStackRef.current = [
      ...undoStackRef.current,
      {
        presentation: JSON.parse(JSON.stringify(presentationRef.current)) as PresentationModel,
        slideIndex: indexRef.current,
        selectedId: selectedElementId,
      },
    ];
    setHistoryTick((t) => t + 1);
    presentationRef.current = nextEntry.presentation;
    onChangeRef.current(nextEntry.presentation);
    setActiveSlideIndex(Math.min(nextEntry.slideIndex, Math.max(0, nextEntry.presentation.slides.length - 1)));
    setSelectedElementId(nextEntry.selectedId);
    setSelectedElementIds(nextEntry.selectedId ? [nextEntry.selectedId] : []);
    setEditingId(null);
  };

  const updateElementBox = (id: string, box: Box) => {
    mapActive((elements) => elements.map((el) => (el.id === id ? { ...el, ...box } : el)), false);
  };

  const patchElement = (elemId: string, updates: Partial<SlideElement>, _dropsUndo = false) => {
    mapActive((elements) => elements.map((el) => (el.id === elemId ? { ...el, ...updates } : el)));
  };

  const playbackSrc = (id: string, src: string): string => {
    const cached = urlCacheRef.current.get(id);
    if (cached) return cached;
    if (!src.startsWith('data:')) return src;
    try {
      const comma = src.indexOf(',');
      const header = src.slice(0, comma);
      const mime = header.slice(5).split(';')[0] || 'video/mp4';
      const binary = atob(src.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      urlCacheRef.current.set(id, url);
      return url;
    } catch {
      return src;
    }
  };

  const focusShell = () => shellRef.current?.focus({ preventScroll: true });

  const handleAddSlide = (layout: SlideLayoutType = 'titleContent') => {
    clearUndo();
    const count = (presentationRef.current.slides || []).length;
    const next = [...(presentationRef.current.slides || []), createSlideLayout(layout, count + 1)];
    commit(next);
    setActiveSlideIndex(next.length - 1);
    setSelectedElementId(null);
    setSelectedElementIds([]);
    setEditingId(null);
  };

  const handleDeleteSlide = (index: number) => {
    const existing = presentationRef.current.slides || [];
    if (existing.length <= 1) return;
    clearUndo();
    commit(existing.filter((_, idx) => idx !== index));
    setActiveSlideIndex(Math.max(0, index - 1));
    setSelectedElementId(null);
    setEditingId(null);
  };

  const handleDuplicateSlide = (index: number) => {
    const existing = presentationRef.current.slides || [];
    const source = existing[index];
    if (!source) return;
    const dup: Slide = {
      ...source,
      id: `slide_${Date.now()}`,
      title: `${source.title || 'Slide'} (Copy)`,
      notes: source.notes,
      elements: source.elements.map((e) => ({
        ...e,
        id: `elem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ...(e.rows ? { rows: e.rows.map((r) => [...r]) } : {}),
      })),
    };
    const next = [...existing.slice(0, index + 1), dup, ...existing.slice(index + 1)];
    commit(next);
    setActiveSlideIndex(index + 1);
    setSelectedElementId(null);
    setEditingId(null);
  };

  const handleMoveSlide = (index: number, direction: 'up' | 'down') => {
    const existing = presentationRef.current.slides || [];
    const target = direction === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= existing.length) return;
    clearUndo();
    const copy = [...existing];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    commit(copy);
    setActiveSlideIndex(target);
  };

  const handleAddTextBox = () => {
    clearUndo();
    const newEl: SlideElement = {
      id: `txt_${Date.now()}`,
      type: 'text',
      x: 20,
      y: 25,
      width: 60,
      height: 20,
      text: 'Click to edit text',
      fontSize: 22,
      fontFamily: 'Noto Sans',
      color: '#1e2022',
      align: 'left',
    };
    mapActive((elements) => [...elements, newEl]);
    setSelectedElementId(newEl.id);
    setEditingId(null);
  };

  const placeImage = (src: string, box: { x: number; y: number; width: number; height: number }) => {
    clearUndo();
    const newEl: SlideElement = {
      id: `pic_${Date.now()}`,
      type: 'image',
      ...box,
      src,
    };
    mapActive((elements) => [...elements, newEl]);
    setSelectedElementId(newEl.id);
    setEditingId(null);
  };

  const handleAddImage = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      const slide = (presentationRef.current.slides || [])[indexRef.current];
      if (!file || !slide) return;
      void clipboardRasterFromFile(file).then((image) => {
        if (!image) {
          setNotice(t('ribbon.pastePictureRejected'));
          return;
        }
        placeImage(image.src, { x: 25, y: 20, width: 50, height: 50 });
      });
    };
    input.click();
  };

  const handlePasteImage = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('textarea, input, select')) return;

    const html = event.clipboardData?.getData('text/html') || '';
    const parsedTable = html ? parseRichTableHtmlForSlide(html) : null;
    if (parsedTable) {
      event.preventDefault();
      const newEl: SlideElement = {
        id: `tbl_${Date.now()}`,
        type: 'table',
        x: 15,
        y: 22,
        width: 70,
        height: Math.min(60, Math.max(22, parsedTable.rows.length * 8)),
        rows: parsedTable.rows,
        tableCells: parsedTable.tableCells,
        fontFamily: 'Noto Sans',
        color: '#1e2022',
      };
      mapActive((elements) => [...elements, newEl]);
      setSelectedElementId(newEl.id);
      setSelectedElementIds([newEl.id]);
      setEditingId(null);
      return;
    }

    const pick = clipboardRasterFile(event.clipboardData);
    if (!pick.ok) {
      if (pick.reason === 'rejected') {
        event.preventDefault();
        setNotice(t('ribbon.pastePictureRejected'));
      }
      return;
    }
    event.preventDefault();
    const slideAspect = slideSize === '4:3' ? 4 / 3 : slideSize === '16:10' ? 16 / 10 : 16 / 9;
    void clipboardRasterFromFile(pick.file).then((image) => {
      if (!image) {
        setNotice(t('ribbon.pastePictureRejected'));
        return;
      }
      placeImage(image.src, centeredSlideImageBox(image.width, image.height, slideAspect));
    });
  };

  const handleAddVideo = () => {
    const slide = (presentationRef.current.slides || [])[indexRef.current];
    if (!slide) return;
    if (slide.elements.some((el) => el.type === 'video')) {
      setNotice(VIDEO_MSG.second);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,.mp4';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      const live = (presentationRef.current.slides || [])[indexRef.current];
      if (!file || !live) return;
      if (live.elements.some((el) => el.type === 'video')) {
        setNotice(VIDEO_MSG.second);
        return;
      }
      if (!file.name.toLowerCase().endsWith('.mp4')) {
        setNotice(VIDEO_MSG.notMp4);
        return;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sniff = sniffMp4(bytes, file.name);
        if (!sniff.isMp4) {
          setNotice(VIDEO_MSG.notMp4);
          return;
        }
        const playable = await probeVideoPlayable(file);
        if (!playable) {
          setNotice(VIDEO_MSG.cannotPlay);
          return;
        }
        setNotice(sniff.h264 ? null : VIDEO_MSG.otherPrograms);
        const newEl: SlideElement = {
          id: `vid_${Date.now()}`,
          type: 'video',
          x: 20,
          y: 18,
          width: 60,
          height: 48,
          src: `data:video/mp4;base64,${bytesToBase64(bytes)}`,
        };
        const objectUrl = URL.createObjectURL(file);
        urlCacheRef.current.set(newEl.id, objectUrl);
        clearUndo();
        mapActive((elements) => [...elements, newEl]);
        setSelectedElementId(newEl.id);
        setEditingId(null);
      } catch {
        setNotice(VIDEO_MSG.cannotPlay);
      }
    };
    input.click();
  };

  const handleAddShape = (shape: SlideShapeKind = 'rect') => {
    clearUndo();
    const isLine = shape === 'line';
    const newEl: SlideElement = {
      id: `shape_${Date.now()}`,
      type: 'rect',
      shape,
      x: 30,
      y: 30,
      width: isLine ? 30 : 28,
      height: isLine ? 2 : 18,
      fill: isLine ? 'transparent' : '#d6f3ef',
      borderColor: '#0f766e',
      borderWidth: 2,
    };
    mapActive((elements) => [...elements, newEl]);
    setSelectedElementId(newEl.id);
    setSelectedElementIds([newEl.id]);
    setEditingId(null);
  };

  const handleAddTable = (rows = 3, cols = 3) => {
    clearUndo();
    const safeRows = Math.max(1, Math.min(8, rows));
    const safeCols = Math.max(1, Math.min(10, cols));
    const newEl: SlideElement = {
      id: `tbl_${Date.now()}`,
      type: 'table',
      x: 20,
      y: 25,
      width: 60,
      height: Math.min(70, Math.max(20, safeRows * 9)),
      rows: Array.from({ length: safeRows }, () => Array(safeCols).fill('')),
    };
    mapActive((elements) => [...elements, newEl]);
    setSelectedElementId(newEl.id);
    setEditingId(null);
  };

  const handleAddTableRow = () => {
    if (!selectedElementId) return;
    clearUndo();
    mapActive((elements) =>
      elements.map((el) => {
        if (el.id !== selectedElementId || el.type !== 'table' || !el.rows) return el;
        const cols = el.rows[0]?.length || 3;
        const newRow = Array(cols).fill('');
        return { ...el, rows: [...el.rows, newRow] };
      })
    );
  };

  const handleAddTableColumn = () => {
    if (!selectedElementId) return;
    clearUndo();
    mapActive((elements) =>
      elements.map((el) => {
        if (el.id !== selectedElementId || el.type !== 'table' || !el.rows) return el;
        return { ...el, rows: el.rows.map((row) => [...row, '']) };
      })
    );
  };

  const handleDeleteTableRow = () => {
    if (!selectedElementId) return;
    clearUndo();
    mapActive((elements) =>
      elements.map((el) => {
        if (el.id !== selectedElementId || el.type !== 'table' || !el.rows || el.rows.length <= 1) return el;
        return { ...el, rows: el.rows.slice(0, -1) };
      })
    );
  };

  const handleDeleteTableColumn = () => {
    if (!selectedElementId) return;
    clearUndo();
    mapActive((elements) =>
      elements.map((el) => {
        if (el.id !== selectedElementId || el.type !== 'table' || !el.rows || (el.rows[0]?.length || 0) <= 1) return el;
        return { ...el, rows: el.rows.map((row) => row.slice(0, -1)) };
      })
    );
  };

  const handleSetSlideSize = (size: '16:9' | '16:10' | '4:3') => {
    commitModel({ ...presentationRef.current, slideSize: size });
  };

  const handleApplyPalette = (paletteName: 'paper' | 'ink' | 'teal') => {
    const updated = applyPalette(presentationRef.current, paletteName);
    commitModel(updated);
  };

  const handleGroupSelected = () => {
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    if (ids.length < 2) return;
    const gid = `grp_${Date.now()}`;
    const setIds = new Set(ids);
    mapActive((elements) => elements.map((el) => (setIds.has(el.id) ? { ...el, groupId: gid } : el)));
  };

  const handleUngroupSelected = () => {
    const slide = (presentationRef.current.slides || [])[indexRef.current];
    if (!slide) return;
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    const targetGroups = new Set(
      slide.elements.filter((el) => ids.includes(el.id) && el.groupId).map((el) => el.groupId!)
    );
    if (targetGroups.size === 0) return;
    mapActive((elements) =>
      elements.map((el) => {
        if (el.groupId && targetGroups.has(el.groupId)) {
          const copy = { ...el };
          delete copy.groupId;
          return copy;
        }
        return el;
      })
    );
  };

  const handleSetSlideTransition = (type: SlideTransitionKind, durationMs = 450) => {
    const idx = indexRef.current;
    const next = (presentationRef.current.slides || []).map((slide, i) =>
      i === idx ? { ...slide, transition: type === 'none' ? undefined : { type, durationMs } } : slide
    );
    commit(next);
  };

  const handleApplyTransitionToAll = (type: SlideTransitionKind, durationMs = 450) => {
    const next = (presentationRef.current.slides || []).map((slide) => ({
      ...slide,
      transition: type === 'none' ? undefined : { type, durationMs },
    }));
    commit(next);
  };

  const handleAddElementAnimation = (effect: SlideAnimationEffect, trigger: 'onClick' | 'withPrevious' = 'onClick') => {
    const id = selectedElementId;
    if (!id) return;
    const idx = indexRef.current;
    const next = (presentationRef.current.slides || []).map((slide, i) => {
      if (i !== idx) return slide;
      const existing = slide.animations || [];
      const filtered = existing.filter((a) => a.elementId !== id);
      const item: SlideAnimationItem = {
        id: `anim_${Date.now()}`,
        elementId: id,
        effect,
        order: filtered.length + 1,
        trigger,
      };
      return { ...slide, animations: [...filtered, item] };
    });
    commit(next);
  };

  const handleClearElementAnimations = () => {
    const idx = indexRef.current;
    const targetId = selectedElementId;
    const next = (presentationRef.current.slides || []).map((slide, i) => {
      if (i !== idx) return slide;
      const remaining = targetId
        ? (slide.animations || []).filter((a) => a.elementId !== targetId)
        : [];
      return { ...slide, animations: remaining };
    });
    commit(next);
  };

  const handleUpdateMaster = (updates: Partial<SlideMaster>) => {
    const existing = presentationRef.current.masters || [
      { id: 'master_default', name: 'Default Master', background: '#ffffff', showSlideNumber: true, footerText: '' },
    ];
    const first = { ...existing[0], ...updates };
    commitModel({ ...presentationRef.current, masters: [first, ...existing.slice(1)] });
  };

  const handleDeleteSelectedElement = () => {
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    if (ids.length === 0) return;
    clearUndo();
    const idSet = new Set(ids);
    mapActive((elements) => elements.filter((el) => !idSet.has(el.id)));
    for (const id of ids) {
      const cached = urlCacheRef.current.get(id);
      if (cached) {
        URL.revokeObjectURL(cached);
        urlCacheRef.current.delete(id);
      }
      delete playheadsRef.current[id];
    }
    setSelectedElementId(null);
    setSelectedElementIds([]);
    setEditingId(null);
  };

  const handleDuplicateSelectedElement = () => {
    const slide = presentation.slides[activeSlideIndex];
    if (!slide) return;
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    if (ids.length === 0) return;
    const toDuplicate = slide.elements.filter((el) => ids.includes(el.id));
    if (toDuplicate.length === 0) return;
    const newElements: SlideElement[] = [];
    const newIds: string[] = [];
    toDuplicate.forEach((elem) => {
      const newId = `el_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      newIds.push(newId);
      newElements.push({
        ...JSON.parse(JSON.stringify(elem)),
        id: newId,
        x: Math.min(elem.x + 2, 90),
        y: Math.min(elem.y + 2, 90),
      });
    });
    mapActive((elements) => [...elements, ...newElements]);
    setSelectedElementIds(newIds);
    setSelectedElementId(newIds[0]);
  };

  const handleAlign = (alignment: Alignment) => {
    const slide = (presentationRef.current.slides || [])[indexRef.current];
    if (!slide) return;
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    if (ids.length === 0) return;

    clearUndo();
    if (ids.length === 1) {
      const id = ids[0];
      mapActive((elements) =>
        elements.map((el) => {
          if (el.id !== id) return el;
          let x = el.x;
          let y = el.y;
          switch (alignment) {
            case 'left': x = 0; break;
            case 'center': x = (100 - el.width) / 2; break;
            case 'right': x = 100 - el.width; break;
            case 'top': y = 0; break;
            case 'middle': y = (100 - el.height) / 2; break;
            case 'bottom': y = 100 - el.height; break;
          }
          return { ...el, x, y };
        })
      );
    } else {
      const targetElements = slide.elements.filter((el) => ids.includes(el.id));
      const boxes = targetElements.map(boxOf);
      const aligned = alignBoxes(boxes, alignment);
      const boxMap = new Map<string, Box>();
      targetElements.forEach((el, i) => boxMap.set(el.id, aligned[i]));

      mapActive((elements) =>
        elements.map((el) => {
          const newBox = boxMap.get(el.id);
          if (!newBox) return el;
          return { ...el, x: newBox.x, y: newBox.y };
        })
      );
    }
  };

  const handleDistribute = (axis: DistributionAxis) => {
    const slide = (presentationRef.current.slides || [])[indexRef.current];
    if (!slide) return;
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    if (ids.length < 3) return;

    clearUndo();
    const targetElements = slide.elements.filter((el) => ids.includes(el.id));
    const boxes = targetElements.map(boxOf);
    const distributed = distributeBoxes(boxes, axis);
    const boxMap = new Map<string, Box>();
    targetElements.forEach((el, i) => boxMap.set(el.id, distributed[i]));

    mapActive((elements) =>
      elements.map((el) => {
        const newBox = boxMap.get(el.id);
        if (!newBox) return el;
        return { ...el, x: newBox.x, y: newBox.y };
      })
    );
  };

  const handleReorder = (action: ZOrderAction) => {
    const id = selectedElementId || selectedElementIds[0];
    if (!id) return;
    clearUndo();
    mapActive((elements) => reorder(elements, id, action));
  };

  const beginGesture = (
    event: React.PointerEvent,
    elem: SlideElement,
    mode: 'move' | 'resize' | 'rotate',
    dir?: ResizeDir
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const liveSlide = (presentationRef.current.slides || [])[indexRef.current];
    const groupSiblings = elem.groupId
      ? (liveSlide?.elements || []).filter((e) => e.groupId === elem.groupId)
      : [elem];
    const origBoxes: Record<string, Box> = {};
    for (const item of groupSiblings) origBoxes[item.id] = boxOf(item);
    const beforePresentation = JSON.parse(JSON.stringify(presentationRef.current)) as PresentationModel;

    gestureRef.current = {
      id: elem.id,
      elementType: elem.type,
      mode,
      dir,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      orig: boxOf(elem),
      origRotation: elem.rotation || 0,
      origBoxes,
      dragged: false,
      wasSelected: selectedElementId === elem.id,
      canvasW: rect.width,
      canvasH: rect.height,
      beforePresentation,
    };
    gesturingRef.current = true;
    const isMulti = event.shiftKey || event.ctrlKey || event.metaKey;
    if (isMulti) {
      setSelectedElementIds((prev) =>
        prev.includes(elem.id) ? prev.filter((id) => id !== elem.id) : [...prev, elem.id]
      );
      setSelectedElementId(elem.id);
    } else if (elem.groupId && groupSiblings.length > 1) {
      setSelectedElementIds(groupSiblings.map((g) => g.id));
      setSelectedElementId(elem.id);
    } else {
      setSelectedElementIds((prev) =>
        prev.includes(elem.id) && prev.length > 1 ? prev : [elem.id]
      );
      setSelectedElementId(elem.id);
    }
    if (!((elem.type === 'text' || elem.type === 'rect') && selectedElementId === elem.id)) {
      setEditingId(null);
    }
    focusShell();

    const move = (ev: PointerEvent) => {
      const gesture = gestureRef.current;
      if (!gesture || ev.pointerId !== gesture.pointerId) return;
      const dxPx = ev.clientX - gesture.startClientX;
      const dyPx = ev.clientY - gesture.startClientY;
      if (!gesture.dragged && Math.hypot(dxPx, dyPx) < 4) return;
      gesture.dragged = true;

      if (gesture.mode === 'rotate') {
        const cx = rect.left + ((gesture.orig.x + gesture.orig.width / 2) / 100) * rect.width;
        const cy = rect.top + ((gesture.orig.y + gesture.orig.height / 2) / 100) * rect.height;
        const deg = Math.round((Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90);
        const snappedDeg = Math.abs(deg % 45) <= 3 ? Math.round(deg / 45) * 45 : deg;
        mapActive((elements) => elements.map((el) => (el.id === gesture.id ? { ...el, rotation: snappedDeg } : el)), false);
        return;
      }

      const { minWidth, minHeight } = minPercents(gesture.canvasW, gesture.canvasH);
      const dx = (dxPx / gesture.canvasW) * 100;
      const dy = (dyPx / gesture.canvasH) * 100;
      const next =
        gesture.mode === 'move'
          ? moveBox(gesture.orig, dx, dy, minWidth, minHeight)
          : resizeBox(gesture.orig, gesture.dir || 'se', dx, dy, minWidth, minHeight);

      if (gesture.mode === 'move' && Object.keys(gesture.origBoxes).length > 1) {
        const appliedDx = next.x - gesture.orig.x;
        const appliedDy = next.y - gesture.orig.y;
        mapActive(
          (elements) =>
            elements.map((el) => {
              const ob = gesture.origBoxes[el.id];
              if (!ob) return el;
              return {
                ...el,
                x: Math.max(0, Math.min(100 - ob.width, ob.x + appliedDx)),
                y: Math.max(0, Math.min(100 - ob.height, ob.y + appliedDy)),
              };
            }),
          false
        );
        return;
      }

      if (gesture.mode === 'move' && snapToGrid) {
        const snapped = snapBox(next, 2, true);
        updateElementBox(gesture.id, snapped.box);
        setActiveGuides({
          vertical: snapped.snappedVerticalCenter,
          horizontal: snapped.snappedHorizontalCenter,
        });
      } else {
        updateElementBox(gesture.id, next);
        setActiveGuides({ vertical: false, horizontal: false });
      }
    };
    const end = (ev: PointerEvent) => {
      setActiveGuides({ vertical: false, horizontal: false });
      const gesture = gestureRef.current;
      if (!gesture || ev.pointerId !== gesture.pointerId) return;
      stopGestureRef.current?.();
      stopGestureRef.current = null;
      gestureRef.current = null;
      gesturingRef.current = false;
      if (gesture.dragged) {
        const live = (presentationRef.current.slides || [])[indexRef.current]?.elements.find((el) => el.id === gesture.id);
        const moved =
          !!live &&
          (live.x !== gesture.orig.x ||
            live.y !== gesture.orig.y ||
            live.width !== gesture.orig.width ||
            live.height !== gesture.orig.height ||
            (live.rotation || 0) !== gesture.origRotation);
        if (moved) {
          pushUndoSnapshot({
            presentation: gesture.beforePresentation,
            slideIndex: indexRef.current,
            selectedId: gesture.id,
          });
        }
        return;
      }
      if (gesture.mode === 'move' && (gesture.elementType === 'text' || gesture.elementType === 'rect') && gesture.wasSelected) {
        pendingEditRef.current = gesture.id;
        setEditingId(gesture.id);
      }
    };
    const stop = () => {
      setActiveGuides({ vertical: false, horizontal: false });
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    stopGestureRef.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  useImperativeHandle(
    ref,
    () => ({
      addSlide: handleAddSlide,
      duplicateSlide: () => handleDuplicateSlide(indexRef.current),
      deleteSlide: () => handleDeleteSlide(indexRef.current),
      moveSlide: (direction) => handleMoveSlide(indexRef.current, direction),
      addText: handleAddTextBox,
      addImage: handleAddImage,
      addVideo: handleAddVideo,
      addShape: handleAddShape,
      addTable: handleAddTable,
      addTableRow: handleAddTableRow,
      addTableColumn: handleAddTableColumn,
      deleteTableRow: handleDeleteTableRow,
      deleteTableColumn: handleDeleteTableColumn,
      setSlideSize: handleSetSlideSize,
      undo: applyUndo,
      redo: applyRedo,
      deleteSelected: handleDeleteSelectedElement,
      duplicateSelected: handleDuplicateSelectedElement,
      groupSelected: handleGroupSelected,
      ungroupSelected: handleUngroupSelected,
      setSlideTransition: handleSetSlideTransition,
      applyTransitionToAll: handleApplyTransitionToAll,
      addElementAnimation: handleAddElementAnimation,
      clearElementAnimations: handleClearElementAnimations,
      toggleMasterView: () => setEditingMaster((prev) => !prev),
      updateMaster: handleUpdateMaster,
      alignSelected: handleAlign,
      distributeSelected: handleDistribute,
      reorderSelected: handleReorder,
      bringForward: () => handleReorder('forward'),
      sendBackward: () => handleReorder('backward'),
      bringToFront: () => handleReorder('front'),
      sendToBack: () => handleReorder('back'),
      toggleSnapToGrid: () => setSnapToGrid((prev) => !prev),
      setSnapToGrid: (snap: boolean) => setSnapToGrid(snap),
      setViewMode,
      toggleViewMode: () => setViewMode((prev) => (prev === 'normal' ? 'sorter' : 'normal')),
      applyPalette: handleApplyPalette,
      getPresentation: () => presentationRef.current,
      replacePresentation: (next: PresentationModel) => {
        commitModel(next);
      },
      patchSelected: (updates) => {
        const id = selectedElementId;
        if (!id) return;
        patchElement(id, updates);
      },
    }),
  );

  useEffect(() => {
    const slide = (presentationRef.current.slides || [])[indexRef.current];
    const el = slide?.elements.find((item) => item.id === selectedElementId) || null;
    const ids = selectedElementIds.length > 0 ? selectedElementIds : (selectedElementId ? [selectedElementId] : []);
    const hasGroup = slide?.elements.some((item) => ids.includes(item.id) && Boolean(item.groupId));
    const activeMaster = presentationRef.current.masters?.[0];
    onSelectionChangeRef.current?.({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
      slideCount: (presentationRef.current.slides || []).length,
      slideIndex: indexRef.current,
      element: el
        ? {
            id: el.id,
            type: el.type,
            shape: el.shape,
            bold: el.bold,
            italic: el.italic,
            underline: el.underline,
            fontSize: el.fontSize,
            fontFamily: el.fontFamily,
            color: el.color,
            align: el.align,
            fill: el.fill,
            borderColor: el.borderColor,
            borderWidth: el.borderWidth,
            rows: el.rows,
            rotation: el.rotation,
            opacity: el.opacity,
            shadow: el.shadow,
            groupId: el.groupId,
          }
        : null,
      selectedCount: ids.length,
      canAlign: ids.length >= 1,
      canDistribute: ids.length >= 3,
      canReorder: ids.length >= 1,
      canGroup: ids.length >= 2,
      canUngroup: Boolean(hasGroup),
      snapToGrid,
      viewMode,
      editingMaster,
      activeMaster,
      slideTransition: slide?.transition,
      slideAnimations: slide?.animations,
      slideSize: presentationRef.current.slideSize || '16:9',
    });
  }, [selectedElementId, selectedElementIds, historyTick, presentation, activeSlideIndex, snapToGrid, viewMode, editingMaster]);

  const selectMatch = (idx: number, matches: SlideMatch[]) => {
    const match = matches[idx];
    if (!match) return;
    setActiveSlideIndex(match.slideIndex);
    if (match.elementId) {
      setSelectedElementId(match.elementId);
    } else {
      setSelectedElementId(null);
    }
  };

  useEffect(() => {
    if (!findRequest) return;
    if (seenFindRequest.current === findRequest.token) return;
    seenFindRequest.current = findRequest.token;
    setFindText(findRequest.query);
    setMatchCase(findRequest.matchCase);
    setShowFind(true);
    const matches = findInPresentation(presentation, findRequest.query, { matchCase: findRequest.matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length > 0) {
      const preferred = findRequest.slideIndex == null
        ? 0
        : matches.findIndex((match) => match.slideIndex === findRequest.slideIndex);
      const index = preferred >= 0 ? preferred : 0;
      setCurrentIndex(index);
      selectMatch(index, matches);
    } else {
      setCurrentIndex(-1);
    }
    onFindRequestHandledRef.current?.();
  }, [findRequest, presentation]);

  const handleFind = () => {
    if (!findText) {
      setMatchCount(0);
      setCurrentIndex(-1);
      matchesRef.current = [];
      return;
    }
    const matches = findInPresentation(presentation, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length > 0) {
      setCurrentIndex(0);
      selectMatch(0, matches);
    } else {
      setCurrentIndex(-1);
    }
  };

  const handleFindNext = () => {
    if (!findText) return;
    const matches = findInPresentation(presentation, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const nextIdx = findNextIndex(matches.length, currentIndex);
    setCurrentIndex(nextIdx);
    selectMatch(nextIdx, matches);
  };

  const handleFindPrevious = () => {
    if (!findText) return;
    const matches = findInPresentation(presentation, findText, { matchCase });
    matchesRef.current = matches;
    setMatchCount(matches.length);
    if (matches.length === 0) {
      setCurrentIndex(-1);
      return;
    }
    const prevIdx = findPreviousIndex(matches.length, currentIndex);
    setCurrentIndex(prevIdx);
    selectMatch(prevIdx, matches);
  };

  return (
    <div
      ref={shellRef}
      className="folio-slides-workspace"
      tabIndex={0}
      style={{
        flex: 1,
        display: 'flex',
        height: '100%',
        backgroundColor: 'var(--folio-bg)',
        overflow: 'hidden',
        outline: 'none',
      }}
      onMouseDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('textarea, input, select, button')) return;
        focusShell();
      }}
      onPaste={handlePasteImage}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        const typing = target.closest('textarea, input, select');
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
          e.preventDefault();
          onSaveShortcut?.();
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
          if (typing) return;
          e.preventDefault();
          applyUndo();
        }
        if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
          if (typing) return;
          e.preventDefault();
          applyRedo();
        }
        if (e.key === 'Delete' && selectedElementId && !typing) {
          e.preventDefault();
          handleDeleteSelectedElement();
        }
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setShowFind(true);
        }
      }}
    >
      <FindPanel
        open={showFind}
        onClose={() => setShowFind(false)}
        supportsReplace={false}
        findText={findText}
        setFindText={setFindText}
        matchCase={matchCase}
        setMatchCase={(mc) => {
          setMatchCase(mc);
          if (findText) {
            const matches = findInPresentation(presentation, findText, { matchCase: mc });
            matchesRef.current = matches;
            setMatchCount(matches.length);
            if (matches.length > 0) {
              setCurrentIndex(0);
              selectMatch(0, matches);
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
      />
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          commandIds={getContextMenuItems('slideObject')}
          context={{
            kind: 'presentation',
            duplicate: handleDuplicateSelectedElement,
            delete: handleDeleteSelectedElement,
            bringForward: () => handleReorder('forward'),
            sendBackward: () => handleReorder('backward'),
            bringToFront: () => handleReorder('front'),
            sendToBack: () => handleReorder('back'),
          }}
          onClose={() => setContextMenu(null)}
        />
      )}
      {viewMode === 'sorter' ? (
        <div
          className="folio-slide-sorter"
          data-testid="folio-slide-sorter"
          style={{
            flex: 1,
            padding: 24,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: 24,
            alignContent: 'start',
            backgroundColor: 'var(--folio-bg)',
          }}
        >
          {presentation.slides.map((slide, idx) => {
            const isCurrent = idx === activeSlideIndex;
            return (
              <div
                key={slide.id}
                data-testid={`sorter-slide-${idx}`}
                onClick={() => {
                  setActiveSlideIndex(idx);
                  setSelectedElementId(null);
                  setSelectedElementIds([]);
                  setViewMode('normal');
                }}
                style={{
                  aspectRatio: slideSize === '4:3' ? '4 / 3' : slideSize === '16:10' ? '16 / 10' : '16 / 9',
                  backgroundColor: slide.background || '#ffffff',
                  borderRadius: 6,
                  boxShadow: isCurrent ? '0 0 0 3px var(--folio-teal)' : 'var(--folio-shadow-paper)',
                  border: isCurrent ? '1px solid var(--folio-teal)' : '1px solid var(--folio-border)',
                  cursor: 'pointer',
                  position: 'relative',
                  overflow: 'hidden',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: 12,
                  transition: 'box-shadow 0.15s ease',
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--folio-text-muted)', fontWeight: 600 }}>
                  {idx + 1}. {slide.title || `Slide ${idx + 1}`}
                </div>
                <div style={{ position: 'relative', flex: 1, width: '100%' }}>
                  {slide.elements.slice(0, 6).map((el) => (
                    <div
                      key={el.id}
                      style={{
                        position: 'absolute',
                        left: `${el.x}%`,
                        top: `${el.y}%`,
                        width: `${el.width}%`,
                        height: `${Math.min(el.height || 10, 35)}%`,
                        backgroundColor: el.type === 'rect' ? (el.fill || '#ccc') : 'transparent',
                        border: el.borderColor ? `1px solid ${el.borderColor}` : undefined,
                        overflow: 'hidden',
                        fontSize: 8,
                        color: el.color || '#333',
                        lineHeight: 1.1,
                      }}
                    >
                      {el.text ? el.text.slice(0, 24) : null}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <div
            className="folio-slides-sidebar"
        style={{
          width: '220px',
          backgroundColor: 'var(--folio-panel)',
          borderRight: '1px solid var(--folio-border)',
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
        }}
      >
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--folio-border-light)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--folio-ink-muted)' }}>
            {t('slides.count', { count: slides.length })}
          </span>
          <button
            type="button"
            onClick={() => handleAddSlide()}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 8px',
              background: 'var(--folio-teal)',
              color: 'white',
              borderRadius: '4px',
              fontSize: '12px',
              fontWeight: 500,
            }}
          >
            <Plus size={14} /> New
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '12px' }}>
          {slides.map((s, idx) => (
            <div
              key={s.id || idx}
              onClick={() => {
                setActiveSlideIndex(idx);
                setSelectedElementId(null);
                setEditingId(null);
              }}
              style={{
                marginBottom: '10px',
                cursor: 'pointer',
                border: idx === activeSlideIndex ? '2px solid var(--folio-teal)' : '1px solid var(--folio-border)',
                borderRadius: '6px',
                padding: '6px',
                backgroundColor: idx === activeSlideIndex ? 'var(--folio-teal-tint)' : 'var(--folio-panel)',
                boxShadow: 'var(--folio-shadow-sm)',
                transition: 'all 0.1s ease',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '4px',
                }}
              >
                <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--folio-ink-muted)' }}>
                  {t('slides.slide', { n: idx + 1 })}
                </span>
                <div style={{ display: 'flex', gap: '2px' }} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => handleMoveSlide(idx, 'up')}
                    disabled={idx === 0}
                    style={{ padding: '2px', opacity: idx === 0 ? 0.3 : 1 }}
                  >
                    <ChevronUp size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMoveSlide(idx, 'down')}
                    disabled={idx === slides.length - 1}
                    style={{ padding: '2px', opacity: idx === slides.length - 1 ? 0.3 : 1 }}
                  >
                    <ChevronDown size={12} />
                  </button>
                  <button type="button" onClick={() => handleDuplicateSlide(idx)} title={t('slides.duplicate')} style={{ padding: '2px' }}>
                    <Copy size={12} />
                  </button>
                  {slides.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteSlide(idx)}
                      title={t('slides.delete')}
                      style={{ padding: '2px', color: '#dc2626' }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div
                style={{
                  width: '100%',
                  aspectRatio: slideSize === '4:3' ? '4 / 3' : slideSize === '16:10' ? '16 / 10' : '16 / 9',
                  backgroundColor: '#ffffff',
                  border: '1px solid var(--folio-border-light)',
                  borderRadius: '3px',
                  padding: '6px',
                  overflow: 'hidden',
                  fontSize: '8px',
                  color: 'var(--folio-ink-muted)',
                }}
              >
                {s.elements.find((e) => e.type === 'text' || (e.type === 'rect' && e.text))?.text?.slice(0, 50) ||
                  (s.elements.some((e) => e.type === 'video') ? t('slides.video') : t('slides.blank'))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          overflow: 'auto',
          padding: '24px',
        }}
      >
        {editingMaster && (
          <div
            data-testid="slide-master-bar"
            style={{
              marginBottom: '12px',
              maxWidth: `${canvasWidth}px`,
              width: '100%',
              background: 'var(--folio-panel)',
              border: '1px solid #0f6cbd',
              borderRadius: '4px',
              padding: '8px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '12px',
              flexWrap: 'wrap',
            }}
          >
            <strong>{t('ribbon.slideMaster')}</strong>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{t('ribbon.masterFooter')}:</span>
              <input
                type="text"
                value={presentation.masters?.[0]?.footerText || ''}
                onChange={(e) => handleUpdateMaster({ footerText: e.target.value })}
                style={{ padding: '3px 6px', fontSize: 12, borderRadius: 3, border: '1px solid var(--folio-border)' }}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input
                type="checkbox"
                checked={Boolean(presentation.masters?.[0]?.showSlideNumber)}
                onChange={(e) => handleUpdateMaster({ showSlideNumber: e.target.checked })}
              />
              <span>{t('ribbon.slideNumber')}</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span>{t('ribbon.fillColor')}:</span>
              <input
                type="color"
                value={presentation.masters?.[0]?.background || '#ffffff'}
                onChange={(e) => handleUpdateMaster({ background: e.target.value })}
              />
            </label>
            <button
              type="button"
              onClick={() => setEditingMaster(false)}
              style={{
                padding: '4px 10px',
                borderRadius: 4,
                border: 'none',
                backgroundColor: '#0f6cbd',
                color: '#fff',
                cursor: 'pointer',
                fontSize: 12,
              }}
            >
              {t('common.done') || 'Done'}
            </button>
          </div>
        )}
        {notice && (
          <div
            role="status"
            style={{
              marginBottom: '12px',
              maxWidth: `${canvasWidth}px`,
              width: '100%',
              background: 'var(--folio-amber-light)',
              border: '1px solid var(--folio-border)',
              borderRadius: '4px',
              padding: '8px 12px',
              display: 'flex',
              justifyContent: 'space-between',
              gap: '12px',
              fontSize: '13px',
              color: 'var(--folio-amber)',
            }}
          >
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} style={{ fontWeight: 600 }}>
              Dismiss
            </button>
          </div>
        )}

        <div
          ref={canvasRef}
          className="folio-slide-canvas"
          style={{
            width: `${canvasWidth}px`,
            height: `${canvasHeight}px`,
            backgroundColor: presentation.masters?.[0]?.background || currentSlide?.background || '#ffffff',
            borderRadius: '4px',
            boxShadow: 'var(--folio-shadow-paper)',
            position: 'relative',
            overflow: 'hidden',
            border: editingMaster ? '2px dashed #0f6cbd' : '1px solid var(--folio-border)',
            flexShrink: 0,
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedElementId(null);
              setSelectedElementIds([]);
              setEditingId(null);
            }
          }}
        >
          {activeGuides.vertical && (
            <div
              data-testid="snap-guide-vertical"
              style={{
                position: 'absolute',
                left: '50%',
                top: 0,
                bottom: 0,
                width: 1,
                borderLeft: '1px dashed #ef4444',
                zIndex: 10,
                pointerEvents: 'none',
              }}
            />
          )}
          {activeGuides.horizontal && (
            <div
              data-testid="snap-guide-horizontal"
              style={{
                position: 'absolute',
                top: '50%',
                left: 0,
                right: 0,
                height: 1,
                borderTop: '1px dashed #ef4444',
                zIndex: 10,
                pointerEvents: 'none',
              }}
            />
          )}
          {currentSlide?.elements.map((elem, elemIndex) => {
            const isSelected = selectedElementIds.includes(elem.id) || elem.id === selectedElementId;
            const isEditing = editingId === elem.id;
            return (
              <div
                key={elem.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedElementId(elem.id);
                  setSelectedElementIds((prev) => (prev.includes(elem.id) ? prev : [elem.id]));
                  setContextMenu({ x: e.clientX, y: e.clientY });
                }}
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement;
                  if (target.closest('[data-folio-no-drag]')) {
                    setSelectedElementId(elem.id);
                    return;
                  }
                  if ((elem.type === 'text' || elem.type === 'rect' || elem.type === 'table') && isEditing) return;
                  e.stopPropagation();
                  beginGesture(e, elem, 'move');
                }}
                style={{
                  position: 'absolute',
                  left: `${elem.x}%`,
                  top: `${elem.y}%`,
                  width: `${elem.width}%`,
                  height: elem.type === 'text' ? undefined : `${elem.height}%`,
                  minHeight: elem.type === 'text' ? `${elem.height}%` : undefined,
                  outline: isSelected ? '2px dashed var(--folio-teal)' : 'none',
                  cursor: 'move',
                  padding: elem.type === 'text' ? '6px' : 0,
                  borderRadius: '2px',
                  zIndex: elemIndex + 1,
                  boxSizing: 'border-box',
                  userSelect: isEditing ? 'text' : 'none',
                  touchAction: 'none',
                  transform: elem.rotation ? `rotate(${elem.rotation}deg)` : undefined,
                  opacity: elem.opacity ?? 1,
                  filter: elem.shadow ? 'drop-shadow(0 4px 10px rgba(0,0,0,0.22))' : undefined,
                }}
              >
                {elem.type === 'text' && (
                  <textarea
                    data-folio-no-drag={isEditing ? '' : undefined}
                    readOnly={!isEditing}
                    ref={(node) => {
                      if (node && pendingEditRef.current === elem.id) {
                        pendingEditRef.current = null;
                        node.focus();
                      }
                    }}
                    value={elem.text || ''}
                    onChange={(e) => {
                      clearUndo();
                      patchElement(elem.id, { text: e.target.value });
                    }}
                    style={{
                      width: '100%',
                      height: '100%',
                      minHeight: '100%',
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      resize: 'none',
                      fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                      fontSize: `${elem.fontSize || 18}px`,
                      fontWeight: elem.bold ? 700 : 400,
                      fontStyle: elem.italic ? 'italic' : 'normal',
                      textDecoration: elem.underline ? 'underline' : 'none',
                      color: elem.color || '#1e2022',
                      textAlign: elem.align || 'left',
                      lineHeight: 1.3,
                      pointerEvents: isEditing ? 'auto' : 'none',
                      cursor: isEditing ? 'text' : 'move',
                    }}
                  />
                )}

                {elem.type === 'image' && elem.src && (
                  <img
                    src={elem.src}
                    alt=""
                    draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
                  />
                )}

                {elem.type === 'rect' && (
                  <div
                    onDoubleClick={(e) => {
                      if (elem.shape !== 'line') {
                        e.stopPropagation();
                        setEditingId(elem.id);
                      }
                    }}
                    style={{
                      position: 'relative',
                      width: '100%',
                      height: '100%',
                      boxSizing: 'border-box',
                    }}
                  >
                    {elem.shape === 'line' ? (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                        <div style={{ width: '100%', borderTop: `${elem.borderWidth || 2}px solid ${elem.borderColor || '#0f766e'}` }} />
                      </div>
                    ) : elem.shape === 'triangle' ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, pointerEvents: 'none' }}
                      >
                        <polygon
                          points="50,0 100,100 0,100"
                          fill={elem.fill || '#d6f3ef'}
                          stroke={elem.borderColor || 'none'}
                          strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : elem.shape === 'arrow' ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, pointerEvents: 'none' }}
                      >
                        <polygon
                          points="0,30 62,30 62,8 100,50 62,92 62,70 0,70"
                          fill={elem.fill || '#d6f3ef'}
                          stroke={elem.borderColor || 'none'}
                          strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : elem.shape === 'star' ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, pointerEvents: 'none' }}
                      >
                        <polygon
                          points="50,3 63,36 98,38 71,60 80,95 50,75 20,95 29,60 2,38 37,36"
                          fill={elem.fill || '#fef08a'}
                          stroke={elem.borderColor || 'none'}
                          strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : elem.shape === 'diamond' ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, pointerEvents: 'none' }}
                      >
                        <polygon
                          points="50,2 98,50 50,98 2,50"
                          fill={elem.fill || '#d6f3ef'}
                          stroke={elem.borderColor || 'none'}
                          strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : elem.shape === 'callout' ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0, pointerEvents: 'none' }}
                      >
                        <polygon
                          points="2,2 98,2 98,74 38,74 18,98 24,74 2,74"
                          fill={elem.fill || '#e0f2fe'}
                          stroke={elem.borderColor || 'none'}
                          strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    ) : elem.shape === 'ellipse' ? (
                      <div
                        style={{
                          position: 'absolute',
                          width: '100%',
                          height: '100%',
                          top: 0,
                          left: 0,
                          borderRadius: '50%',
                          backgroundColor: elem.fill || '#d6f3ef',
                          border: elem.borderColor ? `${elem.borderWidth || 1}px solid ${elem.borderColor}` : undefined,
                          boxSizing: 'border-box',
                          pointerEvents: 'none',
                        }}
                      />
                    ) : elem.shape === 'roundRect' ? (
                      <div
                        style={{
                          position: 'absolute',
                          width: '100%',
                          height: '100%',
                          top: 0,
                          left: 0,
                          borderRadius: '12px',
                          backgroundColor: elem.fill || '#d6f3ef',
                          border: elem.borderColor ? `${elem.borderWidth || 1}px solid ${elem.borderColor}` : undefined,
                          boxSizing: 'border-box',
                          pointerEvents: 'none',
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          position: 'absolute',
                          width: '100%',
                          height: '100%',
                          top: 0,
                          left: 0,
                          backgroundColor: elem.fill || '#e2ded6',
                          border: elem.borderColor ? `${elem.borderWidth || 1}px solid ${elem.borderColor}` : undefined,
                          boxSizing: 'border-box',
                          pointerEvents: 'none',
                        }}
                      />
                    )}

                    {elem.shape !== 'line' && isEditing && (
                      <textarea
                        data-folio-no-drag=""
                        autoFocus
                        value={elem.text || ''}
                        onChange={(e) => {
                          clearUndo();
                          patchElement(elem.id, { text: e.target.value });
                        }}
                        onBlur={() => setEditingId(null)}
                        style={{
                          position: 'relative',
                          zIndex: 2,
                          width: '100%',
                          height: '100%',
                          background: 'transparent',
                          border: 'none',
                          outline: 'none',
                          resize: 'none',
                          fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                          fontSize: `${elem.fontSize || 18}px`,
                          fontWeight: elem.bold ? 700 : 400,
                          fontStyle: elem.italic ? 'italic' : 'normal',
                          textDecoration: elem.underline ? 'underline' : 'none',
                          color: elem.color || '#1e2022',
                          textAlign: elem.align || 'center',
                          lineHeight: 1.3,
                          padding: '8px',
                          boxSizing: 'border-box',
                          cursor: 'text',
                        }}
                      />
                    )}

                    {elem.shape !== 'line' && !isEditing && elem.text && (
                      <div
                        style={{
                          position: 'relative',
                          zIndex: 2,
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: elem.align === 'left' ? 'flex-start' : elem.align === 'right' ? 'flex-end' : 'center',
                          textAlign: elem.align || 'center',
                          fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                          fontSize: `${elem.fontSize || 18}px`,
                          fontWeight: elem.bold ? 700 : 400,
                          fontStyle: elem.italic ? 'italic' : 'normal',
                          textDecoration: elem.underline ? 'underline' : 'none',
                          color: elem.color || '#1e2022',
                          padding: '8px',
                          boxSizing: 'border-box',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          pointerEvents: 'none',
                        }}
                      >
                        {elem.text}
                      </div>
                    )}
                  </div>
                )}

                {elem.type === 'table' && elem.rows && (
                  <table
                    style={{
                      width: '100%',
                      height: '100%',
                      borderCollapse: 'collapse',
                      tableLayout: 'fixed',
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <tbody>
                      {elem.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cellText, cIdx) => {
                            const styledCell = elem.tableCells?.[rIdx]?.[cIdx];
                            return (
                            <td
                              key={cIdx}
                              style={{
                                border: '1px solid #1e2022',
                                padding: '2px',
                                verticalAlign: 'top',
                                backgroundColor: styledCell?.fill || undefined,
                              }}
                            >
                              <textarea
                                data-folio-no-drag=""
                                value={cellText}
                                onChange={(e) => {
                                  clearUndo();
                                  const newText = e.target.value;
                                  mapActive((elements) =>
                                    elements.map((el) => {
                                      if (el.id !== elem.id || !el.rows) return el;
                                      const nextRows = el.rows.map((r, rI) =>
                                        rI === rIdx ? r.map((c, cI) => (cI === cIdx ? newText : c)) : r
                                      );
                                      return { ...el, rows: nextRows };
                                    })
                                  );
                                }}
                                style={{
                                  width: '100%',
                                  height: '100%',
                                  border: 'none',
                                  outline: 'none',
                                  resize: 'none',
                                  background: 'transparent',
                                  fontSize: '13px',
                                  fontWeight: styledCell?.bold ? 700 : 400,
                                  fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                                  color: styledCell?.color || elem.color || '#1e2022',
                                  padding: '2px 4px',
                                  boxSizing: 'border-box',
                                }}
                              />
                            </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {elem.type === 'video' && elem.src && (
                  <VideoBlock
                    src={playbackSrc(elem.id, elem.src)}
                    elementId={elem.id}
                    playheads={playheadsRef}
                    onError={() => setNotice(VIDEO_MSG.cannotPlay)}
                  />
                )}

                {isSelected && (
                  <div
                    data-folio-rotate="1"
                    title="Rotate"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      beginGesture(e, elem, 'rotate');
                    }}
                    style={{
                      position: 'absolute',
                      top: -18,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      backgroundColor: '#0f6cbd',
                      border: '2px solid #ffffff',
                      boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
                      cursor: 'grab',
                      zIndex: 6,
                    }}
                  />
                )}
                {isSelected &&
                  RESIZE_DIRS.map((dir) => (
                    <div
                      key={dir}
                      data-folio-resize={dir}
                      style={resizeHandleStyle(dir)}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        beginGesture(e, elem, 'resize', dir);
                      }}
                    />
                  ))}
              </div>
            );
          })}
          {(presentation.masters?.[0]?.footerText || presentation.masters?.[0]?.showSlideNumber) && (
            <div
              data-testid="slide-master-footer"
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                bottom: 8,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 11,
                color: '#64748b',
                pointerEvents: 'none',
                zIndex: 0,
              }}
            >
              <span>{presentation.masters?.[0]?.footerText || ''}</span>
              <span>{presentation.masters?.[0]?.showSlideNumber ? `${activeSlideIndex + 1}` : ''}</span>
            </div>
          )}
        </div>

        {/* Notes field */}
        <div
          style={{
            width: `${canvasWidth}px`,
            marginTop: '16px',
            backgroundColor: 'var(--folio-panel)',
            borderRadius: '4px',
            boxShadow: 'var(--folio-shadow-sm)',
            border: '1px solid var(--folio-border)',
            padding: '8px 12px',
            boxSizing: 'border-box',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--folio-ink-muted)',
              marginBottom: '4px',
            }}
          >
            {t('slides.notes')}
          </div>
          <textarea
            value={currentSlide?.notes || ''}
            placeholder={t('slides.notesPlaceholder')}
            onChange={(e) => {
              clearUndo();
              const val = e.target.value;
              const next = (presentationRef.current.slides || []).map((slide, i) =>
                i === indexRef.current ? { ...slide, notes: val } : slide
              );
              commit(next);
            }}
            rows={3}
            style={{
              width: '100%',
              border: '1px solid var(--folio-border-light)',
              borderRadius: '3px',
              padding: '6px 8px',
              fontSize: '13px',
              backgroundColor: 'var(--folio-bg)',
              color: 'var(--folio-ink)',
              resize: 'vertical',
              outline: 'none',
              boxSizing: 'border-box',
              fontFamily: 'inherit',
            }}
          />
        </div>
      </div>
      </>
      )}
    </div>
  );
});

function VideoBlock({
  src,
  elementId,
  playheads,
  onError,
}: {
  src: string;
  elementId: string;
  playheads: React.MutableRefObject<Record<string, number>>;
  onError: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(playheads.current[elementId] || 0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const node = ref.current;
    const playheadMap = playheads.current;
    return () => {
      if (node) playheadMap[elementId] = node.currentTime;
    };
  }, [elementId, playheads]);

  const toggle = () => {
    const node = ref.current;
    if (!node) return;
    if (node.paused) void node.play();
    else node.pause();
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <video
        ref={ref}
        src={src}
        playsInline
        preload="metadata"
        style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', background: 'transparent' }}
        onLoadedMetadata={(e) => {
          const node = e.currentTarget;
          const remembered = playheads.current[elementId] || 0;
          if (remembered > 0 && Number.isFinite(node.duration) && remembered < node.duration) {
            node.currentTime = remembered;
          }
          setDuration(Number.isFinite(node.duration) ? node.duration : 0);
          setTime(node.currentTime || 0);
        }}
        onTimeUpdate={(e) => {
          playheads.current[elementId] = e.currentTarget.currentTime;
          setTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onError={onError}
      />
      <div
        data-folio-no-drag
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          left: 8,
          right: 8,
          bottom: 10,
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '3px 6px',
          background: 'rgba(20, 24, 28, 0.78)',
          borderRadius: 4,
          color: 'white',
        }}
      >
        <button
          type="button"
          onClick={toggle}
          aria-label={paused ? t('pdf.play') : t('pdf.pause')}
          style={{
            display: 'flex',
            alignItems: 'center',
            color: 'white',
            background: 'transparent',
            padding: 2,
          }}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          aria-label={t('pdf.seek')}
          onChange={(e) => {
            const node = ref.current;
            const next = Number(e.target.value);
            if (node) node.currentTime = next;
            playheads.current[elementId] = next;
            setTime(next);
          }}
          style={{ flex: 1, minWidth: 0 }}
        />
      </div>
    </div>
  );
}
