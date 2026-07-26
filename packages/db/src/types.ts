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
 RedesignProposal,
 ScanReport,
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

/** One point on the allocation curve: what every arm's share was at that moment. */
export interface AllocationSnapshotRow {
  experiment_id: string;
  tick: number;
  at: string;
  /** arm_id -> share. Sums to 1. */
  allocations: Record<string, number>;
  /** arm_id -> cumulative sessions, so the curve can be read against evidence. */
  sessions: Record<string, number>;
}

export interface RegionRow {
  surface_id: string;
  region_id: string;
  declared_index: number;
  content_owned: boolean;
}

export interface Store {
  readonly kind: 'memory' | 'sqlite' | 'postgres';

  // ── tenancy ────────────────────────────────────────────────────────────────
  tenantByKey(publishableKey: string): Promise<Tenant | null>;
  /**
   * Every tenant with an install.
   *
   * The panel needs this to answer "which sites does Gradient know about?" — a
   * question that has two different answers (instrumented, and merely scanned) and
   * therefore two different sets of things it is allowed to show.
   */
  tenants(): Promise<Tenant[]>;
  upsertTenant(tenant: Tenant): Promise<void>;

  // ── capture ────────────────────────────────────────────────────────────────
  upsertSession(tenantId: string, session: SessionContext): Promise<void>;
  insertEvents(tenantId: string, events: IngestEvent[]): Promise<number>;
  eventsForTenant(tenantId: string): Promise<IngestEvent[]>;
  sessionsForTenant(tenantId: string): Promise<SessionContext[]>;

  // ── observation ────────────────────────────────────────────────────────────
  saveTree(tenantId: string, tree: ComponentTree): Promise<void>;
  latestTree(tenantId: string, surfaceId: string, viewport: string): Promise<ComponentTree | null>;
  /**
   * `source` decides authority.
   *
   * `'declared'` comes from a Tier 1 page telling us its region set, including
   * which regions were handed over for content control — that is authoritative and
   * overwrites. `'observed'` is inferred from a Tier 0 DOM walk, which can see the
   * regions but cannot know what was handed over; it fills in a missing record and
   * must never clear `content_owned` on an existing one.
   */
  registerSurface(
    tenantId: string,
    declared: DeclaredSurface,
    surfaceType: string,
    source?: 'declared' | 'observed',
  ): Promise<void>;
  regionsFor(tenantId: string, surfaceId: string): Promise<RegionRow[]>;
  /**
   * Every surface this tenant has declared or been observed on.
   *
   * Onboarding needs it: "infer first, ask last" is only possible if the engine can
   * see what surfaces exist before asking the operator to name one.
   */
  surfacesFor(tenantId: string): Promise<Array<{ surface_id: string; surface_type: string }>>;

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
  /**
   * Append a point to the allocation curve.
   *
   * `arms.allocation` only ever holds the CURRENT split, so without a history the
   * dashboard could show where the bandit ended up but never that it moved — which
   * is the only part a viewer can actually judge.
   */
  appendAllocationSnapshot(row: AllocationSnapshotRow): Promise<void>;
  allocationHistoryFor(experimentId: string): Promise<AllocationSnapshotRow[]>;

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

  // ── cold-URL scans (Path A) ────────────────────────────────────────────────
  /**
   * Scans are NOT tenant-scoped.
   *
   * A cold scan happens before anyone is a customer — that is the entire point of
   * Path A. Requiring a tenant would mean creating an account to look at a public
   * page, which is the friction the path exists to remove.
   */
  saveScan(report: ScanReport): Promise<void>;
  scanById(scanId: string): Promise<ScanReport | null>;
  recentScans(limit: number): Promise<ScanReport[]>;
  /** Most recent scan for a URL, so a repeat visitor sees their report again. */
  latestScanForUrl(url: string): Promise<ScanReport | null>;

  // ── redesign proposals (Path A) ─────────────────────────────────────────────
  /** Also not tenant-scoped: the site a proposal describes may never be a customer. */
  saveRedesign(proposal: RedesignProposal): Promise<void>;
  redesignById(redesignId: string): Promise<RedesignProposal | null>;
  /** Proposals for a scan, newest first. */
  redesignsForScan(scanId: string): Promise<RedesignProposal[]>;
  /** The newest proposal for a scan, or for one specific leak within it. */
  latestRedesignForScan(scanId: string, leakId?: string): Promise<RedesignProposal | null>;

  // ── ledger (no tenant scope — aggregates only, by construction) ─────────────
  ledgerCells(): Promise<LedgerCell[]>;
  upsertLedgerCells(cells: LedgerCell[]): Promise<void>;

  reset?(): Promise<void>;
}
