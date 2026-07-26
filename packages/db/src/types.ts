import type {
  Candidate,
  ClusterAssignment,
  ClusterDefinition,
  ComponentTree,
  CompositionConstraint,
  CompositionManifest,
  DeclaredSurface,
  Diagnosis,
  Experiment,
  GateTransition,
  GrowthContract,
  IngestEvent,
  LedgerCell,
  Prediction,
  RegistryEntry,
  SessionContext,
} from '@gradient/schema';

/**
 * The persistence seam.
 *
 * Two implementations behind one interface: file-backed for local work without
 * a database, Postgres via Drizzle when DATABASE_URL is set. Route handlers and
 * the pipeline talk to this and nothing else, so switching is configuration
 * rather than a rewrite.
 */

export interface Tenant {
  tenant_id: string;
  name: string;
  publishable_key: string;
  origin_allowlist: string[];
  rate_limit_per_min: number;
}

export interface ArmRow {
  arm_id: string;
  experiment_id: string;
  candidate_id: string | null;
  label: string;
  is_control: boolean;
  allocation: number;
}

export interface CellStatRow {
  experiment_id: string;
  arm_id: string;
  archetype: string | null;
  sessions: number;
  conversions: number;
  guardrail_sessions: number;
  guardrail_conversions: number;
  updated_at: string;
}

export interface RegionRow {
  surface_id: string;
  region_id: string;
  declared_index: number;
  content_owned: boolean;
}

export interface Store {
  readonly kind: 'memory' | 'postgres';

  // ── tenancy ────────────────────────────────────────────────────────────────
  tenantByKey(publishableKey: string): Promise<Tenant | null>;
  upsertTenant(tenant: Tenant): Promise<void>;

  // ── capture ────────────────────────────────────────────────────────────────
  upsertSession(tenantId: string, session: SessionContext): Promise<void>;
  insertEvents(tenantId: string, events: IngestEvent[]): Promise<number>;
  eventsForTenant(tenantId: string): Promise<IngestEvent[]>;
  sessionsForTenant(tenantId: string): Promise<SessionContext[]>;

  // ── observation ────────────────────────────────────────────────────────────
  saveTree(tenantId: string, tree: ComponentTree): Promise<void>;
  latestTree(tenantId: string, surfaceId: string, viewport: string): Promise<ComponentTree | null>;
  registerSurface(tenantId: string, declared: DeclaredSurface, surfaceType: string): Promise<void>;
  regionsFor(tenantId: string, surfaceId: string): Promise<RegionRow[]>;

  // ── registry ───────────────────────────────────────────────────────────────
  registryFor(tenantId: string): Promise<RegistryEntry[]>;
  upsertRegistryEntries(tenantId: string, entries: RegistryEntry[]): Promise<void>;
  constraintsFor(tenantId: string, surfaceId: string): Promise<CompositionConstraint[]>;
  addConstraints(tenantId: string, surfaceId: string, list: CompositionConstraint[]): Promise<void>;

  // ── contract ───────────────────────────────────────────────────────────────
  saveContract(contract: GrowthContract): Promise<void>;
  activeContract(tenantId: string): Promise<GrowthContract | null>;

  // ── segmentation ───────────────────────────────────────────────────────────
  saveClusters(tenantId: string, definitions: ClusterDefinition[]): Promise<void>;
  clustersFor(tenantId: string): Promise<ClusterDefinition[]>;
  assignCluster(tenantId: string, assignment: ClusterAssignment): Promise<void>;
  /** The assignment in force at a point in time, for honest experiment analysis. */
  assignmentAt(tenantId: string, sessionId: string, at: string): Promise<ClusterAssignment | null>;
  latestAssignment(tenantId: string, sessionId: string): Promise<ClusterAssignment | null>;

  // ── decisioning ────────────────────────────────────────────────────────────
  saveDiagnoses(tenantId: string, list: Diagnosis[]): Promise<void>;
  diagnosesFor(tenantId: string): Promise<Diagnosis[]>;
  saveCandidates(tenantId: string, list: Candidate[]): Promise<void>;
  candidatesFor(tenantId: string, diagnosisId?: string): Promise<Candidate[]>;
  candidateById(tenantId: string, candidateId: string): Promise<Candidate | null>;
  savePredictions(tenantId: string, list: Prediction[]): Promise<void>;
  predictionsFor(tenantId: string): Promise<Prediction[]>;

  // ── experiments ────────────────────────────────────────────────────────────
  saveExperiment(tenantId: string, experiment: Experiment, arms: ArmRow[]): Promise<void>;
  experimentsFor(tenantId: string): Promise<Array<{ experiment: Experiment; arms: ArmRow[] }>>;
  liveExperimentForSurface(
    tenantId: string,
    surfaceId: string,
  ): Promise<{ experiment: Experiment; arms: ArmRow[] } | null>;
  upsertCellStats(rows: CellStatRow[]): Promise<void>;
  cellStatsFor(experimentId: string): Promise<CellStatRow[]>;
  updateAllocations(experimentId: string, allocations: Record<string, number>): Promise<void>;

  // ── manifests / trees for serving ──────────────────────────────────────────
  saveManifest(tenantId: string, manifest: CompositionManifest): Promise<void>;
  manifestForArm(
    tenantId: string,
    surfaceId: string,
    viewport: string,
    armId: string,
  ): Promise<CompositionManifest | null>;

  // ── gate ───────────────────────────────────────────────────────────────────
  appendTransition(tenantId: string, transition: GateTransition): Promise<void>;
  transitionsFor(tenantId: string, candidateId: string): Promise<GateTransition[]>;
  allTransitions(tenantId: string): Promise<GateTransition[]>;

  // ── ledger (no tenant scope — aggregates only, by construction) ─────────────
  ledgerCells(): Promise<LedgerCell[]>;
  upsertLedgerCells(cells: LedgerCell[]): Promise<void>;

  reset?(): Promise<void>;
}
