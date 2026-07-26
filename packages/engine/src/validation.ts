import {
  type BrandConstraints,
  type Candidate,
  type CompositionConstraint,
  type CompositionManifest,
  type GeneratedCandidate,
  type RejectionReason,
  type TierIndex,
  checkCompositionConstraints,
  checkManifestCompleteness,
  checkTiers,
} from '@gradient/schema';
import { type LayoutMeasurement, type RegionGeometry, lintLayoutMeasurement, lintManifestStructure, lintTree } from './lint.js';
import { renderAndMeasure } from './layout-render.js';

/**
 * The validation chain — ARCHITECTURE § Safety, DECISIONS D-20.
 *
 *   1. schema conformance     (done by Zod at the provider boundary)
 *   2. completeness           order ∪ hidden == declared regions, EXACTLY
 *   3. registry tier          FROZEN untouchable, PROTECTED not autonomous
 *   4. constraints            relational rules hold
 *   5. design lint            a11y / hierarchy / brand / layout at 3 viewports
 *   6. retry once, then reject
 *
 * Fail-fast and cheapest-first, so a candidate that does not parse never reaches
 * a browser. The registry check sits BEFORE the design lint because a FROZEN
 * violation is a hard stop regardless of how good the design is.
 *
 * Malformed and unsafe model output is the expected case, not the exceptional one.
 * This chain is the reason a model is allowed near a rendered surface at all.
 */

export interface ValidationContext {
  declaredOrder: readonly string[];
  contentOwned: readonly string[];
  geometry: readonly RegionGeometry[];
  tierIndex: TierIndex;
  constraints: readonly CompositionConstraint[];
  brand: BrandConstraints;
  /** True when this candidate would go live without a human. Tightens the tier check. */
  autonomous: boolean;
  /** Skip the browser pass. Used when a caller has already measured. */
  skipLayoutRender?: boolean;
}

export interface ValidationOutcome {
  ok: boolean;
  rejections: RejectionReason[];
  touched: string[];
  /** Which stage stopped it. Null when it passed. */
  failedStage: RejectionReason['stage'] | null;
  measurements: LayoutMeasurement[];
  layoutRendered: boolean;
  screenshots: string[];
}

/**
 * What a manifest would CHANGE, relative to declared order.
 *
 * Moving a node counts as touching it — that is the whole point of tiers governing
 * composition. A `FROZEN` content tier that did not also freeze position would let
 * a manifest bury an untouchable element at the bottom of the page.
 */
export function touchedByManifest(
  manifest: Pick<CompositionManifest, 'order' | 'hidden' | 'layout'>,
  declaredOrder: readonly string[],
): string[] {
  const touched = new Set<string>();

  declaredOrder.forEach((regionId, declaredIndex) => {
    const newIndex = manifest.order.indexOf(regionId);
    if (newIndex === -1 || newIndex !== declaredIndex) touched.add(regionId);
  });
  for (const regionId of manifest.hidden) touched.add(regionId);
  for (const regionId of Object.keys(manifest.layout)) touched.add(regionId);

  return [...touched];
}

export async function validateCandidate(
  candidate: GeneratedCandidate,
  ctx: ValidationContext,
  options: { screenshotLabel?: string } = {},
): Promise<ValidationOutcome> {
  const base: ValidationOutcome = {
    ok: false,
    rejections: [],
    touched: [],
    failedStage: null,
    measurements: [],
    layoutRendered: false,
    screenshots: [],
  };

  // ── content candidates ─────────────────────────────────────────────────────
  if (candidate.kind === 'content') {
    const regionId = candidate.region_id;
    const touched = [regionId];

    // A tree for a region the developer never handed over is refused outright,
    // not silently applied. Content control is opt-in per region.
    if (!ctx.contentOwned.includes(regionId)) {
      return {
        ...base,
        touched,
        failedStage: 'completeness',
        rejections: [
          {
            stage: 'completeness',
            code: 'region_not_content_owned',
            message: `region "${regionId}" has not been handed over for content control`,
            subject: regionId,
          },
        ],
      };
    }

    const tierViolations = checkTiers(touched, ctx.tierIndex, { autonomous: ctx.autonomous });
    if (tierViolations.length > 0) {
      return {
        ...base,
        touched,
        failedStage: 'registry_tier',
        rejections: tierViolations.map((violation) => ({
          stage: 'registry_tier' as const,
          code: violation.code,
          message: violation.message,
          subject: violation.semantic_id,
        })),
      };
    }

    const lint = lintTree(candidate.tree.root, ctx.brand);
    if (lint.length > 0) {
      return { ...base, touched, failedStage: 'design_lint', rejections: lint };
    }

    return { ...base, ok: true, touched };
  }

  // ── composition candidates ─────────────────────────────────────────────────
  const manifest = candidate.manifest;
  const touched = touchedByManifest(manifest, ctx.declaredOrder);

  // 2. completeness
  const completeness = checkManifestCompleteness(manifest, ctx.declaredOrder);
  if (completeness.length > 0) {
    return {
      ...base,
      touched,
      failedStage: 'completeness',
      rejections: completeness.map((violation) => ({
        stage: 'completeness' as const,
        code: violation.code,
        message: violation.message,
        subject: violation.region_id ?? null,
      })),
    };
  }

  // 3. registry tier
  const tierViolations = checkTiers(touched, ctx.tierIndex, { autonomous: ctx.autonomous });
  if (tierViolations.length > 0) {
    return {
      ...base,
      touched,
      failedStage: 'registry_tier',
      rejections: tierViolations.map((violation) => ({
        stage: 'registry_tier' as const,
        code: violation.code,
        message: violation.message,
        subject: violation.semantic_id,
      })),
    };
  }

  // 4. relational constraints
  const constraintViolations = checkCompositionConstraints(manifest, ctx.constraints);
  if (constraintViolations.length > 0) {
    return {
      ...base,
      touched,
      failedStage: 'constraints',
      rejections: constraintViolations.map((violation) => ({
        stage: 'constraints' as const,
        code: violation.code,
        message: violation.message,
        subject: violation.region_id ?? null,
      })),
    };
  }

  // 5a. structural geometry, no browser needed
  const structural = lintManifestStructure(manifest as CompositionManifest);
  if (structural.length > 0) {
    return { ...base, touched, failedStage: 'design_lint', rejections: structural };
  }

  // 5b. rendered geometry at three viewports
  if (ctx.skipLayoutRender) {
    return { ...base, ok: true, touched };
  }

  const render = await renderAndMeasure({
    manifest: manifest as CompositionManifest,
    geometry: ctx.geometry,
    declaredOrder: ctx.declaredOrder,
    ...(options.screenshotLabel ? { screenshotLabel: options.screenshotLabel } : {}),
  });

  const layoutRejections = render.measurements.flatMap(lintLayoutMeasurement);
  if (layoutRejections.length > 0) {
    return {
      ...base,
      touched,
      failedStage: 'design_lint',
      rejections: layoutRejections,
      measurements: render.measurements,
      layoutRendered: render.rendered,
      screenshots: render.screenshots,
    };
  }

  return {
    ...base,
    ok: true,
    touched,
    measurements: render.measurements,
    layoutRendered: render.rendered,
    screenshots: render.screenshots,
  };
}

/** Human-readable summary of why a candidate died, for the UI and the demo. */
export function describeRejection(candidate: Candidate): string {
  const first = candidate.rejections[0];
  if (!first) return 'valid';
  return `${first.stage}: ${first.message}`;
}
