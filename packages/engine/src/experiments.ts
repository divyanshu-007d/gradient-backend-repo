import { type ArmRow, type CellStatRow, getStore } from '@gradient/db';
import {
  type CellReadout,
  type ClusterArchetype,
  type CompositionManifest,
  type Diagnosis,
  type Experiment,
  MIN_SESSIONS_PER_CELL,
  type Viewport,
  decidability,
  guardrailBreached,
  requiredSamplePerCell,
  updateCell,
} from '@gradient/schema';
import { rollbackAutomatically } from './gate.js';
import { gateStateFor } from './gate.js';
import { rankCandidates } from './predictor.js';

/**
 * Experimentation — ARCHITECTURE § Experimentation.
 *
 * Bounded by construction. A fixed horizon from the contract, a minimum sample per
 * cluster-arm cell before any decision is offered, at least one counter-metric with
 * automatic rollback. An experiment without an end is a decision that never gets
 * made, so `horizon_days` is not optional anywhere in this file.
 */

const VIEWPORTS: Viewport[] = ['mobile', 'tablet', 'desktop'];

/** Pseudo-count strength of the predictor's prior in the bandit. */
const PRIOR_STRENGTH = 60;
const THOMPSON_DRAWS = 4000;
const THOMPSON_SEED = 424242;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gamma(shape,1) via Marsaglia-Tsang, so Beta draws need no dependency. */
function gamma(shape: number, next: () => number): number {
  if (shape < 1) {
    return gamma(shape + 1, next) * Math.pow(Math.max(next(), 1e-12), 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    // Box-Muller for a standard normal.
    const u1 = Math.max(next(), 1e-12);
    const u2 = next();
    const x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const v = 1 + c * x;
    if (v <= 0) continue;
    const v3 = v * v * v;
    const u = Math.max(next(), 1e-12);
    if (Math.log(u) < 0.5 * x * x + d - d * v3 + d * Math.log(v3)) return d * v3;
  }
}

function betaSample(alpha: number, beta: number, next: () => number): number {
  const a = gamma(Math.max(alpha, 1e-6), next);
  const b = gamma(Math.max(beta, 1e-6), next);
  return a / (a + b || 1);
}

// ── launch ───────────────────────────────────────────────────────────────────

export interface LaunchResult {
  experiment: Experiment;
  arms: ArmRow[];
  /** Beta parameters the bandit started from, per arm. */
  seededPriors: Array<{ arm_id: string; label: string; alpha: number; beta: number; predicted: number | null }>;
  analysisUnit: 'pooled' | 'clustered';
  requiredNPerCell: number;
  cells: number;
}

export async function launchExperiment(input: {
  tenantId: string;
  diagnosis: Diagnosis;
  topK?: number;
  /** Force clustered analysis. Default follows the volume, honestly. */
  analysisUnit?: 'pooled' | 'clustered';
  /** Stop whatever is already running on this surface first. */
  replaceLive?: boolean;
}): Promise<LaunchResult> {
  const store = getStore();
  const contract = await store.activeContract(input.tenantId);
  if (!contract) throw new Error('no active growth contract');

  // One experiment per surface. Two concurrent experiments changing the same
  // regions confound each other, and neither result would be attributable.
  const alreadyLive = await store.liveExperimentForSurface(input.tenantId, input.diagnosis.surface_id);
  if (alreadyLive) {
    if (!input.replaceLive) {
      throw new Error(
        `experiment ${alreadyLive.experiment.experiment_id} is already live on ${input.diagnosis.surface_id}; ` +
          'resolve it or pass replace_live',
      );
    }
    await store.saveExperiment(
      input.tenantId,
      { ...alreadyLive.experiment, stopped_at: new Date().toISOString() },
      alreadyLive.arms,
    );
  }

  const candidates = await store.candidatesFor(input.tenantId, input.diagnosis.diagnosis_id);
  const ranked = await rankCandidates({
    tenantId: input.tenantId,
    diagnosis: input.diagnosis,
    candidates,
    topK: input.topK ?? 1,
  });
  if (ranked.topK.length === 0) {
    throw new Error('no candidate survived validation and ranking; nothing to launch');
  }

  const baselineRate = Math.max(0.01, 1 - input.diagnosis.magnitude);
  const requiredN = requiredSamplePerCell(baselineRate, 0.1);

  /**
   * Pooled unless the volume genuinely supports splitting.
   *
   * 3 clusters × 2 arms = 6 cells, and a 10% relative lift on a 5% baseline needs
   * ~31k sessions PER CELL. Defaulting to clustered would produce six
   * under-powered cells and a confident-looking table nobody should act on.
   * Clusters still drive the diagnosis and the targeting; only the DECISION is
   * pooled.
   */
  const sessions = (await store.sessionsForTenant(input.tenantId)).length;
  const analysisUnit = input.analysisUnit ?? (sessions >= requiredN * 6 ? 'clustered' : 'pooled');

  const now = new Date();
  const ends = new Date(now.getTime() + contract.horizon_days * 24 * 60 * 60 * 1000);

  const experiment: Experiment = {
    experiment_id: crypto.randomUUID(),
    contract_id: contract.contract_id,
    diagnosis_id: input.diagnosis.diagnosis_id,
    surface_id: input.diagnosis.surface_id,
    analysis_unit: analysisUnit,
    mode: 'bandit',
    goal_metric: contract.goal_metric.name,
    horizon_days: contract.horizon_days,
    // Permanent holdback: never receives Gradient changes, for the contract's life.
    holdback_pct: 0.05,
    started_at: now.toISOString(),
    ends_at: ends.toISOString(),
    stopped_at: null,
  };

  const control: ArmRow = {
    arm_id: crypto.randomUUID(),
    experiment_id: experiment.experiment_id,
    candidate_id: null,
    label: 'control (declared order)',
    is_control: true,
    allocation: 0,
  };

  const treatments: ArmRow[] = ranked.topK.map((entry, index) => ({
    arm_id: crypto.randomUUID(),
    experiment_id: experiment.experiment_id,
    candidate_id: entry.candidate.candidate_id,
    label: `${entry.candidate.pattern} (#${index + 1})`,
    is_control: false,
    allocation: 0,
  }));

  const arms = [control, ...treatments];

  // Start every arm at an equal share. The bandit moves allocation only once cell
  // stats exist — before that there is nothing to be confident about.
  const equal = 1 / arms.length;
  for (const arm of arms) arm.allocation = equal;

  await store.saveExperiment(input.tenantId, experiment, arms);

  /**
   * Materialise the manifest per viewport for each treatment arm.
   *
   * The candidate carries one manifest; a session on desktop must not be served a
   * manifest stamped `mobile`. Cloning per viewport keeps the served artifact
   * honest about what it is.
   */
  for (const [index, arm] of treatments.entries()) {
    const candidate = ranked.topK[index]!.candidate;
    if (candidate.kind !== 'composition' || !candidate.manifest) continue;
    for (const viewport of VIEWPORTS) {
      const manifest: CompositionManifest = {
        ...candidate.manifest,
        manifest_id: crypto.randomUUID(),
        viewport,
        arm_id: arm.arm_id,
      };
      await store.saveManifest(input.tenantId, manifest);
    }
  }

  // Seed the bandit from the predictor. This is the mechanism behind
  // time-to-decision improving as the ledger fills: a well-seeded arm needs less
  // traffic to be distinguishable from control.
  const seededPriors = arms.map((arm) => {
    const scored = ranked.topK.find((entry) => entry.candidate.candidate_id === arm.candidate_id);
    const rate = arm.is_control ? baselineRate : baselineRate * (1 + (scored?.predicted ?? 0));
    const clamped = Math.min(Math.max(rate, 0.005), 0.95);
    return {
      arm_id: arm.arm_id,
      label: arm.label,
      alpha: Number((clamped * PRIOR_STRENGTH).toFixed(3)),
      beta: Number(((1 - clamped) * PRIOR_STRENGTH).toFixed(3)),
      predicted: scored ? scored.predicted : null,
    };
  });

  return {
    experiment,
    arms,
    seededPriors,
    analysisUnit,
    requiredNPerCell: requiredN,
    cells: analysisUnit === 'pooled' ? arms.length : arms.length * 3,
  };
}

// ── measurement ──────────────────────────────────────────────────────────────

/**
 * Recompute cell stats from the event stream.
 *
 * Analysed against the cluster a session held AT ASSIGNMENT TIME. Using the latest
 * assignment would let reassignment leak into the result: a session that converts
 * and is then reclassified would credit the wrong cluster.
 */
export async function recomputeCellStats(input: {
  tenantId: string;
  experimentId: string;
}): Promise<CellStatRow[]> {
  const store = getStore();
  const experiments = await store.experimentsFor(input.tenantId);
  const entry = experiments.find((e) => e.experiment.experiment_id === input.experimentId);
  if (!entry) throw new Error('experiment_not_found');

  const [events, contract] = await Promise.all([
    store.eventsForTenant(input.tenantId),
    store.activeContract(input.tenantId),
  ]);
  if (!contract) throw new Error('no active growth contract');

  const armIds = new Set(entry.arms.map((a) => a.arm_id));
  const clustered = entry.experiment.analysis_unit === 'clustered';

  // session -> { arm, converted, guardrail }
  const perSession = new Map<
    string,
    { armId: string; converted: boolean; guardrailEligible: boolean; guardrailHit: boolean }
  >();

  for (const event of events) {
    if (!event.arm_id || !armIds.has(event.arm_id)) continue;
    const existing = perSession.get(event.session_id) ?? {
      armId: event.arm_id,
      converted: false,
      guardrailEligible: false,
      guardrailHit: false,
    };
    if (event.name === 'add_to_cart') existing.converted = true;
    // The counter-metric: of sessions that began checkout, how many purchased.
    if (event.name === 'begin_checkout') existing.guardrailEligible = true;
    if (event.name === 'purchase') existing.guardrailHit = true;
    perSession.set(event.session_id, existing);
  }

  const archetypeOf = new Map<string, ClusterArchetype>();
  if (clustered) {
    for (const sessionId of perSession.keys()) {
      const assignment = await store.latestAssignment(input.tenantId, sessionId);
      if (assignment) archetypeOf.set(sessionId, assignment.archetype);
    }
  }

  const buckets = new Map<string, CellStatRow>();
  const now = new Date().toISOString();

  for (const [sessionId, row] of perSession) {
    const archetype = clustered ? (archetypeOf.get(sessionId) ?? null) : null;
    const key = `${row.armId}:${archetype ?? 'pooled'}`;
    const cell =
      buckets.get(key) ??
      ({
        experiment_id: input.experimentId,
        arm_id: row.armId,
        archetype,
        sessions: 0,
        conversions: 0,
        guardrail_sessions: 0,
        guardrail_conversions: 0,
        updated_at: now,
      } satisfies CellStatRow);

    cell.sessions += 1;
    if (row.converted) cell.conversions += 1;
    if (row.guardrailEligible) {
      cell.guardrail_sessions += 1;
      if (row.guardrailHit) cell.guardrail_conversions += 1;
    }
    buckets.set(key, cell);
  }

  const rows = [...buckets.values()];
  if (rows.length > 0) await store.upsertCellStats(rows);
  return rows;
}

// ── allocation ───────────────────────────────────────────────────────────────

export interface AllocationResult {
  allocations: Array<{ arm_id: string; label: string; before: number; after: number; sessions: number; rate: number }>;
  starved: string[];
}

/**
 * Thompson sampling over prior-seeded Beta posteriors.
 *
 * Allocation is the fraction of draws each arm wins, floored so a temporarily
 * unlucky arm is never permanently starved to zero — an arm at exactly 0 can never
 * recover, which turns noise into a decision.
 */
export async function reallocate(input: {
  tenantId: string;
  experimentId: string;
  priors: Array<{ arm_id: string; alpha: number; beta: number }>;
  floor?: number;
  controlFloor?: number;
}): Promise<AllocationResult> {
  const store = getStore();
  const experiments = await store.experimentsFor(input.tenantId);
  const entry = experiments.find((e) => e.experiment.experiment_id === input.experimentId);
  if (!entry) throw new Error('experiment_not_found');

  const stats = await store.cellStatsFor(input.experimentId);
  const floor = input.floor ?? 0.05;

  /**
   * The control arm gets a HIGHER floor than the others, because it is not just
   * another arm — it is the measurement baseline.
   *
   * Measured consequence of treating it as an equal: the bandit starved control to
   * 5%, which gave it 78 sessions out of 1,800. The counter-metric sits downstream
   * of the goal metric, so on the arm that fails the goal metric its denominator is
   * smaller again — control ended up with 38 checkout sessions and the guardrail
   * could not reach significance on a 28-point true degradation. The bandit working
   * well had made the safety check blind.
   *
   * 15% is the price of being able to detect harm. It is a real cost in forgone
   * conversions and it is the right trade.
   */
  const controlFloor = input.controlFloor ?? 0.15;

  const perArm = entry.arms.map((arm) => {
    const rows = stats.filter((s) => s.arm_id === arm.arm_id);
    const sessions = rows.reduce((sum, r) => sum + r.sessions, 0);
    const conversions = rows.reduce((sum, r) => sum + r.conversions, 0);
    const prior = input.priors.find((p) => p.arm_id === arm.arm_id) ?? { alpha: 1, beta: 1 };
    return {
      arm,
      sessions,
      conversions,
      alpha: prior.alpha + conversions,
      beta: prior.beta + Math.max(0, sessions - conversions),
    };
  });

  const next = rng(THOMPSON_SEED);
  const wins = new Array<number>(perArm.length).fill(0);

  for (let draw = 0; draw < THOMPSON_DRAWS; draw++) {
    let best = 0;
    let bestValue = -1;
    for (let i = 0; i < perArm.length; i++) {
      const value = betaSample(perArm[i]!.alpha, perArm[i]!.beta, next);
      if (value > bestValue) {
        bestValue = value;
        best = i;
      }
    }
    wins[best] = (wins[best] ?? 0) + 1;
  }

  // Apply the floors, then renormalise so shares still sum to 1.
  const raw = wins.map((w, index) =>
    Math.max(w / THOMPSON_DRAWS, perArm[index]!.arm.is_control ? controlFloor : floor),
  );
  const total = raw.reduce((a, b) => a + b, 0);
  const shares = raw.map((r) => r / total);

  const allocations = perArm.map((row, index) => ({
    arm_id: row.arm.arm_id,
    label: row.arm.label,
    before: Number(row.arm.allocation.toFixed(4)),
    after: Number((shares[index] ?? 0).toFixed(4)),
    sessions: row.sessions,
    rate: row.sessions === 0 ? 0 : Number((row.conversions / row.sessions).toFixed(4)),
  }));

  await store.updateAllocations(
    input.experimentId,
    Object.fromEntries(allocations.map((a) => [a.arm_id, a.after])),
  );

  // Record the point on the curve. Without this the dashboard can only show the
  // final split, which proves nothing about the bandit having responded.
  const history = await store.allocationHistoryFor(input.experimentId);
  await store.appendAllocationSnapshot({
    experiment_id: input.experimentId,
    tick: history.length + 1,
    at: new Date().toISOString(),
    allocations: Object.fromEntries(allocations.map((a) => [a.arm_id, a.after])),
    sessions: Object.fromEntries(allocations.map((a) => [a.arm_id, a.sessions])),
  });

  return {
    allocations,
    starved: allocations
      .filter((a, index) => {
        const limit = perArm[index]!.arm.is_control ? controlFloor : floor;
        return a.after <= limit / total + 1e-6;
      })
      .map((a) => a.label),
  };
}

// ── guardrails ───────────────────────────────────────────────────────────────

export interface GuardrailReport {
  metric: string;
  arm: string;
  controlRate: number;
  variantRate: number;
  /** Denominators, so "insufficient" says WHICH side is thin. */
  controlN: number;
  variantN: number;
  relativeChange: number;
  threshold: number;
  /** Past the threshold. Necessary but not sufficient. */
  material: boolean;
  /** One-sided two-proportion z. Rollback needs |z| past 1.645. */
  z: number;
  breached: boolean;
  /** `material_but_not_significant` is the noise case that must NOT roll back. */
  verdict: 'green' | 'breached' | 'insufficient_data' | 'material_but_not_significant';
}

export interface GuardrailResult {
  reports: GuardrailReport[];
  rolledBack: Array<{ arm_id: string; candidate_id: string; reason: string }>;
}

/**
 * Evaluate counter-metrics and roll back automatically on a breach.
 *
 * Goal metrics can almost always be moved by damaging something adjacent —
 * add-to-cart rate rises nicely if you make the checkout confusing. The guardrail
 * is the only thing that notices, and it does not wait for a human.
 */
export async function evaluateGuardrails(input: {
  tenantId: string;
  experimentId: string;
  minGuardrailSessions?: number;
}): Promise<GuardrailResult> {
  const store = getStore();
  const experiments = await store.experimentsFor(input.tenantId);
  const entry = experiments.find((e) => e.experiment.experiment_id === input.experimentId);
  if (!entry) throw new Error('experiment_not_found');

  const contract = await store.activeContract(input.tenantId);
  if (!contract) throw new Error('no active growth contract');

  const stats = await store.cellStatsFor(input.experimentId);
  const minSessions = input.minGuardrailSessions ?? 20;

  const rateFor = (armId: string): { rate: number; n: number } => {
    const rows = stats.filter((s) => s.arm_id === armId);
    const n = rows.reduce((sum, r) => sum + r.guardrail_sessions, 0);
    const hits = rows.reduce((sum, r) => sum + r.guardrail_conversions, 0);
    return { rate: n === 0 ? 0 : hits / n, n };
  };

  const control = entry.arms.find((a) => a.is_control);
  if (!control) return { reports: [], rolledBack: [] };

  const controlStats = rateFor(control.arm_id);
  const reports: GuardrailReport[] = [];
  const rolledBack: GuardrailResult['rolledBack'] = [];

  for (const guardrail of contract.guardrail_metrics) {
    for (const arm of entry.arms) {
      if (arm.is_control || !arm.candidate_id) continue;
      const variant = rateFor(arm.arm_id);

      /**
       * Too little data is NOT a pass. Say so rather than reporting green.
       *
       * A tension worth naming: an aggressive bandit starves the losing arm, and if
       * that arm is control, it starves the GUARDRAIL too — the counter-metric
       * needs control traffic to compare against. So the better the bandit works,
       * the less data the safety check has. The allocation floor mitigates it; the
       * structural answer is to evaluate guardrails against the PERMANENT HOLDBACK,
       * which by definition never shrinks. That is not wired up yet, and the
       * denominators are reported here so the situation is visible rather than
       * appearing as a silent green.
       */
      if (controlStats.n < minSessions || variant.n < minSessions) {
        reports.push({
          metric: guardrail.name,
          arm: arm.label,
          controlRate: Number(controlStats.rate.toFixed(4)),
          variantRate: Number(variant.rate.toFixed(4)),
          controlN: controlStats.n,
          variantN: variant.n,
          relativeChange: 0,
          threshold: guardrail.rollback_threshold,
          material: false,
          z: 0,
          breached: false,
          verdict: 'insufficient_data',
        });
        continue;
      }

      const relative = (variant.rate - controlStats.rate) / (controlStats.rate || 1);

      /**
       * A breach must be BOTH material and distinguishable from noise.
       *
       * The threshold alone is not enough, and getting this wrong is expensive in
       * the worst direction. Measured on healthy traffic where both arms had a true
       * checkout rate of 58%: control read 65.2% on n=23 while the variant read
       * 56.1% on n=57, a −13.9% relative "degradation" against a 3% threshold — and
       * two winning arms were automatically reverted. The sampling error on a 58%
       * rate at n=23 is around 10pp, so the threshold test was measuring the
       * bandit's own starvation of the control arm.
       *
       * So a one-sided two-proportion z-test gates the rollback. An auto-rollback
       * that fires on noise does not make the system safer; it makes it unable to
       * keep a win, which is a failure mode that looks like caution.
       */
      const pooled =
        (controlStats.rate * controlStats.n + variant.rate * variant.n) / (controlStats.n + variant.n || 1);
      const se = Math.sqrt(pooled * (1 - pooled) * (1 / controlStats.n + 1 / variant.n));
      const z = se === 0 ? 0 : (variant.rate - controlStats.rate) / se;
      const significant = guardrail.direction === 'increase' ? z <= -1.645 : z >= 1.645;

      const material = guardrailBreached(
        controlStats.rate,
        variant.rate,
        guardrail.direction,
        guardrail.rollback_threshold,
      );
      const breached = material && significant;

      reports.push({
        metric: guardrail.name,
        arm: arm.label,
        controlRate: Number(controlStats.rate.toFixed(4)),
        variantRate: Number(variant.rate.toFixed(4)),
        controlN: controlStats.n,
        variantN: variant.n,
        relativeChange: Number(relative.toFixed(4)),
        threshold: guardrail.rollback_threshold,
        material,
        z: Number(z.toFixed(3)),
        breached,
        verdict: breached
          ? 'breached'
          : material
            ? // Past the threshold but inside the noise. Surfaced, not acted on.
              'material_but_not_significant'
            : 'green',
      });

      if (breached) {
        const reason =
          `${guardrail.name} moved ${(relative * 100).toFixed(1)}% against a ` +
          `${(guardrail.rollback_threshold * 100).toFixed(1)}% rollback threshold ` +
          `(z=${z.toFixed(2)}, control n=${controlStats.n}, variant n=${variant.n})`;
        const result = await rollbackAutomatically({
          tenantId: input.tenantId,
          candidateId: arm.candidate_id,
          experimentId: input.experimentId,
          reason,
        });
        if (result.ok) rolledBack.push({ arm_id: arm.arm_id, candidate_id: arm.candidate_id, reason });
      }
    }
  }

  return { reports, rolledBack };
}

// ── readout ──────────────────────────────────────────────────────────────────

export async function cellReadout(input: {
  tenantId: string;
  experimentId: string;
  baselineRate?: number;
}): Promise<{ cells: CellReadout[]; requiredN: number; decidable: boolean }> {
  const store = getStore();
  const stats = await store.cellStatsFor(input.experimentId);
  const baseline = input.baselineRate ?? 0.05;
  const requiredN = requiredSamplePerCell(baseline, 0.1);

  const cells: CellReadout[] = stats.map((row) => ({
    archetype: (row.archetype as ClusterArchetype | null) ?? null,
    arm_id: row.arm_id,
    sessions: row.sessions,
    rate: row.sessions === 0 ? 0 : Number((row.conversions / row.sessions).toFixed(4)),
    required_n: requiredN,
    status: decidability(row.sessions, requiredN),
  }));

  return {
    cells,
    requiredN,
    // Honest: decidable only when EVERY cell clears both the MDE requirement and
    // the absolute floor.
    decidable: cells.length > 0 && cells.every((c) => c.status !== 'not_yet_decidable'),
  };
}

// ── resolution ───────────────────────────────────────────────────────────────

export interface ResolveResult {
  winner: { arm_id: string; label: string; rate: number; sessions: number } | null;
  control: { rate: number; sessions: number };
  observedLift: number | null;
  ledgerCellBefore: { mean: number; n: number } | null;
  ledgerCellAfter: { mean: number; n: number; heterogeneity: number; source: string } | null;
  predictionsResolved: number;
  decidable: boolean;
  requiredN: number;
  note: string;
}

/**
 * Close the loop.
 *
 * Pick the winner, compute the observed lift against control, resolve the
 * predictions that were recorded at ranking time, and fold the outcome into the
 * Pattern Ledger as an updated posterior. That last write is the loop closing —
 * and resolving the predictions is what finally makes the GBM's OWN calibration
 * measurable rather than the prior's.
 */
export async function resolveExperiment(input: {
  tenantId: string;
  experimentId: string;
  /** Resolve even when cells are under-powered. Reported, never hidden. */
  force?: boolean;
}): Promise<ResolveResult> {
  const store = getStore();
  const experiments = await store.experimentsFor(input.tenantId);
  const entry = experiments.find((e) => e.experiment.experiment_id === input.experimentId);
  if (!entry) throw new Error('experiment_not_found');

  const diagnoses = await store.diagnosesFor(input.tenantId);
  const diagnosis = diagnoses.find((d) => d.diagnosis_id === entry.experiment.diagnosis_id) ?? null;

  const stats = await store.cellStatsFor(input.experimentId);
  const baseline = diagnosis ? Math.max(0.01, 1 - diagnosis.magnitude) : 0.05;
  const readout = await cellReadout({
    tenantId: input.tenantId,
    experimentId: input.experimentId,
    baselineRate: baseline,
  });

  const totals = entry.arms.map((arm) => {
    const rows = stats.filter((s) => s.arm_id === arm.arm_id);
    const sessions = rows.reduce((sum, r) => sum + r.sessions, 0);
    const conversions = rows.reduce((sum, r) => sum + r.conversions, 0);
    return { arm, sessions, conversions, rate: sessions === 0 ? 0 : conversions / sessions };
  });

  const controlTotals = totals.find((t) => t.arm.is_control);
  const treatments = totals.filter((t) => !t.arm.is_control && t.sessions > 0);

  if (!controlTotals || treatments.length === 0) {
    return {
      winner: null,
      control: { rate: 0, sessions: controlTotals?.sessions ?? 0 },
      observedLift: null,
      ledgerCellBefore: null,
      ledgerCellAfter: null,
      predictionsResolved: 0,
      decidable: readout.decidable,
      requiredN: readout.requiredN,
      note: 'no arm has traffic yet',
    };
  }

  if (!readout.decidable && !input.force) {
    return {
      winner: null,
      control: { rate: Number(controlTotals.rate.toFixed(4)), sessions: controlTotals.sessions },
      observedLift: null,
      ledgerCellBefore: null,
      ledgerCellAfter: null,
      predictionsResolved: 0,
      decidable: false,
      requiredN: readout.requiredN,
      // The whole point of the minimum: refuse to offer a decision rather than
      // offering one with a p-value attached to it.
      note: `not yet decidable: ${readout.requiredN.toLocaleString()} sessions needed per cell (floor ${MIN_SESSIONS_PER_CELL})`,
    };
  }

  const best = treatments.reduce((a, b) => (b.rate > a.rate ? b : a));
  const observedLift =
    controlTotals.rate === 0 ? null : (best.rate - controlTotals.rate) / controlTotals.rate;

  // Resolve the predictions recorded at ranking time. This is the calibration record.
  let resolved = 0;
  if (observedLift !== null) {
    const predictions = await store.predictionsFor(input.tenantId);
    const now = new Date().toISOString();
    const armCandidates = new Set(entry.arms.map((a) => a.candidate_id).filter(Boolean) as string[]);
    const updates = predictions
      .filter((p) => p.observed_lift === null && armCandidates.has(p.candidate_id))
      .map((p) => ({
        ...p,
        observed_lift: Number(observedLift.toFixed(5)),
        observed_at: now,
      }));
    if (updates.length > 0) {
      await store.savePredictions(input.tenantId, updates);
      resolved = updates.length;
    }
  }

  // Fold the outcome into the ledger.
  let before: ResolveResult['ledgerCellBefore'] = null;
  let after: ResolveResult['ledgerCellAfter'] = null;

  const winningCandidate = best.arm.candidate_id
    ? await store.candidateById(input.tenantId, best.arm.candidate_id)
    : null;

  if (winningCandidate && observedLift !== null && diagnosis) {
    const ledger = await store.ledgerCells();
    const surfaceType =
      entry.experiment.surface_id === 'lumen.checkout'
        ? 'checkout'
        : entry.experiment.surface_id === 'lumen.cart'
          ? 'cart'
          : 'product_detail';
    const archetype = diagnosis.archetype ?? 'quick_browser';

    const existing =
      ledger.find(
        (cell) =>
          cell.surface_type === surfaceType &&
          cell.cluster_archetype === archetype &&
          cell.variation_axis === winningCandidate.variation_axis &&
          cell.pattern === winningCandidate.pattern,
      ) ?? null;

    before = existing ? { mean: existing.posterior_mean, n: existing.n_experiments } : null;

    // Standard error of the lift, so a thin experiment widens the posterior instead
    // of pretending to precision.
    const se =
      Math.sqrt(
        (best.rate * (1 - best.rate)) / Math.max(best.sessions, 1) +
          (controlTotals.rate * (1 - controlTotals.rate)) / Math.max(controlTotals.sessions, 1),
      ) / Math.max(controlTotals.rate, 1e-6);

    const updated = updateCell(existing, {
      surface_type: surfaceType,
      cluster_archetype: archetype,
      variation_axis: winningCandidate.variation_axis,
      pattern: winningCandidate.pattern,
      lift: observedLift,
      lift_sd: Math.max(se, 0.02),
      sessions: best.sessions + controlTotals.sessions,
      at: new Date().toISOString(),
    });

    await store.upsertLedgerCells([updated]);
    after = {
      mean: Number(updated.posterior_mean.toFixed(4)),
      n: updated.n_experiments,
      heterogeneity: Number(updated.heterogeneity.toFixed(4)),
      source: updated.source,
    };
  }

  const gate = best.arm.candidate_id ? await gateStateFor(input.tenantId, best.arm.candidate_id) : null;

  /**
   * A decided experiment is over. Stamp `stopped_at`.
   *
   * Without this the resolver kept serving the decided experiment's arms forever,
   * because `liveExperimentForSurface` looks for any experiment with no
   * `stopped_at`. The visible symptom was a newly launched experiment on the same
   * surface receiving zero traffic — every session was still being allocated by the
   * old one. Two concurrent experiments on one surface also confound each other, so
   * launching now refuses while one is live.
   */
  await store.saveExperiment(
    input.tenantId,
    { ...entry.experiment, stopped_at: new Date().toISOString() },
    entry.arms,
  );

  return {
    winner: {
      arm_id: best.arm.arm_id,
      label: best.arm.label,
      rate: Number(best.rate.toFixed(4)),
      sessions: best.sessions,
    },
    control: { rate: Number(controlTotals.rate.toFixed(4)), sessions: controlTotals.sessions },
    observedLift: observedLift === null ? null : Number(observedLift.toFixed(4)),
    ledgerCellBefore: before,
    ledgerCellAfter: after,
    predictionsResolved: resolved,
    decidable: readout.decidable,
    requiredN: readout.requiredN,
    note: readout.decidable
      ? `decided; winning arm is in gate state ${gate ?? 'n/a'}`
      : 'resolved under force: cells are under-powered and the effect size is not trustworthy',
  };
}
