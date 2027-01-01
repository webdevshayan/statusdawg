/**
 * Deterministic incident summary template (ADR-003 fallback). Built ONLY
 * from the structured input JSON — every number/time it emits is an input
 * fact, so the output always passes the fact guard.
 */
import type { SummaryInput } from './guard.ts';

function hhmm(iso: string): string {
  return iso.slice(11, 16);
}

/**
 * Build the fallback summary markdown from the structured input. Deterministic
 * (no clock reads) so tests can assert it exactly.
 */
export function templateSummary(input: SummaryInput): string {
  const codes = input.statusCodesObserved.join(', ');
  const last =
    input.lastStatusCode === null
      ? 'the final check did not complete'
      : `the most recent status code was ${input.lastStatusCode}`;
  const start = hhmm(input.incidentStartedAtIso);
  const end = hhmm(input.windowEndAtIso);
  return (
    `**${input.componentName}** (page ${input.pageName}) is reporting failures. ` +
    `${input.failedChecks} of ${input.totalChecks} checks failed between ${start} and ${end} UTC ` +
    `(since ${input.incidentStartedAtIso}). ` +
    `Status codes observed: ${codes || 'none (network errors)'}. ${last}. ` +
    `This summary was generated automatically from check results only.`
  );
}
