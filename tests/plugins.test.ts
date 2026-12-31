import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { documentExtensions } from '../src/document/model';
import { EditorFacade, type EditorHost } from '../src/extensions/facade';
import { loadPluginFromFiles, parseManifest } from '../src/plugins/manifest';
import { handleRpcCall, isRpcRequest, PermissionError, respondToRpc, RPC_TAG } from '../src/plugins/host';
import { PluginSandbox, sandboxHtml, SANDBOX_CSP } from '../src/plugins/sandbox';
import type { FolioPluginPermission } from '../src/plugins/api';
import type { EditorState } from '../src/types';

const examples = path.resolve(__dirname, '../examples/plugins');
function exampleFiles(name: string) {
  return ['folio-plugin.json', 'plugin.js'].map((file) => ({
    path: name + '/' + file,
    text: readFileSync(path.join(examples, name, file), 'utf8'),
  }));
}

function makeDocEditor(lines: string[]) {
  return new Editor({
    extensions: documentExtensions,
    content: { type: 'doc', content: lines.map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) },
  });
}

function docFacade(editor: Editor) {
  const tab: EditorState = { id: 'd', kind: 'document', fileName: 'Doc', format: 'docx', isDirty: false };
  const host: EditorHost = {
    getActiveTab: () => tab,
    getDocumentEditor: () => editor,
    getWorkbook: () => null,
    getSlides: () => ({ presentation: null, index: 0, apply: null }),
    replaceActiveContent: () => undefined,
  };
  return new EditorFacade(host);
}

function fakeWorkbook(rows: any[][], selection: { row: number[]; column: number[] }) {
  const sheet: any = { name: 'Sheet1', id: 's1', status: 1, data: rows.map((r) => [...r]) };
  const batches: number[] = [];
  const api: any = {
    batches,
    getAllSheets: () => [sheet],
    getSelection: () => [selection],
    setCellValue: (r: number, c: number, value: any) => {
      if (!sheet.data[r]) sheet.data[r] = [];
      sheet.data[r][c] = value;
    },
    batchCallApis: (calls: { args: any[] }[]) => {
      batches.push(calls.length);
      for (const call of calls) api.setCellValue(call.args[0], call.args[1], call.args[2]);
    },
  };
  return { api, sheet };
}

function sheetFacade(api: any) {
  const tab: EditorState = { id: 's', kind: 'spreadsheet', fileName: 'Book', format: 'xlsx', isDirty: false, spreadsheetData: [] };
  return new EditorFacade({
    getActiveTab: () => tab,
    getDocumentEditor: () => null,
    getWorkbook: () => api,
    getSlides: () => ({ presentation: null, index: 0, apply: null }),
    replaceActiveContent: () => undefined,
  });
}

const sandboxes: PluginSandbox[] = [];
afterEach(() => {
  sandboxes.splice(0).forEach((s) => s.dispose());
});

describe('plugin manifest', () => {
  it('accepts the example manifests, including a top-level folder', () => {
    const loaded = loadPluginFromFiles(exampleFiles('word-counter'));
    expect(loaded.manifest.id).toBe('word-counter');
    expect(loaded.manifest.apiVersion).toBe(1);
    expect(loaded.code).toContain('folio.ribbon.addButton');
  });

  it('rejects bad ids, unknown permissions, and unsupported API versions', () => {
    expect(() => parseManifest('{"id":"Bad Id","name":"x","version":"1","apiVersion":1}')).toThrow(/id/);
    expect(() => parseManifest('{"id":"ok-id","name":"x","version":"1","apiVersion":1,"permissions":["fs:all"]}')).toThrow(/permission/);
    expect(() => parseManifest('{"id":"ok-id","name":"x","version":"1","apiVersion":2}')).toThrow(/API version/);
    expect(() => parseManifest('{"id":"ok-id","name":"x","version":"1","apiVersion":1,"main":"../evil.js"}')).toThrow(/relative/);
    expect(() => loadPluginFromFiles([{ path: 'plugin.js', text: '' }])).toThrow(/not found/);
  });
});

describe('plugin RPC and permissions', () => {
  it('recognizes only well-formed RPC requests', () => {
    expect(isRpcRequest({ tag: RPC_TAG, type: 'call', id: 1, method: 'app.getActive', args: [] })).toBe(true);
    expect(isRpcRequest({ tag: 'other', type: 'call', id: 1, method: 'x', args: [] })).toBe(false);
    expect(isRpcRequest({ tag: RPC_TAG, type: 'call', id: '1', method: 'x', args: [] })).toBe(false);
  });

  it('allows declared permissions and denies the rest', async () => {
    const editor = makeDocEditor(['one two three']);
    const facade = docFacade(editor);
    const readOnly = { owner: 'p', permissions: ['document:read'] as FolioPluginPermission[], facade };
    expect(await handleRpcCall(readOnly, 'document.getText', [])).toBe('one two three');
    await expect(handleRpcCall(readOnly, 'document.replaceAll', ['x'])).rejects.toBeInstanceOf(PermissionError);
    expect(facade.documentText()).toBe('one two three');
    await expect(handleRpcCall(readOnly, 'sheet.getSelection', [])).rejects.toThrow(/sheet:read/);
    const writer = { ...readOnly, permissions: ['document:write'] as FolioPluginPermission[] };
    await handleRpcCall(writer, 'document.replaceAll', ['changed']);
    expect(facade.documentText()).toBe('changed');
    editor.destroy();
  });

  it('rejects unknown methods, including prototype names', async () => {
    const editor = makeDocEditor(['a']);
    const facade = docFacade(editor);
    const options = { owner: 'p', permissions: [] as FolioPluginPermission[], facade };
    await expect(handleRpcCall(options, 'fs.readFile', [])).rejects.toThrow(/Unknown/);
    await expect(handleRpcCall(options, 'toString', [])).rejects.toThrow(/Unknown/);
    await expect(handleRpcCall(options, '__proto__', [])).rejects.toThrow(/Unknown/);
    expect(await handleRpcCall(options, 'app.getActive', [])).toEqual({ kind: 'document', fileName: 'Doc' });
    editor.destroy();
  });

  it('validates arguments and returns errors as RPC responses', async () => {
    const editor = makeDocEditor(['a']);
    const facade = docFacade(editor);
    const options = { owner: 'p', permissions: ['document:write'] as FolioPluginPermission[], facade };
    const bad = await respondToRpc(options, { tag: RPC_TAG, type: 'call', id: 7, method: 'document.insertText', args: [{ evil: true }] });
    expect(bad).toMatchObject({ id: 7, ok: false });
    expect(bad.error).toMatch(/string/);
    editor.destroy();
  });

  it('registers ribbon buttons only with ui:ribbon', async () => {
    const editor = makeDocEditor(['a']);
    const registerButton = vi.fn();
    const base = { owner: 'p', facade: docFacade(editor), registerButton };
    await expect(handleRpcCall({ ...base, permissions: [] }, 'ribbon.addButton', [{ id: 'x', label: 'X' }])).rejects.toThrow(/ui:ribbon/);
    await handleRpcCall({ ...base, permissions: ['ui:ribbon'] }, 'ribbon.addButton', [{ id: 'x', label: 'X', kinds: ['document', 'bogus'] }]);
    expect(registerButton).toHaveBeenCalledWith(expect.objectContaining({ owner: 'p', id: 'x', label: 'X', kinds: ['document'] }));
    editor.destroy();
  });
});

describe('plugin sandbox', () => {
  it('uses a sandboxed iframe without same-origin access and blocks network via CSP', () => {
    const editor = makeDocEditor(['a']);
    const sandbox = new PluginSandbox({ owner: 'p', permissions: [], facade: docFacade(editor) });
    sandboxes.push(sandbox);
    const iframe = document.querySelector('iframe[data-folio-plugin="p"]')!;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(SANDBOX_CSP).toContain("connect-src 'none'");
    expect(sandboxHtml()).toContain('Content-Security-Policy');
    editor.destroy();
  });

  it('ignores RPC messages that do not come from its own frame', async () => {
    const editor = makeDocEditor(['keep']);
    const facade = docFacade(editor);
    const sandbox = new PluginSandbox({ owner: 'p', permissions: ['document:write'], facade });
    sandboxes.push(sandbox);
    window.dispatchEvent(
      new MessageEvent('message', { data: { tag: RPC_TAG, type: 'call', id: 1, method: 'document.replaceAll', args: ['hacked'] }, source: window })
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(facade.documentText()).toBe('keep');
    editor.destroy();
  });
});

describe('example plugins (executed against the facade with manifest permissions)', () => {
  /** Runs example code with a folio object that goes through the same permission checks as the RPC host. */
  function folioFor(facade: EditorFacade, permissions: FolioPluginPermission[], buttons: Record<string, () => any>, notes: string[]) {
    const call = (method: string) => (...args: unknown[]) => handleRpcCall({ owner: 'example', permissions, facade, notify: (m) => notes.push(m) }, method, args);
    return {
      app: { getActive: call('app.getActive') },
      document: { getText: call('document.getText'), getSelection: call('document.getSelection') },
      slides: { getOutline: call('slides.getOutline') },
      sheet: { getSelection: call('sheet.getSelection'), setCells: call('sheet.setCells') },
      ui: { notify: call('ui.notify') },
      ribbon: {
        addButton: async (button: any) => {
          buttons[button.id] = button.onClick;
          return handleRpcCall({ owner: 'example', permissions, facade, registerButton: () => undefined }, 'ribbon.addButton', [
            { id: button.id, label: button.label, kinds: button.kinds },
          ]);
        },
      },
    };
  }

  it('word counter counts the document and reports it', async () => {
    const loaded = loadPluginFromFiles(exampleFiles('word-counter'));
    const editor = makeDocEditor(['Hello brave new world', 'Another line']);
    const buttons: Record<string, () => any> = {};
    const notes: string[] = [];
    new Function('folio', loaded.code)(folioFor(docFacade(editor), loaded.manifest.permissions, buttons, notes));
    await buttons.count();
    expect(notes[0]).toBe('Words in document: 6 (characters without spaces: 29)');
    editor.destroy();
  });

  it('word counter cannot write because it has no write permission', async () => {
    const loaded = loadPluginFromFiles(exampleFiles('word-counter'));
    const editor = makeDocEditor(['x']);
    const facade = docFacade(editor);
    await expect(
      handleRpcCall({ owner: 'word-counter', permissions: loaded.manifest.permissions, facade }, 'document.replaceAll', ['y'])
    ).rejects.toThrow(/document:write/);
    editor.destroy();
  });

  it('sheet fill series continues the step down the selection in one batch', async () => {
    const loaded = loadPluginFromFiles(exampleFiles('sheet-fill-series'));
    const { api, sheet } = fakeWorkbook([[{ v: 2, m: '2' }], [{ v: 5, m: '5' }], [], [], []], { row: [0, 4], column: [0, 0] });
    const buttons: Record<string, () => any> = {};
    const notes: string[] = [];
    new Function('folio', loaded.code)(folioFor(sheetFacade(api), loaded.manifest.permissions, buttons, notes));
    await buttons.fill();
    expect([0, 1, 2, 3, 4].map((r) => sheet.data[r]?.[0]?.v)).toEqual([2, 5, 8, 11, 14]);
    expect(api.batches).toEqual([3]);
    expect(notes[0]).toContain('step 3');
  });

  it('sheet fill series asks for a bigger selection', async () => {
    const loaded = loadPluginFromFiles(exampleFiles('sheet-fill-series'));
    const { api } = fakeWorkbook([[{ v: 2, m: '2' }]], { row: [0, 0], column: [0, 0] });
    const buttons: Record<string, () => any> = {};
    const notes: string[] = [];
    new Function('folio', loaded.code)(folioFor(sheetFacade(api), loaded.manifest.permissions, buttons, notes));
    await buttons.fill();
    expect(notes[0]).toMatch(/at least two rows/);
  });
});
