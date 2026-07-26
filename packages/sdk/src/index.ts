import type { DeclaredSurface, EventName, IngestEvent, SessionContext } from '@gradient/schema';
import { Autocapture } from './autocapture.js';
import { type GradientConfig, resolveConfig, viewportClass } from './config.js';
import { type SurfaceHandle, applyManifest, discoverSurfaces, measureRegions, restoreDeclaredOrder } from './compose.js';
import { ATTR } from './dom.js';
import { observeSurface } from './observe.js';
import { renderTreeInto } from './render.js';
import { type ResolvedSurface, reportObservation, resolveSurface } from './api.js';
import { type Session, startSession } from './session.js';
import { Transport } from './transport.js';

export { ATTR, SELECTOR } from './dom.js';
export { viewportClass } from './config.js';
export type { GradientConfig } from './config.js';
export { discoverSurfaces, applyManifest, restoreDeclaredOrder, measureRegions } from './compose.js';
export type { SurfaceHandle } from './compose.js';
export { observeSurface, observeBlocks } from './observe.js';
export { renderTreeInto } from './render.js';
export { resolveSurface } from './api.js';
export type { ResolvedSurface } from './api.js';
export { injectStyles } from './styles.js';

export interface GradientInstance {
  readonly sessionId: string;
  readonly surfaceId: string;
  readonly session: SessionContext;
  readonly config: GradientConfig;
  track: (name: EventName, extra?: Partial<IngestEvent>) => void;
  flush: () => Promise<void>;
  /**
   * Resolve a surface without rendering it. The entry point for external
   * renderers (`renderMode: 'external'`), so `@gradient/react` can hand the
   * manifest to React instead of the SDK touching the DOM.
   */
  resolve: (declared: DeclaredSurface) => Promise<ResolvedSurface | null>;
  /** Attribute subsequent events to the arm the renderer actually applied. */
  setArm: (armId: string | null) => void;
  /**
   * Declare the authoritative surface id. External renderers must call this:
   * without it events key to a path-derived guess and never join the registry.
   */
  setSurface: (surfaceId: string) => void;
  /** Upload a `dom_derived` observation for a subtree the renderer owns. */
  observe: (root: Element | null, surfaceId?: string) => void;
  /** Force back to the developer's declared order. The manual kill switch. */
  revert: () => void;
  destroy: () => void;
  debug: () => Record<string, unknown>;
}

/** Path-derived surface id, used when no surface is declared (Tier 0). */
function surfaceIdFromPath(): string {
  const slug = window.location.pathname
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9/]+/g, '_')
    .replace(/\/+/g, '.')
    .toLowerCase();
  return slug.length > 0 ? slug : 'home';
}

export async function init(
  input: Partial<GradientConfig> & { key: string; apiOrigin: string },
): Promise<GradientInstance> {
  const config = resolveConfig(input);
  const viewport = viewportClass();

  // In `external` mode we do not discover or touch surfaces at all. The wrapper
  // owns rendering; we only capture and resolve.
  const managesComposition = !config.observeOnly && config.renderMode === 'sdk';
  const surfaces = managesComposition ? discoverSurfaces(viewport) : [];
  const primary: SurfaceHandle | undefined = surfaces[0];
  const surfaceId = config.surfaceId ?? primary?.surfaceId ?? surfaceIdFromPath();

  const session: Session = startSession(surfaceId);
  const transport = new Transport(config, session.context);
  transport.start();

  let liveArmId: string | null = null;
  // Mutable because under an external renderer the authoritative surface id
  // arrives when the wrapper mounts, after init has already returned.
  let currentSurfaceId = surfaceId;

  const autocapture = new Autocapture({
    transport,
    sessionId: session.context.session_id,
    surfaceId: () => currentSurfaceId,
    viewport,
    armId: () => liveArmId,
  });

  const contentRestores: Array<() => void> = [];

  // ── Tier 1: resolve and render, if any surface was declared ────────────────
  //
  // Rendering is attempted before autocapture starts so the first `view` events
  // describe the layout the user actually saw, not the declared one.
  for (const handle of surfaces) {
    const resolved = await resolveSurface(config, session.context, handle.declared);

    if (!resolved) {
      // Timeout, network failure, or a non-LIVE arm. Declared order stands.
      restoreDeclaredOrder(handle);
      continue;
    }

    liveArmId = resolved.armId;

    if (resolved.manifest) {
      applyManifest(handle, resolved.manifest);
    } else {
      restoreDeclaredOrder(handle);
    }

    for (const [regionId, tree] of Object.entries(resolved.trees)) {
      const el = handle.regions.get(regionId);
      // Content control only where the developer opted in. A tree for a region
      // that is not content-owned is ignored rather than applied.
      if (!el || el.getAttribute(ATTR.content) !== 'own') continue;
      const handleRestore = renderTreeInto(el, tree.root, { tokenClasses: resolved.tokenClasses });
      contentRestores.push(handleRestore.restore);
    }
  }

  /**
   * Under an external renderer, hold autocapture until the surface id is known.
   *
   * Autocapture would otherwise start before the React wrapper mounts, and the
   * first handful of events — `session_start`, `page_view`, the early `view` and
   * `scroll_depth` rows — would be keyed to a path-derived guess. Those are
   * exactly the events a reach diagnosis depends on, so a fraction of them
   * landing under the wrong surface id is not a cosmetic problem.
   *
   * The timeout is the safety net: a page that never declares a surface still
   * gets captured, keyed to the path, rather than capturing nothing.
   */
  let captureStarted = false;
  const startCapture = (): void => {
    if (captureStarted) return;
    captureStarted = true;
    autocapture.start();
  };

  if (config.renderMode === 'external') {
    setTimeout(startCapture, 1500);
  } else {
    startCapture();
  }

  // ── Tier 0 observation, always ─────────────────────────────────────────────
  //
  // Runs in every mode, including `external` and `observeOnly`. This is what
  // makes a read-only install useful on day one: the geometry it reports is how
  // we know a CTA renders at 1,240px on an 844px viewport.
  //
  // Deferred so it measures settled geometry and never competes with first paint.
  const observeAfterPaint = (): void => {
    // Skipped under an external renderer: the wrapper triggers observation itself,
    // once it has mounted and can supply the authoritative surface id and root.
    if (config.renderMode === 'external') return;
    const tree = observeSurface({ surfaceId: currentSurfaceId, viewport, root: primary?.element ?? null });
    if (tree) void reportObservation(config, session.context, tree);
  };
  if (document.readyState === 'complete') setTimeout(observeAfterPaint, 300);
  else window.addEventListener('load', () => setTimeout(observeAfterPaint, 300), { once: true });

  return {
    sessionId: session.context.session_id,
    surfaceId,
    session: session.context,
    config,
    track: (name, extra) => autocapture.track(name, extra),
    flush: () => transport.flush(),
    resolve: (declared) => resolveSurface(config, session.context, declared),
    setArm: (armId) => {
      liveArmId = armId;
    },
    setSurface: (next) => {
      currentSurfaceId = next;
      // The surface is known now, so capture can begin correctly keyed.
      startCapture();
    },
    observe: (root, id) => {
      const tree = observeSurface({ surfaceId: id ?? currentSurfaceId, viewport, root });
      if (tree) void reportObservation(config, session.context, tree);
    },
    revert: () => {
      for (const restore of contentRestores.splice(0)) restore();
      for (const handle of surfaces) restoreDeclaredOrder(handle);
    },
    destroy: () => {
      autocapture.stop();
      void transport.flush({ beacon: true });
      transport.stop();
    },
    debug: () => ({
      config,
      session: session.context,
      coldStartArchetype: session.archetype,
      liveArmId,
      surfaces: surfaces.map((s) => ({
        surface_id: s.surfaceId,
        declared_order: s.declared.declared_order,
        content_owned: s.declared.content_owned,
        measured: measureRegions(s),
      })),
      transport: transport.stats(),
    }),
  };
}
