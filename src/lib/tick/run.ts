/**
 * One cron tick (contracts/api.md tick contract / docs/ARCHITECTURE.md):
 * load components -> SSRF-guarded checks (45s interval) -> checks rows +
 * last_status -> incident state machine -> LLM summary on open (write-once)
 * -> alert dispatch -> best-effort retention prune. Nothing here throws:
 * provider and prune failures degrade gracefully (ADR-003/004, data.md).
 */
import type { Db } from '../db/client.ts';
import { runPrune } from '../db/retention.ts';
import { defaultAlertProvider, type AlertProvider } from '../alerts/provider.ts';
import { dispatchIncidentAlerts } from '../alerts/dispatch.ts';
import { checkComponent, selectDueComponents } from '../checks/engine.ts';
import type { CheckTransport } from '../ssrf/fetcher.ts';
import type { DnsResolver } from '../ssrf/resolver.ts';
import { applyIncidentMachine } from '../incidents/service.ts';
import { buildSummaryInput, writeSummaryOnce } from './summary-input.ts';
import type { LlmClient } from '../llm/client.ts';
import { createOpenAiCompatClient } from '../llm/client.ts';
import { getEnv } from '../env.ts';

export interface TickDeps {
  transport?: CheckTransport;
  resolve?: DnsResolver;
  llm?: LlmClient | null;
  provider?: AlertProvider;
  /** Override the prune step (tests: inject failure without touching DB). */
  prune?: (nowMs: number) => Promise<{ prunedRows: number; error: string | null }>;
}

export interface TickResult {
  checked: number;
  incidentsOpened: number;
  incidentsResolved: number;
  alertsPending: number;
  prunedRows: number;
}

function tickLlm(deps: TickDeps): LlmClient | null {
  if (deps.llm !== undefined) return deps.llm;
  const env = getEnv();
  if (!env.OPENROUTER_API_KEY) return null;
  return createOpenAiCompatClient({
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.OPENROUTER_API_KEY,
    model: env.LLM_MODEL,
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/**
 * Run one full tick at time `nowMs`. Returns the tick counters for the
 * /api/cron/check response body. Idempotent: components checked within the
 * last 45s are skipped entirely.
 */
export async function runTick(db: Db, nowMs: number, deps: TickDeps = {}): Promise<TickResult> {
  const result: TickResult = { checked: 0, incidentsOpened: 0, incidentsResolved: 0, alertsPending: 0, prunedRows: 0 };
  const due = await selectDueComponents(db, nowMs);

  const llm = tickLlm(deps);
  const provider = deps.provider ?? defaultAlertProvider();

  for (const component of due) {
    result.checked += 1;
    await checkComponent(db, component, nowMs, { transport: deps.transport, resolve: deps.resolve });
    const transition = await applyIncidentMachine(db, component.id);
    if (transition.openedIncidentId) {
      result.incidentsOpened += 1;
      await handleOpened(db, transition.openedIncidentId, nowMs, llm, provider, result);
    }
    if (transition.resolvedIncidentId) {
      result.incidentsResolved += 1;
      const dispatch = await dispatchIncidentAlerts(db, transition.resolvedIncidentId, 'resolve', provider, nowMs);
      result.alertsPending += dispatch.alertsPending;
    }
  }

  const prune = deps.prune ?? ((t: number) => runPrune(db.$client, t));
  const pruneResult = await prune(nowMs);
  result.prunedRows = pruneResult.prunedRows;
  return result;
}

async function handleOpened(
  db: Db,
  incidentId: string,
  nowMs: number,
  llm: LlmClient | null,
  provider: AlertProvider,
  result: TickResult,
): Promise<void> {
  const input = await buildSummaryInput(db, incidentId, nowMs);
  if (input) {
    await writeSummaryOnce(db, incidentId, input, llm);
  }
  const dispatch = await dispatchIncidentAlerts(db, incidentId, 'open', provider, nowMs);
  result.alertsPending += dispatch.alertsPending;
}
