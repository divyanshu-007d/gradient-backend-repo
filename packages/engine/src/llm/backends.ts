import type { Backend, CompletionRequest, ProviderName } from './provider.js';

/**
 * Concrete model backends.
 *
 * Each is ~20 lines because that is all a backend should be. Everything
 * interesting — caching, JSON extraction, schema validation — lives in the
 * adapter, so swapping providers cannot change behaviour.
 */

function systemAndUser(request: CompletionRequest): { system: string; user: string } {
  const system = request.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const user = request.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('\n\n');
  return { system, user };
}

export function anthropicBackend(apiKey: string, model = 'claude-sonnet-4-20250514'): Backend {
  return {
    name: 'anthropic',
    fingerprint: `anthropic:${model}`,
    async send(request) {
      const { system, user } = systemAndUser(request);
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: request.maxTokens ?? 8000,
          temperature: request.temperature ?? 0,
          system: system || undefined,
          messages: [{ role: 'user', content: user }],
        }),
      });

      if (!res.ok) {
        throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 400)}`);
      }

      const body = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      const text = (body.content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text ?? '')
        .join('');
      if (!text) throw new Error('anthropic returned no text content');
      return text;
    },
  };
}

export interface OpenAICompatibleOptions {
  apiKey: string;
  model: string;
  /** Defaults to OpenAI itself. Any OpenAI-shaped endpoint works. */
  baseUrl?: string;
  name?: ProviderName;
  /**
   * `response_format: {type:'json_object'}` is an OpenAI feature. Gateways that
   * front Anthropic or Gemini models usually reject or ignore it, so it is opt-in
   * rather than always-on.
   */
  jsonMode?: boolean;
  timeoutMs?: number;
}

/**
 * Any OpenAI-shaped chat-completions endpoint.
 *
 * One backend covers OpenAI, a local gateway, or anything else speaking the same
 * shape, because the only things that vary are the base URL, the model id, and
 * whether the server understands `response_format`. Keeping them as parameters
 * rather than as three near-identical backends is the point of the adapter
 * (DECISIONS D-12): swapping the generator must not be able to change behaviour.
 */
export function openAICompatibleBackend(options: OpenAICompatibleOptions): Backend {
  const baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  return {
    name: options.name ?? 'openai',
    // Model-specific, so switching models cannot reuse the previous one's answers.
    fingerprint: `${options.name ?? 'openai'}:${options.model}`,
    async send(request) {
      const { system, user } = systemAndUser(request);

      // A hung request is worse than a failed one: generation sits inside an HTTP
      // handler, and without a deadline a stalled gateway becomes a stalled demo.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 180_000);

      let res: Response;
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
          signal: controller.signal,
          body: JSON.stringify({
            model: options.model,
            temperature: request.temperature ?? 0,
            max_tokens: request.maxTokens ?? 8000,
            /**
             * Explicitly false, never omitted.
             *
             * Some gateways stream by default when `stream` is absent, and this
             * client parses a single JSON body. Leaving it unset produced an SSE
             * response that failed to parse with a misleading error, so the field
             * is always sent.
             */
            stream: false,
            ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages: [
              ...(system ? [{ role: 'system' as const, content: system }] : []),
              { role: 'user' as const, content: user },
            ],
          }),
        });
      } catch (err) {
        clearTimeout(timeout);
        if ((err as Error).name === 'AbortError') {
          throw new Error(`${options.name ?? 'openai'} timed out after ${options.timeoutMs ?? 180_000}ms`);
        }
        throw err;
      }
      clearTimeout(timeout);

      const raw = await res.text();
      if (!res.ok) {
        throw new Error(`${options.name ?? 'openai'} ${res.status}: ${raw.slice(0, 400)}`);
      }
      if (raw.startsWith('data:') || raw.startsWith(':')) {
        throw new Error(
          `${options.name ?? 'openai'} returned a stream despite stream:false — this client needs a single JSON body`,
        );
      }

      let body: { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } };
      try {
        body = JSON.parse(raw) as typeof body;
      } catch {
        throw new Error(`${options.name ?? 'openai'} returned non-JSON: ${raw.slice(0, 300)}`);
      }
      // Gateways can return 200 with an error object in the body.
      if (body.error) throw new Error(`${options.name ?? 'openai'}: ${body.error.message ?? 'unknown error'}`);

      const text = body.choices?.[0]?.message?.content;
      if (!text) throw new Error(`${options.name ?? 'openai'} returned no content`);
      return text;
    },
  };
}

export function openaiBackend(apiKey: string, model = 'gpt-4o-2024-11-20'): Backend {
  return openAICompatibleBackend({ apiKey, model, jsonMode: true });
}

/**
 * A local OpenAI-compatible gateway (OmniRoute and similar).
 *
 * Worth its own constructor only because the defaults differ in ways that matter:
 * no JSON mode, since the models behind it are mostly Anthropic-family and reject
 * the parameter, and a longer timeout, since a local proxy may be starting a
 * cold upstream.
 */
export function gatewayBackend(options: {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs?: number;
}): Backend {
  return openAICompatibleBackend({
    ...options,
    name: 'gateway',
    jsonMode: false,
    timeoutMs: options.timeoutMs ?? 240_000,
  });
}
