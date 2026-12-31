import { countOccurrences, extractDocumentText, extractKindOf, findSnippet } from './textExtract';

export interface ContentSearchOptions {
  includeSubfolders: boolean;
  caseSensitive: boolean;
  /** Extensions to include, without dots. Empty = all supported. */
  extensions?: string[];
  maxResults?: number;
  maxFileBytes?: number;
}

export interface ContentSearchHit {
  path: string;
  name: string;
  snippet: string;
  offset: number;
  length: number;
  matches: number;
  kind: string;
}

export interface ContentSearchProgress {
  scanned: number;
  total: number;
  current: string;
  hits: number;
}

export interface ContentSearchSummary {
  hits: ContentSearchHit[];
  scanned: number;
  skipped: number;
  cancelled: boolean;
  truncated: boolean;
}

export interface SearchFs {
  list(path: string): Promise<Array<{ name: string; directory: boolean; size: number | null; link?: boolean }>>;
  read(path: string, maxBytes: number): Promise<Uint8Array>;
  join(dir: string, name: string): string;
}

export const SEARCHABLE_EXTENSIONS = ['docx', 'docm', 'xlsx', 'xlsm', 'pptx', 'pptm', 'pdf', 'txt', 'md', 'csv', 'tsv', 'odt', 'rtf', 'html', 'tmdx', 'pmdx', 'prdx'];

const yieldToLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function searchFolderContents(
  fs: SearchFs,
  root: string,
  query: string,
  options: ContentSearchOptions,
  onProgress?: (progress: ContentSearchProgress) => void,
  isCancelled: () => boolean = () => false,
): Promise<ContentSearchSummary> {
  const hits: ContentSearchHit[] = [];
  const maxResults = options.maxResults ?? 500;
  const maxFileBytes = options.maxFileBytes ?? 32 * 1024 * 1024;
  const allowed = new Set((options.extensions?.length ? options.extensions : SEARCHABLE_EXTENSIONS).map((e) => e.toLowerCase()));
  let scanned = 0;
  let skipped = 0;
  let truncated = false;
  const needle = query.trim();
  if (!needle) return { hits, scanned, skipped, cancelled: false, truncated };

  const files: Array<{ path: string; name: string; size: number | null }> = [];
  const queue = [root];
  const seen = new Set<string>();
  while (queue.length) {
    if (isCancelled()) return { hits, scanned, skipped, cancelled: true, truncated };
    const dir = queue.shift()!;
    const key = dir.replace(/[\\/]+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let entries;
    try {
      entries = await fs.list(dir);
    } catch {
      skipped++;
      continue;
    }
    for (const entry of entries) {
      if (entry.link || entry.name === '.' || entry.name === '..') continue;
      const path = fs.join(dir, entry.name);
      if (entry.directory) {
        if (options.includeSubfolders) queue.push(path);
      } else {
        const ext = entry.name.includes('.') ? entry.name.split('.').pop()!.toLowerCase() : '';
        if (allowed.has(ext) && extractKindOf(entry.name) !== 'unsupported') files.push({ path, name: entry.name, size: entry.size });
      }
    }
    await yieldToLoop();
  }

  for (const file of files) {
    if (isCancelled()) return { hits, scanned, skipped, cancelled: true, truncated };
    if (hits.length >= maxResults) {
      truncated = true;
      break;
    }
    onProgress?.({ scanned, total: files.length, current: file.path, hits: hits.length });
    if (file.size != null && file.size > maxFileBytes) {
      skipped++;
      scanned++;
      continue;
    }
    try {
      const bytes = await fs.read(file.path, maxFileBytes);
      const extracted = await extractDocumentText(file.name, bytes);
      const found = findSnippet(extracted.text, needle, options.caseSensitive);
      if (found) {
        hits.push({
          path: file.path,
          name: file.name,
          snippet: found.snippet,
          offset: found.offset,
          length: found.length,
          matches: countOccurrences(extracted.text, needle, options.caseSensitive),
          kind: extracted.kind,
        });
      }
    } catch {
      skipped++;
    }
    scanned++;
    await yieldToLoop();
  }
  onProgress?.({ scanned, total: files.length, current: '', hits: hits.length });
  return { hits, scanned, skipped, cancelled: false, truncated };
}
