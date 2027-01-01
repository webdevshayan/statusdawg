/**
 * DNS resolution for the SSRF validator (security.md rule 3): A + AAAA
 * records via node:dns. The resolver is injectable so tests can simulate
 * DNS rebinding at the validator level without hitting the network.
 */
import { lookup } from 'node:dns/promises';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type DnsResolver = (host: string) => Promise<ResolvedAddress[]>;

/** Default resolver: lookup with all families (A + AAAA). */
export const defaultResolver: DnsResolver = async (host) => {
  const records = await lookup(host, { all: true, verbatim: true });
  const list = Array.isArray(records) ? records : [records];
  return list.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

/**
 * Chain resolver for rebinding simulation and tests: returns each listed
 * result once, in order, then repeats the last one.
 */
export function sequenceResolver(results: ResolvedAddress[][]): DnsResolver {
  let call = 0;
  return async () => {
    const result = results[Math.min(call, results.length - 1)];
    call += 1;
    return result ?? [];
  };
}
