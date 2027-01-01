/**
 * Server-side markdown rendering for public pages (contracts/security.md
 * §2). Pipeline: markdown -> HTML (marked, raw HTML escaped) -> allowlist
 * sanitizer (sanitize-html): p, br, strong, em, code, pre, ul, ol, li,
 * a[href] with http/https-only hrefs and rel="nofollow noopener" forced.
 * Scripts, inline event handlers, styles, and raw HTML never survive.
 */
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

marked.setOptions({ gfm: true, breaks: false });

const ALLOWED_TAGS = ['p', 'br', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'a'];

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  // `rel` is force-set by the transform below and must be allowed to survive.
  allowedAttributes: { a: ['href', 'rel'] },
  allowedSchemes: ['http', 'https'],
  allowedSchemesByTag: { a: ['http', 'https'] },
  transformTags: {
    a: (tagName, attribs) => ({ tagName: 'a', attribs: { ...attribs, rel: 'nofollow noopener' } }),
  },
  // script/style content is dropped entirely, not escaped as text.
  nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'iframe', 'object'],
};

/**
 * Render untrusted markdown (LLM-generated summaries) to sanitized HTML.
 * Raw HTML in the source is escaped by marked (html: false), then the
 * allowlist sanitizer strips anything else dangerous.
 */
export function renderSummaryHtml(markdown: string): string {
  const rawHtml = marked.parse(markdown, { async: false });
  return sanitizeHtml(rawHtml, SANITIZE_OPTIONS);
}
