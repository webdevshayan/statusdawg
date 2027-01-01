/**
 * SSRF validator battery (contracts/security.md §1, ADR-001): CIDR
 * boundaries, mapped IPv6, 169.254.169.254, schemes, userinfo, plus DNS
 * rebinding simulation AT THE VALIDATOR LEVEL (per-hop re-resolution).
 * All DNS is injected — no test touches the network.
 */
import { describe, it, expect } from 'vitest';
import { isBlockedIp, ipv4ToInt, ipv6ToBigInt, isIpLiteral } from '../../src/lib/ssrf/ip';
import { checkUrlSurface } from '../../src/lib/ssrf/url';
import { validateCheckUrl } from '../../src/lib/ssrf/validate';
import { sequenceResolver, type ResolvedAddress } from '../../src/lib/ssrf/resolver';

const PUBLIC = (ip: string): ResolvedAddress => ({ address: ip, family: 4 });
const PUBLIC6 = (ip: string): ResolvedAddress => ({ address: ip, family: 6 });

describe('blocked IPv4 CIDR boundaries (security.md rule 3)', () => {
  const blocked: Array<[string, string]> = [
    ['0.0.0.0', '0.0.0.0/8'], ['0.255.255.255', '0.0.0.0/8'],
    ['10.0.0.1', '10.0.0.0/8'], ['10.255.255.255', '10.0.0.0/8'],
    ['100.64.0.1', '100.64.0.0/10'], ['100.127.255.255', '100.64.0.0/10'],
    ['127.0.0.1', '127.0.0.0/8'],
    ['169.254.169.254', '169.254.0.0/16'], // cloud metadata
    ['172.16.0.1', '172.16.0.0/12'], ['172.31.255.255', '172.16.0.0/12'],
    ['192.0.0.1', '192.0.0.0/24'],
    ['192.168.1.1', '192.168.0.0/16'],
    ['198.18.0.1', '198.18.0.0/15'], ['198.19.255.255', '198.18.0.0/15'],
    ['192.0.2.1', '192.0.2.0/24'],   // TEST-NET-1
    ['198.51.100.9', '198.51.100.0/24'], // TEST-NET-2
    ['203.0.113.9', '203.0.113.0/24'],   // TEST-NET-3
    ['224.0.0.1', '224.0.0.0/4'], ['239.255.255.255', '224.0.0.0/4'],
    ['240.0.0.1', '240.0.0.0/4'], ['255.255.255.255', '240.0.0.0/4'],
  ];
  it.each(blocked)('%s is inside %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '100.128.0.1', '100.63.255.255', '172.32.0.1', '198.20.0.1', '192.0.3.1'];
  it.each(allowed)('%s is NOT blocked (boundary outside)', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });
});

describe('blocked IPv6 + mapped forms (security.md rule 3)', () => {
  const blocked = ['::', '::1', 'fc00::1', 'fd12:3456:789a::1', 'fe80::1', 'febf::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '::ffff:169.254.169.254'];
  it.each(blocked)('%s is blocked', (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  const allowed = ['2001:db8::1', '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:0123:4567:89ab:cdef'];
  it.each(allowed)('%s is NOT blocked', (ip) => {
    expect(isBlockedIp(ip)).toBe(false);
  });

  it('fails closed on malformed addresses', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
    expect(isBlockedIp('1.2.3')).toBe(true);
    expect(isBlockedIp('1.2.3.4.5')).toBe(true);
  });

  it('parses IPv4 and IPv6 to numeric form', () => {
    expect(ipv4ToInt('127.0.0.1')).toBe(0x7f000001);
    expect(ipv6ToBigInt('::1')).toBe(1n);
    expect(ipv6ToBigInt('::ffff:8.8.8.8')).toBe(0xffff08080808n);
  });

  it('detects IP literals vs hostnames', () => {
    expect(isIpLiteral('127.0.0.1')).toBe(true);
    expect(isIpLiteral('::1')).toBe(true);
    expect(isIpLiteral('example.com')).toBe(false);
  });
});

describe('URL surface rules (security.md rules 1-2)', () => {
  const rejected: string[] = [
    'file:///etc/passwd',
    'data:text/html,hi',
    'ftp://example.com/file',
    'gopher://example.com',
    'http://user:pass@10.0.0.1/',
    'http://user@10.0.0.1/',
    'not a url at all',
  ];
  it.each(rejected)('%s -> rejected at the URL surface', (url) => {
    expect(checkUrlSurface(url).ok).toBe(false);
  });

  it('accepts well-formed http(s) URLs regardless of scheme case ("after lowercasing")', () => {
    expect(checkUrlSurface('HTTP://EXAMPLE.COM/').ok).toBe(true);
    expect(checkUrlSurface('https://example.com/monitor').ok).toBe(true);
  });

  it('rejects file:/data:/ftp: explicitly', () => {
    for (const url of ['file:///etc/passwd', 'data:text/html,x', 'ftp://example.com']) {
      expect(checkUrlSurface(url).ok).toBe(false);
    }
  });

  it('rejects credentials-in-URL', () => {
    expect(checkUrlSurface('http://user@10.0.0.1/').ok).toBe(false);
    expect(checkUrlSurface('https://user:pass@example.com/').ok).toBe(false);
  });
});

describe('write-time validation with DNS (security.md rule 3)', () => {
  it('accepts a public hostname resolving to public IPs', async () => {
    const resolver = sequenceResolver([[PUBLIC('93.184.216.34'), PUBLIC6('2606:2800:220:1:248:1893:25c8:1946')]]);
    const result = await validateCheckUrl('https://example.com/', resolver);
    expect(result.ok).toBe(true);
  });

  it('rejects when ANY A/AAAA record is blocked', async () => {
    const resolver = sequenceResolver([[PUBLIC('93.184.216.34'), PUBLIC('10.0.0.5')]]);
    const result = await validateCheckUrl('https://example.com/', resolver);
    expect(result.ok).toBe(false);
  });

  it('rejects IP-literal private hosts without DNS', async () => {
    for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://192.168.0.44/']) {
      const result = await validateCheckUrl(url);
      expect(result.ok).toBe(false);
    }
  });

  it('rejects DNS failure (fail closed)', async () => {
    const resolver = async () => { throw new Error('NXDOMAIN'); };
    const result = await validateCheckUrl('https://nonexistent.example/', resolver);
    expect(result.ok).toBe(false);
  });

  it('rejects empty DNS results (fail closed)', async () => {
    const resolver = async () => [];
    const result = await validateCheckUrl('https://empty.example/', resolver);
    expect(result.ok).toBe(false);
  });
});

describe('DNS rebinding simulation at the validator level (ADR-001 rule 4)', () => {
  it('a host that rebinds public -> private on re-resolution is rejected at the second resolution', async () => {
    // Hop 1 resolves public; hop 2 (redirect target) rebinds to metadata IP.
    const resolver = sequenceResolver([
      [PUBLIC('93.184.216.34')],
      [PUBLIC('169.254.169.254')],
    ]);
    const hop1 = await validateCheckUrl('https://evil.example/start', resolver);
    expect(hop1.ok).toBe(true);
    const hop2 = await validateCheckUrl('https://evil.example/redirect-target', resolver);
    expect(hop2.ok).toBe(false);
    if (!hop2.ok) expect(hop2.reason).toContain('blocked');
  });

  it('the same hostname resolving public then private fails the second hop (per-hop re-resolution)', async () => {
    const resolver = sequenceResolver([[PUBLIC('8.8.8.8')], [PUBLIC('192.168.1.1')]]);
    const url = 'https://rebind.example/x';
    expect((await validateCheckUrl(url, resolver)).ok).toBe(true);
    expect((await validateCheckUrl(url, resolver)).ok).toBe(false);
  });
});
