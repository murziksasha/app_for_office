import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../src/i18n/instance';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const checkMock = vi.fn();
const relaunchMock = vi.fn(async () => undefined);

vi.mock('@tauri-apps/plugin-updater', () => ({
  check: (...args: unknown[]) => checkMock(...args),
}));
vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: () => relaunchMock(),
}));

import { checkForUpdates, discardPendingUpdate, installPendingUpdate, isUpdaterSupported } from '../src/platform/updater';
import { SettingsDialog } from '../src/shell/SettingsDialog';

function fakeUpdate(version = '1.1.0') {
  return {
    version,
    currentVersion: '1.0.0',
    date: '2027-01-01',
    body: 'Bug fixes',
    close: vi.fn(async () => undefined),
    downloadAndInstall: vi.fn(async (onEvent?: (e: any) => void) => {
      onEvent?.({ event: 'Started', data: { contentLength: 200 } });
      onEvent?.({ event: 'Progress', data: { chunkLength: 50 } });
      onEvent?.({ event: 'Progress', data: { chunkLength: 150 } });
      onEvent?.({ event: 'Finished' });
    }),
  };
}

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

describe('desktop updater', () => {
  beforeEach(() => {
    checkMock.mockReset();
    relaunchMock.mockClear();
    (window as any).__TAURI_INTERNALS__ = {};
  });

  afterEach(async () => {
    await discardPendingUpdate();
    delete (window as any).__TAURI_INTERNALS__;
  });

  it('reports unsupported outside the desktop app', async () => {
    delete (window as any).__TAURI_INTERNALS__;
    expect(isUpdaterSupported()).toBe(false);
    expect(await checkForUpdates()).toEqual({ status: 'unsupported' });
    expect(checkMock).not.toHaveBeenCalled();
  });

  it('reports up to date when the endpoint has no newer version', async () => {
    checkMock.mockResolvedValue(null);
    expect(await checkForUpdates()).toEqual({ status: 'up-to-date' });
  });

  it('returns update metadata and installs with progress, then relaunches', async () => {
    const update = fakeUpdate();
    checkMock.mockResolvedValue(update);
    const result = await checkForUpdates();
    expect(result).toEqual({
      status: 'available',
      update: { version: '1.1.0', currentVersion: '1.0.0', date: '2027-01-01', notes: 'Bug fixes' },
    });
    const progress: Array<number | null> = [];
    await installPendingUpdate((p) => progress.push(p.total ? Math.round((p.downloaded / p.total) * 100) : null));
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([0, 25, 100, 100]);
    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces endpoint errors instead of throwing', async () => {
    checkMock.mockRejectedValue(new Error('network down'));
    expect(await checkForUpdates()).toEqual({ status: 'error', message: 'network down' });
  });

  it('refuses to install when no update is pending', async () => {
    await expect(installPendingUpdate()).rejects.toThrow(/No update/);
  });
});

describe('Settings About update controls', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    checkMock.mockReset();
    relaunchMock.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    await discardPendingUpdate();
    delete (window as any).__TAURI_INTERNALS__;
  });

  it('hides update controls in the browser build', () => {
    delete (window as any).__TAURI_INTERNALS__;
    act(() => root.render(<SettingsDialog onClose={() => undefined} />));
    expect(container.querySelector('[data-testid="settings-updates"]')).toBeNull();
  });

  it('checks for updates on demand and offers to install an available one', async () => {
    (window as any).__TAURI_INTERNALS__ = { invoke: vi.fn(async () => null) };
    checkMock.mockResolvedValue(fakeUpdate('2.0.0'));
    act(() => root.render(<SettingsDialog onClose={() => undefined} />));
    const button = container.querySelector('[data-testid="settings-check-updates"]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(checkMock).not.toHaveBeenCalled();

    await act(async () => {
      button.click();
    });
    await flush();

    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="settings-update-status"]')?.textContent).toContain('2.0.0');
    const install = container.querySelector('[data-testid="settings-install-update"]') as HTMLButtonElement;
    expect(install).not.toBeNull();
    expect(container.querySelector('[data-testid="settings-update-notes"]')?.textContent).toBe('Bug fixes');

    await act(async () => {
      install.click();
    });
    await flush();
    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });

  it('shows an up-to-date message', async () => {
    (window as any).__TAURI_INTERNALS__ = { invoke: vi.fn(async () => null) };
    checkMock.mockResolvedValue(null);
    act(() => root.render(<SettingsDialog onClose={() => undefined} />));
    await act(async () => {
      (container.querySelector('[data-testid="settings-check-updates"]') as HTMLButtonElement).click();
    });
    await flush();
    expect(container.querySelector('[data-testid="settings-update-status"]')?.textContent).toMatch(/up to date/i);
  });
});
