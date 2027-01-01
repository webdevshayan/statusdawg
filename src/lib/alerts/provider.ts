/**
 * Alert provider abstraction (ADR-004). Two implementations:
 * - ResendProvider: used when RESEND_API_KEY + ALERT_FROM_EMAIL are set.
 * - PendingProvider: default when absent — marks rows `pending` with
 *   `alerted_at` null ("delivery pending"). No code path throws on missing
 *   keys; delivery is visible and re-drivable instead of silently dropped.
 */
import { getEnv } from '../env.ts';

export type AlertSendResult = 'sent' | 'failed' | 'pending';

export interface AlertMessage {
  to: string;
  event: 'open' | 'resolve';
  componentName: string;
  pageName: string;
  summaryMd: string | null;
}

export interface AlertProvider {
  readonly name: 'resend' | 'pending' | 'stub';
  send(message: AlertMessage): Promise<AlertSendResult>;
}

/** Default provider when email is unconfigured (ADR-004). */
export class PendingProvider implements AlertProvider {
  readonly name = 'pending' as const;

  async send(_message: AlertMessage): Promise<AlertSendResult> {
    // Persisted pending state; nothing to throw. Rows keep alerted_at null.
    return 'pending';
  }
}

/** Resend-backed provider (only constructed when env vars are present). */
export class ResendProvider implements AlertProvider {
  readonly name = 'resend' as const;

  constructor(
    private readonly apiKey: string,
    private readonly fromEmail: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  async send(message: AlertMessage): Promise<AlertSendResult> {
    try {
      const res = await this.fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          from: this.fromEmail,
          to: [message.to],
          subject: subjectFor(message),
          text: bodyFor(message),
        }),
      });
      return res.ok ? 'sent' : 'failed';
    } catch {
      return 'failed';
    }
  }
}

function subjectFor(message: AlertMessage): string {
  const kind = message.event === 'open' ? 'OPENED' : 'RESOLVED';
  return `[${message.pageName}] Incident ${kind}: ${message.componentName}`;
}

function bodyFor(message: AlertMessage): string {
  const kind = message.event === 'open' ? 'opened' : 'resolved';
  const summary = message.summaryMd ? `\n\n${message.summaryMd}` : '';
  return `An incident was ${kind} for ${message.componentName} on ${message.pageName}.${summary}`;
}

/** Choose the provider from validated env (ADR-004). Never throws. */
export function defaultAlertProvider(): AlertProvider {
  const env = getEnv();
  if (env.RESEND_API_KEY && env.ALERT_FROM_EMAIL) {
    return new ResendProvider(env.RESEND_API_KEY, env.ALERT_FROM_EMAIL);
  }
  return new PendingProvider();
}
