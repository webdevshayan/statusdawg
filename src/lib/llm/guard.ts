/**
 * LLM no-fabrication post-guard (ADR-003, security.md §4): every integer and
 * timestamp in a generated summary must exist in the structured input JSON.
 * - ISO-like timestamps (2027-01-01T10:00:00Z) must appear verbatim in input.
 * - Clock times (10:00) must match an input check time rendered as HH:MM.
 * - Bare integers must match a number value in the input JSON.
 * Violation -> retry once -> deterministic template fallback (summary.ts).
 */

export interface SummaryInput {
  pageName: string;
  componentName: string;
  incidentStartedAt: number;
  incidentStartedAtIso: string;
  windowEndAtIso: string;
  totalChecks: number;
  failedChecks: number;
  okChecks: number;
  statusCodesObserved: number[];
  lastStatusCode: number | null;
  checks: Array<{
    checkedAt: number;
    checkedAtIso: string;
    checkedAtHHMM: string;
    statusCode: number | null;
    latencyMs: number | null;
  }>;
}

const ISO_TS = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?/g;
const CLOCK_TIME = /\b\d{1,2}:\d{2}\b/g;
/** Digit runs that are not adjacent to digits/decimal points (so "99.87"
 *  and "abc123" are not extracted, but "1200ms" is). */
const INTEGER = /(?<![\w.])\d+(?![\d.])/g;

/** Collect the full set of allowed facts from the structured input. */
function buildAllowedFacts(input: SummaryInput): {
  numbers: Set<number>;
  isoTimestamps: Set<string>;
  clockTimes: Set<string>;
} {
  const numbers = new Set<number>();
  const isoTimestamps = new Set<string>();
  const clockTimes = new Set<string>();
  const pushNumber = (v: number) => numbers.add(Math.round(v));
  pushNumber(input.incidentStartedAt);
  pushNumber(input.totalChecks);
  pushNumber(input.failedChecks);
  pushNumber(input.okChecks);
  for (const code of input.statusCodesObserved) pushNumber(code);
  if (input.lastStatusCode !== null) pushNumber(input.lastStatusCode);
  for (const check of input.checks) {
    pushNumber(check.checkedAt);
    pushNumber(check.statusCode ?? 0);
    pushNumber(check.latencyMs ?? 0);
    isoTimestamps.add(check.checkedAtIso);
    clockTimes.add(check.checkedAtHHMM);
  }
  isoTimestamps.add(input.incidentStartedAtIso);
  isoTimestamps.add(input.windowEndAtIso);
  // HH:MM forms of the window bounds are allowed clock times (the template
  // uses them; they are derived from input facts).
  clockTimes.add(input.incidentStartedAtIso.slice(11, 16));
  clockTimes.add(input.windowEndAtIso.slice(11, 16));
  return { numbers, isoTimestamps, clockTimes };
}

/**
 * Validate a candidate summary against the input facts. Returns the list of
 * fabricated tokens (empty list = summary accepted).
 */
export function guardSummary(summary: string, input: SummaryInput): string[] {
  const facts = buildAllowedFacts(input);
  const violations: string[] = [];

  const isoMatches = summary.match(ISO_TS) ?? [];
  let withoutIso = summary;
  for (const iso of isoMatches) {
    if (!facts.isoTimestamps.has(iso)) violations.push(`timestamp "${iso}" not in input`);
    withoutIso = withoutIso.replaceAll(iso, ' ');
  }

  const clockMatches = withoutIso.match(CLOCK_TIME) ?? [];
  let withoutClock = withoutIso;
  for (const time of clockMatches) {
    const padded = time.length === 4 ? `0${time}` : time;
    if (!facts.clockTimes.has(padded)) violations.push(`time "${time}" not in input`);
    withoutClock = withoutClock.replaceAll(time, ' ');
  }

  for (const match of withoutClock.matchAll(INTEGER)) {
    const value = Number(match[0]);
    if (!facts.numbers.has(value)) violations.push(`integer ${match[0]} not in input`);
  }
  return violations;
}
