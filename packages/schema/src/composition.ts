import { z } from 'zod';
import { SemanticId, SurfaceId, Viewport } from './primitives.js';

/**
 * Composition control artifact — see ARCHITECTURE § Rendering and DECISIONS D-33.
 *
 * Order, visibility, and container layout of regions across a whole surface.
 * The customer's components are opaque leaves: we move them, we never rewrite
 * them. This is the capability that fixes an above-the-fold problem, which no
 * amount of rewriting a button's interior can do.
 */

export const RegionId = SemanticId;
export type RegionId = z.infer<typeof RegionId>;

export const RegionPosition = z.enum(['inline', 'sticky_bottom', 'sticky_top']);
export type RegionPosition = z.infer<typeof RegionPosition>;

export const RegionLayout = z
  .object({
    position: RegionPosition.default('inline'),
    span: z.enum(['auto', 'full']).default('auto'),
  })
  .strict();
export type RegionLayout = z.infer<typeof RegionLayout>;

export const CompositionManifest = z
  .object({
    manifest_id: z.string().uuid(),
    surface_id: SurfaceId,
    viewport: Viewport,
    /** Region ids in render order. */
    order: z.array(RegionId).max(64),
    /** Region ids omitted this arm. Rendered `hidden`, never removed. */
    hidden: z.array(RegionId).max(64),
    /** Keyed by region_id. Every key must appear in `order`. */
    layout: z.record(RegionLayout),
    arm_id: z.string().uuid().nullable(),
  })
  .strict();
export type CompositionManifest = z.infer<typeof CompositionManifest>;

/**
 * Tiers are per-entry; the dangerous composition failures are relational.
 * "The purchase button must not appear above the order total" is not
 * expressible as a tier on either region. Hence these. See DECISIONS D-19.
 */
export const CompositionConstraint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pinned'), region_id: RegionId, index: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal('precedes'), region_id: RegionId, before: RegionId }).strict(),
  z.object({ kind: z.literal('not_hideable'), region_id: RegionId }).strict(),
  z.object({ kind: z.literal('same_viewport'), region_id: RegionId, with: RegionId }).strict(),
]);
export type CompositionConstraint = z.infer<typeof CompositionConstraint>;

/** What the SDK reports about a surface it found in the page. */
export const DeclaredSurface = z
  .object({
    surface_id: SurfaceId,
    viewport: Viewport,
    /** Region ids in the order the developer wrote them — the fallback order. */
    declared_order: z.array(RegionId).min(1).max(64),
    /** Regions the developer handed over for content control. */
    content_owned: z.array(RegionId).default([]),
  })
  .strict();
export type DeclaredSurface = z.infer<typeof DeclaredSurface>;

// ── Validation ───────────────────────────────────────────────────────────────

export type ManifestViolation = {
  code:
    | 'incomplete_region_set'
    | 'duplicate_region'
    | 'layout_key_not_ordered'
    | 'constraint_pinned'
    | 'constraint_precedes'
    | 'constraint_not_hideable'
    | 'constraint_same_viewport';
  message: string;
  region_id?: string;
};

/**
 * Completeness check. `order ∪ hidden` must equal the declared region set
 * EXACTLY, checked bidirectionally.
 *
 * A manifest that silently omits a region would delete content, and a manifest
 * that names a region nobody declared is a stale key. Neither should render.
 */
export function checkManifestCompleteness(
  manifest: Pick<CompositionManifest, 'order' | 'hidden' | 'layout'>,
  declaredOrder: readonly string[],
): ManifestViolation[] {
  const violations: ManifestViolation[] = [];
  const placed = [...manifest.order, ...manifest.hidden];

  const seen = new Set<string>();
  for (const id of placed) {
    if (seen.has(id)) {
      violations.push({ code: 'duplicate_region', message: `region "${id}" appears twice`, region_id: id });
    }
    seen.add(id);
  }

  const declared = new Set(declaredOrder);
  for (const id of declared) {
    if (!seen.has(id)) {
      violations.push({
        code: 'incomplete_region_set',
        message: `declared region "${id}" is neither ordered nor hidden — it would silently disappear`,
        region_id: id,
      });
    }
  }
  for (const id of seen) {
    if (!declared.has(id)) {
      violations.push({
        code: 'incomplete_region_set',
        message: `manifest names region "${id}", which the page never declared`,
        region_id: id,
      });
    }
  }

  const ordered = new Set(manifest.order);
  for (const id of Object.keys(manifest.layout)) {
    if (!ordered.has(id)) {
      violations.push({
        code: 'layout_key_not_ordered',
        message: `layout targets "${id}", which is not in order`,
        region_id: id,
      });
    }
  }

  return violations;
}

/** Relational constraint check. Runs after the tier check, before the lint. */
export function checkCompositionConstraints(
  manifest: Pick<CompositionManifest, 'order' | 'hidden'>,
  constraints: readonly CompositionConstraint[],
): ManifestViolation[] {
  const violations: ManifestViolation[] = [];
  const index = new Map(manifest.order.map((id, i) => [id, i] as const));
  const hidden = new Set(manifest.hidden);

  for (const c of constraints) {
    switch (c.kind) {
      case 'pinned': {
        const at = index.get(c.region_id);
        if (at !== c.index) {
          violations.push({
            code: 'constraint_pinned',
            message: `"${c.region_id}" must stay at index ${c.index} (found ${at ?? 'hidden'})`,
            region_id: c.region_id,
          });
        }
        break;
      }
      case 'precedes': {
        const a = index.get(c.region_id);
        const b = index.get(c.before);
        if (a === undefined || b === undefined || a >= b) {
          violations.push({
            code: 'constraint_precedes',
            message: `"${c.region_id}" must render before "${c.before}"`,
            region_id: c.region_id,
          });
        }
        break;
      }
      case 'not_hideable': {
        if (hidden.has(c.region_id) || !index.has(c.region_id)) {
          violations.push({
            code: 'constraint_not_hideable',
            message: `"${c.region_id}" cannot be hidden`,
            region_id: c.region_id,
          });
        }
        break;
      }
      case 'same_viewport': {
        const a = index.get(c.region_id);
        const b = index.get(c.with);
        if (a === undefined || b === undefined || Math.abs(a - b) > 1) {
          violations.push({
            code: 'constraint_same_viewport',
            message: `"${c.region_id}" must stay adjacent to "${c.with}"`,
            region_id: c.region_id,
          });
        }
        break;
      }
    }
  }

  return violations;
}

/** The safe manifest: exactly what the developer wrote. Used on every failure. */
export function declaredOrderManifest(surface: DeclaredSurface): CompositionManifest {
  return {
    manifest_id: '00000000-0000-0000-0000-000000000000',
    surface_id: surface.surface_id,
    viewport: surface.viewport,
    order: [...surface.declared_order],
    hidden: [],
    layout: {},
    arm_id: null,
  };
}
