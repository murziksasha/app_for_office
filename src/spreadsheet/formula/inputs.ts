import type { EvalRoot } from './eval';

interface InputCell {
  f?: string;
  v?: unknown;
}

export interface InputSnap {
  names: string[];
  cells: Map<string, InputCell>[];
}

function cellInput(cell: { f?: string; v?: unknown } | null | undefined): InputCell | null {
  if (!cell) return null;
  if (cell.f) return { f: cell.f };
  if (cell.v == null || cell.v === '') return null;
  return { v: cell.v };
}

type InputSheet = {
  name: string;
  data?: ({ f?: string; v?: unknown } | null)[][] | null;
};

/** Values of plain cells and formula text. Formula results are not part of the snapshot. */
export function captureInputs(sheets: InputSheet[]): InputSnap {
  return {
    names: sheets.map((sheet) => sheet.name),
    cells: sheets.map((sheet) => {
      const map = new Map<string, InputCell>();
      sheet.data?.forEach((row, r) => {
        row?.forEach((cell, c) => {
          const input = cellInput(cell);
          if (input) map.set(`${r}_${c}`, input);
        });
      });
      return map;
    }),
  };
}

/**
 * Compares a workbook with the last input snapshot.
 * A new, removed, or edited formula is a root. A changed value on a cell without a formula is a root.
 * A different sheet list or a renamed sheet asks for a full recalculation.
 */
export function changedRoots(sheets: InputSheet[], snap: InputSnap): { full: boolean; roots: EvalRoot[] } {
  const names = sheets.map((sheet) => sheet.name);
  if (names.length !== snap.names.length || names.some((name, index) => name !== snap.names[index])) {
    return { full: true, roots: [] };
  }
  const roots: EvalRoot[] = [];
  sheets.forEach((sheet, index) => {
    const prev = snap.cells[index] || new Map<string, InputCell>();
    const seen = new Set<string>();
    sheet.data?.forEach((row, r) => {
      row?.forEach((cell, c) => {
        const key = `${r}_${c}`;
        seen.add(key);
        const next = cellInput(cell);
        const before = prev.get(key);
        if (!next && !before) return;
        if (next?.f != null || before?.f != null) {
          if (next?.f !== before?.f) roots.push({ sheet: sheet.name, r, c });
          return;
        }
        if (next?.v !== before?.v) roots.push({ sheet: sheet.name, r, c });
      });
    });
    for (const key of prev.keys()) {
      if (seen.has(key)) continue;
      const [r, c] = key.split('_').map(Number);
      roots.push({ sheet: sheet.name, r, c });
    }
  });
  return { full: false, roots };
}
