import type { PlatformAdapter } from '../platform/types';
import { joinPath } from './model';
import { extractDocumentText, type ExtractedDocument } from './textExtract';
import { searchFolderContents, type ContentSearchOptions, type ContentSearchProgress, type ContentSearchSummary, type SearchFs } from './contentSearchCore';

let worker: Worker | null = null;
let workerBroken = false;
let seq = 0;
const pending = new Map<number, { resolve: (doc: ExtractedDocument) => void; reject: (err: Error) => void }>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./contentSearch.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: ExtractedDocument; error?: string }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
      pending.delete(event.data.id);
      if (event.data.ok && event.data.result) entry.resolve(event.data.result);
      else entry.reject(new Error(event.data.error || 'Extraction failed'));
    };
    worker.onerror = () => {
      workerBroken = true;
      pending.forEach((entry) => entry.reject(new Error('worker')));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

/** Extract text off the UI thread when a worker is available, otherwise inline. */
export async function extractInBackground(name: string, bytes: Uint8Array): Promise<ExtractedDocument> {
  const w = getWorker();
  if (!w) return extractDocumentText(name, bytes);
  const id = ++seq;
  const copy = bytes.slice();
  try {
    return await new Promise<ExtractedDocument>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ id, name, bytes: copy.buffer }, [copy.buffer]);
    });
  } catch {
    return extractDocumentText(name, bytes);
  }
}

export function adapterFs(controller: PlatformAdapter): SearchFs {
  return {
    list: (path) => controller.driveList(path),
    read: (path, max) => controller.driveRead(path, max),
    join: (dir, name) => joinPath(dir, name),
  };
}

export interface ContentSearchJob {
  promise: Promise<ContentSearchSummary>;
  cancel(): void;
}

export function startContentSearch(
  controller: PlatformAdapter,
  root: string,
  query: string,
  options: ContentSearchOptions,
  onProgress?: (p: ContentSearchProgress) => void,
  onHit?: (hit: ContentSearchSummary['hits'][number]) => void,
): ContentSearchJob {
  let cancelled = false;
  const base = adapterFs(controller);
  const fs: SearchFs = {
    ...base,
    read: async (path, max) => base.read(path, max),
  };
  // Route extraction through the worker by wrapping extractDocumentText via a custom search loop.
  const promise = runWithWorker(fs, root, query, options, onProgress, () => cancelled, onHit);
  return {
    promise,
    cancel: () => {
      cancelled = true;
    },
  };
}

async function runWithWorker(
  fs: SearchFs,
  root: string,
  query: string,
  options: ContentSearchOptions,
  onProgress: ((p: ContentSearchProgress) => void) | undefined,
  isCancelled: () => boolean,
  onHit?: (hit: ContentSearchSummary['hits'][number]) => void,
): Promise<ContentSearchSummary> {
  const { countOccurrences, findSnippet } = await import('./textExtract');
  const { SEARCHABLE_EXTENSIONS } = await import('./contentSearchCore');
  const hits: ContentSearchSummary['hits'] = [];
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
  while (queue.length) {
    if (isCancelled()) return { hits, scanned, skipped, cancelled: true, truncated };
    const dir = queue.shift()!;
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
        if (allowed.has(ext)) files.push({ path, name: entry.name, size: entry.size });
      }
    }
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
      const extracted = await extractInBackground(file.name, bytes);
      const found = findSnippet(extracted.text, needle, options.caseSensitive);
      if (found) {
        const hit = {
          path: file.path,
          name: file.name,
          snippet: found.snippet,
          offset: found.offset,
          length: found.length,
          matches: countOccurrences(extracted.text, needle, options.caseSensitive),
          kind: extracted.kind,
        };
        hits.push(hit);
        onHit?.(hit);
      }
    } catch {
      skipped++;
    }
    scanned++;
  }
  onProgress?.({ scanned, total: files.length, current: '', hits: hits.length });
  return { hits, scanned, skipped, cancelled: isCancelled(), truncated };
}

export { searchFolderContents };
