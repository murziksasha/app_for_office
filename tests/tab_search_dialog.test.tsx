import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TabSearchDialog } from '../src/shell/TabSearchDialog';
import type { EditorState } from '../src/types';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(input: HTMLInputElement, value: string) {
  const tracker = (input as any)._valueTracker;
  if (tracker) tracker.setValue('');
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const tabs: EditorState[] = [
  {
    id: 'doc-1',
    kind: 'document',
    fileName: 'Notes.docx',
    format: 'docx',
    isDirty: false,
    documentContent: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Budget line' }] }],
    },
  },
];

describe('TabSearchDialog', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('lists a match and reports the chosen file', () => {
    const onSelect = vi.fn();
    act(() => {
      root.render(<TabSearchDialog open tabs={tabs} onClose={() => {}} onSelect={onSelect} />);
    });

    const input = container.querySelector('[data-testid="tab-search-input"]') as HTMLInputElement;
    act(() => {
      setInputValue(input, 'budget');
    });

    const hit = container.querySelector('[data-testid="tab-search-hit-0"]') as HTMLButtonElement;
    expect(hit.textContent).toContain('Notes.docx');
    expect(hit.textContent).toContain('Budget line');

    act(() => {
      hit.click();
    });
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: 'doc-1', fileName: 'Notes.docx' }),
      'budget',
      false,
    );
  });
});
