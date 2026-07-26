import { z } from 'zod';
import { Iso, Provenance, SemanticId, SurfaceId, Viewport } from './primitives.js';

/**
 * Content control artifact — see ARCHITECTURE § Rendering.
 *
 * One node type, recursive. Roles rather than HTML tags, style tokens rather
 * than CSS, which is what lets the same schema target native later.
 */

export const NodeRole = z.enum([
  'container',
  'heading',
  'text',
  'image',
  'cta',
  'price',
  'badge',
  'input',
  'list',
  'list_item',
  'trust_signal',
  'nav',
  'unknown',
]);
export type NodeRole = z.infer<typeof NodeRole>;

export interface TreeNodeT {
  node_id: string;
  semantic_id: string | null;
  role: NodeRole;
  props: Record<string, unknown>;
  style_tokens: string[];
  children: TreeNodeT[];
}

export const TreeNode: z.ZodType<TreeNodeT> = z.lazy(() =>
  z
    .object({
      node_id: z.string().min(1).max(120),
      semantic_id: SemanticId.nullable(),
      role: NodeRole,
      /** Role-constrained downstream by `assertRoleProps`. */
      props: z.record(z.unknown()),
      /** Brand tokens only. The generator cannot emit raw CSS. */
      style_tokens: z.array(z.string().max(60)).max(12),
      children: z.array(TreeNode).max(64),
    })
    .strict(),
);

/**
 * Observed geometry of a top-level block, captured by the Tier 0 DOM walk and
 * by the Path A crawl. This is what lets a read-only install propose a
 * *composition* change: we know how far down the page a CTA actually sits.
 */
export const ObservedBlock = z
  .object({
    node_id: z.string(),
    semantic_id: SemanticId.nullable(),
    /** Document order index, 0-based. */
    index: z.number().int().nonnegative(),
    /** Distance from the top of the document, in CSS pixels. */
    offset_px: z.number().nonnegative(),
    height_px: z.number().nonnegative(),
  })
  .strict();
export type ObservedBlock = z.infer<typeof ObservedBlock>;

export const ComponentTree = z
  .object({
    tree_id: z.string().uuid(),
    surface_id: SurfaceId,
    provenance: Provenance,
    viewport: Viewport,
    root: TreeNode,
    /** Present on `dom_derived` trees. Empty on generated ones. */
    observed_order: z.array(ObservedBlock).default([]),
    /** Structural hash — the cache key for the semantic role mapping. */
    fingerprint: z.string().min(8).max(64).nullable().default(null),
    captured_at: Iso,
  })
  .strict();
export type ComponentTree = z.infer<typeof ComponentTree>;

/** Props we actually read per role. Extra props are allowed but ignored. */
export const RolePropSchemas = {
  heading: z.object({ text: z.string().min(1).max(200), level: z.number().int().min(1).max(6) }),
  text: z.object({ text: z.string().min(1).max(1000) }),
  cta: z.object({ label: z.string().min(1).max(60), action: z.string().min(1).max(120) }),
  price: z.object({ amount_cents: z.number().int().nonnegative(), currency: z.string().length(3) }),
  image: z.object({ src: z.string().min(1), alt: z.string().max(200) }),
  badge: z.object({ text: z.string().min(1).max(40) }),
  trust_signal: z.object({ text: z.string().min(1).max(120) }),
  input: z.object({ label: z.string().min(1).max(60), input_type: z.string().min(1).max(20) }),
} as const;

export function walkTree(node: TreeNodeT, visit: (n: TreeNodeT, depth: number) => void, depth = 0): void {
  visit(node, depth);
  for (const child of node.children) walkTree(child, visit, depth + 1);
}

export function collectSemanticIds(node: TreeNodeT): string[] {
  const ids: string[] = [];
  walkTree(node, (n) => {
    if (n.semantic_id) ids.push(n.semantic_id);
  });
  return ids;
}
