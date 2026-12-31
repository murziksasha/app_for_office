import { afterEach, describe, expect, it } from 'vitest';
import {
  buildChatBody,
  chatEndpoint,
  deltaFromEvent,
  listModels,
  setAiTransportForTests,
  SseParser,
  streamChat,
  type StreamRequest,
} from '../src/ai/transport';
import { DEFAULT_AI_SETTINGS, readAiSettings, saveApiKey, hasApiKey, writeAiSettings, isValidBaseUrl, resetBrowserApiKeyForTests } from '../src/ai/settings';

function sse(payloads: string[]): string {
  return payloads.map((p) => 'data: ' + p + '\n\n').join('');
}

function mockProvider(reply: string, status = 200, chunkSize = 7) {
  const requests: StreamRequest[] = [];
  setAiTransportForTests(async (request, handlers) => {
    requests.push(request);
    handlers.onStatus?.(status);
    for (let i = 0; i < reply.length; i += chunkSize) handlers.onChunk(reply.slice(i, i + chunkSize));
  });
  return requests;
}

afterEach(() => {
  setAiTransportForTests(null);
  resetBrowserApiKeyForTests();
  localStorage.clear();
});

describe('AI settings', () => {
  it('is off by default and suggests a local Ollama endpoint', () => {
    const s = readAiSettings();
    expect(s.enabled).toBe(false);
    expect(s.baseUrl).toBe('http://localhost:11434/v1');
  });

  it('persists provider settings but never an API key', async () => {
    writeAiSettings({ ...DEFAULT_AI_SETTINGS, enabled: true, model: 'qwen2.5' });
    await saveApiKey('secret-key-123');
    expect(readAiSettings().model).toBe('qwen2.5');
    expect(await hasApiKey()).toBe(true);
    const dump = JSON.stringify({ ...localStorage });
    expect(dump).not.toContain('secret-key-123');
    expect(localStorage.getItem('folio_ai_settings')).not.toContain('secret');
  });

  it('validates base URLs', () => {
    expect(isValidBaseUrl('http://localhost:11434/v1')).toBe(true);
    expect(isValidBaseUrl('file:///etc/passwd')).toBe(false);
    expect(isValidBaseUrl('nonsense')).toBe(false);
  });
});

describe('AI transport', () => {
  it('builds endpoints and bodies for both protocols', () => {
    expect(chatEndpoint({ protocol: 'openai', baseUrl: 'http://localhost:11434/v1/' })).toBe('http://localhost:11434/v1/chat/completions');
    expect(chatEndpoint({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' })).toBe('https://api.anthropic.com/v1/messages');
    const body = JSON.parse(buildChatBody({ protocol: 'anthropic', model: 'm' }, [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ]));
    expect(body.system).toBe('sys');
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(body.stream).toBe(true);
  });

  it('parses SSE events split across chunks', () => {
    const parser = new SseParser();
    expect(parser.push('data: {"a":')).toEqual([]);
    expect(parser.push('1}\n\ndata: [DO')).toEqual(['{"a":1}']);
    expect(parser.push('NE]\r\n\r\n')).toEqual(['[DONE]']);
  });

  it('reads deltas from OpenAI and Anthropic events', () => {
    expect(deltaFromEvent('openai', '{"choices":[{"delta":{"content":"He"}}]}').text).toBe('He');
    expect(deltaFromEvent('anthropic', '{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}').text).toBe('Hi');
    expect(deltaFromEvent('openai', '[DONE]').done).toBe(true);
  });

  it('streams an OpenAI-compatible reply and reports deltas', async () => {
    const requests = mockProvider(
      sse(['{"choices":[{"delta":{"content":"Привіт"}}]}', '{"choices":[{"delta":{"content":", світ"}}]}', '[DONE]'])
    );
    const seen: string[] = [];
    const full = await streamChat({ ...DEFAULT_AI_SETTINGS }, [{ role: 'user', content: 'hi' }], {
      onDelta: (_d, all) => seen.push(all),
    });
    expect(full).toBe('Привіт, світ');
    expect(seen[seen.length - 1]).toBe('Привіт, світ');
    expect(requests[0].url).toBe('http://localhost:11434/v1/chat/completions');
    expect(requests[0].auth).toBe('bearer');
    expect(JSON.parse(requests[0].body!).stream).toBe(true);
  });

  it('streams an Anthropic reply', async () => {
    mockProvider(
      'event: message_start\ndata: {"type":"message_start"}\n\n' +
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}\n\n' +
        'event: message_stop\ndata: {"type":"message_stop"}\n\n'
    );
    const full = await streamChat({ ...DEFAULT_AI_SETTINGS, protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' }, [
      { role: 'user', content: 'hi' },
    ]);
    expect(full).toBe('Hello');
  });

  it('accepts a non-streaming JSON reply', async () => {
    mockProvider('{"choices":[{"message":{"content":"plain"}}]}', 200, 1000);
    expect(await streamChat({ ...DEFAULT_AI_SETTINGS }, [{ role: 'user', content: 'x' }])).toBe('plain');
  });

  it('turns HTTP errors into readable errors', async () => {
    mockProvider('{"error":{"message":"invalid api key"}}', 401);
    await expect(streamChat({ ...DEFAULT_AI_SETTINGS }, [{ role: 'user', content: 'x' }])).rejects.toThrow(/401.*invalid api key/);
  });

  it('lists models', async () => {
    const requests = mockProvider('{"data":[{"id":"llama3.2"},{"id":"qwen2.5"}]}', 200, 1000);
    expect(await listModels({ ...DEFAULT_AI_SETTINGS })).toEqual(['llama3.2', 'qwen2.5']);
    expect(requests[0].method).toBe('GET');
  });
});
