import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { documentExtensions } from '../src/document/model';
import { EditorFacade, cellAddress, parseRange, type EditorHost } from '../src/extensions/facade';
import { extractFormula, parseSlideDrafts, prepareAction } from '../src/ai/actions';
import { setAiTransportForTests, type StreamRequest } from '../src/ai/transport';
import { DEFAULT_AI_SETTINGS } from '../src/ai/settings';
import { streamChat } from '../src/ai/transport';
import type { EditorState, PresentationModel } from '../src/types';

function makeDocEditor(text: string[]) {
  return new Editor({
    extensions: documentExtensions,
    content: { type: 'doc', content: text.map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) },
  });
}

function docHost(editor: Editor): EditorHost {
  const tab: EditorState = { id: 'd', kind: 'document', fileName: 'Doc', format: 'docx', isDirty: false };
  return {
    getActiveTab: () => tab,
    getDocumentEditor: () => editor,
    getWorkbook: () => null,
    getSlides: () => ({ presentation: null, index: 0, apply: null }),
    replaceActiveContent: () => undefined,
  };
}

/** Minimal FortuneSheet-like API with undo history. */
function fakeWorkbook(rows: any[][]) {
  const sheet: any = { name: 'Sheet1', id: 's1', status: 1, data: rows.map((r) => [...r]) };
  const undo: string[] = [];
  const snapshot = () => JSON.stringify(sheet.data);
  const api: any = {
    undo,
    getAllSheets: () => [sheet],
    getSelection: () => [{ row: [1, 1], column: [1, 1] }],
    setCellValue: (r: number, c: number, value: any) => {
      undo.push(snapshot());
      if (!sheet.data[r]) sheet.data[r] = [];
      sheet.data[r][c] = typeof value === 'string' && value.startsWith('=') ? { f: value, v: 0, m: '0' } : value;
    },
    batchCallApis: (calls: { name: string; args: any[] }[]) => {
      undo.push(snapshot());
      for (const call of calls) {
        const [r, c, value] = call.args;
        if (!sheet.data[r]) sheet.data[r] = [];
        sheet.data[r][c] = value;
      }
    },
    setCellValuesByRange: (data: any[][], range: any) => {
      undo.push(snapshot());
      data.forEach((row, i) => row.forEach((v, j) => {
        const r = range.row[0] + i;
        const c = range.column[0] + j;
        if (!sheet.data[r]) sheet.data[r] = [];
        sheet.data[r][c] = v;
      }));
    },
    undoOnce: () => {
      const prev = undo.pop();
      if (prev) sheet.data = JSON.parse(prev);
    },
  };
  return { api, sheet };
}

function sheetHost(api: any): EditorHost {
  const tab: EditorState = { id: 's', kind: 'spreadsheet', fileName: 'Book', format: 'xlsx', isDirty: false, spreadsheetData: [] };
  return {
    getActiveTab: () => tab,
    getDocumentEditor: () => null,
    getWorkbook: () => api,
    getSlides: () => ({ presentation: null, index: 0, apply: null }),
    replaceActiveContent: () => undefined,
  };
}

afterEach(() => setAiTransportForTests(null));

describe('editor facade', () => {
  it('maps columns and parses ranges', () => {
    expect(cellAddress(0, 0)).toBe('A1');
    expect(cellAddress(9, 27)).toBe('AB10');
    expect(parseRange('B2:A1')).toEqual({ r0: 0, c0: 0, r1: 1, c1: 1 });
    expect(parseRange('nope')).toBeNull();
  });

  it('replaces a document selection as one undo step', () => {
    const editor = makeDocEditor(['Hello brave world']);
    const facade = new EditorFacade(docHost(editor));
    editor.commands.setTextSelection({ from: 7, to: 12 });
    expect(facade.documentSelection().text).toBe('brave');
    facade.replaceDocumentSelection('calm');
    expect(facade.documentText()).toBe('Hello calm world');
    editor.commands.undo();
    expect(facade.documentText()).toBe('Hello brave world');
    editor.destroy();
  });

  it('replaces a selection with several paragraphs and undoes it at once', () => {
    const editor = makeDocEditor(['One two']);
    const facade = new EditorFacade(docHost(editor));
    editor.commands.setTextSelection({ from: 5, to: 8 });
    facade.replaceDocumentSelection('два\nтри');
    expect(facade.documentText()).toBe('One \nдва\nтри');
    editor.commands.undo();
    expect(facade.documentText()).toBe('One two');
    editor.destroy();
  });

  it('appends continued text as one undo step', () => {
    const editor = makeDocEditor(['Start.']);
    const facade = new EditorFacade(docHost(editor));
    facade.appendDocumentText('More text.');
    expect(facade.documentText()).toContain('More text.');
    editor.commands.undo();
    expect(facade.documentText()).toBe('Start.');
    editor.destroy();
  });

  it('writes a formula into the selected cell', () => {
    const { api, sheet } = fakeWorkbook([[{ v: 'Item' }], [{ v: 2 }, { v: 3 }]]);
    const facade = new EditorFacade(sheetHost(api));
    const sel = facade.sheetSelection();
    expect(sel.range).toBe('B2');
    facade.setSheetCell(sel.row, sel.column, '=SUM(A2:A2)');
    expect(sheet.data[1][1].f).toBe('=SUM(A2:A2)');
    expect(facade.sheetCell(1, 1).formula).toBe('=SUM(A2:A2)');
    api.undoOnce();
    expect(sheet.data[1][1]).toEqual({ v: 3 });
  });

  it('appends slides through the slide editor as one undo step', () => {
    let model: PresentationModel = { title: 'P', slides: [{ id: 'a', elements: [{ id: 'e', type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'Intro' }] }] };
    const history: PresentationModel[] = [];
    const tab: EditorState = { id: 'p', kind: 'presentation', fileName: 'P', format: 'pptx', isDirty: false, presentationData: model };
    const facade = new EditorFacade({
      getActiveTab: () => tab,
      getDocumentEditor: () => null,
      getWorkbook: () => null,
      getSlides: () => ({
        presentation: model,
        index: 0,
        apply: (next) => {
          history.push(model);
          model = next;
          return true;
        },
      }),
      replaceActiveContent: () => undefined,
    });
    expect(facade.slidesOutline()[0].title).toBe('Intro');
    expect(facade.appendSlides([{ title: 'Agenda', bullets: ['One', 'Two'] }, { title: 'End' }])).toBe(2);
    expect(model.slides).toHaveLength(3);
    expect(model.slides[1].elements[1].text).toBe('• One\n• Two');
    expect(history).toHaveLength(1);
  });
});

describe('AI actions with a mocked provider', () => {
  function reply(text: string) {
    const requests: StreamRequest[] = [];
    setAiTransportForTests(async (request, handlers) => {
      requests.push(request);
      handlers.onStatus?.(200);
      handlers.onChunk('data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\ndata: [DONE]\n\n');
    });
    return requests;
  }

  it('rewrites the selection only after the preview is applied', async () => {
    const editor = makeDocEditor(['Hello brave world']);
    const facade = new EditorFacade(docHost(editor));
    editor.commands.setTextSelection({ from: 7, to: 12 });
    const requests = reply('\u0060\u0060\u0060\ncalm\u0060\u0060\u0060');
    const action = prepareAction('rewrite', facade);
    expect(action.target).toBe('selection');
    const text = action.preview(await streamChat(DEFAULT_AI_SETTINGS, action.messages));
    expect(text).toBe('calm');
    expect(facade.documentText()).toBe('Hello brave world');
    action.apply!(text);
    expect(facade.documentText()).toBe('Hello calm world');
    const body = JSON.parse(requests[0].body!);
    expect(body.messages[1].content).toBe('brave');
    editor.commands.undo();
    expect(facade.documentText()).toBe('Hello brave world');
    editor.destroy();
  });

  it('translates into the chosen language', async () => {
    const editor = makeDocEditor(['Good morning']);
    const facade = new EditorFacade(docHost(editor));
    const requests = reply('Доброго ранку');
    const action = prepareAction('translate', facade, { target: 'uk' });
    expect(action.target).toBe('whole');
    const text = action.preview(await streamChat(DEFAULT_AI_SETTINGS, action.messages));
    expect(action.messages[0].content).toContain('Ukrainian');
    action.apply!(text);
    expect(facade.documentText()).toBe('Доброго ранку');
    expect(requests).toHaveLength(1);
    editor.destroy();
  });

  it('summarizes without offering an edit', async () => {
    const editor = makeDocEditor(['Long text']);
    const facade = new EditorFacade(docHost(editor));
    reply('Short.');
    const action = prepareAction('summarize', facade);
    expect(action.apply).toBeUndefined();
    expect(action.preview(await streamChat(DEFAULT_AI_SETTINGS, action.messages))).toBe('Short.');
    editor.destroy();
  });

  it('includes document context in chat when enabled', () => {
    const editor = makeDocEditor(['Secret plan']);
    const facade = new EditorFacade(docHost(editor));
    const withCtx = prepareAction('chat', facade, { prompt: 'What is this?', includeContext: true });
    expect(JSON.stringify(withCtx.messages)).toContain('Secret plan');
    const without = prepareAction('chat', facade, { prompt: 'What is this?', includeContext: false });
    expect(JSON.stringify(without.messages)).not.toContain('Secret plan');
    editor.destroy();
  });

  it('writes a formula from natural language into the selected cell', async () => {
    const { api, sheet } = fakeWorkbook([[{ v: 1 }], [{ v: 2 }]]);
    api.getSelection = () => [{ row: [2, 2], column: [0, 0] }];
    const facade = new EditorFacade(sheetHost(api));
    reply('Sure:\n\u0060=SUM(A1:A2)\u0060');
    const action = prepareAction('formula', facade, { prompt: 'sum of the column' });
    expect(action.target).toBe('A3');
    const text = action.preview(await streamChat(DEFAULT_AI_SETTINGS, action.messages));
    expect(text).toBe('=SUM(A1:A2)');
    action.apply!(text);
    expect(sheet.data[2][0].f).toBe('=SUM(A1:A2)');
  });

  it('explains a formula and refuses cells without one', () => {
    const { api } = fakeWorkbook([[{ f: '=A2*2', v: 4, m: '4' }]]);
    api.getSelection = () => [{ row: [0, 0], column: [0, 0] }];
    const facade = new EditorFacade(sheetHost(api));
    const action = prepareAction('explainFormula', facade);
    expect(action.apply).toBeUndefined();
    expect(action.messages[1].content).toContain('=A2*2');
    api.getSelection = () => [{ row: [5, 5], column: [5, 5] }];
    expect(() => prepareAction('explainFormula', facade)).toThrow('noFormula');
  });

  it('rejects document actions on other kinds', () => {
    const { api } = fakeWorkbook([[]]);
    const facade = new EditorFacade(sheetHost(api));
    expect(() => prepareAction('rewrite', facade)).toThrow('wrongKind');
  });

  it('parses slide drafts from JSON and outlines', () => {
    expect(parseSlideDrafts('\u0060\u0060\u0060json\n[{"title":"A","bullets":["x"]}]\n\u0060\u0060\u0060')).toEqual([{ title: 'A', bullets: ['x'], notes: undefined }]);
    expect(parseSlideDrafts('1. Intro\n- Hello\n2. End')).toEqual([
      { title: 'Intro', bullets: ['Hello'] },
      { title: 'End', bullets: [] },
    ]);
    expect(extractFormula('The formula is\n=AVERAGE(B2:B9)')).toBe('=AVERAGE(B2:B9)');
  });

  it('drafts slides and applies them together', async () => {
    let model: PresentationModel = { title: 'P', slides: [] };
    const apply = vi.fn((next: PresentationModel) => {
      model = next;
      return true;
    });
    const tab: EditorState = { id: 'p', kind: 'presentation', fileName: 'P', format: 'pptx', isDirty: false };
    const facade = new EditorFacade({
      getActiveTab: () => tab,
      getDocumentEditor: () => null,
      getWorkbook: () => null,
      getSlides: () => ({ presentation: model, index: 0, apply }),
      replaceActiveContent: () => undefined,
    });
    reply('[{"title":"Kickoff","bullets":["Goals"]},{"title":"Plan","bullets":["Steps","Owners"]}]');
    const action = prepareAction('slidesDraft', facade, { prompt: 'project kickoff' });
    const preview = action.preview(await streamChat(DEFAULT_AI_SETTINGS, action.messages));
    expect(preview).toContain('1. Kickoff');
    expect(preview).toContain('• Owners');
    expect(apply).not.toHaveBeenCalled();
    action.apply!(preview);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(model.slides.map((s) => s.title)).toEqual(['Kickoff', 'Plan']);
  });
});
