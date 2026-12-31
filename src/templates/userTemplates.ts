import type { SupportedDocumentKind } from '../types';
import { notifyAppDataChanged, onAppDataChanged, readAppData, writeAppData } from '../files/appData';

const NAME = 'user_templates.json' as const;
const MAX_USER_TEMPLATES = 100;

export interface UserTemplate {
  id: string;
  kind: SupportedDocumentKind;
  name: string;
  createdAt: number;
  /** Document JSONContent, FortuneSheet sheets (or { sheets, names }), or PresentationModel. */
  content: unknown;
}

const KINDS = new Set(['document', 'spreadsheet', 'presentation']);

function sanitize(raw: unknown): UserTemplate[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is UserTemplate =>
      Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string' && KINDS.has(item.kind) && item.content != null),
  );
}

export async function getUserTemplates(): Promise<UserTemplate[]> {
  try {
    return sanitize(await readAppData<unknown>(NAME)).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveUserTemplate(input: { kind: SupportedDocumentKind; name: string; content: unknown }): Promise<UserTemplate> {
  if (!KINDS.has(input.kind)) throw new Error('Only documents, spreadsheets, and presentations can be saved as templates.');
  const name = input.name.trim();
  if (!name) throw new Error('Enter a template name.');
  const existing = await getUserTemplates();
  const template: UserTemplate = {
    id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kind: input.kind,
    name,
    createdAt: Date.now(),
    content: structuredCloneSafe(input.content),
  };
  const next = [template, ...existing.filter((item) => !(item.kind === input.kind && item.name === name))].slice(0, MAX_USER_TEMPLATES);
  await writeAppData(NAME, next);
  notifyAppDataChanged(NAME);
  return template;
}

export async function deleteUserTemplate(id: string): Promise<UserTemplate[]> {
  const next = (await getUserTemplates()).filter((item) => item.id !== id);
  await writeAppData(NAME, next);
  notifyAppDataChanged(NAME);
  return next;
}

export async function renameUserTemplate(id: string, name: string): Promise<UserTemplate[]> {
  const trimmed = name.trim();
  const next = (await getUserTemplates()).map((item) => (item.id === id && trimmed ? { ...item, name: trimmed } : item));
  await writeAppData(NAME, next);
  notifyAppDataChanged(NAME);
  return next;
}

export function onUserTemplatesChanged(listener: () => void): () => void {
  return onAppDataChanged(NAME, listener);
}

function structuredCloneSafe(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

export function isUserTemplateId(id: string): boolean {
  return id.startsWith('user_');
}
