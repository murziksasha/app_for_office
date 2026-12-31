import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RecoveryDialog } from '../src/shell/RecoveryDialog';
import { SettingsDialog } from '../src/shell/SettingsDialog';
import { readAutosaveSettings } from '../src/recovery/settings';
import type { RecoverySnapshot } from '../src/recovery/snapshot';
import '../src/i18n/instance';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, name: string): RecoverySnapshot => ({
  version: 1,
  id,
  owner: 'main',
  name,
  kind: 'document',
  format: 'docx',
  updatedAt: Date.UTC(2026, 11, 31, 10, 0),
  contentHash: 'h',
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  localStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
});

const click = (el: Element) => act(() => (el as HTMLElement).click());

describe('recovery dialog', () => {
  it('lists recoverable files and wires Restore and Discard', () => {
    const onRestore = vi.fn();
    const onDiscard = vi.fn();
    act(() =>
      root.render(
        <RecoveryDialog
          items={[item('a', 'Report.docx'), item('b', 'Budget.xlsx')]}
          onRestore={onRestore}
          onDiscard={onDiscard}
          onRestoreAll={() => {}}
          onDiscardAll={() => {}}
          onClose={() => {}}
        />
      )
    );
    expect(container.querySelector('[data-testid="recovery-dialog"]')).toBeTruthy();
    const rows = container.querySelectorAll('[data-testid="recovery-item"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Report.docx');
    const buttonsOf = (row: Element, label: string) =>
      [...row.querySelectorAll('button')].find((b) => b.textContent === label)!;
    click(buttonsOf(rows[1], 'Restore'));
    expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
    click(buttonsOf(rows[0], 'Discard'));
    expect(onDiscard).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });
});

describe('autosave settings UI', () => {
  it('changes autosave preferences from Settings', () => {
    act(() => root.render(<SettingsDialog onClose={() => {}} />));
    const enabled = container.querySelector('[data-testid="settings-autosave-enabled"]') as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    const interval = container.querySelector('[data-testid="settings-autosave-interval"]') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(interval, '45');
      interval.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => interval.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    click(container.querySelector('[data-testid="settings-autosave-original"]')!);
    expect(readAutosaveSettings().saveToOriginal).toBe(true);
    expect(readAutosaveSettings().intervalSec).toBe(45);
    click(enabled);
    expect(readAutosaveSettings().enabled).toBe(false);
  });
});
