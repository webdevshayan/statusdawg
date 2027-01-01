/**
 * OpenAI-compatible chat completion client (ADR-003 / orchestrator decision
 * 2). Defaults to the OpenRouter endpoint; timeout hard-capped at 10s;
 * failures degrade to null — never thrown into the tick.
 */
export interface LlmClient {
  /** Return the assistant message content, or null on any failure. */
  complete(messages: LlmMessage[]): Promise<string | null>;
}

export interface LlmMessage {
  role: 'system' | 'user';
  content: string;
}

export interface OpenAiCompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** Test seam: override fetch (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

/**
 * Create an OpenAI-compatible LLM client. Any transport error, non-200
 * response, malformed body, or timeout resolves to null (graceful failure).
 */
export function createOpenAiCompatClient(config: OpenAiCompatConfig): LlmClient {
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  return {
    async complete(messages: LlmMessage[]): Promise<string | null> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.timeoutMs);
      try {
        const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({ model: config.model, messages, temperature: 0 }),
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const data = (await res.json()) as ChatCompletionResponse;
        const content = data.choices?.[0]?.message?.content;
        return typeof content === 'string' && content.length > 0 ? content : null;
      } catch {
        return null; // timeout / abort / network / parse — graceful
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
