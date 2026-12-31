/**
 * AI assistant settings. Off by default.
 *
 * Provider settings (endpoint, model) live in localStorage. The API key never
 * does on desktop: it goes to the OS credential store through Rust. In the
 * browser build the key is kept in memory for this page session only.
 */
import { isDesktopPlatform } from '../platform';

export type AiProtocol = 'openai' | 'anthropic';

export interface AiSettings {
  enabled: boolean;
  /** Preset id, only used to label the choice. */
  preset: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  /** Send the current document as context in the side-panel chat. */
  includeContext: boolean;
}

export interface AiPreset {
  id: string;
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  needsKey: boolean;
}

export const AI_PRESETS: AiPreset[] = [
  { id: 'ollama', label: 'Ollama (local)', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'llama3.2', needsKey: false },
  { id: 'lmstudio', label: 'LM Studio (local)', protocol: 'openai', baseUrl: 'http://localhost:1234/v1', model: 'local-model', needsKey: false },
  { id: 'openai', label: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', needsKey: true },
  { id: 'anthropic', label: 'Anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-3-5-haiku-latest', needsKey: true },
  { id: 'xai', label: 'xAI', protocol: 'openai', baseUrl: 'https://api.x.ai/v1', model: 'grok-3-mini', needsKey: true },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', protocol: 'openai', baseUrl: '', model: '', needsKey: false },
];

export const AI_SETTINGS_KEY = 'folio_ai_settings';
export const AI_SETTINGS_EVENT = 'folio-ai-settings-changed';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  preset: 'ollama',
  protocol: 'openai',
  baseUrl: 'http://localhost:11434/v1',
  model: 'llama3.2',
  includeContext: true,
};

export function readAiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
      enabled: parsed.enabled === true,
      protocol: parsed.protocol === 'anthropic' ? 'anthropic' : 'openai',
      includeContext: parsed.includeContext !== false,
    };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function writeAiSettings(settings: AiSettings): void {
  const clean: AiSettings = { ...settings, baseUrl: settings.baseUrl.trim(), model: settings.model.trim() };
  try {
    localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // Storage may be unavailable; the settings then last for this session only.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AI_SETTINGS_EVENT));
}

export function isValidBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// ---- API key -------------------------------------------------------------

let browserSessionKey = '';

async function desktopInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = (window as any).__TAURI_INTERNALS__;
  if (internals?.invoke) return internals.invoke(cmd, args);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export type KeyStorage = 'keychain' | 'session';

export function keyStorageKind(): KeyStorage {
  return isDesktopPlatform() ? 'keychain' : 'session';
}

export async function saveApiKey(key: string): Promise<void> {
  if (isDesktopPlatform()) {
    await desktopInvoke('folio_ai_secret_set', { key });
    return;
  }
  browserSessionKey = key.trim();
}

export async function clearApiKey(): Promise<void> {
  if (isDesktopPlatform()) {
    await desktopInvoke('folio_ai_secret_clear');
    return;
  }
  browserSessionKey = '';
}

/** Whether a key is available. The key itself is never read back on desktop. */
export async function hasApiKey(): Promise<boolean> {
  if (isDesktopPlatform()) {
    try {
      return await desktopInvoke<boolean>('folio_ai_secret_status');
    } catch {
      return false;
    }
  }
  return browserSessionKey.length > 0;
}

/** Browser build only: the session key, sent by fetch from the page. */
export function browserApiKey(): string {
  return browserSessionKey;
}

/** Test helper. */
export function resetBrowserApiKeyForTests(): void {
  browserSessionKey = '';
}
