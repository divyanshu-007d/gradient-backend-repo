import {
  type CompositionManifest,
  type DeclaredSurface,
  type Viewport,
  checkManifestCompleteness,
} from '@gradient/schema';
import { ATTR } from './dom.js';
import { ALL_LAYOUT_CLASSES, LAYOUT_CLASSES, injectStyles } from './styles.js';

/**
 * Composition rendering, vanilla path — ARCHITECTURE § Rendering, DECISIONS D-33.
 *
 * This moves DECLARED REGION ELEMENTS within their surface container. It never
 * edits a region's interior, never reads its children, and never touches
 * anything outside a `data-gradient-surface`. That boundary is what makes
 * "we don't DOM-patch a page we don't own" true rather than aspirational: the
 * customer's components are opaque nodes we reposition.
 *
 * The React path (`@gradient/react`) does the same reorder through React's own
 * keyed reconciliation instead, which is strictly safer. This path exists for
 * pages without a build step.
 */

export interface SurfaceHandle {
  surfaceId: string;
  element: HTMLElement;
  declared: DeclaredSurface;
  regions: Map<string, HTMLElement>;
}

export function discoverSurfaces(viewport: Viewport): SurfaceHandle[] {
  const handles: SurfaceHandle[] = [];

  for (const el of document.querySelectorAll<HTMLElement>(`[${ATTR.surface}]`)) {
    const surfaceId = el.getAttribute(ATTR.surface);
    if (!surfaceId) continue;

    const regions = new Map<string, HTMLElement>();
    const declaredOrder: string[] = [];
    const contentOwned: string[] = [];

    // Direct region children only. A nested surface owns its own regions.
    for (const child of Array.from(el.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const regionId = child.getAttribute(ATTR.region);
      if (!regionId) continue;
      regions.set(regionId, child);
      declaredOrder.push(regionId);
      if (child.getAttribute(ATTR.content) === 'own') contentOwned.push(regionId);
    }

    if (declaredOrder.length === 0) continue;

    el.setAttribute(ATTR.owned, 'surface');
    for (const region of regions.values()) region.setAttribute(ATTR.owned, 'region');

    handles.push({
      surfaceId,
      element: el,
      declared: {
        surface_id: surfaceId,
        viewport,
        declared_order: declaredOrder as [string, ...string[]],
        content_owned: contentOwned,
      },
      regions,
    });
  }

  return handles;
}

function resetLayout(el: HTMLElement): void {
  el.classList.remove(...ALL_LAYOUT_CLASSES);
  el.removeAttribute('hidden');
  el.removeAttribute('aria-hidden');
}

/**
 * Apply a manifest. Returns false and leaves the page in DECLARED ORDER if the
 * manifest doesn't pass the completeness check.
 *
 * The check runs here as well as server-side on purpose. A manifest that omits
 * a region would silently delete content, and the client is the last place we
 * can refuse before a user sees it.
 */
export function applyManifest(handle: SurfaceHandle, manifest: CompositionManifest): boolean {
  injectStyles();

  const violations = checkManifestCompleteness(manifest, handle.declared.declared_order);
  if (violations.length > 0) {
    console.warn(
      '[gradient] manifest rejected client-side, rendering declared order:',
      violations.map((v) => v.message).join('; '),
    );
    restoreDeclaredOrder(handle);
    return false;
  }

  const parent = handle.element;

  for (const el of handle.regions.values()) resetLayout(el);

  // Reorder by appending in manifest order. Appending an existing child moves
  // it, so this is O(n) node moves and no node is ever removed from the DOM.
  for (const regionId of manifest.order) {
    const el = handle.regions.get(regionId);
    if (!el) continue;
    const layout = manifest.layout[regionId];
    if (layout) {
      const positionClass = LAYOUT_CLASSES[layout.position];
      if (positionClass) el.classList.add(positionClass);
      if (layout.span === 'full') el.classList.add(LAYOUT_CLASSES.full);
    }
    parent.appendChild(el);
  }

  // Hidden regions are rendered `hidden`, not removed. Removing them would make
  // a bad manifest indistinguishable from deleted content, and keeping the node
  // in place means un-hiding is a single attribute change.
  for (const regionId of manifest.hidden) {
    const el = handle.regions.get(regionId);
    if (!el) continue;
    el.setAttribute('hidden', '');
    el.setAttribute('aria-hidden', 'true');
    parent.appendChild(el);
  }

  parent.setAttribute('data-gradient-manifest', manifest.manifest_id);
  parent.setAttribute('data-gradient-arm', manifest.arm_id ?? 'control');
  return true;
}

/** The unconditional safe state: exactly what the developer wrote. */
export function restoreDeclaredOrder(handle: SurfaceHandle): void {
  for (const regionId of handle.declared.declared_order) {
    const el = handle.regions.get(regionId);
    if (!el) continue;
    resetLayout(el);
    handle.element.appendChild(el);
  }
  handle.element.setAttribute('data-gradient-manifest', 'declared');
  handle.element.setAttribute('data-gradient-arm', 'control');
}

/**
 * Where a region actually ends up, in CSS pixels from the top of the document.
 * This is the measurement that turns "the CTA is seventh" into "the CTA is at
 * 1,240px on an 844px viewport", which is the diagnosis the demo rests on.
 */
export function measureRegions(handle: SurfaceHandle): Array<{ region_id: string; offset_px: number }> {
  const out: Array<{ region_id: string; offset_px: number }> = [];
  for (const [regionId, el] of handle.regions) {
    const rect = el.getBoundingClientRect();
    out.push({ region_id: regionId, offset_px: Math.max(0, Math.round(rect.top + window.scrollY)) });
  }
  return out.sort((a, b) => a.offset_px - b.offset_px);
}
