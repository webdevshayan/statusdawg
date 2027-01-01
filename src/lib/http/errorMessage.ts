/**
 * Client-side safe error-response parsing (QA CRIT-2). The client forms used
 * to call `res.json()` unconditionally on `!res.ok`, which throws an
 * uncaught SyntaxError when the body is empty or HTML (e.g. a 502 page from
 * a proxy) — the user saw nothing. This helper ALWAYS resolves to a
 * human-readable message, in order:
 *  1. the standard envelope `{error: {message}}` from contracts/api.md;
 *  2. a short plain-text body (proxy/HTML pages fall back to generic);
 *  3. a generic fallback message.
 */

/** Shown when the error body carries nothing usable. */
export const GENERIC_ERROR_MESSAGE = 'Something went wrong.';

interface ErrorEnvelope {
  error?: { message?: unknown };
}

/** Cut a plain-text body down so we never render a huge blob to the user. */
function truncate(body: string, max = 200): string {
  return body.length > max ? `${body.slice(0, max)}...` : body;
}

/**
 * Extract the friendly message from an envelope-shaped body. Returns null
 * for anything that is not an object carrying a non-empty string message.
 */
export function messageFromErrorBody(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const message = (data as ErrorEnvelope).error?.message;
  if (typeof message === 'string' && message.trim() !== '') return message;
  return null;
}

function looksLikeHtml(body: string): boolean {
  return /^\s*</.test(body);
}

/** A body that was clearly MEANT to be JSON but failed to parse. */
function looksLikeBrokenJson(body: string): boolean {
  return /^\s*[[{]/.test(body);
}

/**
 * Parse an error Response into a user-facing message. Never throws and
 * never returns an empty string, so `setError(await ...)` is always safe.
 */
export async function errorMessageFromResponse(res: Response): Promise<string> {
  let body: string;
  try {
    body = await res.text();
  } catch {
    return GENERIC_ERROR_MESSAGE;
  }
  if (body.trim() === '') return GENERIC_ERROR_MESSAGE;
  try {
    const fromEnvelope = messageFromErrorBody(JSON.parse(body));
    return fromEnvelope ?? GENERIC_ERROR_MESSAGE;
  } catch {
    // Not JSON: surface short plain text (e.g. "Service Unavailable") but
    // never raw HTML markup or truncated broken JSON — both get the generic.
    if (looksLikeHtml(body) || looksLikeBrokenJson(body)) return GENERIC_ERROR_MESSAGE;
    const text = truncate(body.trim());
    return text === '' ? GENERIC_ERROR_MESSAGE : text;
  }
}
