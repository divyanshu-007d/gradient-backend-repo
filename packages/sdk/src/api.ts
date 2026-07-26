import {
  type ComponentTree,
  ComponentTree as ComponentTreeSchema,
  type CompositionManifest,
  CompositionManifest as CompositionManifestSchema,
  type DeclaredSurface,
  type SessionContext,
} from '@gradient/schema';
import type { GradientConfig } from './config.js';

/**
 * Resolver client.
 *
 * Every response is validated against the shared schema before it is allowed
 * near the DOM. A malformed artifact is treated exactly like a network failure:
 * the caller falls back to declared order / declared children.
 */

export interface ResolvedSurface {
  manifest: CompositionManifest | null;
  /** region_id -> tree, only for content-owned regions with a LIVE arm. */
  trees: Record<string, ComponentTree>;
  tokenClasses: Record<string, string>;
  archetype: string | null;
  armId: string | null;
}

async function postJson(
  url: string,
  body: unknown,
  timeoutMs: number,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      mode: 'cors',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    // Timeout, offline, CORS, or 5xx. All the same to the caller: fall back.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The key is carried in the query string as well as the body.
 *
 * A CORS preflight has no body, so the server cannot know which tenant's origin
 * allowlist to check unless the key is in the URL. Omitting it means every
 * browser request fails preflight while server-to-server calls still pass —
 * exactly the kind of bug a Node-only test suite hides.
 */
function withKey(origin: string, path: string, key: string): string {
  return `${origin}${path}?key=${encodeURIComponent(key)}`;
}

export async function resolveSurface(
  config: GradientConfig,
  session: SessionContext,
  declared: DeclaredSurface,
): Promise<ResolvedSurface | null> {
  const payload = await postJson(
    withKey(config.apiOrigin, '/api/resolve', config.key),
    { key: config.key, session, surface: declared },
    config.manifestTimeoutMs,
  );
  if (!payload || typeof payload !== 'object') return null;

  const raw = payload as Record<string, unknown>;

  let manifest: CompositionManifest | null = null;
  if (raw.manifest) {
    const parsed = CompositionManifestSchema.safeParse(raw.manifest);
    if (parsed.success) {
      manifest = parsed.data;
    } else if (config.debug) {
      console.warn('[gradient] manifest failed schema validation, ignoring', parsed.error.issues);
    }
  }

  const trees: Record<string, ComponentTree> = {};
  if (raw.trees && typeof raw.trees === 'object') {
    for (const [regionId, value] of Object.entries(raw.trees as Record<string, unknown>)) {
      const parsed = ComponentTreeSchema.safeParse(value);
      if (parsed.success) trees[regionId] = parsed.data;
      else if (config.debug) console.warn('[gradient] tree failed validation', regionId, parsed.error.issues);
    }
  }

  return {
    manifest,
    trees,
    tokenClasses:
      raw.token_classes && typeof raw.token_classes === 'object'
        ? (raw.token_classes as Record<string, string>)
        : {},
    archetype: typeof raw.archetype === 'string' ? raw.archetype : null,
    armId: typeof raw.arm_id === 'string' ? raw.arm_id : null,
  };
}

/** Fire-and-forget observation upload. Never blocks rendering. */
export async function reportObservation(
  config: GradientConfig,
  session: SessionContext,
  tree: ComponentTree,
): Promise<void> {
  await postJson(withKey(config.apiOrigin, '/api/observe', config.key), { key: config.key, session, tree }, 4000);
}
