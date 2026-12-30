import formulajs from '@formulajs/formulajs';
import type { FortuneCell, FortuneSheetData } from '../adapters';
import type { DefinedName } from '../names';
import { dateToSerial, formatCellValue, formatGeneral, isKnownNumberFormat, serialToDate } from '../numberFormat';
import { excelText } from './text';
import { formulaHas3D, parseSheetRange, readRefAt, sheetsInSpan, type CellRef } from './refs';

type Val = number | string | boolean | null;

type Ast =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'ref'; ref: CellRef }
  | { k: 'op'; op: string; args: Ast[] }
  | { k: 'call'; name: string; args: Ast[] }
  | { k: 'err'; v: string };

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'id'; v: string }
  | { t: 'ref'; ref: CellRef }
  | { t: 'op'; v: string }
  | { t: 'lp' }
  | { t: 'rp' }
  | { t: 'comma' }
  | { t: 'err'; v: string };

const ERRORS = /^#(REF!|VALUE!|NAME\?|CYCLE!|DIV\/0!|N\/A|NUM!|ERROR!)$/;

function isError(value: unknown): value is '#REF!' | '#VALUE!' | '#NAME?' | '#CYCLE!' | '#DIV/0!' | '#N/A' | '#NUM!' | '#ERROR!' {
  return typeof value === 'string' && ERRORS.test(value);
}

function fnBag(): Record<string, (...args: unknown[]) => unknown> {
  const raw = formulajs as unknown as Record<string, unknown> & { default?: Record<string, unknown> };
  const bag = raw.default && typeof raw.default === 'object' ? raw.default : raw;
  return bag as Record<string, (...args: unknown[]) => unknown>;
}

function tokenize(formula: string): Tok[] | string {
  const src = formula.startsWith('=') ? formula.slice(1) : formula;
  const tokens: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\n' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '"') {
      let text = '';
      i += 1;
      let closed = false;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            text += '"';
            i += 2;
            continue;
          }
          closed = true;
          i += 1;
          break;
        }
        text += src[i];
        i += 1;
      }
      if (!closed) return '#VALUE!';
      tokens.push({ t: 'str', v: text });
      continue;
    }
    const ref = readRefAt(src, i);
    if (ref === '3d') return '#REF!';
    if (ref && src[ref.next] !== '(') {
      tokens.push({ t: 'ref', ref: ref.ref });
      i = ref.next;
      continue;
    }
    const ident = /^[A-Za-z\u00C0-\uFFFF_][A-Za-z0-9\u00C0-\uFFFF_.]*/.exec(src.slice(i));
    if (ident) {
      tokens.push({ t: 'id', v: ident[0] });
      i += ident[0].length;
      continue;
    }
    const num = /^(\d+(\.\d+)?([eE][+-]?\d+)?)/.exec(src.slice(i));
    if (num) {
      tokens.push({ t: 'num', v: Number(num[1]) });
      i += num[1].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/^&=<>%'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ t: 'lp' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ t: 'rp' });
      i += 1;
      continue;
    }
    if (ch === ',' || ch === ';') {
      tokens.push({ t: 'comma' });
      i += 1;
      continue;
    }
    return '#NAME?';
  }
  return tokens;
}

class FormulaParser {
  private i = 0;

  constructor(private tokens: Tok[], private names: DefinedName[] = []) {}

  parse(): Ast {
    if (this.tokens.length === 0) return { k: 'err', v: '#VALUE!' };
    const ast = this.parseCompare();
    if (this.i < this.tokens.length) return { k: 'err', v: '#VALUE!' };
    return ast;
  }

  private peek(): Tok | undefined {
    return this.tokens[this.i];
  }

  private parseCompare(): Ast {
    let left = this.parseConcat();
    while (this.peek()?.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes((this.peek() as { v: string }).v)) {
      const op = (this.tokens[this.i] as { v: string }).v;
      this.i += 1;
      left = { k: 'op', op, args: [left, this.parseConcat()] };
    }
    return left;
  }

  private parseConcat(): Ast {
    let left = this.parseAdd();
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === '&') {
      this.i += 1;
      left = { k: 'op', op: '&', args: [left, this.parseAdd()] };
    }
    return left;
  }

  private parseAdd(): Ast {
    let left = this.parseMul();
    while (this.peek()?.t === 'op' && '+-'.includes((this.peek() as { v: string }).v)) {
      const op = (this.tokens[this.i] as { v: string }).v;
      this.i += 1;
      left = { k: 'op', op, args: [left, this.parseMul()] };
    }
    return left;
  }

  private parseMul(): Ast {
    let left = this.parseUnary();
    while (this.peek()?.t === 'op' && '*/'.includes((this.peek() as { v: string }).v)) {
      const op = (this.tokens[this.i] as { v: string }).v;
      this.i += 1;
      left = { k: 'op', op, args: [left, this.parseUnary()] };
    }
    return left;
  }

  private parseUnary(): Ast {
    const tok = this.peek();
    if (tok?.t === 'op' && (tok.v === '-' || tok.v === '+')) {
      this.i += 1;
      return { k: 'op', op: tok.v === '-' ? 'neg' : 'pos', args: [this.parseUnary()] };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Ast {
    const tok = this.peek();
    if (!tok) return { k: 'err', v: '#VALUE!' };
    if (tok.t === 'num') {
      this.i += 1;
      let node: Ast = { k: 'num', v: tok.v };
      if (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === '%') {
        this.i += 1;
        node = { k: 'op', op: '%', args: [node] };
      }
      return node;
    }
    if (tok.t === 'str') {
      this.i += 1;
      return { k: 'str', v: tok.v };
    }
    if (tok.t === 'ref') {
      this.i += 1;
      return { k: 'ref', ref: tok.ref };
    }
    if (tok.t === 'err') {
      this.i += 1;
      return { k: 'err', v: tok.v };
    }
    if (tok.t === 'id') {
      this.i += 1;
      const name = tok.v.toUpperCase();
      if (name === 'TRUE' || name === 'FALSE') return { k: 'bool', v: name === 'TRUE' };
      if (this.peek()?.t !== 'lp') return this.nameNode(tok.v);
      this.i += 1;
      const args: Ast[] = [];
      if (this.peek()?.t !== 'rp') {
        args.push(this.parseCompare());
        while (this.peek()?.t === 'comma') {
          this.i += 1;
          args.push(this.parseCompare());
        }
      }
      if (this.peek()?.t !== 'rp') return { k: 'err', v: '#VALUE!' };
      this.i += 1;
      return { k: 'call', name, args };
    }
    if (tok.t === 'lp') {
      this.i += 1;
      const inner = this.parseCompare();
      if (this.peek()?.t !== 'rp') return { k: 'err', v: '#VALUE!' };
      this.i += 1;
      return inner;
    }
    return { k: 'err', v: '#VALUE!' };
  }

  private nameNode(raw: string): Ast {
    const found = this.names.find((item) => item.name.toLowerCase() === raw.toLowerCase());
    if (!found) return { k: 'err', v: '#NAME?' };
    if (found.kind === 'const') {
      if (typeof found.value === 'number') return { k: 'num', v: found.value };
      if (typeof found.value === 'boolean') return { k: 'bool', v: found.value };
      return { k: 'str', v: found.value == null ? '' : String(found.value) };
    }
    const ref = parseSheetRange(found.ref || '');
    if (!ref) return { k: 'err', v: '#NAME?' };
    return { k: 'ref', ref };
  }
}

function walkRefs(ast: Ast, out: CellRef[]) {
  if (ast.k === 'ref') out.push(ast.ref);
  else if (ast.k === 'op' || ast.k === 'call') ast.args.forEach((arg) => walkRefs(arg, out));
}

function blank(value: Val | string): boolean {
  return value == null || value === '';
}

function asNumber(value: Val | string): number | string {
  if (isError(value)) return value;
  if (blank(value)) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return '#VALUE!';
}

function equal(a: Val | string, b: Val | string): boolean | string {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (blank(a) && blank(b)) return true;
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  const na = typeof a === 'number' ? a : typeof a === 'string' && a.trim() !== '' && Number.isFinite(Number(a)) ? Number(a) : null;
  const nb = typeof b === 'number' ? b : typeof b === 'string' && b.trim() !== '' && Number.isFinite(Number(b)) ? Number(b) : null;
  if (na != null && nb != null) return na === nb;
  return String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
}

function compare(op: string, a: Val | string, b: Val | string): boolean | string {
  if (op === '=') return equal(a, b);
  if (op === '<>') {
    const eq = equal(a, b);
    return typeof eq === 'string' ? eq : !eq;
  }
  const na = asNumber(a as Val);
  const nb = asNumber(b as Val);
  if (typeof na === 'string') return na;
  if (typeof nb === 'string') return nb;
  if (op === '<') return na < nb;
  if (op === '>') return na > nb;
  if (op === '<=') return na <= nb;
  return na >= nb;
}

interface EvalCtx {
  sheets: FortuneSheetData[];
  sheet: FortuneSheetData;
}

function sheetByName(ctx: EvalCtx, name: string | undefined): FortuneSheetData | undefined {
  if (!name) return ctx.sheet;
  return ctx.sheets.find((sheet) => sheet.name === name);
}

function cellVal(ctx: EvalCtx, ref: CellRef, r: number, c: number): Val | string {
  const sheet = sheetByName(ctx, ref.sheet);
  if (!sheet) return '#REF!';
  const cell = sheet.data?.[r]?.[c];
  if (!cell || cell.v == null || cell.v === '') return null;
  if (isError(cell.v)) return cell.v;
  if (typeof cell.v === 'number' || typeof cell.v === 'string' || typeof cell.v === 'boolean') return cell.v;
  return String(cell.v);
}

function rangeMatrix(ctx: EvalCtx, ref: CellRef): (Val | string)[][] | string {
  const sheet = sheetByName(ctx, ref.sheet);
  if (!sheet) return '#REF!';
  const rows: (Val | string)[][] = [];
  for (let r = ref.r1; r <= ref.r2; r += 1) {
    const row: (Val | string)[] = [];
    for (let c = ref.c1; c <= ref.c2; c += 1) row.push(cellVal(ctx, ref, r, c));
    rows.push(row);
  }
  return rows;
}

function evalAst(ast: Ast, ctx: EvalCtx): Val | string | (Val | string)[][] {
  if (ast.k === 'num') return ast.v;
  if (ast.k === 'str') return ast.v;
  if (ast.k === 'bool') return ast.v;
  if (ast.k === 'err') return ast.v;
  if (ast.k === 'ref') {
    if (ast.ref.range) return rangeMatrix(ctx, ast.ref);
    return cellVal(ctx, ast.ref, ast.ref.r1, ast.ref.c1);
  }
  if (ast.k === 'op') return evalOp(ast.op, ast.args, ctx);
  return evalCall(ast.name, ast.args, ctx);
}

function evalOp(op: string, args: Ast[], ctx: EvalCtx): Val | string {
  if (op === 'neg' || op === 'pos' || op === '%') {
    const value = evalAst(args[0], ctx);
    if (Array.isArray(value)) return '#VALUE!';
    const num = asNumber(value);
    if (typeof num === 'string') return num;
    if (op === 'neg') return -num;
    if (op === '%') return num / 100;
    return num;
  }
  const left = evalAst(args[0], ctx);
  const right = evalAst(args[1], ctx);
  if (Array.isArray(left) || Array.isArray(right)) return '#VALUE!';
  if (op === '&') {
    if (isError(left)) return left;
    if (isError(right)) return right;
    return `${left ?? ''}${right ?? ''}`;
  }
  if ('=<> <= >= <>'.includes(op) || op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const cmp = compare(op, left, right);
    return cmp;
  }
  const na = asNumber(left);
  const nb = asNumber(right);
  if (typeof na === 'string') return na;
  if (typeof nb === 'string') return nb;
  if (op === '+') return na + nb;
  if (op === '-') return na - nb;
  if (op === '*') return na * nb;
  if (op === '/') return nb === 0 ? '#DIV/0!' : na / nb;
  if (op === '^') return na ** nb;
  return '#VALUE!';
}

function scalar(value: Val | string | (Val | string)[][]): unknown {
  if (Array.isArray(value)) return value;
  if (value == null) return null;
  return value;
}

const SPAN_FNS = new Set(['SUM', 'COUNT', 'COUNTA', 'AVERAGE', 'MIN', 'MAX', 'SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS']);

function containsSpan(ast: Ast): boolean {
  if (ast.k === 'ref') return Boolean(ast.ref.sheetTo);
  if (ast.k === 'op' || ast.k === 'call') return ast.args.some(containsSpan);
  return false;
}

/** `keep` means a sheet span sits where a scalar is required, so the cached value stays. */
function spanClass(ast: Ast): 'none' | 'ok' | 'keep' {
  let any = false;
  let bad = false;
  const visit = (node: Ast, direct: boolean, parent: string | null) => {
    if (node.k === 'ref') {
      if (node.ref.sheetTo) {
        any = true;
        if (!(direct && parent && SPAN_FNS.has(parent))) bad = true;
      }
      return;
    }
    if (node.k === 'call') node.args.forEach((arg) => visit(arg, true, node.name));
    else if (node.k === 'op') node.args.forEach((arg) => visit(arg, false, parent));
  };
  visit(ast, false, null);
  if (!any) return 'none';
  return bad ? 'keep' : 'ok';
}

function cellOn(sheet: FortuneSheetData, r: number, c: number): Val | string {
  const cell = sheet.data?.[r]?.[c];
  if (!cell || cell.v == null || cell.v === '') return null;
  if (isError(cell.v)) return cell.v;
  if (typeof cell.v === 'number' || typeof cell.v === 'string' || typeof cell.v === 'boolean') return cell.v;
  return String(cell.v);
}

function cellsOf(ctx: EvalCtx, ref: CellRef): (Val | string)[] | string {
  let book: FortuneSheetData[];
  if (ref.sheetTo) {
    const span = sheetsInSpan(ctx.sheets, ref.sheet || '', ref.sheetTo);
    if (!span) return '#REF!';
    book = span;
  } else {
    const sheet = sheetByName(ctx, ref.sheet);
    if (!sheet) return '#REF!';
    book = [sheet];
  }
  const values: (Val | string)[] = [];
  for (const sheet of book) {
    for (let r = ref.r1; r <= ref.r2; r += 1) {
      for (let c = ref.c1; c <= ref.c2; c += 1) values.push(cellOn(sheet, r, c));
    }
  }
  return values;
}

function matrixOf(ctx: EvalCtx, ref: CellRef): (Val | string)[][] | string {
  if (ref.sheetTo) return '#VALUE!';
  const sheet = sheetByName(ctx, ref.sheet);
  if (!sheet) return '#REF!';
  const rows: (Val | string)[][] = [];
  for (let r = ref.r1; r <= ref.r2; r += 1) {
    const row: (Val | string)[] = [];
    for (let c = ref.c1; c <= ref.c2; c += 1) row.push(cellOn(sheet, r, c));
    rows.push(row);
  }
  return rows;
}

interface Flat {
  values: (Val | string)[];
  scalar: boolean;
}

function flattenArg(ast: Ast, ctx: EvalCtx): Flat | string {
  if (ast.k === 'ref') {
    const values = cellsOf(ctx, ast.ref);
    if (typeof values === 'string') return values;
    return { values, scalar: false };
  }
  const value = evalAst(ast, ctx);
  if (typeof value === 'string' && isError(value)) return value;
  if (Array.isArray(value)) return { values: (value as (Val | string)[][]).flat(), scalar: false };
  return { values: [value as Val], scalar: true };
}

function numbersIn(flat: Flat): number[] | string {
  const nums: number[] = [];
  for (const value of flat.values) {
    if (isError(value)) return value;
    if (flat.scalar) {
      const n = asNumber(value);
      if (typeof n === 'string') return n;
      nums.push(n);
    } else if (typeof value === 'number') nums.push(value);
  }
  return nums;
}

function wildcardEq(value: Val | string, pattern: string): boolean {
  const text = String(value ?? '').toLowerCase();
  let source = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '~' && i + 1 < pattern.length) {
      source += pattern[i + 1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      i += 1;
      continue;
    }
    if (ch === '*') source += '.*';
    else if (ch === '?') source += '.';
    else source += ch.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${source}$`).test(text);
}

function criteriaMatch(value: Val | string, criteria: Val | string): boolean {
  if (isError(value)) return false;
  if (typeof criteria === 'number') {
    if (value == null || value === '') return criteria === 0;
    return typeof value === 'number' && value === criteria;
  }
  if (typeof criteria === 'boolean') return value === criteria;
  if (criteria == null || criteria === '') return value == null || value === '';
  const text = String(criteria);
  const op = /^(<=|>=|<>|=|<|>)/.exec(text);
  if (!op) return wildcardEq(value, text);
  const rhs = text.slice(op[1].length);
  const numeric = rhs.trim() !== '' && Number.isFinite(Number(rhs));
  if (numeric) {
    const left = value == null || value === '' ? 0 : typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(left)) return op[1] === '<>';
    const n = Number(rhs);
    if (op[1] === '>') return left > n;
    if (op[1] === '>=') return left >= n;
    if (op[1] === '<') return left < n;
    if (op[1] === '<=') return left <= n;
    if (op[1] === '<>') return left !== n;
    return left === n;
  }
  if (op[1] === '=' ) return wildcardEq(value, rhs);
  if (op[1] === '<>') return !wildcardEq(value, rhs);
  const left = String(value ?? '').toLowerCase();
  const right = rhs.toLowerCase();
  if (op[1] === '>') return left > right;
  if (op[1] === '>=') return left >= right;
  if (op[1] === '<') return left < right;
  return left <= right;
}

function sumNums(flats: Flat[]): Val | string {
  let total = 0;
  for (const flat of flats) {
    const nums = numbersIn(flat);
    if (typeof nums === 'string') return nums;
    for (const n of nums) total += n;
  }
  return total;
}

function countNums(flats: Flat[]): Val | string {
  let total = 0;
  for (const flat of flats) {
    for (const value of flat.values) {
      if (isError(value)) return value;
      if (typeof value === 'number') total += 1;
    }
  }
  return total;
}

function countAny(flats: Flat[]): Val | string {
  let total = 0;
  for (const flat of flats) {
    for (const value of flat.values) {
      if (isError(value)) return value;
      if (value != null && value !== '') total += 1;
    }
  }
  return total;
}

function averageNums(flats: Flat[]): Val | string {
  let total = 0;
  let count = 0;
  for (const flat of flats) {
    const nums = numbersIn(flat);
    if (typeof nums === 'string') return nums;
    for (const n of nums) {
      total += n;
      count += 1;
    }
  }
  return count === 0 ? '#DIV/0!' : total / count;
}

function extreme(flats: Flat[], max: boolean): Val | string {
  let found: number | null = null;
  for (const flat of flats) {
    const nums = numbersIn(flat);
    if (typeof nums === 'string') return nums;
    for (const n of nums) {
      if (found == null || (max ? n > found : n < found)) found = n;
    }
  }
  return found == null ? 0 : found;
}

function sumIf(range: (Val | string)[], criteria: Val | string, sumRange: (Val | string)[]): Val | string {
  let total = 0;
  for (let i = 0; i < range.length; i += 1) {
    if (isError(range[i])) return range[i];
    const value = sumRange[i];
    if (isError(value)) return value;
    if (!criteriaMatch(range[i], criteria)) continue;
    if (typeof value === 'number') total += value;
  }
  return total;
}

function countIf(range: (Val | string)[], criteria: Val | string): Val | string {
  let total = 0;
  for (const value of range) {
    if (isError(value)) return value;
    if (criteriaMatch(value, criteria)) total += 1;
  }
  return total;
}

function excelRound(value: number, digits: number, up: boolean): number {
  const factor = 10 ** digits;
  const shifted = value * factor;
  const sign = shifted < 0 ? -1 : 1;
  const abs = Math.abs(shifted);
  const rounded = up ? (Number.isInteger(abs) ? abs : Math.ceil(abs - 1e-10)) : Math.round(abs);
  return (sign * rounded) / factor;
}

function sameValue(a: Val | string, b: Val | string): boolean {
  if (typeof a === 'string' || typeof b === 'string') return String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
  return a === b;
}

function oneScalar(ast: Ast | undefined, ctx: EvalCtx): Val | string {
  if (!ast) return null;
  const value = evalAst(ast, ctx);
  if (Array.isArray(value)) return '#VALUE!';
  return value;
}

function evalCall(name: string, args: Ast[], ctx: EvalCtx): Val | string {
  if (name === 'IF') {
    const test = evalAst(args[0], ctx);
    if (Array.isArray(test)) return '#VALUE!';
    if (isError(test)) return test;
    const truthy = test !== false && test !== 0 && test !== '' && test != null;
    const taken = truthy ? args[1] : args[2];
    if (!taken) return truthy ? true : false;
    const value = evalAst(taken, ctx);
    if (Array.isArray(value)) return '#VALUE!';
    return value;
  }
  if (name === 'IFERROR' || name === 'IFNA') {
    const value = evalAst(args[0], ctx);
    if (Array.isArray(value)) return '#VALUE!';
    const caught = name === 'IFNA' ? value === '#N/A' : isError(value);
    if (!caught) return value;
    const fallback = oneScalar(args[1], ctx);
    return fallback;
  }
  if (name === 'TEXT') {
    const value = evalAst(args[0], ctx);
    const format = evalAst(args[1], ctx);
    if (Array.isArray(value) || Array.isArray(format)) return '#VALUE!';
    if (isError(value)) return value;
    if (isError(format)) return format;
    return excelText(value, format);
  }
  if (name === 'DATE') {
    const parts = args.map((arg) => oneScalar(arg, ctx));
    if (parts.some((part) => typeof part === 'string' && isError(part))) return parts.find((part) => typeof part === 'string' && isError(part)) as string;
    const nums = parts.map((part) => asNumber(part as Val));
    if (nums.some((part) => typeof part === 'string')) return nums.find((part) => typeof part === 'string') as string;
    return dateToSerial(new Date(Date.UTC(nums[0] as number, (nums[1] as number) - 1, nums[2] as number)));
  }
  if (name === 'DAY' || name === 'MONTH' || name === 'YEAR' || name === 'WEEKDAY') {
    const value = oneScalar(args[0], ctx);
    if (typeof value === 'string' && isError(value)) return value;
    const serial = asNumber(value as Val);
    if (typeof serial === 'string') return serial;
    const date = serialToDate(serial);
    if (name === 'DAY') return date.getUTCDate();
    if (name === 'MONTH') return date.getUTCMonth() + 1;
    if (name === 'YEAR') return date.getUTCFullYear();
    const kind = args[1] ? oneScalar(args[1], ctx) : 1;
    if (typeof kind === 'string' && isError(kind)) return kind;
    const type = kind == null ? 1 : asNumber(kind as Val);
    if (typeof type === 'string') return type;
    const day = date.getUTCDay();
    if (type === 1) return day + 1;
    if (type === 2) return day === 0 ? 7 : day;
    if (type === 3) return day === 0 ? 6 : day - 1;
    return '#NUM!';
  }
  if (name === 'ROUND' || name === 'ROUNDUP') {
    const value = oneScalar(args[0], ctx);
    const digits = args[1] ? oneScalar(args[1], ctx) : 0;
    if (typeof value === 'string' && isError(value)) return value;
    if (typeof digits === 'string' && isError(digits)) return digits;
    const n = asNumber(value as Val);
    const d = asNumber(digits as Val);
    if (typeof n === 'string') return n;
    if (typeof d === 'string') return d;
    return excelRound(n, d, name === 'ROUNDUP');
  }
  if (name === 'VLOOKUP' && args[0]?.k !== undefined && args.length >= 4) {
    const exactFlag = oneScalar(args[3], ctx);
    if (exactFlag === false || exactFlag === 0) {
      const needle = oneScalar(args[0], ctx);
      const col = oneScalar(args[2], ctx);
      if (typeof needle === 'string' && isError(needle)) return needle;
      if (typeof col === 'string' && isError(col)) return col;
      const index = asNumber(col as Val);
      if (typeof index === 'string') return index;
      if (index < 1) return '#VALUE!';
      if (args[1].k !== 'ref') return '#VALUE!';
      const table = matrixOf(ctx, args[1].ref);
      if (typeof table === 'string') return table;
      for (const row of table) {
        if (!sameValue(row[0], needle)) continue;
        if (index > row.length) return '#REF!';
        const found = row[index - 1];
        return found == null ? null : found;
      }
      return '#N/A';
    }
  }
  if (name === 'MATCH' && args.length >= 3) {
    const mode = oneScalar(args[2], ctx);
    if (mode === 0) {
      const needle = oneScalar(args[0], ctx);
      if (typeof needle === 'string' && isError(needle)) return needle;
      const flat = flattenArg(args[1], ctx);
      if (typeof flat === 'string') return flat;
      const at = flat.values.findIndex((value) => sameValue(value, needle));
      return at < 0 ? '#N/A' : at + 1;
    }
  }
  if (name === 'INDEX' && args[0]?.k === 'ref') {
    const rowN = oneScalar(args[1], ctx);
    const colN = args[2] ? oneScalar(args[2], ctx) : 1;
    if (typeof rowN === 'string' && isError(rowN)) return rowN;
    if (typeof colN === 'string' && isError(colN)) return colN;
    const row = asNumber(rowN as Val);
    const col = asNumber(colN as Val);
    if (typeof row === 'string') return row;
    if (typeof col === 'string') return col;
    if (row < 1 || col < 1) return '#VALUE!';
    const table = matrixOf(ctx, args[0].ref);
    if (typeof table === 'string') return table;
    if (row > table.length) return '#REF!';
    const line = table[row - 1];
    if (col > line.length) return '#REF!';
    const found = line[col - 1];
    return found == null ? null : found;
  }
  if (name === 'SUMIF' || name === 'COUNTIF' || name === 'SUMIFS' || name === 'COUNTIFS' || (SPAN_FNS.has(name) && args.some(containsSpan))) {
    const flats = args.map((arg) => flattenArg(arg, ctx));
    const err = flats.find((item) => typeof item === 'string');
    if (typeof err === 'string') return err;
    const ready = flats as Flat[];
    if (name === 'SUM') return sumNums(ready);
    if (name === 'COUNT') return countNums(ready);
    if (name === 'COUNTA') return countAny(ready);
    if (name === 'AVERAGE') return averageNums(ready);
    if (name === 'MIN') return extreme(ready, false);
    if (name === 'MAX') return extreme(ready, true);
    if (name === 'SUMIF' || name === 'COUNTIF') {
      const criteria = ready[1];
      if (!criteria || !criteria.scalar) return '#VALUE!';
      const range = ready[0]?.values || [];
      if (name === 'COUNTIF') return countIf(range, criteria.values[0]);
      const sumRange = ready[2]?.values || range;
      return sumIf(range, criteria.values[0], sumRange);
    }
    if (name === 'SUMIFS' || name === 'COUNTIFS') {
      const base = ready[0]?.values || [];
      const firstPair = name === 'SUMIFS' ? 1 : 0;
      let total = 0;
      for (let i = 0; i < base.length; i += 1) {
        if (isError(base[i])) return base[i] as string;
        let ok = true;
        for (let pair = firstPair; pair + 1 < ready.length; pair += 2) {
          const range = ready[pair];
          const criteria = ready[pair + 1];
          if (!criteria?.scalar) return '#VALUE!';
          if (isError(range.values[i])) return range.values[i] as string;
          if (!criteriaMatch(range.values[i], criteria.values[0])) ok = false;
        }
        if (!ok) continue;
        if (name === 'COUNTIFS') total += 1;
        else if (typeof base[i] === 'number') total += base[i] as number;
      }
      return total;
    }
  }
  const evaluated = args.map((arg) => scalar(evalAst(arg, ctx)));
  if (evaluated.some((item) => !Array.isArray(item) && isError(item))) {
    const err = evaluated.find((item) => !Array.isArray(item) && isError(item));
    return err as string;
  }
  const bag = fnBag();
  const fn = bag[name];
  if (typeof fn !== 'function') return '#NAME?';
  try {
    const result = fn(...evaluated);
    if (result instanceof Error) return result.message || '#VALUE!';
    if (typeof result === 'number' || typeof result === 'string' || typeof result === 'boolean' || result == null) {
      return result as Val;
    }
    return String(result);
  } catch {
    return '#VALUE!';
  }
}

function parseFormula(formula: string, names?: DefinedName[]): Ast | string {
  const tokens = tokenize(formula);
  if (typeof tokens === 'string') return tokens;
  return new FormulaParser(tokens, names).parse();
}

function cellKey(sheet: string, r: number, c: number): string {
  return `${sheet}\u0000${r}\u0000${c}`;
}

function writeResult(cell: FortuneCell, value: Val | string) {
  if (isError(value)) {
    cell.v = value;
    cell.m = value;
    return;
  }
  if (value == null) {
    cell.v = '';
    cell.m = '';
    return;
  }
  cell.v = value;
  const fa = cell.ct?.fa;
  if (typeof value === 'number' && !isKnownNumberFormat(fa)) {
    cell.m = formatGeneral(value);
    return;
  }
  cell.m = formatCellValue(value, fa);
}

interface Node {
  key: string;
  sheet: FortuneSheetData;
  r: number;
  c: number;
  ast: Ast;
  refs: CellRef[];
}

export interface EvalRoot {
  sheet: string;
  r: number;
  c: number;
}

function refContains(ref: CellRef, ownerSheet: string, sheet: string, r: number, c: number, book: { name: string }[]): boolean {
  if (ref.sheetTo) {
    const span = sheetsInSpan(book, ref.sheet || '', ref.sheetTo);
    if (!span?.some((item) => item.name === sheet)) return false;
  } else if ((ref.sheet || ownerSheet) !== sheet) return false;
  return r >= ref.r1 && r <= ref.r2 && c >= ref.c1 && c <= ref.c2;
}

function formulaEdges(nodes: Node[], book: { name: string }[]): { deps: Map<string, string[]>; users: Map<string, string[]>; self: Set<string> } {
  const bySheet = new Map<string, Node[]>();
  for (const node of nodes) {
    const list = bySheet.get(node.sheet.name) || [];
    list.push(node);
    bySheet.set(node.sheet.name, list);
  }
  const deps = new Map<string, string[]>();
  const users = new Map<string, string[]>();
  const self = new Set<string>();
  for (const node of nodes) {
    const edges = new Set<string>();
    for (const ref of node.refs) {
      const names = ref.sheetTo
        ? (sheetsInSpan(book, ref.sheet || '', ref.sheetTo)?.map((item) => item.name) ?? [])
        : [ref.sheet || node.sheet.name];
      for (const name of names) for (const other of bySheet.get(name) || []) {
        if (other.r < ref.r1 || other.r > ref.r2 || other.c < ref.c1 || other.c > ref.c2) continue;
        if (other.key === node.key) self.add(node.key);
        else edges.add(other.key);
      }
    }
    const list = [...edges];
    deps.set(node.key, list);
    for (const edge of list) {
      const dependents = users.get(edge) || [];
      dependents.push(node.key);
      users.set(edge, dependents);
    }
  }
  return { deps, users, self };
}

/** Formulas whose range contains a root, plus formulas that depend on those formulas. `null` means every formula. */
function closureOf(nodes: Node[], users: Map<string, string[]>, roots: EvalRoot[] | undefined, book: { name: string }[]): Set<string> | null {
  if (!roots) return null;
  const selected = new Set<string>();
  for (const root of roots) {
    for (const node of nodes) {
      if (node.sheet.name === root.sheet && node.r === root.r && node.c === root.c) selected.add(node.key);
      if (node.refs.some((ref) => refContains(ref, node.sheet.name, root.sheet, root.r, root.c, book))) selected.add(node.key);
    }
  }
  const queue = [...selected];
  while (queue.length) {
    const key = queue.pop()!;
    for (const dependent of users.get(key) || []) {
      if (selected.has(dependent)) continue;
      selected.add(dependent);
      queue.push(dependent);
    }
  }
  return selected;
}

/**
 * Recalculates formula cells across every sheet.
 * Without `roots`, every known formula is recalculated.
 * With `roots`, only the formulas that depend on those cells are recalculated.
 * An empty root list calculates nothing.
 * Unknown functions keep the cached value.
 * A sheet span is calculated when it is a direct argument of SUM, COUNT, COUNTA, AVERAGE, MIN, MAX, SUMIF, SUMIFS, COUNTIF, or COUNTIFS.
 * Any other sheet span keeps the cached value and is reported as three-dimensional.
 */
export function evaluateSheets(
  sheets: FortuneSheetData[],
  options?: { roots?: EvalRoot[]; names?: DefinedName[] },
): { unknown: string[]; threeDimensional: boolean } {
  const unknown = new Set<string>();
  let threeDimensional = false;
  const nodes: Node[] = [];
  const byKey = new Map<string, Node>();
  const handled = new Set(['IF', 'IFERROR', 'IFNA', 'TEXT', 'DATE', 'DAY', 'MONTH', 'YEAR', 'WEEKDAY', 'ROUND', 'ROUNDUP', 'INDEX', ...SPAN_FNS]);

  for (const sheet of sheets) {
    sheet.data?.forEach((row, r) => {
      row?.forEach((cell, c) => {
        if (!cell?.f) return;
        const ast = parseFormula(cell.f, options?.names);
        if (typeof ast === 'string') {
          if (formulaHas3D(cell.f)) threeDimensional = true;
          return;
        }
        if (ast.k === 'err') {
          if (ast.v === '#NAME?') writeResult(cell, '#NAME?');
          return;
        }
        if (spanClass(ast) === 'keep') {
          threeDimensional = true;
          return;
        }
        const refs: CellRef[] = [];
        walkRefs(ast, refs);
        const node: Node = { key: cellKey(sheet.name, r, c), sheet, r, c, ast, refs };
        nodes.push(node);
        byKey.set(node.key, node);
      });
    });
  }

  const { deps, users, self } = formulaEdges(nodes, sheets);
  const limit = closureOf(nodes, users, options?.roots, sheets);
  if (limit && limit.size === 0) return { unknown: [], threeDimensional };

  const active = limit ? nodes.filter((node) => limit.has(node.key)) : nodes;
  const activeKeys = new Set(active.map((node) => node.key));
  const indegree = new Map<string, number>();
  for (const node of active) {
    const precedents = (deps.get(node.key) || []).filter((key) => activeKeys.has(key));
    indegree.set(node.key, precedents.length + (self.has(node.key) ? 1 : 0));
  }

  const queue = active.filter((node) => (indegree.get(node.key) || 0) === 0).map((node) => node.key);
  const ready = new Set<string>();
  const order: Node[] = [];
  while (queue.length) {
    const key = queue.shift()!;
    if (ready.has(key)) continue;
    ready.add(key);
    const current = byKey.get(key);
    if (current) order.push(current);
    for (const dependent of users.get(key) || []) {
      if (!activeKeys.has(dependent)) continue;
      indegree.set(dependent, (indegree.get(dependent) || 1) - 1);
      if ((indegree.get(dependent) || 0) === 0) queue.push(dependent);
    }
  }
  for (const node of order) {
    const calls = new Set<string>();
    const see = (ast: Ast) => {
      if (ast.k === 'call') {
        calls.add(ast.name);
        ast.args.forEach(see);
      } else if (ast.k === 'op') ast.args.forEach(see);
    };
    see(node.ast);
    const bag = fnBag();
    const missing = [...calls].filter((name) => !handled.has(name) && typeof bag[name] !== 'function');
    if (missing.length) {
      missing.forEach((name) => unknown.add(name));
      continue;
    }
    const cell = node.sheet.data[node.r]?.[node.c];
    if (!cell) continue;
    try {
      const value = evalAst(node.ast, { sheets, sheet: node.sheet });
      if (Array.isArray(value)) {
        writeResult(cell, '#VALUE!');
      } else {
        writeResult(cell, value);
      }
    } catch {
      writeResult(cell, '#VALUE!');
    }
  }

  for (const node of active) {
    if (ready.has(node.key)) continue;
    const cell = node.sheet.data[node.r]?.[node.c];
    if (cell) writeResult(cell, '#CYCLE!');
  }

  return { unknown: [...unknown], threeDimensional };
}
