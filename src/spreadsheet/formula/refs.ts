export interface CellRef {
  sheet?: string;
  /** Inclusive end sheet. Cells are taken from every tab between `sheet` and `sheetTo`. */
  sheetTo?: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  range: boolean;
}

/** Tabs from `start` through `end`, in workbook order. Missing names return null. */
export function sheetsInSpan<T extends { name: string }>(sheets: T[], start: string, end: string): T[] | null {
  const a = sheets.findIndex((sheet) => sheet.name === start);
  const b = sheets.findIndex((sheet) => sheet.name === end);
  if (a < 0 || b < 0) return null;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return sheets.slice(lo, hi + 1);
}

function splitSheetSpan(name: string): { start: string; end: string } | null {
  const at = name.indexOf(':');
  if (at <= 0 || at !== name.lastIndexOf(':') || at === name.length - 1) return null;
  return { start: name.slice(0, at), end: name.slice(at + 1) };
}

export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function readCell(input: string, start: number): { r: number; c: number; next: number } | null {
  const match = /^\$?([A-Za-z]+)\$?(\d+)/.exec(input.slice(start));
  if (!match) return null;
  return { c: columnIndex(match[1]), r: Number(match[2]) - 1, next: start + match[0].length };
}

function readQuotedSheet(input: string, start: number): { name: string; next: number } | null {
  if (input[start] !== "'") return null;
  let i = start + 1;
  let name = '';
  let closed = false;
  while (i < input.length) {
    if (input[i] === "'") {
      if (input[i + 1] === "'") {
        name += "'";
        i += 2;
        continue;
      }
      closed = true;
      i += 1;
      break;
    }
    name += input[i];
    i += 1;
  }
  if (!closed || input[i] !== '!') return null;
  return { name, next: i + 1 };
}

/** Reads one A1 reference, including a quoted sheet name or a sheet span, starting at `start`. */
export function readRefAt(input: string, start: number): { ref: CellRef; next: number } | '3d' | null {
  let i = start;
  let sheet: string | undefined;
  let sheetTo: string | undefined;
  if (input[i] === "'") {
    const quoted = readQuotedSheet(input, i);
    if (!quoted) return null;
    if (quoted.name.includes(':')) {
      const span = splitSheetSpan(quoted.name);
      if (!span) return '3d';
      sheet = span.start;
      sheetTo = span.end;
    } else {
      sheet = quoted.name;
    }
    i = quoted.next;
  } else {
    const ident = /^[A-Za-z\u00C0-\uFFFF_][A-Za-z0-9\u00C0-\uFFFF_.]*/.exec(input.slice(i));
    const identEnd = ident ? i + ident[0].length : i;
    if (ident && input[identEnd] === '!') {
      sheet = ident[0];
      i = identEnd + 1;
    } else if (ident && input[identEnd] === ':') {
      const second = /^[A-Za-z\u00C0-\uFFFF_][A-Za-z0-9\u00C0-\uFFFF_.]*/.exec(input.slice(identEnd + 1));
      if (second && input[identEnd + 1 + second[0].length] === '!') {
        sheet = ident[0];
        sheetTo = second[0];
        i = identEnd + 1 + second[0].length + 1;
      }
    }
  }

  const first = readCell(input, i);
  if (!first) return null;
  let next = first.next;
  let r2 = first.r;
  let c2 = first.c;
  let range = false;
  if (input[next] === ':') {
    const second = readCell(input, next + 1);
    if (!second) return null;
    range = true;
    next = second.next;
    r2 = second.r;
    c2 = second.c;
  }
  return {
    ref: {
      sheet,
      sheetTo,
      r1: Math.min(first.r, r2),
      c1: Math.min(first.c, c2),
      r2: Math.max(first.r, r2),
      c2: Math.max(first.c, c2),
      range: range || first.r !== r2 || first.c !== c2,
    },
    next,
  };
}

/** Parses a whole reference such as `Справочники!$C$6:$C$10` or `A1`. */
export function parseSheetRange(text: string): CellRef | null {
  const trimmed = text.trim().replace(/^=/, '');
  const read = readRefAt(trimmed, 0);
  if (!read || read === '3d' || read.next !== trimmed.length) return null;
  return read.ref;
}

/** A span of sheets (`'1:31'!A1` or `Day1:Day31!A1`). */
export function formulaHas3D(formula: string): boolean {
  if (/'(?:[^']|'')*:[^']*'!/.test(formula)) return true;
  return /(?:^|[^A-Za-z0-9_\u00C0-\uFFFF.'])[A-Za-z\u00C0-\uFFFF_][A-Za-z0-9\u00C0-\uFFFF_.]*:[A-Za-z\u00C0-\uFFFF_][A-Za-z0-9\u00C0-\uFFFF_.]*!/.test(formula);
}
