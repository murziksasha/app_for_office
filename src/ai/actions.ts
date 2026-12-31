/**
 * AI assistant actions. Each action builds chat messages, streams the reply,
 * and (when it changes the file) returns a preview plus an apply function that
 * performs exactly one undoable edit.
 */
import type { EditorFacade } from '../extensions/facade';
import type { ChatMessage } from './transport';

export type AiActionId =
  | 'chat'
  | 'summarize'
  | 'rewrite'
  | 'shorten'
  | 'translate'
  | 'continue'
  | 'formula'
  | 'explainFormula'
  | 'slidesDraft';

export type TranslateTarget = 'en' | 'uk' | 'ru';

export const TRANSLATE_TARGETS: { id: TranslateTarget; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'uk', label: 'Українська' },
  { id: 'ru', label: 'Русский' },
];

export interface PreparedAction {
  id: AiActionId;
  messages: ChatMessage[];
  /** Short description of what will change, shown above the preview. */
  target?: string;
  /** Turns the reply into the text shown in the preview. */
  preview: (reply: string) => string;
  /** Applies the preview as one undoable step. Absent for read-only actions. */
  apply?: (previewText: string) => void;
}

const LANGUAGE_NAMES: Record<TranslateTarget, string> = { en: 'English', uk: 'Ukrainian', ru: 'Russian' };

const PLAIN = 'Reply with the resulting text only, without explanations, quotes, or Markdown code fences.';

export function stripFences(text: string): string {
  const trimmed = text.trim();
  const m = trimmed.match(/^\x60\x60\x60[a-zA-Z]*\n([\s\S]*?)\n?\x60\x60\x60$/);
  return (m ? m[1] : trimmed).trim();
}

/** Pulls a formula out of a model reply. */
export function extractFormula(reply: string): string {
  const text = stripFences(reply);
  const lines = text.split('\n').map((l) => l.split('\x60').join('').trim()).filter(Boolean);
  let line = lines.find((l) => l.startsWith('=')) || lines[0] || '';
  if (!line) return '';
  return line.startsWith('=') ? line : '=' + line;
}

export interface SlideDraft {
  title: string;
  bullets: string[];
  notes?: string;
}

/** Parses slide drafts from JSON (preferred) or from a Markdown-ish outline. */
export function parseSlideDrafts(reply: string): SlideDraft[] {
  const text = stripFences(reply);
  const start = text.indexOf('[');
  const objStart = text.indexOf('{');
  const jsonStart = start === -1 ? objStart : objStart === -1 ? start : Math.min(start, objStart);
  if (jsonStart !== -1) {
    const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
    try {
      const parsed = JSON.parse(text.slice(jsonStart, end + 1));
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.slides) ? parsed.slides : null;
      if (list) {
        return list
          .map((item: any) => ({
            title: String(item?.title ?? '').trim(),
            bullets: Array.isArray(item?.bullets)
              ? item.bullets.map((b: any) => String(b).trim()).filter(Boolean)
              : typeof item?.content === 'string'
                ? item.content.split('\n').map((s: string) => s.replace(/^[-*•]\s*/, '').trim()).filter(Boolean)
                : [],
            notes: item?.notes ? String(item.notes) : undefined,
          }))
          .filter((s: SlideDraft) => s.title || s.bullets.length);
      }
    } catch {
      // fall through to outline parsing
    }
  }
  const slides: SlideDraft[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = line.match(/^(?:#{1,4}\s+|(?:slide\s*)?\d+[.):]\s+)(.+)$/i);
    if (heading || (!/^[-*•]/.test(line) && slides.length === 0)) {
      slides.push({ title: (heading ? heading[1] : line).split('**').join('').trim(), bullets: [] });
    } else if (/^[-*•]/.test(line) && slides.length) {
      slides[slides.length - 1].bullets.push(line.replace(/^[-*•]\s*/, ''));
    } else if (slides.length) {
      slides[slides.length - 1].bullets.push(line);
    }
  }
  return slides;
}

export function formatSlideDrafts(slides: SlideDraft[]): string {
  return slides
    .map((s, i) => (i + 1) + '. ' + s.title + (s.bullets.length ? '\n' + s.bullets.map((b) => '   • ' + b).join('\n') : ''))
    .join('\n');
}

function selectionOrDocument(facade: EditorFacade): { text: string; range?: { from: number; to: number }; whole: boolean } {
  const sel = facade.documentSelection();
  if (!sel.empty && sel.text.trim()) return { text: sel.text, range: { from: sel.from, to: sel.to }, whole: false };
  return { text: facade.documentText(), whole: true };
}

export interface ActionInput {
  prompt?: string;
  target?: TranslateTarget;
  history?: ChatMessage[];
  includeContext?: boolean;
}

export function prepareAction(id: AiActionId, facade: EditorFacade, input: ActionInput = {}): PreparedAction {
  const kind = facade.kind();
  switch (id) {
    case 'chat': {
      const system: ChatMessage[] = [
        {
          role: 'system',
          content:
            'You are the assistant inside Folio, a local office app. Answer concisely. When the user writes in Ukrainian or Russian, answer in that language.',
        },
      ];
      if (input.includeContext !== false && kind !== 'none') {
        const context = facade.contextText();
        if (context.trim()) {
          system.push({
            role: 'system',
            content: 'Current ' + kind + ' "' + facade.activeInfo().fileName + '":\n"""\n' + context + '\n"""',
          });
        }
      }
      return {
        id,
        messages: [...system, ...(input.history || []), { role: 'user', content: input.prompt || '' }],
        preview: (reply) => reply.trim(),
      };
    }
    case 'summarize': {
      const text = kind === 'document' ? facade.documentText() : facade.contextText();
      if (!text.trim()) throw new Error('empty');
      return {
        id,
        messages: [
          { role: 'system', content: 'Summarize the text. Answer in the language of the text.' },
          { role: 'user', content: text },
        ],
        preview: (reply) => reply.trim(),
      };
    }
    case 'rewrite':
    case 'shorten':
    case 'translate': {
      if (kind !== 'document') throw new Error('wrongKind');
      const source = selectionOrDocument(facade);
      if (!source.text.trim()) throw new Error('empty');
      let instruction = 'Rewrite the text to improve clarity and flow, keeping its language and meaning.';
      if (id === 'shorten') instruction = 'Shorten the text, keeping its key points and language.';
      if (id === 'translate') instruction = 'Translate the text into ' + LANGUAGE_NAMES[input.target || 'en'] + '.';
      if (input.prompt?.trim() && id === 'rewrite') instruction += ' Extra instruction: ' + input.prompt.trim();
      return {
        id,
        target: source.whole ? 'whole' : 'selection',
        messages: [
          { role: 'system', content: instruction + ' ' + PLAIN },
          { role: 'user', content: source.text },
        ],
        preview: stripFences,
        apply: (previewText) => {
          if (source.whole) facade.replaceDocumentText(previewText);
          else facade.replaceDocumentSelection(previewText, source.range);
        },
      };
    }
    case 'continue': {
      if (kind !== 'document') throw new Error('wrongKind');
      const text = facade.documentText();
      return {
        id,
        messages: [
          { role: 'system', content: 'Continue writing the text in the same language and style. Write one to three paragraphs. ' + PLAIN },
          { role: 'user', content: (text.slice(-6000) || '(empty document)') + (input.prompt?.trim() ? '\n\nInstruction: ' + input.prompt.trim() : '') },
        ],
        preview: stripFences,
        apply: (previewText) => facade.appendDocumentText(previewText),
      };
    }
    case 'formula': {
      if (kind !== 'spreadsheet') throw new Error('wrongKind');
      const sel = facade.sheetSelection();
      const cell = facade.sheetCell(sel.row, sel.column);
      return {
        id,
        target: cell.address,
        messages: [
          {
            role: 'system',
            content:
              'Write a spreadsheet formula for cell ' + cell.address + ' on sheet "' + sel.sheetName +
              '". Use English function names, comma argument separators and A1 references. Reply with the formula only, starting with =.',
          },
          { role: 'user', content: 'Request: ' + (input.prompt || '') + '\n\nSheet contents (tab separated, formulas shown with their value):\n' + facade.sheetText(60, 20) },
        ],
        preview: extractFormula,
        apply: (previewText) => facade.setSheetCell(sel.row, sel.column, extractFormula(previewText)),
      };
    }
    case 'explainFormula': {
      if (kind !== 'spreadsheet') throw new Error('wrongKind');
      const sel = facade.sheetSelection();
      const cell = facade.sheetCell(sel.row, sel.column);
      if (!cell.formula) throw new Error('noFormula');
      return {
        id,
        target: cell.address,
        messages: [
          { role: 'system', content: 'Explain what this spreadsheet formula does, step by step, in plain language.' + (input.prompt ? ' ' + input.prompt : '') },
          { role: 'user', content: cell.address + ': ' + cell.formula + '\nCurrent value: ' + cell.value },
        ],
        preview: (reply) => reply.trim(),
      };
    }
    case 'slidesDraft': {
      if (kind !== 'presentation') throw new Error('wrongKind');
      return {
        id,
        messages: [
          {
            role: 'system',
            content:
              'Create a slide outline. Reply with JSON only: an array of objects {"title": string, "bullets": string[]}. Use 4 to 10 slides, 2 to 5 short bullets each.',
          },
          { role: 'user', content: input.prompt || '' },
        ],
        preview: (reply) => formatSlideDrafts(parseSlideDrafts(reply)),
        apply: (previewText) => {
          facade.appendSlides(parseSlideDrafts(previewText));
        },
      };
    }
  }
  throw new Error('unknown action');
}
