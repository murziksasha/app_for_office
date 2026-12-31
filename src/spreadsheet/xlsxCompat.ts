import JSZip from 'jszip';

/**
 * ExcelJS only understands the package layout it writes itself:
 * - drawings must use the `xdr:` prefix (Excel and openpyxl use a default namespace instead),
 * - comment parts must be `xl/commentsN.xml` and their VML `xl/drawings/vmlDrawingN.vml`
 *   (Excel writes `xl/comments/commentN.xml` and `xl/drawings/commentsDrawingN.vml`).
 * Otherwise `workbook.xlsx.load` throws ("Cannot read properties of undefined").
 *
 * This rewrites a copy of the package into the layout ExcelJS accepts. Returns the input
 * unchanged when nothing needs rewriting.
 */
export async function normalizeXlsxForExcelJs(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return buffer;
  }
  let changed = false;
  const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

  // 1. Drawing namespaces.
  for (const name of names) {
    if (!/^xl\/drawings\/[^/]+\.xml$/.test(name)) continue;
    const xml = await zip.file(name)!.async('text');
    const fixed = prefixSpreadsheetDrawing(xml);
    if (fixed !== xml) {
      zip.file(name, fixed);
      changed = true;
    }
  }

  // 2. Comment and VML parts.
  const renames = new Map<string, string>();
  let nextComment = 1;
  let nextVml = 1;
  const used = new Set(names);
  for (const name of names) {
    if (/^xl\/comments\/[^/]+\.xml$/.test(name) || (/^xl\/[^/]*comments[^/]*\.xml$/.test(name) && !/^xl\/comments\d+\.xml$/.test(name))) {
      let target = `xl/comments${nextComment++}.xml`;
      while (used.has(target)) target = `xl/comments${nextComment++}.xml`;
      used.add(target);
      renames.set(name, target);
    } else if (/^xl\/drawings\/(?!vmlDrawing\d+\.vml)[^/]*\.vml$/.test(name)) {
      let target = `xl/drawings/vmlDrawing${nextVml++}.vml`;
      while (used.has(target)) target = `xl/drawings/vmlDrawing${nextVml++}.vml`;
      used.add(target);
      renames.set(name, target);
    }
  }

  if (renames.size) {
    for (const [from, to] of renames) {
      if (to.endsWith('.xml')) {
        // Plain comment text (<text><t>…</t></text>, as openpyxl writes) is wrapped in a run,
        // because ExcelJS only reads <r><t>…</t></r>.
        const xml = await zip.file(from)!.async('text');
        zip.remove(from);
        zip.file(to, wrapPlainCommentText(xml));
      } else {
        const data = await zip.file(from)!.async('uint8array');
        zip.remove(from);
        zip.file(to, data);
      }
    }
    changed = true;

    // Content types: overrides use absolute part names.
    const ctFile = zip.file('[Content_Types].xml');
    if (ctFile) {
      let ct = await ctFile.async('text');
      for (const [from, to] of renames) {
        ct = ct.split(`PartName="/${from}"`).join(`PartName="/${to}"`);
      }
      zip.file('[Content_Types].xml', ct);
    }

    // Relationships: targets are relative to the part that owns the .rels file.
    for (const relsName of names) {
      if (!relsName.endsWith('.rels')) continue;
      const ownerDir = ownerDirectory(relsName);
      let rels = await zip.file(relsName)!.async('text');
      const before = rels;
      rels = rels.replace(/Target="([^"]+)"/g, (match, target: string) => {
        const resolved = resolveTarget(ownerDir, target);
        const renamed = renames.get(resolved);
        if (!renamed) return match;
        return `Target="${relativeTarget(ownerDir, renamed)}"`;
      });
      if (rels !== before) zip.file(relsName, rels);
    }
  }

  if (!changed) return buffer;
  return zip.generateAsync({ type: 'arraybuffer' });
}

function prefixSpreadsheetDrawing(xml: string): string {
  const rootMatch = xml.match(/<(\w+:)?wsDr\b[^>]*>/);
  if (!rootMatch || rootMatch[1]) return xml;
  const root = rootMatch[0];
  const nsMatch = root.match(/\sxmlns="([^"]+)"/);
  if (!nsMatch || nsMatch[1] !== 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing') return xml;
  const elements = [
    'wsDr',
    'twoCellAnchor',
    'oneCellAnchor',
    'absoluteAnchor',
    'from',
    'to',
    'col',
    'colOff',
    'row',
    'rowOff',
    'ext',
    'pos',
    'pic',
    'sp',
    'cxnSp',
    'grpSp',
    'graphicFrame',
    'contentPart',
    'clientData',
  ];
  const pattern = new RegExp(`<(/?)(${elements.join('|')})(?=[\\s/>])`, 'g');
  let out = xml.replace(pattern, '<$1xdr:$2');
  out = out.replace(/(<xdr:wsDr\b[^>]*?)\sxmlns="http:\/\/schemas\.openxmlformats\.org\/drawingml\/2006\/spreadsheetDrawing"/, '$1 xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"');
  return out;
}

function wrapPlainCommentText(xml: string): string {
  return xml.replace(/<text>([\s\S]*?)<\/text>/g, (match, inner: string) => {
    if (/<r[\s>]/.test(inner) || !/<t[\s/>]/.test(inner)) return match;
    return `<text><r>${inner}</r></text>`;
  });
}

function ownerDirectory(relsName: string): string {
  // "xl/worksheets/_rels/sheet1.xml.rels" -> "xl/worksheets"; "_rels/.rels" -> ""
  const idx = relsName.lastIndexOf('_rels/');
  return relsName.slice(0, idx).replace(/\/$/, '');
}

function resolveTarget(ownerDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = ownerDir ? ownerDir.split('/') : [];
  for (const piece of target.split('/')) {
    if (piece === '..') parts.pop();
    else if (piece !== '.' && piece !== '') parts.push(piece);
  }
  return parts.join('/');
}

function relativeTarget(ownerDir: string, absolute: string): string {
  const from = ownerDir ? ownerDir.split('/') : [];
  const to = absolute.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  const ups = Array.from({ length: from.length - i }, () => '..');
  return [...ups, ...to.slice(i)].join('/');
}
