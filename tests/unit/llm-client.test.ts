/**
 * OpenAI-compatible LLM client (ADR-003): parses responses, degrades to
 * null on any failure, and enforces its timeout — via an abortable fake
 * fetch. No real network, no sleeps (the abort fires the promise).
 */
import { describe, it, expect } from 'vitest';
import { createOpenAiCompatClient } from '../../src/lib/llm/client';

function okFetch(content: string): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })) as typeof fetch;
}

function abortableSlowFetch(): typeof fetch {
  return (async (_url, init) =>
    new Promise((_resolve, reject) => {
      const signal = (init as RequestInit).signal;
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as typeof fetch;
}

describe('createOpenAiCompatClient', () => {
  it('returns the assistant content on a 200', async () => {
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 1000, fetchImpl: okFetch('hello'),
    });
    const out = await client.complete([{ role: 'user', content: 'hi' }]);
    expect(out).toBe('hello');
  });

  it('sends the OpenAI-compatible wire format to base/chat/completions', async () => {
    let capturedUrl = '';
    let capturedBody = '';
    const capture: typeof fetch = (async (url, init) => {
      capturedUrl = String(url);
      capturedBody = String((init as RequestInit).body);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }] }), { status: 200 });
    }) as typeof fetch;
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'test-model', timeoutMs: 1000, fetchImpl: capture,
    });
    await client.complete([{ role: 'system', content: 's' }, { role: 'user', content: 'u' }]);
    expect(capturedUrl).toBe('https://llm.example/v1/chat/completions');
    const parsed = JSON.parse(capturedBody) as { model: string; messages: Array<{ role: string }> };
    expect(parsed.model).toBe('test-model');
    expect(parsed.messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('degrades to null on non-200 responses', async () => {
    const failing: typeof fetch = (async () => new Response('nope', { status: 502 })) as typeof fetch;
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 1000, fetchImpl: failing,
    });
    expect(await client.complete([{ role: 'user', content: 'hi' }])).toBeNull();
  });

  it('degrades to null on malformed bodies', async () => {
    const bad: typeof fetch = (async () => new Response('<html>', { status: 200 })) as typeof fetch;
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 1000, fetchImpl: bad,
    });
    expect(await client.complete([{ role: 'user', content: 'hi' }])).toBeNull();
  });

  it('aborts and returns null when the provider exceeds the timeout', async () => {
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 20, fetchImpl: abortableSlowFetch(),
    });
    const started = Date.now();
    const out = await client.complete([{ role: 'user', content: 'hi' }]);
    expect(out).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('empty content degrades to null', async () => {
    const empty: typeof fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 })) as typeof fetch;
    const client = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 1000, fetchImpl: empty,
    });
    expect(await client.complete([{ role: 'user', content: 'hi' }])).toBeNull();
  });
});
