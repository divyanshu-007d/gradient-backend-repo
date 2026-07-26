import { getStore } from '@gradient/db';
import {
  type ClusterArchetype,
  type Diagnosis,
  type LeakMechanism,
  MECHANISM_AXES,
  type OpportunityEstimate,
  PATTERN_AXIS,
  type Pattern,
  type SurfaceType,
  UNINFORMATIVE_PRIOR,
  capabilityFor,
  detectabilityFromBaseline,
  priorityScore,
  shrinkToParent,
} from '@gradient/schema';
import { summarizeSessions, type SessionSummary } from './features.js';

/**
 * Diagnosis — ARCHITECTURE § Diagnosis.
 *
 * The job is not to report a number. It is to produce a WORK ORDER: which cluster,
 * which surface, which node, by what mechanism, and therefore which capability can
 * even address it.
 *
 * "Mobile users drop on PDP" is a dashboard finding. "71% of mobile sessions never
 * reach pdp.cta.add_to_cart, which renders at 1,240px on an 844px viewport" names
 * the node and the mechanism, which is what makes it generatable against.
 */

const PDP_SURFACE = 'lumen.pdp';

/** Below this a step is noise, and reporting it would bury the real findings. */
const MIN_REPORTABLE_DROP = 0.05;

/**
 * A diagnosis belongs to the surface of its SUSPECTED NODE, not to the surface
 * the funnel started on.
 *
 * This matters beyond tidiness: generation runs against the diagnosis's surface,
 * and the registry and composition constraints are surface-scoped. A diagnosis
 * about `checkout.cta.complete_purchase` filed under `lumen.pdp` would be
 * generated against the wrong declared region set and the wrong tiers — the
 * FROZEN purchase button would never even be consulted.
 */
function surfaceForNode(node: string | null, fallback: string): string {
  if (!node) return fallback;
  const [prefix] = node.split('.');
  switch (prefix) {
    case 'pdp':
      return 'lumen.pdp';
    case 'cart':
      return 'lumen.cart';
    case 'checkout':
      return 'lumen.checkout';
    default:
      return fallback;
  }
}

const SURFACE_TYPE_BY_ID: Record<string, SurfaceType> = {
  'lumen.pdp': 'product_detail',
  'lumen.cart': 'cart',
  'lumen.checkout': 'checkout',
};

interface FunnelStep {
  name: string;
  /** Sessions that got this far. */
  count: number;
  /** The node responsible for the transition into this step, if any. */
  node: string | null;
}

function buildFunnel(members: readonly SessionSummary[]): FunnelStep[] {
  return [
    { name: 'session', count: members.length, node: null },
    { name: 'cta_viewed', count: members.filter((m) => m.reachedCta).length, node: 'pdp.cta.add_to_cart' },
    { name: 'add_to_cart', count: members.filter((m) => m.addedToCart).length, node: 'pdp.cta.add_to_cart' },
    {
      name: 'begin_checkout',
      count: members.filter((m) => m.beganCheckout).length,
      node: 'cart.cta.begin_checkout',
    },
    {
      name: 'purchase',
      count: members.filter((m) => m.purchased).length,
      node: 'checkout.cta.complete_purchase',
    },
  ];
}

/**
 * Classify the mechanism from the funnel shape.
 *
 * This is the step that determines what can be generated. A reach failure gets
 * composition candidates; an act failure gets content candidates. Without it the
 * generator would happily write twelve copy variants for a problem copy cannot fix
 * — which is exactly the failure the slot-only design would have produced.
 */
function classifyMechanism(step: FunnelStep, previous: FunnelStep): LeakMechanism {
  if (step.name === 'cta_viewed') return 'never_reached';
  if (step.name === 'add_to_cart') {
    // The element was seen and not acted on. That is a content problem.
    return 'not_acted_on';
  }
  if (step.name === 'begin_checkout') return 'not_acted_on';
  if (step.name === 'purchase') return 'not_understood';
  void previous;
  return 'not_acted_on';
}

/**
 * Where does the suspected node actually render?
 *
 * Read from the `dom_derived` observation rather than assumed. This is the number
 * that turns a percentage into a mechanism, and it comes from the customer's real
 * page geometry — which is why Tier 0 observation is load-bearing rather than
 * decorative.
 */
async function geometryFor(
  tenantId: string,
  surfaceId: string,
  node: string,
  viewport: 'mobile' | 'desktop',
): Promise<{ offsetPx: number; index: number; viewportPx: number } | null> {
  const tree = await getStore().latestTree(tenantId, surfaceId, viewport);
  if (!tree) return null;
  const block = tree.observed_order.find((b) => b.semantic_id === node);
  if (!block) return null;
  return {
    offsetPx: Math.round(block.offset_px),
    index: block.index,
    viewportPx: viewport === 'mobile' ? 844 : 900,
  };
}

/**
 * Opportunity = structural heuristic × ledger prior, as an INTERVAL.
 *
 * Never a single-point number. The interval is what makes the estimate arguable
 * rather than merely believable, and the assumptions are listed so a customer can
 * disagree with the reasoning instead of just the output.
 */
function estimateOpportunity(input: {
  magnitude: number;
  surfaceType: SurfaceType;
  archetype: ClusterArchetype;
  mechanism: LeakMechanism;
  priorMean: number | null;
  priorSd: number;
  priorN: number;
  geometry: { offsetPx: number; viewportPx: number } | null;
}): OpportunityEstimate {
  const assumptions: string[] = [];

  // Structural heuristic: how much of the loss looks recoverable. A reach failure
  // is the most recoverable kind — the element works, it is simply not seen.
  const recoverable = input.mechanism === 'never_reached' ? 0.55 : input.mechanism === 'reached_late' ? 0.4 : 0.25;
  assumptions.push(
    `assumes ${Math.round(recoverable * 100)}% of the loss at this step is recoverable for a "${input.mechanism}" mechanism`,
  );

  if (input.geometry) {
    const folds = input.geometry.offsetPx / input.geometry.viewportPx;
    assumptions.push(
      `suspected node renders at ${input.geometry.offsetPx}px, ${folds.toFixed(1)} viewport heights down`,
    );
  }

  const structural = input.magnitude * recoverable;

  let point = structural;
  let basis: OpportunityEstimate['basis'] = 'structural_heuristic';

  if (input.priorMean !== null && input.priorN > 0) {
    // Blend toward the ledger prior in proportion to how much evidence backs it.
    // A single prior experiment should barely move a structural estimate.
    const weight = Math.min(0.6, input.priorN / (input.priorN + 6));
    point = structural * (1 - weight) + input.priorMean * weight;
    basis = 'blended';
    assumptions.push(
      `blended ${Math.round(weight * 100)}% toward a ledger prior of ${(input.priorMean * 100).toFixed(1)}% from ${input.priorN} prior experiments`,
    );
  } else {
    assumptions.push('no ledger prior for this cell — estimate is structural only, and correspondingly wide');
  }

  // Width reflects what we do not know: prior spread, plus a floor so a
  // confident-looking narrow band is never manufactured from thin evidence.
  const width = Math.max(0.35 * Math.abs(point), input.priorSd, 0.04);

  return {
    point: Number(point.toFixed(4)),
    low: Number(Math.max(0, point - width).toFixed(4)),
    high: Number((point + width).toFixed(4)),
    basis,
    assumptions,
  };
}

export interface DiagnosisRunResult {
  diagnoses: Diagnosis[];
  clustersConsidered: number;
}

export async function runDiagnosis(input: {
  tenantId: string;
  contractId: string;
  surfaceType?: SurfaceType;
}): Promise<DiagnosisRunResult> {
  const store = getStore();
  const [sessions, events, clusters, ledger] = await Promise.all([
    store.sessionsForTenant(input.tenantId),
    store.eventsForTenant(input.tenantId),
    store.clustersFor(input.tenantId),
    store.ledgerCells(),
  ]);

  const summaries = summarizeSessions(sessions, events);
  const surfaceType = input.surfaceType ?? 'product_detail';

  // Analyse against the cluster a session held AT ASSIGNMENT TIME. Using the
  // latest assignment would let reassignment leak into the result.
  const archetypeOf = new Map<string, ClusterArchetype>();
  for (const summary of summaries.values()) {
    const assignment = await store.assignmentAt(
      input.tenantId,
      summary.session_id,
      new Date(summary.lastSeen).toISOString(),
    );
    if (assignment) archetypeOf.set(summary.session_id, assignment.archetype);
  }

  const groups = new Map<ClusterArchetype | null, SessionSummary[]>();
  const pooled: SessionSummary[] = [];
  for (const summary of summaries.values()) {
    if (!summary.surfaces.has(PDP_SURFACE)) continue;
    pooled.push(summary);
    const archetype = archetypeOf.get(summary.session_id);
    if (!archetype) continue;
    const list = groups.get(archetype);
    if (list) list.push(summary);
    else groups.set(archetype, [summary]);
  }
  // The pooled view is produced alongside the per-cluster ones on purpose: it is
  // what partly MASKS the leak, and showing both is the argument for segmenting.
  groups.set(null, pooled);

  const diagnoses: Diagnosis[] = [];
  const now = new Date().toISOString();

  for (const [archetype, members] of groups) {
    if (members.length < 50) continue;

    const funnel = buildFunnel(members);
    const mobileShare = members.filter((m) => m.device === 'mobile').length / members.length;
    const viewport = mobileShare >= 0.5 ? 'mobile' : 'desktop';

    /**
     * Every meaningful drop, not just the largest.
     *
     * A real funnel leaks in more than one place, and reporting only the worst
     * step hides opportunities on surfaces further down — including the checkout,
     * where the registry's FROZEN entries live. Ranking happens afterwards across
     * all of them by detectability × impact, so this widens the candidate set
     * without changing what gets worked on first.
     */
    const drops: Array<{ step: FunnelStep; previous: FunnelStep; drop: number }> = [];
    for (let i = 1; i < funnel.length; i++) {
      const previous = funnel[i - 1]!;
      const step = funnel[i]!;
      const drop = (previous.count - step.count) / Math.max(funnel[0]!.count, 1);
      if (drop > MIN_REPORTABLE_DROP) drops.push({ step, previous, drop });
    }

    for (const worst of drops) {
    const mechanism = classifyMechanism(worst.step, worst.previous);
    const capability = capabilityFor(mechanism);
    const node = worst.step.node;

    const targetSurface = surfaceForNode(node, PDP_SURFACE);
    const targetSurfaceType = SURFACE_TYPE_BY_ID[targetSurface] ?? surfaceType;

    // Geometry is only meaningful on the surface the node actually lives on.
    const geometry = node ? await geometryFor(input.tenantId, targetSurface, node, viewport) : null;

    // Best available ledger prior for this cell, over the axes this mechanism can
    // actually be addressed with.
    const axes = MECHANISM_AXES[mechanism];
    const candidateCells = ledger.filter(
      (cell) =>
        cell.surface_type === targetSurfaceType &&
        (archetype === null || cell.cluster_archetype === archetype) &&
        axes.includes(cell.variation_axis),
    );
    const best = candidateCells.sort((a, b) => b.posterior_mean - a.posterior_mean)[0] ?? null;

    const parentPool = ledger.filter(
      (cell) => best && cell.variation_axis === best.variation_axis && cell.surface_type === targetSurfaceType,
    );
    const parent =
      parentPool.length > 0
        ? {
            mean: parentPool.reduce((s, c) => s + c.posterior_mean, 0) / parentPool.length,
            sd: parentPool.reduce((s, c) => s + c.posterior_sd, 0) / parentPool.length,
            n_experiments: parentPool.reduce((s, c) => s + c.n_experiments, 0),
            heterogeneity: parentPool.reduce((s, c) => s + c.heterogeneity, 0) / parentPool.length,
          }
        : null;

    const prior = best ? shrinkToParent(best, parent) : UNINFORMATIVE_PRIOR;

    const baselineRate = worst.step.count / Math.max(funnel[0]!.count, 1);
    const detectability = detectabilityFromBaseline(Math.max(baselineRate, 0.01));

    const opportunity = estimateOpportunity({
      magnitude: worst.drop,
      surfaceType: targetSurfaceType,
      archetype: archetype ?? 'quick_browser',
      mechanism,
      priorMean: best ? prior.mean : null,
      priorSd: prior.sd,
      priorN: prior.n_experiments,
      geometry,
    });

    const scope = archetype === null ? 'all sessions' : (archetype as string).replace(/_/g, ' ');
    const evidence =
      mechanism === 'never_reached' && geometry
        ? `${(worst.drop * 100).toFixed(1)}% of ${scope} never reach ${node}, which renders at ` +
          `${geometry.offsetPx}px on a ${geometry.viewportPx}px ${viewport} viewport (position ${geometry.index + 1} of 7)`
        : `${(worst.drop * 100).toFixed(1)}% of ${scope} drop between ${worst.previous.name} and ${worst.step.name}` +
          (node ? ` at ${node}` : '');

    diagnoses.push({
      diagnosis_id: crypto.randomUUID(),
      contract_id: input.contractId,
      archetype,
      surface_id: targetSurface,
      funnel_step: worst.step.name,
      magnitude: Number(worst.drop.toFixed(4)),
      suspected_node: node,
      mechanism,
      capability,
      evidence,
      opportunity,
      detectability: Number(detectability.toFixed(4)),
      priority: Number(priorityScore(worst.drop, opportunity.point, detectability).toFixed(6)),
      created_at: now,
    });
    }
  }

  // Ranked by detectability × impact, not impact alone. Required sample scales
  // with (1-p)/p, so a high-baseline metric is far cheaper to move AND to measure.
  diagnoses.sort((a, b) => b.priority - a.priority);
  await store.saveDiagnoses(input.tenantId, diagnoses);

  return { diagnoses, clustersConsidered: groups.size };
}

export function patternsForAxis(axis: string): Pattern[] {
  return (Object.keys(PATTERN_AXIS) as Pattern[]).filter((pattern) => PATTERN_AXIS[pattern] === axis);
}
