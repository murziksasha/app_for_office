/**
 * Chat transport for the AI assistant.
 *
 * Desktop: Rust (folio_ai_request) performs the HTTP call and streams the
 * body back over a Tauri channel, adding the key from the OS credential store.
 * Browser: fetch streams directly (the provider must allow CORS).
 */
import { isDesktopPlatform } from '../platform';
import { browserApiKey, type AiProtocol, type AiSettings } from './settings';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface StreamRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  auth: 'bearer' | 'x-api-key' | 'none';
  /** Unsaved key from the Settings form, used by "Test connection". */
  apiKeyOverride?: string;
}

export interface StreamHandlers {
  onStatus?: (status: number) => void;
  onChunk: (text: string) => void;
  signal?: AbortSignal;
}

export class AiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AiError';
    this.status = status;
  }
}

export type StreamTransport = (request: StreamRequest, handlers: StreamHandlers) => Promise<void>;

let transportOverride: StreamTransport | null = null;

/** Tests inject a mocked provider here; no network is used. */
export function setAiTransportForTests(transport: StreamTransport | null): void {
  transportOverride = transport;
}

function newRequestId(): string {
  return 'ai_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

async function desktopTransport(request: StreamRequest, handlers: StreamHandlers): Promise<void> {
  const { invoke, Channel } = await import('@tauri-apps/api/core');
  const requestId = newRequestId();
  const channel = new Channel<any>();
  let status = 0;
  let failure: string | null = null;
  channel.onmessage = (event: any) => {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'status') {
      status = Number(event.status) || 0;
      handlers.onStatus?.(status);
    } else if (event.type === 'chunk' && typeof event.text === 'string') {
      handlers.onChunk(event.text);
    } else if (event.type === 'error') {
      failure = String(event.message || 'AI request failed');
    }
  };
  const onAbort = () => {
    void invoke('folio_ai_cancel', { requestId }).catch(() => undefined);
  };
  handlers.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await invoke('folio_ai_request', {
      request: {
        requestId,
        url: request.url,
        method: request.method,
        headers: request.headers,
        body: request.body ?? null,
        auth: request.auth,
        apiKeyOverride: request.apiKeyOverride ?? null,
      },
      onEvent: channel,
    });
  } catch (err) {
    throw new AiError(failure || (err instanceof Error ? err.message : String(err)), status || undefined);
  } finally {
    handlers.signal?.removeEventListener('abort', onAbort);
  }
  if (failure) throw new AiError(failure, status || undefined);
  if (handlers.signal?.aborted) throw new AiError('cancelled');
}

async function browserTransport(request: StreamRequest, handlers: StreamHandlers): Promise<void> {
  const headers: Record<string, string> = { ...request.headers };
  const key = (request.apiKeyOverride || browserApiKey()).trim();
  if (key && request.auth === 'bearer') headers.Authorization = 'Bearer ' + key;
  if (key && request.auth === 'x-api-key') headers['x-api-key'] = key;
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? request.body : undefined,
      signal: handlers.signal,
    });
  } catch (err) {
    if (handlers.signal?.aborted) throw new AiError('cancelled');
    throw new AiError(
      'Could not reach the AI endpoint from the browser (network or CORS). ' +
        (err instanceof Error ? err.message : String(err))
    );
  }
  handlers.onStatus?.(response.status);
  if (!response.body) {
    handlers.onChunk(await response.text());
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    handlers.onChunk(decoder.decode(value, { stream: true }));
  }
  const tail = decoder.decode();
  if (tail) handlers.onChunk(tail);
}

function transport(): StreamTransport {
  if (transportOverride) return transportOverride;
  return isDesktopPlatform() ? desktopTransport : browserTransport;
}

function joinUrl(base: string, path: string): string {
  return base.trim().replace(/\/+$/, '') + path;
}

export function chatEndpoint(settings: Pick<AiSettings, 'protocol' | 'baseUrl'>): string {
  return settings.protocol === 'anthropic'
    ? joinUrl(settings.baseUrl, '/v1/messages')
    : joinUrl(settings.baseUrl, '/chat/completions');
}

export function modelsEndpoint(settings: Pick<AiSettings, 'protocol' | 'baseUrl'>): string {
  return joinUrl(settings.baseUrl, '/models');
}

function authMode(protocol: AiProtocol): 'bearer' | 'x-api-key' {
  return protocol === 'anthropic' ? 'x-api-key' : 'bearer';
}

function protocolHeaders(protocol: AiProtocol): Record<string, string> {
  return protocol === 'anthropic'
    ? { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }
    : { 'content-type': 'application/json' };
}

export function buildChatBody(settings: Pick<AiSettings, 'protocol' | 'model'>, messages: ChatMessage[]): string {
  if (settings.protocol === 'anthropic') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
    return JSON.stringify({ model: settings.model, max_tokens: 4096, stream: true, system: system || undefined, messages: rest });
  }
  return JSON.stringify({ model: settings.model, stream: true, messages });
}

/** Incremental SSE parser: feed chunks, get complete data payloads. */
export class SseParser {
  private buffer = '';
  push(chunk: string): string[] {
    this.buffer += chunk;
    const events: string[] = [];
    let index: number;
    while ((index = this.buffer.search(/\r?\n\r?\n/)) !== -1) {
      const raw = this.buffer.slice(0, index);
      const sep = this.buffer.slice(index).match(/^\r?\n\r?\n/)![0];
      this.buffer = this.buffer.slice(index + sep.length);
      const data = raw
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) events.push(data);
    }
    return events;
  }
  flush(): string[] {
    const rest = this.buffer;
    this.buffer = '';
    if (!rest.trim()) return [];
    return this.push(rest + '\n\n');
  }
}

/** Extracts the text delta from one SSE payload of either protocol. */
export function deltaFromEvent(protocol: AiProtocol, data: string): { text: string; done: boolean; error?: string } {
  if (data.trim() === '[DONE]') return { text: '', done: true };
  let json: any;
  try {
    json = JSON.parse(data);
  } catch {
    return { text: '', done: false };
  }
  if (json?.error) {
    const message = typeof json.error === 'string' ? json.error : json.error.message || JSON.stringify(json.error);
    return { text: '', done: true, error: String(message) };
  }
  if (protocol === 'anthropic') {
    if (json?.type === 'content_block_delta') return { text: String(json.delta?.text ?? ''), done: false };
    if (json?.type === 'message_stop') return { text: '', done: true };
    return { text: '', done: false };
  }
  const choice = json?.choices?.[0];
  const text = choice?.delta?.content ?? choice?.message?.content ?? '';
  return { text: typeof text === 'string' ? text : '', done: false };
}

function errorFromBody(status: number, body: string): AiError {
  let detail = body.trim();
  try {
    const json = JSON.parse(body);
    detail = json?.error?.message || json?.error || json?.message || detail;
  } catch {
    // keep raw text
  }
  if (typeof detail !== 'string') detail = JSON.stringify(detail);
  return new AiError('HTTP ' + status + (detail ? ': ' + detail.slice(0, 300) : ''), status);
}

export interface ChatOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string, full: string) => void;
  apiKeyOverride?: string;
}

/** Streams a chat completion and resolves with the full reply text. */
export async function streamChat(settings: AiSettings, messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
  const parser = new SseParser();
  let full = '';
  let raw = '';
  let status = 0;
  let sawSse = false;
  let streamError: string | undefined;
  const handle = (events: string[]) => {
    for (const data of events) {
      sawSse = true;
      const delta = deltaFromEvent(settings.protocol, data);
      if (delta.error) streamError = delta.error;
      if (delta.text) {
        full += delta.text;
        options.onDelta?.(delta.text, full);
      }
    }
  };
  await transport()(
    {
      url: chatEndpoint(settings),
      method: 'POST',
      headers: protocolHeaders(settings.protocol),
      body: buildChatBody(settings, messages),
      auth: authMode(settings.protocol),
      apiKeyOverride: options.apiKeyOverride,
    },
    {
      signal: options.signal,
      onStatus: (s) => {
        status = s;
      },
      onChunk: (text) => {
        raw += text;
        if (status < 400) handle(parser.push(text));
      },
    }
  );
  if (status >= 400) throw errorFromBody(status, raw);
  handle(parser.flush());
  if (streamError) throw new AiError(streamError);
  if (!sawSse && raw.trim()) {
    // A provider that ignored stream: true and answered with one JSON body.
    try {
      const json = JSON.parse(raw);
      const text =
        settings.protocol === 'anthropic'
          ? (json?.content || []).map((part: any) => part?.text || '').join('')
          : json?.choices?.[0]?.message?.content || '';
      if (text) {
        full = String(text);
        options.onDelta?.(full, full);
      }
    } catch {
      // not JSON either
    }
  }
  return full;
}

/** Lists model ids from the provider (GET /models). */
export async function listModels(
  settings: AiSettings,
  options: { apiKeyOverride?: string; signal?: AbortSignal } = {}
): Promise<string[]> {
  let raw = '';
  let status = 0;
  await transport()(
    {
      url: modelsEndpoint(settings),
      method: 'GET',
      headers: settings.protocol === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {},
      auth: authMode(settings.protocol),
      apiKeyOverride: options.apiKeyOverride,
    },
    {
      signal: options.signal,
      onStatus: (s) => {
        status = s;
      },
      onChunk: (text) => {
        raw += text;
      },
    }
  );
  if (status >= 400) throw errorFromBody(status, raw);
  try {
    const json = JSON.parse(raw);
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    return list.map((item: any) => String(item?.id || item?.name || '')).filter(Boolean);
  } catch {
    return [];
  }
}
