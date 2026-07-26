'use client';

import type { ComponentTree, CompositionManifest, DeclaredSurface, RegionLayout } from '@gradient/schema';
import { checkManifestCompleteness } from '@gradient/schema';
import { ATTR, injectStyles, viewportClass } from '@gradient/sdk';
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useGradient } from './context.js';

/**
 * `GradientSurface` — composition control, done by React.
 *
 * The reorder here is React reordering its OWN keyed children. Component
 * identity is preserved by `key={region_id}`, so state survives a move, there is
 * no ref mounting, no DOM node is moved underneath the reconciler, and there is
 * no hydration mismatch. That is why this is the recommended Tier 1 path
 * (DECISIONS D-34).
 *
 * Server render and first paint use DECLARED order — the order the developer
 * wrote. Reordering happens after the manifest resolves. That is a visible shift
 * when the cluster can only be resolved client-side, and it's a known cost
 * rather than a hidden one.
 */

const LAYOUT_CLASS: Record<RegionLayout['position'], string> = {
  inline: '',
  sticky_bottom: 'g-sticky-bottom',
  sticky_top: 'g-sticky-top',
};

interface SurfaceContextValue {
  layoutFor: (regionId: string) => RegionLayout | undefined;
  treeFor: (regionId: string) => ComponentTree | undefined;
  isHidden: (regionId: string) => boolean;
  tokenClasses: Record<string, string>;
}

const SurfaceContext = createContext<SurfaceContextValue>({
  layoutFor: () => undefined,
  treeFor: () => undefined,
  isHidden: () => false,
  tokenClasses: {},
});

export function useSurface(): SurfaceContextValue {
  return useContext(SurfaceContext);
}

export const REGION_MARKER = Symbol.for('gradient.region');

type RegionChild = ReactElement<{ id: string; contentOwn?: boolean }>;

/**
 * Identify region children.
 *
 * Component identity is NOT reliable here, for two compounding reasons:
 *
 *  1. `GradientRegion` is wrapped in `memo()`, and `memo()` returns an object
 *     (`{ $$typeof: Symbol(react.memo), type: Fn }`), not a function.
 *  2. More fundamentally, a page like `app/products/[slug]/page.tsx` is a SERVER
 *     component. Its `GradientRegion` children cross the RSC boundary and arrive
 *     here as client-reference objects — the module hasn't been evaluated on this
 *     side, so no static marker exists on them at all.
 *
 * Both failures are silent in the worst way: unrecognised regions fall through to
 * passthrough rendering, so the page still looks correct while no manifest is
 * ever requested and composition control is quietly dead.
 *
 * So detection is structural, and it goes through props — which survive RSC
 * serialisation. Marker first (fast path for client-rendered pages), then a
 * string `id` prop on a non-DOM element.
 */
function isRegion(node: ReactNode): node is RegionChild {
  if (!isValidElement(node)) return false;

  const type = node.type as unknown;
  // Plain DOM elements ('div', 'section') are never regions.
  if (typeof type === 'string') return false;

  if (type && typeof type === 'object') {
    const holder = type as { [REGION_MARKER]?: boolean; type?: { [REGION_MARKER]?: boolean } };
    if (holder[REGION_MARKER] === true) return true;
    if (holder.type?.[REGION_MARKER] === true) return true;
  }
  if (typeof type === 'function' && (type as { [REGION_MARKER]?: boolean })[REGION_MARKER] === true) {
    return true;
  }

  // Structural fallback, and the only path that works from a server component.
  const props = node.props as { id?: unknown } | null;
  return !!props && typeof props.id === 'string' && props.id.length > 0;
}

export interface GradientSurfaceProps {
  /** Stable surface id, e.g. `lumen.pdp`. Also a ledger-adjacent key. */
  id: string;
  className?: string;
  children: ReactNode;
}

export function GradientSurface({ id, className, children }: GradientSurfaceProps) {
  const { instance } = useGradient();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [manifest, setManifest] = useState<CompositionManifest | null>(null);
  const [trees, setTrees] = useState<Record<string, ComponentTree>>({});
  const [tokenClasses, setTokenClasses] = useState<Record<string, string>>({});

  const childArray = useMemo(() => Children.toArray(children), [children]);

  const regions = useMemo(() => childArray.filter(isRegion), [childArray]);
  const passthrough = useMemo(() => childArray.filter((c) => !isRegion(c)), [childArray]);

  const declaredOrder = useMemo(() => regions.map((r) => r.props.id), [regions]);
  const contentOwned = useMemo(
    () => regions.filter((r) => r.props.contentOwn === true).map((r) => r.props.id),
    [regions],
  );

  useEffect(() => {
    injectStyles();
  }, []);

  /**
   * Tell the SDK which surface this is.
   *
   * Without this, events and observations key to a path-derived guess
   * (`products.aurora_table_lamp`) instead of the declared id (`lumen.pdp`), and
   * every downstream join — registry, region set, diagnosis — silently misses.
   */
  useEffect(() => {
    instance?.setSurface(id);
  }, [instance, id]);

  /**
   * Observation, after layout settles. Deferred to a rAF plus a short delay so
   * the reported geometry is what the user actually sees, including any reorder
   * the manifest caused.
   */
  useEffect(() => {
    if (!instance) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      requestAnimationFrame(() => {
        if (!cancelled) instance.observe(rootRef.current, id);
      });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [instance, id, manifest?.manifest_id]);

  useEffect(() => {
    if (!instance || declaredOrder.length === 0) return;
    let cancelled = false;

    const declared: DeclaredSurface = {
      surface_id: id,
      viewport: viewportClass(),
      declared_order: declaredOrder as [string, ...string[]],
      content_owned: contentOwned,
    };

    instance
      .resolve(declared)
      .then((resolved) => {
        if (cancelled || !resolved) return;

        // Client-side completeness check, in addition to the server's. A manifest
        // that omits a region would silently delete content, and this is the last
        // place to refuse before a user sees it.
        if (resolved.manifest) {
          const violations = checkManifestCompleteness(resolved.manifest, declaredOrder);
          if (violations.length > 0) {
            console.warn(
              '[gradient] manifest rejected client-side, keeping declared order:',
              violations.map((v) => v.message).join('; '),
            );
          } else {
            setManifest(resolved.manifest);
          }
        }

        setTrees(resolved.trees);
        setTokenClasses(resolved.tokenClasses);
        instance.setArm(resolved.armId);
      })
      .catch(() => {
        // Declared order stands. Nothing to do.
      });

    return () => {
      cancelled = true;
    };
    // declaredOrder/contentOwned are derived from children; join them so a
    // markup change re-resolves rather than serving a stale manifest.
  }, [instance, id, declaredOrder.join('|'), contentOwned.join('|')]);

  const hiddenSet = useMemo(() => new Set(manifest?.hidden ?? []), [manifest]);

  const ordered = useMemo(() => {
    if (!manifest) return regions;
    const byId = new Map(regions.map((r) => [r.props.id, r] as const));
    const out: RegionChild[] = [];
    for (const regionId of manifest.order) {
      const region = byId.get(regionId);
      if (region) out.push(region);
    }
    // Hidden regions still render (as `hidden`), so they stay in the tree.
    for (const regionId of manifest.hidden) {
      const region = byId.get(regionId);
      if (region) out.push(region);
    }
    return out;
  }, [manifest, regions]);

  const ctx = useMemo<SurfaceContextValue>(
    () => ({
      layoutFor: (regionId) => manifest?.layout[regionId],
      treeFor: (regionId) => trees[regionId],
      isHidden: (regionId) => hiddenSet.has(regionId),
      tokenClasses,
    }),
    [manifest, trees, hiddenSet, tokenClasses],
  );

  const surfaceAttrs = {
    [ATTR.surface]: id,
    [ATTR.owned]: 'surface',
    'data-gradient-manifest': manifest?.manifest_id ?? 'declared',
    'data-gradient-arm': manifest?.arm_id ?? 'control',
    // How many region children the surface actually RECOGNISED. Zero here means
    // composition control is inert, and that is otherwise invisible — the page
    // renders identically either way. Worth an attribute rather than a mystery.
    'data-gradient-regions': String(regions.length),
  };

  if (typeof window !== 'undefined' && regions.length === 0 && childArray.length > 0) {
    console.warn(
      `[gradient] surface "${id}" recognised 0 regions out of ${childArray.length} children. ` +
        'Composition control is inactive. Each child should be a <GradientRegion id="...">.',
    );
  }

  return (
    <SurfaceContext.Provider value={ctx}>
      <div ref={rootRef} className={className} {...surfaceAttrs}>
        {ordered}
        {passthrough}
      </div>
    </SurfaceContext.Provider>
  );
}

export { LAYOUT_CLASS };
