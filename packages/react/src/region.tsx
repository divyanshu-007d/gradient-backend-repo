'use client';

import { ATTR, renderTreeInto } from '@gradient/sdk';
import { memo, useEffect, useRef, type ReactNode } from 'react';
import { LAYOUT_CLASS, REGION_MARKER, useSurface } from './surface.js';

/**
 * `GradientRegion` — one block of a surface.
 *
 * Composition: the region is an opaque child that `GradientSurface` reorders.
 * Your component inside it is never inspected or rewritten.
 *
 * Content (`contentOwn`): the region hands its interior over. This is the case
 * with a real React ownership conflict, so it is handled explicitly — the
 * container is ref-mounted, React renders it empty, `suppressHydrationWarning`
 * is set, and the component is memoized so parent re-renders don't reconcile
 * into DOM we manage. That constraint is why content control is the narrower of
 * the two capabilities.
 */

export interface GradientRegionProps {
  /** Stable region id, e.g. `pdp.cta.add_to_cart`. Registry and ledger key. */
  id: string;
  /**
   * Opt this region's interior into content control. Without it Gradient can
   * move the region but never change what's inside it.
   */
  contentOwn?: boolean;
  className?: string;
  children?: ReactNode;
}

function GradientRegionImpl({ id, contentOwn, className, children }: GradientRegionProps) {
  const { layoutFor, treeFor, isHidden, tokenClasses } = useSurface();
  const mountRef = useRef<HTMLDivElement | null>(null);

  const layout = layoutFor(id);
  const tree = contentOwn ? treeFor(id) : undefined;
  const hidden = isHidden(id);

  const classes = [className, layout ? LAYOUT_CLASS[layout.position] : '', layout?.span === 'full' ? 'g-span-full' : '']
    .filter(Boolean)
    .join(' ');

  useEffect(() => {
    const host = mountRef.current;
    if (!host || !tree) return;
    const { restore } = renderTreeInto(host, tree.root, { tokenClasses });
    return restore;
  }, [tree, tokenClasses]);

  const attrs = {
    [ATTR.region]: id,
    [ATTR.owned]: 'region',
    ...(contentOwn ? { [ATTR.content]: 'own' } : {}),
  };

  // Content-owned with a LIVE tree: React renders an empty, ref-mounted host.
  if (tree) {
    return (
      <div
        {...attrs}
        className={classes || undefined}
        hidden={hidden || undefined}
        aria-hidden={hidden || undefined}
        data-gradient-content-state="rendered"
        ref={mountRef}
        suppressHydrationWarning
      />
    );
  }

  // Everything else — including content-owned regions with no LIVE arm, and any
  // failure at all — renders the developer's children.
  return (
    <div
      {...attrs}
      className={classes || undefined}
      hidden={hidden || undefined}
      aria-hidden={hidden || undefined}
      data-gradient-content-state="declared"
    >
      {children}
    </div>
  );
}

export const GradientRegion = memo(GradientRegionImpl) as typeof GradientRegionImpl & {
  [REGION_MARKER]?: boolean;
};

// How `GradientSurface` recognises its region children without relying on
// displayName, which minifiers rewrite.
(GradientRegionImpl as unknown as Record<symbol, boolean>)[REGION_MARKER] = true;
(GradientRegion as unknown as Record<symbol, boolean>)[REGION_MARKER] = true;
