/**
 * @gradient/react — the recommended Tier 1 path for React and Next.js.
 *
 * Roughly a hundred lines of wiring with no logic of its own. Every decision
 * lives in @gradient/sdk and @gradient/schema; delete this package and the
 * vanilla script-tag path still works. See DECISIONS D-34.
 */

export { GradientProvider, useGradient } from './context.js';
export type { GradientProviderProps } from './context.js';
export { GradientSurface, useSurface } from './surface.js';
export type { GradientSurfaceProps } from './surface.js';
export { GradientRegion } from './region.js';
export type { GradientRegionProps } from './region.js';
