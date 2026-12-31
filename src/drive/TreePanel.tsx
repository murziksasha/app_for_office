import React, { useEffect, useState } from 'react';
import { useLatest } from './useLatest';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import type { PlatformAdapter } from '../platform/types';
import { t } from '../i18n';
import { baseName, joinPath, rootPath } from './model';

interface TreePanelProps {
  controller: PlatformAdapter;
  currentPath: string;
  onSelectPath: (path: string) => void;
  onClose: () => void;
}

export const TreePanel: React.FC<TreePanelProps> = ({
  controller,
  currentPath,
  onSelectPath,
  onClose,
}) => {
  const root = rootPath(currentPath) || currentPath;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [childrenMap, setChildrenMap] = useState<Record<string, string[]>>({});

  const loadChildren = async (dirPath: string) => {
    try {
      const entries = await controller.driveList(dirPath);
      const dirs = entries
        .filter((e) => e.directory && !e.link)
        .map((e) => joinPath(dirPath, e.name))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
      setChildrenMap((prev) => ({ ...prev, [dirPath]: dirs }));
    } catch {
      setChildrenMap((prev) => ({ ...prev, [dirPath]: [] }));
    }
  };

  const latestLoadChildren = useLatest(loadChildren);

  useEffect(() => {
    if (!root) return;
    setExpanded((prev) => ({ ...prev, [root]: true }));
    void latestLoadChildren.current(root);
    if (currentPath && currentPath !== root) {
      setExpanded((prev) => ({ ...prev, [currentPath]: true }));
      void latestLoadChildren.current(currentPath);
    }
  }, [root, currentPath, latestLoadChildren]);

  const toggleNode = (dirPath: string) => {
    const next = !expanded[dirPath];
    setExpanded((prev) => ({ ...prev, [dirPath]: next }));
    if (next && !childrenMap[dirPath]) {
      void loadChildren(dirPath);
    }
  };

  const renderNode = (dirPath: string, depth: number): React.ReactNode => {
    const isExpanded = Boolean(expanded[dirPath]);
    const isCurrent = dirPath.replace(/[\\/]+$/, '').toLowerCase() === currentPath.replace(/[\\/]+$/, '').toLowerCase();
    const children = childrenMap[dirPath] || [];
    const label = depth === 0 ? dirPath : baseName(dirPath) || dirPath;

    return (
      <div key={dirPath}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            paddingLeft: depth * 12 + 4,
            paddingRight: 6,
            height: 24,
            fontSize: 12,
            background: isCurrent ? 'color-mix(in srgb, var(--folio-accent) 18%, transparent)' : undefined,
            fontWeight: isCurrent ? 600 : 400,
            cursor: 'pointer',
          }}
        >
          <button
            type="button"
            aria-label={isExpanded ? 'Collapse' : 'Expand'}
            onClick={(e) => {
              e.stopPropagation();
              toggleNode(dirPath);
            }}
            style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', display: 'flex', alignItems: 'center' }}
          >
            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
          <Folder size={13} style={{ color: '#d97706', flexShrink: 0 }} />
          <span
            onClick={() => onSelectPath(dirPath)}
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}
            title={dirPath}
          >
            {label}
          </span>
        </div>
        {isExpanded && depth < 6 && children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <aside
      data-testid="drive-tree-panel"
      style={{
        width: 220,
        minWidth: 160,
        borderRight: '1px solid var(--folio-border)',
        background: 'var(--folio-panel, var(--folio-bg))',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px', borderBottom: '1px solid var(--folio-border-light)', fontSize: 11, fontWeight: 650 }}>
        <span>{t('drive.treeView')}</span>
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'transparent', border: 'none', color: 'var(--folio-ink-muted)', cursor: 'pointer', fontSize: 12 }}
        >
          ×
        </button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '4px 0' }}>
        {root ? renderNode(root, 0) : <div style={{ padding: 8, fontSize: 12, color: 'var(--folio-ink-muted)' }}>{t('drive.emptyTab')}</div>}
      </div>
    </aside>
  );
};
