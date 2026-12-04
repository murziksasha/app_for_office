export type RibbonTab =
  | 'file'
  | 'home'
  | 'insert'
  | 'layout'
  | 'references'
  | 'review'
  | 'formulas'
  | 'data'
  | 'design'
  | 'transitions'
  | 'animations'
  | 'slideshow'
  | 'view'
  | 'table'
  | 'picture'
  | 'tools';

export function tabsFor(kind: string): RibbonTab[] {
  if (kind === 'pdf') return ['file', 'tools'];
  if (kind === 'image') return ['file', 'view', 'picture'];
  if (kind === 'document') return ['file', 'home', 'insert', 'layout', 'references', 'review', 'view'];
  if (kind === 'presentation') return ['file', 'home', 'insert', 'design', 'transitions', 'animations', 'slideshow', 'view'];
  if (kind === 'spreadsheet') return ['file', 'home', 'insert', 'formulas', 'layout', 'data', 'view'];
  return ['file', 'home', 'insert'];
}
