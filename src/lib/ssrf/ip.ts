/**
 * IP CIDR blocklist matching for the SSRF validator (contracts/security.md
 * §1 / ADR-001). Pure functions over string addresses — DNS is handled by
 * the resolver layer, this module only decides "blocked or not".
 */

const BLOCKED_IPV4: ReadonlyArray<{ net: number; bits: number }> = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4',
].map(cidrToV4);

const BLOCKED_IPV6: ReadonlyArray<{ net: bigint; bits: number }> = [
  '::/128', '::1/128', 'fc00::/7', 'fe80::/10',
].map(cidrToV6);

/** Convert dotted-quad IPv4 to a 32-bit number. */
export function ipv4ToInt(address: string): number {
  const parts = address.split('.');
  if (parts.length !== 4) throw new Error(`invalid IPv4: ${address}`);
  let out = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255 || !/^\d{1,3}$/.test(part)) {
      throw new Error(`invalid IPv4: ${address}`);
    }
    out = out * 256 + n;
  }
  return out >>> 0;
}

/** IPv6/IPv4-mapped string to a 128-bit BigInt (expanded). */
export function ipv6ToBigInt(address: string): bigint {
  const lower = address.toLowerCase();
  // IPv4-mapped / IPv4-compatible forms: re-express as ::ffff:a.b.c.d.
  const v4InV6 = lower.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4InV6) {
    const prefix = v4InV6[1];
    const v4Part = v4InV6[2];
    if (!prefix || !v4Part) throw new Error(`invalid IPv6: ${address}`);
    const v4 = ipv4ToInt(v4Part);
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    return expandV6(`${prefix}${hi}:${lo}`);
  }
  return expandV6(lower);
}

function expandV6(address: string): bigint {
  const halves = address.split('::');
  if (halves.length > 2) throw new Error(`invalid IPv6: ${address}`);
  const leftPart = halves[0];
  const rightPart = halves.length === 2 ? halves[1] : undefined;
  const left = leftPart ? leftPart.split(':') : [];
  const right = rightPart ? rightPart.split(':') : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 && missing !== 0) throw new Error(`invalid IPv6: ${address}`);
  if (halves.length === 2 && missing < 0) throw new Error(`invalid IPv6: ${address}`);
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) throw new Error(`invalid IPv6: ${address}`);
  let out = 0n;
  for (const group of groups) {
    const value = parseInt(group, 16);
    if (Number.isNaN(value) || value < 0 || value > 0xffff || !/^[0-9a-f]{1,4}$/.test(group)) {
      throw new Error(`invalid IPv6: ${address}`);
    }
    out = (out << 16n) | BigInt(value);
  }
  return out;
}

function cidrToV4(cidr: string): { net: number; bits: number } {
  const [addr, bitsStr] = cidr.split('/');
  if (!addr || !bitsStr) throw new Error(`invalid CIDR: ${cidr}`);
  const bits = Number(bitsStr);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { net: ipv4ToInt(addr) & mask, bits };
}

function cidrToV6(cidr: string): { net: bigint; bits: number } {
  const [addr, bitsStr] = cidr.split('/');
  if (!addr || !bitsStr) throw new Error(`invalid CIDR: ${cidr}`);
  const bits = Number(bitsStr);
  const value = ipv6ToBigInt(addr);
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(128 - bits);
  return { net: value & mask, bits };
}

function inV4Blocked(value: number): boolean {
  return BLOCKED_IPV4.some(({ net, bits }) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) === net;
  });
}

function inV6Blocked(value: bigint): boolean {
  return BLOCKED_IPV6.some(({ net, bits }) => {
    const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(128 - bits);
    return (value & mask) === net;
  });
}

/**
 * Decide whether an IP address is in a blocked range. IPv4-mapped IPv6
 * (`::ffff:0:0/96`) is re-checked as IPv4 (security.md rule 3). Throws on
 * unparseable input — callers treat throw as blocked (fail closed).
 */
export function isBlockedIp(address: string): boolean {
  try {
    if (address.includes(':')) {
      const value = ipv6ToBigInt(address);
      // ::ffff:x.x.x.x (mapped) falls inside ::ffff:0:0/96 -> re-check as v4.
      if (value >= 0xffff00000000n && value <= 0xffffffffffffn) {
        return inV4Blocked(Number(value & 0xffffffffn));
      }
      return inV6Blocked(value);
    }
    return inV4Blocked(ipv4ToInt(address));
  } catch {
    return true; // fail closed on malformed addresses
  }
}

/** True when the string parses as an IP literal (v4 or v6). */
export function isIpLiteral(host: string): boolean {
  if (host.includes(':')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  return false;
}
