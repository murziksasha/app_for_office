import formulajs from '@formulajs/formulajs';
import type { FortuneCell, FortuneSheetData } from '../adapters';
import { formatCellValue, formatGeneral, isKnownNumberFormat } from '../numberFormat';
import { excelText } from './text';
import { formulaHas3D, readRefAt, type CellRef } from './refs';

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

  constructor(private tokens: Tok[]) {}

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
      if (this.peek()?.t !== 'lp') return { k: 'err', v: '#NAME?' };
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
  if (name === 'TEXT') {
    const value = evalAst(args[0], ctx);
    const format = evalAst(args[1], ctx);
    if (Array.isArray(value) || Array.isArray(format)) return '#VALUE!';
    if (isError(value)) return value;
    if (isError(format)) return format;
    return excelText(value, format);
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

function parseFormula(formula: string): Ast | string {
  if (formulaHas3D(formula)) return '#REF!';
  const tokens = tokenize(formula);
  if (typeof tokens === 'string') return tokens;
  return new FormulaParser(tokens).parse();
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

function refContains(ref: CellRef, ownerSheet: string, sheet: string, r: number, c: number): boolean {
  const name = ref.sheet || ownerSheet;
  return name === sheet && r >= ref.r1 && r <= ref.r2 && c >= ref.c1 && c <= ref.c2;
}

function formulaEdges(nodes: Node[]): { deps: Map<string, string[]>; users: Map<string, string[]>; self: Set<string> } {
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
      const name = ref.sheet || node.sheet.name;
      for (const other of bySheet.get(name) || []) {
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
function closureOf(nodes: Node[], users: Map<string, string[]>, roots: EvalRoot[] | undefined): Set<string> | null {
  if (!roots) return null;
  const selected = new Set<string>();
  for (const root of roots) {
    for (const node of nodes) {
      if (node.sheet.name === root.sheet && node.r === root.r && node.c === root.c) selected.add(node.key);
      if (node.refs.some((ref) => refContains(ref, node.sheet.name, root.sheet, root.r, root.c))) selected.add(node.key);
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
 * Unknown functions and three-dimensional references keep the cached value.
 */
export function evaluateSheets(
  sheets: FortuneSheetData[],
  options?: { roots?: EvalRoot[] },
): { unknown: string[]; threeDimensional: boolean } {
  const unknown = new Set<string>();
  let threeDimensional = false;
  const nodes: Node[] = [];
  const byKey = new Map<string, Node>();

  for (const sheet of sheets) {
    sheet.data?.forEach((row, r) => {
      row?.forEach((cell, c) => {
        if (!cell?.f) return;
        if (formulaHas3D(cell.f)) {
          threeDimensional = true;
          return;
        }
        const ast = parseFormula(cell.f);
        if (typeof ast === 'string' || ast.k === 'err') return;
        const refs: CellRef[] = [];
        walkRefs(ast, refs);
        const node: Node = { key: cellKey(sheet.name, r, c), sheet, r, c, ast, refs };
        nodes.push(node);
        byKey.set(node.key, node);
      });
    });
  }

  const { deps, users, self } = formulaEdges(nodes);
  const limit = closureOf(nodes, users, options?.roots);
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
    const missing = [...calls].filter((name) => name !== 'IF' && name !== 'TEXT' && typeof bag[name] !== 'function');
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
