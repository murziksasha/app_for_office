import { describe, expect, it, beforeEach } from 'vitest';
import type { EditorState } from '../src/types';
import { normalizeAutosaveSettings, readAutosaveSettings, writeAutosaveSettings } from '../src/recovery/settings';
import {
  base64ToBytes,
  bytesToBase64,
  snapshotFromDraft,
  snapshotFromTab,
  tabFromSnapshot,
} from '../src/recovery/snapshot';
import { MemoryRecoveryStore } from '../src/recovery/store';
import { detectUncleanShutdown, recoverableSnapshots } from '../src/recovery/session';
import { AutosaveEngine, CHANGE_DEBOUNCE_MS } from '../src/recovery/controller';
import { stampClean } from '../src/files/tabs';

const doc = (text: string): EditorState['documentContent'] => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

function dirtyDoc(id: string, text: string, extra: Partial<EditorState> = {}): EditorState {
  return {
    ...stampClean({ id, kind: 'document', fileName: `${id}.docx`, format: 'docx', isDirty: false, documentContent: doc('clean') }),
    documentContent: doc(text),
    isDirty: true,
    ...extra,
  };
}

describe('autosave settings', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to enabled, 60 seconds, no save to original', () => {
    expect(readAutosaveSettings()).toEqual({ enabled: true, intervalSec: 60, saveToOriginal: false });
  });

  it('clamps the interval and ignores bad values', () => {
    expect(normalizeAutosaveSettings({ intervalSec: 1 }).intervalSec).toBe(10);
    expect(normalizeAutosaveSettings({ intervalSec: 99999 }).intervalSec).toBe(3600);
    expect(normalizeAutosaveSettings({ intervalSec: 'abc' }).intervalSec).toBe(60);
    expect(normalizeAutosaveSettings({ enabled: 'no' }).enabled).toBe(true);
  });

  it('persists changes', () => {
    writeAutosaveSettings({ intervalSec: 30, saveToOriginal: true });
    expect(readAutosaveSettings()).toEqual({ enabled: true, intervalSec: 30, saveToOriginal: true });
    writeAutosaveSettings({ enabled: false });
    expect(readAutosaveSettings().enabled).toBe(false);
    expect(readAutosaveSettings().intervalSec).toBe(30);
  });

  it('keeps the on-change debounce short', () => {
    expect(CHANGE_DEBOUNCE_MS).toBeLessThanOrEqual(5000);
  });
});

describe('recovery snapshots', () => {
  it('round-trips a document tab', () => {
    const tab = dirtyDoc('doc1', 'hello', { filePath: 'C:\\Docs\\doc1.docx' });
    const snap = snapshotFromTab(tab, 'main', 1000)!;
    expect(snap.owner).toBe('main');
    expect(snap.updatedAt).toBe(1000);
    const restored = tabFromSnapshot(JSON.parse(JSON.stringify(snap)));
    expect(restored.id).toBe('doc1');
    expect(restored.isDirty).toBe(true);
    expect(restored.filePath).toBe('C:\\Docs\\doc1.docx');
    expect(restored.documentContent).toEqual(doc('hello'));
  });

  it('round-trips spreadsheet names and presentation data', () => {
    const sheet: EditorState = {
      id: 's1',
      kind: 'spreadsheet',
      fileName: 'book.xlsx',
      format: 'xlsx',
      isDirty: true,
      spreadsheetData: [{ name: 'Sheet1', celldata: [{ r: 0, c: 0, v: { v: 1 } }] }],
      spreadsheetNames: [{ name: 'Total', ref: 'Sheet1!$A$1' } as any],
    };
    const restoredSheet = tabFromSnapshot(snapshotFromTab(sheet, 'main')!);
    expect(restoredSheet.spreadsheetData).toEqual(sheet.spreadsheetData);
    expect(restoredSheet.spreadsheetNames).toEqual(sheet.spreadsheetNames);

    const pres: EditorState = {
      id: 'p1',
      kind: 'presentation',
      fileName: 'deck.pptx',
      format: 'pptx',
      isDirty: true,
      presentationData: { title: 'Deck', slides: [{ id: 'a', elements: [] }] } as any,
    };
    expect(tabFromSnapshot(snapshotFromTab(pres, 'main')!).presentationData).toEqual(pres.presentationData);
  });

  it('round-trips PDF and picture bytes through base64', () => {
    const bytes = new Uint8Array(70000).map((_, i) => i % 251);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    const pdf: EditorState = { id: 'pdf1', kind: 'pdf', fileName: 'a.pdf', format: 'pdf', isDirty: true, pdfData: bytes };
    const snap = snapshotFromTab(pdf, 'main')!;
    expect(typeof snap.bytesBase64).toBe('string');
    const restored = tabFromSnapshot(JSON.parse(JSON.stringify(snap)));
    expect(restored.kind).toBe('pdf');
    expect(restored.pdfData).toEqual(bytes);
    expect(restored.isDirty).toBe(true);
  });

  it('changes fingerprint when content changes', () => {
    const a = snapshotFromTab(dirtyDoc('d', 'one'), 'main')!;
    const b = snapshotFromTab(dirtyDoc('d', 'two'), 'main')!;
    const again = snapshotFromTab(dirtyDoc('d', 'one'), 'main')!;
    expect(a.contentHash).not.toBe(b.contentHash);
    expect(a.contentHash).toBe(again.contentHash);
  });
});

describe('autosave engine', () => {
  it('snapshots dirty tabs once until they change, and skips clean tabs', async () => {
    const store = new MemoryRecoveryStore();
    let tabs: EditorState[] = [
      dirtyDoc('a', 'first'),
      stampClean({ id: 'b', kind: 'document', fileName: 'b.docx', format: 'docx', isDirty: false, documentContent: doc('b') }),
    ];
    const engine = new AutosaveEngine({ getTabs: () => tabs, owner: 'main', store });
    expect(await engine.snapshotDirtyTabs()).toEqual(['a']);
    expect(await engine.snapshotDirtyTabs()).toEqual([]);
    tabs = [dirtyDoc('a', 'second'), tabs[1]];
    expect(await engine.snapshotDirtyTabs()).toEqual(['a']);
    const list = await store.listSnapshots();
    expect(list).toHaveLength(1);
    expect(list[0].owner).toBe('main');
    expect(tabFromSnapshot(list[0]).documentContent).toEqual(doc('second'));
  });

  it('removes snapshots on save or close', async () => {
    const store = new MemoryRecoveryStore();
    let tabs: EditorState[] = [dirtyDoc('a', 'x'), dirtyDoc('c', 'y')];
    const engine = new AutosaveEngine({ getTabs: () => tabs, owner: 'main', store });
    await engine.snapshotDirtyTabs();
    expect(await store.listSnapshots()).toHaveLength(2);
    // 'a' was saved, 'c' was closed.
    tabs = [{ ...tabs[0], isDirty: false }];
    await engine.pruneAgainst(tabs);
    expect(await store.listSnapshots()).toHaveLength(0);
    // After forgetting, the same content is snapshotted again if it becomes dirty.
    tabs = [dirtyDoc('a', 'x')];
    expect(await engine.snapshotDirtyTabs()).toEqual(['a']);
    await engine.forget('a');
    expect(await store.listSnapshots()).toHaveLength(0);
  });

  it('serializes overlapping snapshot calls', async () => {
    const store = new MemoryRecoveryStore();
    const tabs = [dirtyDoc('a', 'x')];
    const engine = new AutosaveEngine({ getTabs: () => tabs, owner: 'w', store });
    const results = await Promise.all([engine.snapshotDirtyTabs(), engine.snapshotDirtyTabs()]);
    expect(results.flat()).toEqual(['a']);
  });
});

describe('unclean shutdown detection', () => {
  const now = 1_000_000;

  it('reports nothing on the first run or after a clean exit', () => {
    expect(detectUncleanShutdown({ selfId: 'main', sessions: [], live: new Set(), now }).unclean).toBe(false);
    expect(
      detectUncleanShutdown({ selfId: 'main', sessions: [{ id: 'main', state: 'clean', updatedAt: now }], live: new Set(), now }).unclean
    ).toBe(false);
  });

  it('detects a crash of this window and of another window', () => {
    const result = detectUncleanShutdown({
      selfId: 'main',
      sessions: [
        { id: 'main', state: 'running', updatedAt: now },
        { id: 'folio-win-2', state: 'running', updatedAt: now },
        { id: 'folio-win-3', state: 'clean', updatedAt: now },
      ],
      live: new Set(),
      now,
    });
    expect(result.unclean).toBe(true);
    expect([...result.deadOwners].sort()).toEqual(['folio-win-2', 'main']);
  });

  it('leaves windows that are still open alone', () => {
    const result = detectUncleanShutdown({
      selfId: 'folio-win-2',
      sessions: [{ id: 'main', state: 'running', updatedAt: now - 10 * 60_000 }],
      live: new Set(['main']),
      now,
    });
    expect(result.unclean).toBe(false);
    expect(result.liveOwners.has('main')).toBe(true);
  });

  it('falls back to heartbeats when locks are unavailable', () => {
    const fresh = detectUncleanShutdown({
      selfId: 'b',
      sessions: [{ id: 'a', state: 'running', updatedAt: now - 5000 }],
      live: null,
      now,
    });
    expect(fresh.liveOwners.has('a')).toBe(true);
    const stale = detectUncleanShutdown({
      selfId: 'b',
      sessions: [{ id: 'a', state: 'running', updatedAt: now - 120_000 }],
      live: null,
      now,
    });
    expect(stale.deadOwners.has('a')).toBe(true);
  });

  it('offers snapshots of crashed windows only', () => {
    const crashed = snapshotFromTab(dirtyDoc('x', 'x'), 'main', 10)!;
    const live = snapshotFromTab(dirtyDoc('y', 'y'), 'folio-win-2', 20)!;
    const open = snapshotFromTab(dirtyDoc('z', 'z'), 'main', 30)!;
    const sessions = [
      { id: 'main', state: 'running' as const, updatedAt: now },
      { id: 'folio-win-2', state: 'running' as const, updatedAt: now },
    ];
    const detection = detectUncleanShutdown({ selfId: 'main', sessions, live: new Set(['folio-win-2']), now });
    const items = recoverableSnapshots({
      snapshots: [crashed, live, open],
      detection,
      sessions,
      openTabIds: new Set(['z']),
    });
    expect(items.map((i) => i.id)).toEqual(['x']);
  });

  it('offers older drafts after an unclean shutdown, and on upgrade with no session records', () => {
    const draft = snapshotFromDraft({ id: 'old', name: 'old.docx', kind: 'document', format: 'docx', content: doc('o'), updatedAt: 5 });
    const crashedSessions = [{ id: 'main', state: 'running' as const, updatedAt: now }];
    const unclean = detectUncleanShutdown({ selfId: 'main', sessions: crashedSessions, live: new Set(), now });
    expect(
      recoverableSnapshots({ snapshots: [], detection: unclean, sessions: crashedSessions, openTabIds: new Set(), legacyDrafts: [draft] }).map((i) => i.id)
    ).toEqual(['old']);
    const cleanSessions = [{ id: 'main', state: 'clean' as const, updatedAt: now }];
    const clean = detectUncleanShutdown({ selfId: 'main', sessions: cleanSessions, live: new Set(), now });
    expect(
      recoverableSnapshots({ snapshots: [], detection: clean, sessions: cleanSessions, openTabIds: new Set(), legacyDrafts: [draft] })
    ).toEqual([]);
    const first = detectUncleanShutdown({ selfId: 'main', sessions: [], live: new Set(), now });
    expect(
      recoverableSnapshots({ snapshots: [], detection: first, sessions: [], openTabIds: new Set(), legacyDrafts: [draft] })
    ).toHaveLength(1);
  });

  it('does not offer snapshots whose owner closed cleanly', () => {
    const snap = snapshotFromTab(dirtyDoc('q', 'q'), 'main')!;
    const sessions = [{ id: 'main', state: 'clean' as const, updatedAt: now }];
    const detection = detectUncleanShutdown({ selfId: 'main', sessions, live: new Set(), now });
    expect(recoverableSnapshots({ snapshots: [snap], detection, sessions, openTabIds: new Set() })).toEqual([]);
  });
});
