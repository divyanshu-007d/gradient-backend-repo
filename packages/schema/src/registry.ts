import { z } from 'zod';
import { Capability, RegistryTier, SemanticId, SurfaceId } from './primitives.js';

/**
 * The registry — ARCHITECTURE § Safety, DECISIONS D-19.
 *
 * A tier governs both capabilities. Freezing an element's interior and freezing
 * its position are different guarantees, and a safety model that only expresses
 * the first has a hole exactly the size of the capability that makes Gradient
 * useful.
 */

export const RegistryEntry = z
  .object({
    /** semantic_id for content, region_id for composition. One namespace. */
    semantic_id: SemanticId,
    surface_id: SurfaceId,
    tier: RegistryTier,
    governs: Capability.or(z.literal('both')),
    source: z.enum(['inferred', 'override']),
  })
  .strict();
export type RegistryEntry = z.infer<typeof RegistryEntry>;

/**
 * Defaults are inferred, not empty. An empty registry is a permissive registry,
 * and the failure mode of a permissive default is discovered in production.
 * Anything matching these patterns starts FROZEN until a human says otherwise.
 */
const FROZEN_BY_DEFAULT: RegExp[] = [
  /(^|\.)complete_purchase(\.|$)/,
  /(^|\.)pay(ment)?(\.|$)/,
  /(^|\.)card(\.|$)/,
  /(^|\.)billing(\.|$)/,
  /(^|\.)auth(\.|$)/,
  /(^|\.)login(\.|$)/,
  /(^|\.)signup(\.|$)/,
  /(^|\.)password(\.|$)/,
  /(^|\.)consent(\.|$)/,
  /(^|\.)legal(\.|$)/,
  /(^|\.)terms(\.|$)/,
  /(^|\.)privacy(\.|$)/,
];

const PROTECTED_BY_DEFAULT: RegExp[] = [
  /^checkout\./,
  /(^|\.)total(\.|$)/,
  /(^|\.)summary(\.|$)/,
  /(^|\.)shipping(\.|$)/,
  /(^|\.)tax(\.|$)/,
];

export function inferTier(semanticId: string): RegistryTier {
  if (FROZEN_BY_DEFAULT.some((re) => re.test(semanticId))) return 'FROZEN';
  if (PROTECTED_BY_DEFAULT.some((re) => re.test(semanticId))) return 'PROTECTED';
  return 'FREE';
}

export type TierIndex = ReadonlyMap<string, RegistryTier>;

export function buildTierIndex(entries: readonly RegistryEntry[]): TierIndex {
  return new Map(entries.map((e) => [e.semantic_id, e.tier] as const));
}

/**
 * Tier lookup falls back to inference, never to permissive. An id nobody has
 * registered is still governed.
 */
export function tierFor(index: TierIndex, semanticId: string): RegistryTier {
  return index.get(semanticId) ?? inferTier(semanticId);
}

export type TierViolation = {
  code: 'frozen_touched' | 'protected_requires_human';
  semantic_id: string;
  tier: RegistryTier;
  message: string;
};

/**
 * `touched` is the set of semantic/region ids a candidate would change. For a
 * manifest that is every region whose index, visibility, or layout differs from
 * the current arm — moving a node counts as touching it.
 */
export function checkTiers(
  touched: readonly string[],
  index: TierIndex,
  opts: { autonomous: boolean },
): TierViolation[] {
  const violations: TierViolation[] = [];
  for (const id of touched) {
    const tier = tierFor(index, id);
    if (tier === 'FROZEN') {
      violations.push({
        code: 'frozen_touched',
        semantic_id: id,
        tier,
        message: `"${id}" is FROZEN — it cannot be changed or moved`,
      });
    } else if (tier === 'PROTECTED' && opts.autonomous) {
      violations.push({
        code: 'protected_requires_human',
        semantic_id: id,
        tier,
        message: `"${id}" is PROTECTED — autonomy cannot bypass human approval`,
      });
    }
  }
  return violations;
}
