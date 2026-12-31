import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Registering the Tauri drop listeners goes through dynamic imports, which can take
// longer than one timer tick when the machine is busy. Wait for the condition instead.
import { DROP_TARGET_ATTR, HOME_DRAG_EVENT } from '../src/shell/dropTarget';

type DragDropPayload =
  | { type: 'enter'; paths: string[]; position: { x: number; y: number } }
  | { type: 'over'; position: { x: number; y: number } }
  | { type: 'drop'; paths: string[]; position: { x: number; y: number } }
  | { type: 'leave' };

let capturedHandler: ((ev: { payload: DragDropPayload }) => void | Promise<void>) | null = null;
let deferNext = false;
let deferredResolve: ((unlisten: () => void) => void) | null = null;
const unlistenMock = vi.fn();

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: vi.fn((handler: (ev: { payload: DragDropPayload }) => void | Promise<void>) => {
      capturedHandler = handler;
      if (deferNext) {
        deferNext = false;
        return new Promise<() => void>((resolve) => {
          deferredResolve = resolve;
        });
      }
      return Promise.resolve(unlistenMock);
    }),
  }),
}));

import { desktopAdapter } from '../src/platform/desktop';

describe('desktop file drop handler & Tauri capabilities', () => {
  beforeEach(() => {
    capturedHandler = null;
    deferNext = false;
    deferredResolve = null;
    unlistenMock.mockReset();
    document.body.innerHTML = '';
    delete (window as any).__TAURI_INTERNALS__;
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete (window as any).__TAURI_INTERNALS__;
  });

  it('defines Tauri v2 default capability granting core event and window permissions', () => {
    const capPath = path.resolve(process.cwd(), 'src-tauri', 'capabilities', 'default.json');
    const cap = JSON.parse(readFileSync(capPath, 'utf8'));
    expect(cap.windows).toContain('*');
    expect(cap.permissions).toContain('core:default');
    expect(cap.permissions).toContain('core:window:allow-set-title');
    expect(cap.permissions).toContain('core:window:allow-destroy');
  });

  it('opens dropped files when the drop hits the visible Home surface', async () => {
    const target = document.createElement('div');
    target.setAttribute(DROP_TARGET_ATTR, '');
    target.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    document.body.appendChild(target);

    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'folio_allow_path') return null;
      if (cmd === 'folio_read') {
        return {
          path: args?.path,
          name: 'Presentation1.pptx',
          bytes: [80, 75, 3, 4],
        };
      }
      return null;
    });
    (window as any).__TAURI_INTERNALS__ = { invoke };

    const dragStates: boolean[] = [];
    const onDrag = (e: Event) => dragStates.push(Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active));
    window.addEventListener(HOME_DRAG_EVENT, onDrag);

    const onFiles = vi.fn();
    const stop = desktopAdapter.setupFileDropHandler(onFiles);
    await vi.waitFor(() => expect(capturedHandler).not.toBeNull());

    await capturedHandler!({
      payload: { type: 'enter', paths: ['C:\\Users\\test\\Presentation1.pptx'], position: { x: 200, y: 200 } },
    });
    expect(dragStates.at(-1)).toBe(true);

    await capturedHandler!({
      payload: { type: 'drop', paths: ['C:\\Users\\test\\Presentation1.pptx'], position: { x: 200, y: 200 } },
    });

    expect(invoke).toHaveBeenCalledWith('folio_allow_path', { path: 'C:\\Users\\test\\Presentation1.pptx' });
    expect(invoke).toHaveBeenCalledWith('folio_read', { path: 'C:\\Users\\test\\Presentation1.pptx' });
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0][0].name).toBe('Presentation1.pptx');
    expect(dragStates.at(-1)).toBe(false);

    window.removeEventListener(HOME_DRAG_EVENT, onDrag);
    stop();
    expect(unlistenMock).toHaveBeenCalledTimes(1);
  });

  it('calls unlisten even if cleanup runs before onDragDropEvent finishes registering', async () => {
    deferNext = true;
    const lateUnlisten = vi.fn();

    const stop = desktopAdapter.setupFileDropHandler(vi.fn());
    stop();
    await vi.waitFor(() => expect(deferredResolve).not.toBeNull());
    deferredResolve!(lateUnlisten);
    await vi.waitFor(() => expect(lateUnlisten).toHaveBeenCalledTimes(1));
  });
});
