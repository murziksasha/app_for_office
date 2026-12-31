import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import type { SupportedDocumentKind } from '../types';
import { getGalleryTemplates } from './gallery';
import { templateThumbnail } from './thumbnail';
import { deleteUserTemplate, getUserTemplates, onUserTemplatesChanged, type UserTemplate } from './userTemplates';

export interface GallerySelection {
  id: string;
  kind: SupportedDocumentKind;
}

interface TemplateGalleryProps {
  onUse: (selection: GallerySelection) => void;
  /** Compact layout for Backstage. */
  compact?: boolean;
  testIdPrefix?: string;
}

type Filter = 'all' | SupportedDocumentKind | 'mine';

interface Card {
  id: string;
  kind: SupportedDocumentKind;
  title: string;
  description: string;
  thumbnail: string;
  user: boolean;
}

export const TemplateGallery: React.FC<TemplateGalleryProps> = ({ onUse, compact = false, testIdPrefix = 'template' }) => {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  const [userTemplates, setUserTemplates] = useState<UserTemplate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = () => void getUserTemplates().then((list) => active && setUserTemplates(list));
    load();
    const off = onUserTemplatesChanged(load);
    return () => {
      active = false;
      off();
    };
  }, []);

  const cards = useMemo<Card[]>(() => {
    const built = getGalleryTemplates().map((tpl) => ({
      id: tpl.id,
      kind: tpl.kind,
      title: t(tpl.titleKey),
      description: t(tpl.descriptionKey),
      thumbnail: templateThumbnail(tpl.kind, tpl.getContent()),
      user: false,
    }));
    const mine = userTemplates.map((tpl) => ({
      id: tpl.id,
      kind: tpl.kind,
      title: tpl.name,
      description: t('templates.userTemplateDesc', { date: new Date(tpl.createdAt).toLocaleDateString() }),
      thumbnail: templateThumbnail(tpl.kind, tpl.content),
      user: true,
    }));
    return [...mine, ...built];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userTemplates, t, i18n.language]);

  const visible = cards.filter((card) => (filter === 'all' ? true : filter === 'mine' ? card.user : card.kind === filter && !card.user));
  const selectedCard = visible.find((card) => card.id === selected) || null;

  const filters: Array<[Filter, string]> = [
    ['all', t('templates.filterAll')],
    ['document', t('templates.filterDocuments')],
    ['spreadsheet', t('templates.filterSpreadsheets')],
    ['presentation', t('templates.filterPresentations')],
    ['mine', t('templates.filterMine', { count: userTemplates.length })],
  ];

  return (
    <div data-testid={`${testIdPrefix}-gallery`}>
      <div role="tablist" aria-label={t('start.templates')} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {filters.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            data-testid={`${testIdPrefix}-filter-${id}`}
            onClick={() => setFilter(id)}
            style={{
              padding: '4px 10px',
              borderRadius: 999,
              border: '1px solid var(--folio-border)',
              background: filter === id ? 'var(--folio-teal)' : 'var(--folio-panel)',
              color: filter === id ? 'var(--folio-accent-contrast, white)' : 'var(--folio-ink)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--folio-ink-muted)', padding: '12px 0' }}>{t('templates.noUserTemplates')}</div>
      ) : (
        <div
          data-testid={testIdPrefix === 'start-template' ? 'start-templates-grid' : `${testIdPrefix}-grid`}
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, minmax(${compact ? 150 : 170}px, 1fr))`,
            gap: 12,
          }}
        >
          {visible.map((card) => {
            const isSelected = selected === card.id;
            return (
              <div
                key={card.id}
                data-testid={`${testIdPrefix}-card-${card.id}`}
                style={{
                  backgroundColor: 'var(--folio-panel)',
                  border: `1px solid ${isSelected ? 'var(--folio-teal)' : 'var(--folio-border)'}`,
                  borderRadius: 'var(--folio-radius-md, 8px)',
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  boxShadow: 'var(--folio-shadow-sm)',
                }}
              >
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-${card.id}`}
                  aria-label={card.title}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelected(card.id);
                    onUse({ id: card.id, kind: card.kind });
                  }}
                  onDoubleClick={() => onUse({ id: card.id, kind: card.kind })}
                  style={{
                    border: 'none',
                    background: 'var(--folio-bg-alt, #f8fafc)',
                    padding: 4,
                    cursor: 'pointer',
                    height: compact ? 110 : 140,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 4,
                  }}
                >
                  <img src={card.thumbnail} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                </button>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--folio-ink)' }}>{card.title}</div>
                <div style={{ fontSize: 11, color: 'var(--folio-ink-muted)', lineHeight: 1.35, flex: 1 }}>{card.description}</div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-use-${card.id}`}
                    onClick={() => onUse({ id: card.id, kind: card.kind })}
                    style={{
                      flex: 1,
                      padding: '4px 8px',
                      borderRadius: 4,
                      border: '1px solid var(--folio-teal)',
                      background: isSelected || !selectedCard ? 'var(--folio-teal)' : 'var(--folio-panel)',
                      color: isSelected || !selectedCard ? 'var(--folio-accent-contrast, white)' : 'var(--folio-teal)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {t('templates.newFromTemplate')}
                  </button>
                  {card.user && (
                    <button
                      type="button"
                      data-testid={`${testIdPrefix}-delete-${card.id}`}
                      title={t('templates.deleteUserTemplate')}
                      aria-label={t('templates.deleteUserTemplate')}
                      onClick={() => void deleteUserTemplate(card.id)}
                      style={{ border: 'none', background: 'transparent', color: 'var(--folio-ink-muted)', cursor: 'pointer', padding: 4 }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
