import { parseSheetRange } from './formula/refs';

/** A workbook name that is one range or a constant. Sheet-local and external names are not stored. */
export interface DefinedName {
  name: string;
  kind: 'range' | 'const';
  ref?: string;
  value?: number | string | boolean;
}

export interface DefinedNameRead {
  names: DefinedName[];
  external: boolean;
  sheetLocal: boolean;
  unsupported: boolean;
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseConstant(body: string): number | string | boolean | null {
  const text = body.trim();
  if (/^TRUE$/i.test(text)) return true;
  if (/^FALSE$/i.test(text)) return false;
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text)) return Number(text);
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    return text.slice(1, -1).replace(/""/g, '"');
  }
  return null;
}

/** Reads `xl/workbook.xml` defined names. Built-in `_xlnm` names are ignored. */
export function readDefinedNamesXml(xml: string): DefinedNameRead {
  const names: DefinedName[] = [];
  let external = false;
  let sheetLocal = false;
  let unsupported = false;
  const pattern = /<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const attrs = match[1];
    const nameAttr = /(?:^|\s)name="([^"]*)"/.exec(attrs);
    if (!nameAttr) continue;
    const name = decodeXml(nameAttr[1]);
    if (name.startsWith('_xlnm')) continue;
    if (/(?:^|\s)localSheetId=/.test(attrs)) {
      sheetLocal = true;
      continue;
    }
    const body = decodeXml(match[2]).trim().replace(/^=/, '');
    if (!body || body.includes('[')) {
      external = true;
      continue;
    }
    if (body.includes(',')) {
      unsupported = true;
      continue;
    }
    const asRange = parseSheetRange(body);
    if (asRange) {
      names.push({ name, kind: 'range', ref: body });
      continue;
    }
    const constant = parseConstant(body);
    if (constant != null) {
      names.push({ name, kind: 'const', value: constant });
      continue;
    }
    unsupported = true;
  }
  return { names, external, sheetLocal, unsupported };
}

export function definedNameFormula(name: DefinedName): string | null {
  if (name.kind === 'range') return name.ref || null;
  if (typeof name.value === 'number') return String(name.value);
  if (typeof name.value === 'boolean') return name.value ? 'TRUE' : 'FALSE';
  if (typeof name.value === 'string') return `"${name.value.replace(/"/g, '""')}"`;
  return null;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inserts constant names into workbook XML. Range names are written by ExcelJS. */
export function insertConstantNames(xml: string, names: DefinedName[]): string {
  const chunk = names
    .map((name) => {
      const formula = definedNameFormula(name);
      if (!formula) return '';
      return `<definedName name="${escapeXml(name.name)}">${escapeXml(formula)}</definedName>`;
    })
    .join('');
  if (!chunk) return xml;
  if (xml.includes('</definedNames>')) return xml.replace('</definedNames>', `${chunk}</definedNames>`);
  return xml.replace('</workbook>', `<definedNames>${chunk}</definedNames></workbook>`);
}
