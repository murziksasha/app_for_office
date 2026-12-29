import React, { useState } from 'react';
import { t } from '../i18n/instance';
import type { DriveEntry, PlatformAdapter } from '../platform/types';
import { isArchiveName, joinPath, wildcardMatch } from './model';

export interface SearchTemplate {
  name: string;
  pattern: string;
  useRegex: boolean;
  contentQuery: string;
  minSizeKb: string;
  maxSizeKb: string;
  afterDate: string;
  beforeDate: string;
  onlyReadOnly: boolean;
  onlyHidden: boolean;
  searchArchives: boolean;
}

const TEMPLATE_KEY = 'folio_drive_search_templates_v1';

function loadTemplates(): SearchTemplate[] {
  try {
    const raw = window.localStorage.getItem(TEMPLATE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTemplates(list: SearchTemplate[]) {
  try {
    window.localStorage.setItem(TEMPLATE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export interface SearchHit {
  path: string;
  relName: string;
  size: number | null;
  modifiedMs: number | null;
  snippet?: string;
}

interface AdvancedSearchDialogProps {
  controller: PlatformAdapter;
  rootPath: string;
  onJump: (path: string) => void;
  onFeedToPanel: (hits: DriveEntry[]) => void;
  onClose: () => void;
}

export const AdvancedSearchDialog: React.FC<AdvancedSearchDialogProps> = ({
  controller,
  rootPath,
  onJump,
  onFeedToPanel,
  onClose,
}) => {
  const [pattern, setPattern] = useState('*');
  const [useRegex, setUseRegex] = useState(false);
  const [contentQuery, setContentQuery] = useState('');
  const [minSizeKb, setMinSizeKb] = useState('');
  const [maxSizeKb, setMaxSizeKb] = useState('');
  const [afterDate, setAfterDate] = useState('');
  const [beforeDate, setBeforeDate] = useState('');
  const [onlyReadOnly, setOnlyReadOnly] = useState(false);
  const [onlyHidden, setOnlyHidden] = useState(false);
  const [searchArchives, setSearchArchives] = useState(false);
  const [templates, setTemplates] = useState<SearchTemplate[]>(() => loadTemplates());
  const [templateName, setTemplateName] = useState('');
  const [running, setRunning] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!rootPath) return;
    setRunning(true);
    setError(null);
    try {
      const results: SearchHit[] = [];
      let regex: RegExp | null = null;
      if (useRegex && pattern.trim()) {
        regex = new RegExp(pattern.trim(), 'i');
      }
      const matchesName = (name: string) => {
        const base = name.split(/[\\/]/).pop() || name;
        if (!pattern.trim() || pattern.trim() === '*') return true;
        return regex ? regex.test(base) : wildcardMatch(pattern.trim(), base);
      };

      // If content query only and no advanced filters, use driveContentSearch directly
      if (contentQuery.trim() && !minSizeKb && !maxSizeKb && !afterDate && !beforeDate && !onlyReadOnly && !onlyHidden && !searchArchives) {
        const contentHits = await controller.driveContentSearch(rootPath, contentQuery.trim());
        for (const h of contentHits) {
          if (matchesName(h.path)) {
            results.push({ path: h.path, relName: h.path.slice(rootPath.length).replace(/^[\\/]+/, '') || h.path, size: null, modifiedMs: null, snippet: h.snippet });
          }
        }
        setHits(results);
        setRunning(false);
        return;
      }

      // Use branch list when available, otherwise fallback to driveSearch
      let entries: DriveEntry[] = [];
      if (controller.driveBranchList) {
        entries = await controller.driveBranchList(rootPath);
      } else {
        const basic = await controller.driveSearch(rootPath, useRegex ? '*' : (pattern.trim() || '*'));
        entries = basic.matches.map((p) => ({
          name: p.slice(rootPath.length).replace(/^[\\/]+/, '') || p,
          directory: false,
          size: null,
          modifiedMs: null,
          readOnly: false,
        }));
      }

      const minBytes = minSizeKb ? Number(minSizeKb) * 1024 : null;
      const maxBytes = maxSizeKb ? Number(maxSizeKb) * 1024 : null;
      const afterMs = afterDate ? new Date(afterDate).getTime() : null;
      const beforeMs = beforeDate ? new Date(beforeDate).getTime() + 86400_000 : null;

      let contentSet: Map<string, string> | null = null;
      if (contentQuery.trim()) {
        const contentHits = await controller.driveContentSearch(rootPath, contentQuery.trim());
        contentSet = new Map(contentHits.map((h) => [h.path.toLowerCase(), h.snippet]));
      }

      for (const entry of entries) {
        const full = joinPath(rootPath, entry.name);
        if (matchesName(entry.name)) {
          if (minBytes != null && (entry.size ?? 0) < minBytes) continue;
          if (maxBytes != null && (entry.size ?? 0) > maxBytes) continue;
          if (afterMs != null && (entry.modifiedMs ?? 0) < afterMs) continue;
          if (beforeMs != null && (entry.modifiedMs ?? 0) > beforeMs) continue;
          if (onlyReadOnly && !entry.readOnly) continue;
          if (onlyHidden && !entry.hidden && !entry.name.startsWith('.')) continue;
          const snippet = contentSet ? contentSet.get(full.toLowerCase()) : undefined;
          if (contentSet && snippet === undefined) continue;
          results.push({ path: full, relName: entry.name, size: entry.size, modifiedMs: entry.modifiedMs, snippet });
        }
        if (searchArchives && isArchiveName(entry.name)) {
          try {
            const inner = await controller.driveArchiveList(full);
            for (const item of inner) {
              if (!item.directory && matchesName(item.name)) {
                results.push({ path: `${full}/${item.name}`, relName: `${entry.name}/${item.name}`, size: item.size, modifiedMs: null });
              }
            }
          } catch {
            // skip encrypted or unreadable archive
          }
        }
      }
      setHits(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const saveCurrentTemplate = () => {
    const name = templateName.trim();
    if (!name) return;
    const next: SearchTemplate[] = [
      ...templates.filter((item) => item.name !== name),
      { name, pattern, useRegex, contentQuery, minSizeKb, maxSizeKb, afterDate, beforeDate, onlyReadOnly, onlyHidden, searchArchives },
    ];
    setTemplates(next);
    saveTemplates(next);
    setTemplateName('');
  };

  const applyTemplate = (tpl: SearchTemplate) => {
    setPattern(tpl.pattern);
    setUseRegex(tpl.useRegex);
    setContentQuery(tpl.contentQuery);
    setMinSizeKb(tpl.minSizeKb);
    setMaxSizeKb(tpl.maxSizeKb);
    setAfterDate(tpl.afterDate);
    setBeforeDate(tpl.beforeDate);
    setOnlyReadOnly(tpl.onlyReadOnly);
    setOnlyHidden(tpl.onlyHidden);
    setSearchArchives(tpl.searchArchives);
  };

  return (
    <div
      data-testid="drive-search"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}
    >
      <div style={{ width: 620, maxWidth: '94vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--folio-panel, var(--folio-bg))', border: '1px solid var(--folio-border)', borderRadius: 8, padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>{t('drive.search')} — {rootPath}</strong>
          <button type="button" onClick={onClose} style={qBtn}>{t('drive.close')}</button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              data-testid="drive-search-input"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="*.txt"
              style={{ ...inputStyle, flex: 1 }}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
              {t('drive.renameRegex')}
            </label>
            <button type="submit" data-testid="drive-search-go" disabled={running} style={pBtn}>
              {running ? t('drive.loading') : t('drive.searchGo')}
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
            <input value={contentQuery} onChange={(e) => setContentQuery(e.target.value)} placeholder={t('drive.searchInsideFiles')} style={inputStyle} />
            <input type="number" min={0} value={minSizeKb} onChange={(e) => setMinSizeKb(e.target.value)} placeholder={t('drive.minSizeKb')} style={inputStyle} />
            <input type="number" min={0} value={maxSizeKb} onChange={(e) => setMaxSizeKb(e.target.value)} placeholder={t('drive.maxSizeKb')} style={inputStyle} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {t('drive.afterDate')}: <input type="date" value={afterDate} onChange={(e) => setAfterDate(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {t('drive.beforeDate')}: <input type="date" value={beforeDate} onChange={(e) => setBeforeDate(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={onlyReadOnly} onChange={(e) => setOnlyReadOnly(e.target.checked)} />
              {t('drive.attrReadOnly')}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={onlyHidden} onChange={(e) => setOnlyHidden(e.target.checked)} />
              {t('drive.attrHidden')}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="checkbox" checked={searchArchives} onChange={(e) => setSearchArchives(e.target.checked)} />
              {t('drive.searchInArchives')}
            </label>
          </div>
        </form>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11, borderTop: '1px solid var(--folio-border-light)', paddingTop: 6 }}>
          <input value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder={t('drive.templateName')} style={{ ...inputStyle, width: 150 }} />
          <button type="button" onClick={saveCurrentTemplate} style={qBtn}>{t('drive.saveTemplate')}</button>
          {templates.map((tpl) => (
            <button key={tpl.name} type="button" onClick={() => applyTemplate(tpl)} style={qBtn}>{tpl.name}</button>
          ))}
        </div>
        {error && <div style={{ fontSize: 12, color: 'var(--folio-danger, #dc2626)' }}>{error}</div>}
        <div style={{ flex: 1, minHeight: 120, maxHeight: 240, overflow: 'auto', border: '1px solid var(--folio-border)', borderRadius: 4, padding: 4 }}>
          {!hits.length ? (
            <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', padding: 6 }}>{t('drive.searchEmpty')}</div>
          ) : (
            hits.map((hit) => (
              <button
                key={hit.path}
                type="button"
                onClick={() => onJump(hit.path)}
                style={{ ...qBtn, display: 'block', width: '100%', textAlign: 'left', border: 'none', marginBottom: 2 }}
              >
                <div>{hit.path}</div>
                {hit.snippet && <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{hit.snippet}</div>}
              </button>
            ))
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--folio-ink-muted)' }}>{t('drive.items', { count: hits.length })}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              data-testid="drive-search-feed"
              disabled={!hits.length}
              onClick={() => {
                onFeedToPanel(
                  hits.map((h) => ({
                    name: h.relName,
                    directory: false,
                    size: h.size,
                    modifiedMs: h.modifiedMs,
                    readOnly: false,
                  })),
                );
                onClose();
              }}
              style={qBtn}
            >
              {t('drive.feedToPanel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const inputStyle: React.CSSProperties = { padding: '4px 6px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12 };
const qBtn: React.CSSProperties = { padding: '4px 8px', borderRadius: 4, border: '1px solid var(--folio-border)', background: 'var(--folio-bg)', color: 'var(--folio-ink)', fontSize: 12, cursor: 'pointer' };
const pBtn: React.CSSProperties = { ...qBtn, background: 'var(--folio-accent)', color: 'var(--folio-accent-contrast, white)', borderColor: 'var(--folio-accent)' };
