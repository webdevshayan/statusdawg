/**
 * Markdown sanitizer battery (security.md §2, plan.md M5): XSS fixtures
 * leave zero unsanitized markup; safe markdown survives; snapshot of the
 * rendered fixture output.
 */
import { describe, it, expect } from 'vitest';
import { renderSummaryHtml } from '../../src/lib/md/render';

const DANGEROUS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<a href="javascript:alert(1)">click</a>',
  '<a href="JAVASCRIPT:alert(1)">click</a>',
  '<a href="data:text/html,<script>alert(1)</script>">click</a>',
  '<style>body{display:none}</style>',
  '<svg onload=alert(1)>',
  '<iframe src="http://evil.example"></iframe>',
  '<div onclick="alert(1)">hi</div>',
  '<b onmouseover=alert(1)>x</b>',
  '<a href="vbscript:msgbox(1)">x</a>',
  'broken <unclosed <script> tag',
  '<p><em><strong>nested <script>alert(1)</script></strong></em></p>',
  '<object data="evil.swf"></object>',
  '<embed src="evil.swf">',
  '<form action="javascript:alert(1)"><input></form>',
  'javascript:alert(1)',
  '<img src="x" ONERROR="alert(1)">',
];

describe('XSS fixture battery', () => {
  it.each(DANGEROUS)('fixture leaves zero unsanitized markup: %s', (fixture) => {
    const html = renderSummaryHtml(fixture);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/onload/i);
    expect(html).not.toMatch(/onmouseover/i);
    expect(html).not.toMatch(/onclick/i);
    // javascript:/vbscript: may survive only as ESCAPED TEXT, never in href.
    expect(html).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
    expect(html).not.toMatch(/href\s*=\s*["']?\s*vbscript:/i);
    expect(html).not.toMatch(/data:text\/html/i);
    expect(html).not.toMatch(/<iframe|<object|<embed|<form|<svg|<style|<img/i);
  });

  it('raw HTML is escaped, not passed through', () => {
    const html = renderSummaryHtml('plain <b>bold</b> text');
    expect(html).not.toContain('<b>bold</b>'); // <b> is not allowlisted
    expect(html).not.toMatch(/<script/);
  });

  it('strips scripts entirely (content dropped, not escaped into text)', () => {
    const html = renderSummaryHtml('before<script>alert(1)</script>after');
    expect(html).not.toContain('alert(1)');
    expect(html).toContain('before');
    expect(html).toContain('after');
  });

  it('strips style tag content entirely', () => {
    const html = renderSummaryHtml('<style>body{display:none}</style>visible');
    expect(html).not.toContain('display:none');
    expect(html).toContain('visible');
  });
});

describe('allowlisted markdown survives', () => {
  it('renders paragraphs, emphasis, code, lists, links', () => {
    const md = 'Normal **bold** and *italic*.\n\n- item one\n- item two\n\n`inline code`\n\n```block code```';
    const html = renderSummaryHtml(md);
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<li>item one</li>');
    expect(html).toContain('<code>inline code</code>');
  });

  it('http/https links are kept with rel nofollow noopener forced', () => {
    const html = renderSummaryHtml('[status](https://example.com/x)');
    expect(html).toMatch(/<a href="https:\/\/example\.com\/x" rel="nofollow noopener">status<\/a>/);
  });

  it('links without rel in source get rel forced', () => {
    const html = renderSummaryHtml('[x](http://example.com "t")');
    expect(html).toContain('rel="nofollow noopener"');
  });

  it('escaped text stays escaped (output escaped by default)', () => {
    const html = renderSummaryHtml('5 < 6 and 7 > 6');
    expect(html).toContain('&lt;');
    expect(html).toContain('&gt;');
    expect(html).not.toContain('<6');
  });

  it('a bare javascript: string as plain text stays inert text', () => {
    const html = renderSummaryHtml('javascript:alert(1)');
    expect(html).not.toContain('<a');
    expect(html).toContain('<p>');
  });

  it('rendered fixture snapshot (CI goldens)', () => {
    const fixture = [
      '**Incident report**',
      '',
      'API returned 503 on 4 checks between 06:40 and 06:52 UTC.',
      '',
      '- first failure: 06:40',
      '- recovered: 06:52',
      '',
      '[dashboard](https://status.example.com/acme)',
      '<script>alert(1)</script>',
    ].join('\n');
    expect(renderSummaryHtml(fixture)).toMatchSnapshot();
  });
});
