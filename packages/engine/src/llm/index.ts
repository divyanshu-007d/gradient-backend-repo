import { anthropicBackend, gatewayBackend, openaiBackend } from './backends.js';
import { fixtureBackend } from './fixtures.js';
import { type LLMProvider, fixturesForced, withCache } from './provider.js';

export * from './provider.js';
export { fixtureBackend, readContext } from './fixtures.js';
export { anthropicBackend, gatewayBackend, openAICompatibleBackend, openaiBackend } from './backends.js';

let cached: LLMProvider | null = null;

/**
 * Resolve the provider.
 *
 * Order is deliberate: an explicit fixture flag wins over everything, because its
 * whole purpose is to be reachable when the network is not. Missing credentials
 * fall back to fixtures rather than throwing — a freshly cloned repo should run.
 */
export function getProvider(): LLMProvider {
  if (cached) return cached;

  if (fixturesForced()) {
    cached = withCache(fixtureBackend());
    return cached;
  }

  const preferred = process.env.GRADIENT_LLM_PROVIDER;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;

  /**
   * A local OpenAI-compatible gateway, preferred over direct vendor keys.
   *
   * Deliberately first among real backends: it needs no vendor credential in the
   * repo, and pointing at `localhost` means the demo does not depend on reaching
   * a vendor API from the venue.
   */
  const gatewayUrl = process.env.GRADIENT_LLM_BASE_URL;
  const gatewayKey = process.env.GRADIENT_LLM_API_KEY;
  const gatewayModel = process.env.GRADIENT_LLM_MODEL;

  const gatewayConfigured = Boolean(gatewayUrl && gatewayKey && gatewayModel);
  if (gatewayConfigured && preferred !== 'openai' && preferred !== 'anthropic') {
    cached = withCache(
      gatewayBackend({ apiKey: gatewayKey!, model: gatewayModel!, baseUrl: gatewayUrl! }),
    );
    return cached;
  }

  // A partial gateway config is a mistake, not a preference. Silently falling
  // through to fixtures would look like the model was consulted when it was not.
  if (!gatewayConfigured && (gatewayUrl || gatewayKey || gatewayModel)) {
    console.warn(
      '[gradient/llm] GRADIENT_LLM_BASE_URL, GRADIENT_LLM_API_KEY and GRADIENT_LLM_MODEL must all be set; ' +
        'ignoring the partial gateway config.',
    );
  }

  if (preferred === 'openai' && openaiKey) {
    cached = withCache(openaiBackend(openaiKey));
  } else if (preferred === 'anthropic' && anthropicKey) {
    cached = withCache(anthropicBackend(anthropicKey));
  } else if (anthropicKey) {
    cached = withCache(anthropicBackend(anthropicKey));
  } else if (openaiKey) {
    cached = withCache(openaiBackend(openaiKey));
  } else {
    cached = withCache(fixtureBackend());
  }

  return cached;
}

export function resetProvider(): void {
  cached = null;
}

export function providerName(): string {
  return getProvider().name;
}
