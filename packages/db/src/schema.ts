import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Drizzle schema — ARCHITECTURE § Data model.
 *
 * Enums are stored as `text` with the Zod enum in @gradient/schema as the
 * authority. One place defines the vocabulary; Postgres enums would be a second
 * place that has to be migrated in lockstep.
 */

// ── Core ─────────────────────────────────────────────────────────────────────

export const tenants = pgTable(
  'tenants',
  {
    tenantId: uuid('tenant_id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** Public by construction — it ships in a script tag. */
    publishableKey: text('publishable_key').notNull(),
    /** Enforced in the CORS layer AND re-checked server-side. */
    originAllowlist: jsonb('origin_allowlist').$type<string[]>().notNull().default([]),
    /** Requests per minute per key. A leaked key is a bounded nuisance. */
    rateLimitPerMin: integer('rate_limit_per_min').notNull().default(600),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tenants_publishable_key_idx').on(t.publishableKey)],
);

export const growthContracts = pgTable('growth_contracts', {
  contractId: uuid('contract_id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.tenantId, { onDelete: 'cascade' }),
  goalMetric: jsonb('goal_metric').notNull(),
  guardrailMetrics: jsonb('guardrail_metrics').notNull(),
  registryOverrides: jsonb('registry_overrides').notNull().default([]),
  brandConstraints: jsonb('brand_constraints').notNull(),
  autonomyLevel: text('autonomy_level').notNull(),
  autonomyGrants: jsonb('autonomy_grants').notNull().default([]),
  horizonDays: integer('horizon_days').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const surfaces = pgTable(
  'surfaces',
  {
    surfaceId: text('surface_id').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceType: text('surface_type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.surfaceId] })],
);

/** Regions the customer declared. Composition operates over exactly this set. */
export const regions = pgTable(
  'regions',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceId: text('surface_id').notNull(),
    regionId: text('region_id').notNull(),
    /** Position in the developer's source order — the fallback order. */
    declaredIndex: integer('declared_index').notNull(),
    contentOwned: boolean('content_owned').notNull().default(false),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.surfaceId, t.regionId] })],
);

export const registryEntries = pgTable(
  'registry_entries',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    /** semantic_id for content, region_id for composition. One namespace. */
    semanticId: text('semantic_id').notNull(),
    surfaceId: text('surface_id').notNull(),
    tier: text('tier').notNull(),
    /** 'content' | 'composition' | 'both' */
    governs: text('governs').notNull().default('both'),
    source: text('source').notNull().default('inferred'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.semanticId] })],
);

/**
 * Relational rules tiers cannot express — "the purchase button must not appear
 * above the order total" is not a property of either region alone.
 */
export const compositionConstraints = pgTable(
  'composition_constraints',
  {
    constraintId: uuid('constraint_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceId: text('surface_id').notNull(),
    constraint: jsonb('constraint').notNull(),
    source: text('source').notNull().default('inferred'),
  },
  (t) => [index('composition_constraints_surface_idx').on(t.tenantId, t.surfaceId)],
);

// ── Observation ──────────────────────────────────────────────────────────────

export const componentTrees = pgTable(
  'component_trees',
  {
    treeId: uuid('tree_id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceId: text('surface_id').notNull(),
    provenance: text('provenance').notNull(),
    viewport: text('viewport').notNull(),
    root: jsonb('root').notNull(),
    /** Document order + geometry. What makes a read-only composition claim possible. */
    observedOrder: jsonb('observed_order').notNull().default([]),
    fingerprint: text('fingerprint'),
    capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('component_trees_surface_idx').on(t.tenantId, t.surfaceId, t.viewport)],
);

/** The autocapture cache. LLM cost is O(screens × redesigns), not O(sessions). */
export const semanticMappings = pgTable(
  'semantic_mappings',
  {
    fingerprint: text('fingerprint').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceId: text('surface_id').notNull(),
    mapping: jsonb('mapping').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.fingerprint] })],
);

export const sessions = pgTable(
  'sessions',
  {
    sessionId: uuid('session_id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    device: text('device').notNull(),
    referral: text('referral').notNull(),
    landingSurface: text('landing_surface').notNull(),
    returning: boolean('returning').notNull().default(false),
    /** Derived feature vector, recomputed as events arrive. */
    features: jsonb('features'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_tenant_idx').on(t.tenantId, t.startedAt)],
);

export const events = pgTable(
  'events',
  {
    eventId: uuid('event_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').notNull(),
    surfaceId: text('surface_id').notNull(),
    semanticId: text('semantic_id'),
    name: text('name').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    viewport: text('viewport').notNull(),
    scrollPct: real('scroll_pct'),
    valueCents: integer('value_cents'),
    /** A bucket. Never a value. */
    charBucket: text('char_bucket'),
    armId: uuid('arm_id'),
  },
  (t) => [
    index('events_session_idx').on(t.sessionId, t.ts),
    index('events_tenant_surface_idx').on(t.tenantId, t.surfaceId, t.name),
    index('events_arm_idx').on(t.armId),
  ],
);

export const screenshots = pgTable('screenshots', {
  screenshotId: uuid('screenshot_id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.tenantId, { onDelete: 'cascade' }),
  surfaceId: text('surface_id'),
  viewport: text('viewport').notNull(),
  path: text('path').notNull(),
  /** 'playwright' for real sites, 'renderer' for trees and generated variants. */
  source: text('source').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Segmentation ─────────────────────────────────────────────────────────────

export const clusters = pgTable(
  'clusters',
  {
    clusterId: uuid('cluster_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    archetype: text('archetype').notNull(),
    label: text('label').notNull(),
    signature: jsonb('signature').$type<string[]>().notNull(),
    centroid: jsonb('centroid').notNull(),
    sessionCount: integer('session_count').notNull().default(0),
    /** Nightly. Drifting centroids mid-experiment would redefine the population. */
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('clusters_tenant_idx').on(t.tenantId, t.computedAt)],
);

/**
 * History is retained. An experiment analyzes the cluster a session held AT
 * ASSIGNMENT TIME — without that, reassignment leaks into the results.
 */
export const clusterAssignments = pgTable(
  'cluster_assignments',
  {
    assignmentId: uuid('assignment_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').notNull(),
    archetype: text('archetype').notNull(),
    stage: text('stage').notNull(),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('cluster_assignments_session_idx').on(t.sessionId, t.assignedAt)],
);

// ── Decisioning ──────────────────────────────────────────────────────────────

export const diagnoses = pgTable(
  'diagnoses',
  {
    diagnosisId: uuid('diagnosis_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    contractId: uuid('contract_id').notNull(),
    archetype: text('archetype'),
    surfaceId: text('surface_id').notNull(),
    funnelStep: text('funnel_step').notNull(),
    magnitude: doublePrecision('magnitude').notNull(),
    suspectedNode: text('suspected_node'),
    mechanism: text('mechanism').notNull(),
    /** 'composition' | 'content' — determines what can be generated at all. */
    capability: text('capability').notNull(),
    evidence: text('evidence').notNull(),
    opportunity: jsonb('opportunity').notNull(),
    detectability: doublePrecision('detectability').notNull(),
    priority: doublePrecision('priority').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('diagnoses_priority_idx').on(t.tenantId, t.priority)],
);

export const candidates = pgTable(
  'candidates',
  {
    candidateId: uuid('candidate_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    diagnosisId: uuid('diagnosis_id').notNull(),
    kind: text('kind').notNull(),
    variationAxis: text('variation_axis').notNull(),
    pattern: text('pattern').notNull(),
    rationale: text('rationale').notNull().default(''),
    manifest: jsonb('manifest'),
    tree: jsonb('tree'),
    regionId: text('region_id'),
    status: text('status').notNull(),
    /** Shown in the UI. A rejection count is a feature, not an embarrassment. */
    rejections: jsonb('rejections').notNull().default([]),
    touched: jsonb('touched').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('candidates_diagnosis_idx').on(t.diagnosisId, t.status)],
);

export const compositionManifests = pgTable(
  'composition_manifests',
  {
    manifestId: uuid('manifest_id').primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    surfaceId: text('surface_id').notNull(),
    viewport: text('viewport').notNull(),
    armId: uuid('arm_id'),
    manifest: jsonb('manifest').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('composition_manifests_lookup_idx').on(t.tenantId, t.surfaceId, t.viewport, t.armId)],
);

/** The calibration record: predicted vs actual for every shipped arm. */
export const predictions = pgTable('predictions', {
  predictionId: uuid('prediction_id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.tenantId, { onDelete: 'cascade' }),
  candidateId: uuid('candidate_id').notNull(),
  predictedLift: doublePrecision('predicted_lift').notNull(),
  predictedLow: doublePrecision('predicted_low').notNull(),
  predictedHigh: doublePrecision('predicted_high').notNull(),
  priorMean: doublePrecision('prior_mean'),
  priorN: integer('prior_n').notNull().default(0),
  observedLift: doublePrecision('observed_lift'),
  observedAt: timestamp('observed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const experiments = pgTable('experiments', {
  experimentId: uuid('experiment_id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.tenantId, { onDelete: 'cascade' }),
  contractId: uuid('contract_id').notNull(),
  diagnosisId: uuid('diagnosis_id').notNull(),
  surfaceId: text('surface_id').notNull(),
  /** 'pooled' = 2 cells, 'clustered' = 3 clusters × 2 arms = 6 cells. */
  analysisUnit: text('analysis_unit').notNull(),
  mode: text('mode').notNull(),
  goalMetric: text('goal_metric').notNull(),
  horizonDays: integer('horizon_days').notNull(),
  /** Permanent holdback, for the life of the contract. */
  holdbackPct: doublePrecision('holdback_pct').notNull().default(0.05),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }),
});

export const arms = pgTable(
  'arms',
  {
    armId: uuid('arm_id').primaryKey().defaultRandom(),
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => experiments.experimentId, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id'),
    label: text('label').notNull(),
    isControl: boolean('is_control').notNull().default(false),
    allocation: doublePrecision('allocation').notNull().default(0.5),
  },
  (t) => [index('arms_experiment_idx').on(t.experimentId)],
);

export const cellStats = pgTable(
  'cell_stats',
  {
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => experiments.experimentId, { onDelete: 'cascade' }),
    armId: uuid('arm_id').notNull(),
    /** null when analysis_unit is 'pooled'. */
    archetype: text('archetype'),
    sessions: integer('sessions').notNull().default(0),
    conversions: integer('conversions').notNull().default(0),
    guardrailSessions: integer('guardrail_sessions').notNull().default(0),
    guardrailConversions: integer('guardrail_conversions').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.armId, t.archetype] })],
);
/**
 * The allocation curve.
 *
 * `arms.allocation` holds only the current split, so a history table is what lets
 * anyone see that the bandit MOVED rather than just where it landed.
 */
export const allocationSnapshots = pgTable(
  'allocation_snapshots',
  {
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => experiments.experimentId, { onDelete: 'cascade' }),
    tick: integer('tick').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /** arm_id -> share, summing to 1. */
    allocations: jsonb('allocations').notNull(),
    /** arm_id -> cumulative sessions at that tick. */
    sessions: jsonb('sessions').notNull(),
  },
  (t) => [primaryKey({ columns: [t.experimentId, t.tick] })],
);

/**
 * The gate, as transitions. Not a boolean: a boolean has no actor and no history
 * and cannot distinguish approval from a default.
 */
export const gateTransitions = pgTable(
  'gate_transitions',
  {
    transitionId: uuid('transition_id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.tenantId, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id').notNull(),
    experimentId: uuid('experiment_id'),
    fromState: text('from_state').notNull(),
    toState: text('to_state').notNull(),
    action: text('action').notNull(),
    /** A human id, or 'system:guardrail_watcher'. */
    actor: text('actor').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('gate_transitions_candidate_idx').on(t.candidateId, t.createdAt)],
);

// ── Learning ─────────────────────────────────────────────────────────────────

/**
 * AGGREGATES, NOT ANECDOTES.
 *
 * Note what is absent: there is no tenant_id column and no free-text column.
 * That absence is the cross-tenant pooling boundary. It is structural — there is
 * no query that returns another customer's content, because that content was
 * never written here.
 */
export const patternLedger = pgTable(
  'pattern_ledger',
  {
    surfaceType: text('surface_type').notNull(),
    clusterArchetype: text('cluster_archetype').notNull(),
    variationAxis: text('variation_axis').notNull(),
    pattern: text('pattern').notNull(),
    posteriorMean: doublePrecision('posterior_mean').notNull(),
    posteriorSd: doublePrecision('posterior_sd').notNull(),
    nExperiments: integer('n_experiments').notNull().default(0),
    nSessions: integer('n_sessions').notNull().default(0),
    heterogeneity: doublePrecision('heterogeneity').notNull().default(0),
    /** Simulated rows are labelled in the schema, not just in the UI. */
    source: text('source').notNull().default('observed'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      columns: [t.surfaceType, t.clusterArchetype, t.variationAxis, t.pattern],
    }),
  ],
);

/**
 * Present in v1 and deliberately unpopulated. Stage 2 of ledger maturation (RAG
 * retrieval) needs it, and having the table now means that isn't a migration.
 * Trigger: ~200 completed experiments. See ROADMAP § Ledger maturation.
 */
export const patternEmbeddings = pgTable('pattern_embeddings', {
  embeddingId: uuid('embedding_id').primaryKey().defaultRandom(),
  surfaceType: text('surface_type').notNull(),
  clusterArchetype: text('cluster_archetype').notNull(),
  variationAxis: text('variation_axis').notNull(),
  pattern: text('pattern').notNull(),
  /** pgvector column added by the extension step; typed loosely until Stage 2. */
  embedding: jsonb('embedding'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
