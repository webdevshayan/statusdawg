/**
 * QA CRIT-2 gates: the client forms must never crash on a non-JSON error
 * body. Every shape (envelope JSON, plain text, HTML, empty, unreadable)
 * resolves to a usable message — the helper never throws.
 */
import { describe, it, expect } from 'vitest';
import {
  errorMessageFromResponse,
  GENERIC_ERROR_MESSAGE,
  messageFromErrorBody,
} from '../../src/lib/http/errorMessage';

function jsonResponse(body: string, status = 500): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } });
}

describe('messageFromErrorBody (envelope extraction)', () => {
  it('extracts the envelope message', () => {
    expect(
      messageFromErrorBody({ error: { code: 'validation_error', message: 'slug is taken', request_id: 'req_x' } }),
    ).toBe('slug is taken');
  });

  it('returns null for a missing, non-string, or blank message', () => {
    expect(messageFromErrorBody({ error: {} })).toBeNull();
    expect(messageFromErrorBody({ error: { message: '   ' } })).toBeNull();
    expect(messageFromErrorBody({ error: { message: 42 } })).toBeNull();
    expect(messageFromErrorBody({})).toBeNull();
  });

  it('returns null for non-objects', () => {
    expect(messageFromErrorBody('nope')).toBeNull();
    expect(messageFromErrorBody(null)).toBeNull();
    expect(messageFromErrorBody(42)).toBeNull();
    expect(messageFromErrorBody(undefined)).toBeNull();
  });
});

describe('errorMessageFromResponse (never throws, always a message)', () => {
  it('uses the server envelope {error, message} when present', async () => {
    const res = jsonResponse(JSON.stringify({ error: { code: 'conflict', message: 'That slug is taken.', request_id: 'req_1' } }), 409);
    await expect(errorMessageFromResponse(res)).resolves.toBe('That slug is taken.');
  });

  it('falls back to generic for valid JSON without an envelope', async () => {
    const res = jsonResponse('{"foo":"bar"}');
    await expect(errorMessageFromResponse(res)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });

  it('falls back to generic for malformed JSON', async () => {
    const res = jsonResponse('{"error": {"message":');
    await expect(errorMessageFromResponse(res)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });

  it('surfaces a short plain-text proxy message', async () => {
    const res = new Response('Service Unavailable', { status: 502 });
    await expect(errorMessageFromResponse(res)).resolves.toBe('Service Unavailable');
  });

  it('falls back to generic for HTML error pages (never renders markup)', async () => {
    const res = new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 });
    await expect(errorMessageFromResponse(res)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });

  it('falls back to generic for an empty body (e.g. 204-style proxy responses)', async () => {
    const res = new Response('', { status: 500 });
    await expect(errorMessageFromResponse(res)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });

  it('falls back to generic when the body stream is unreadable', async () => {
    const broken = { text: () => Promise.reject(new Error('stream gone')) } as unknown as Response;
    await expect(errorMessageFromResponse(broken)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });

  it('truncates long plain-text bodies', async () => {
    const res = new Response('x'.repeat(500), { status: 500 });
    const message = await errorMessageFromResponse(res);
    expect(message.length).toBeLessThanOrEqual(210);
    expect(message.startsWith('xxx')).toBe(true);
  });

  it('a 404 HTML page from an unknown API path yields the generic message', async () => {
    const res = new Response('<!DOCTYPE html><html>Not Found</html>', { status: 404 });
    await expect(errorMessageFromResponse(res)).resolves.toBe(GENERIC_ERROR_MESSAGE);
  });
});
