import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fromWorkspaceRoot } from './paths.js';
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
  RedesignProposal,
  RegistryEntry,
  ScanReport,
  SessionContext,
} from '@gradient/schema';
import { ledgerKey } from '@gradient/schema';
import type { AllocationSnapshotRow, ArmRow, CellStatRow, RegionRow, Store, Tenant } from './types.js';

/**
 * File-backed store.
 *
 * Exists so the whole loop can be built and demoed without a database, and so a
 * dead network at a venue degrades to local state rather than nothing. Writes
 * are atomic (temp file + rename) because a half-written JSON file on the
 * morning of a demo is a bad way to find out about fsync.
 *
 * Not a scaling story. The Postgres store is the real one.
 */

interface Shape {
  tenants: Tenant[];
  sessions: Record<string, SessionContext[]>;
  events: Record<string, IngestEvent[]>;
  trees: Record<string, ComponentTree[]>;
  regions: Record<string, RegionRow[]>;
  surfaceTypes: Record<string, Record<string, string>>;
  registry: Record<string, RegistryEntry[]>;
  constraints: Record<string, Record<string, CompositionConstraint[]>>;
  contracts: Record<string, GrowthContract[]>;
  clusters: Record<string, ClusterDefinition[]>;
  assignments: Record<string, ClusterAssignment[]>;
  diagnoses: Record<string, Diagnosis[]>;
  candidates: Record<string, Candidate[]>;
  predictions: Record<string, Prediction[]>;
  experiments: Record<string, Array<{ experiment: Experiment; arms: ArmRow[] }>>;
  cellStats: Record<string, CellStatRow[]>;
  allocationHistory: Record<string, AllocationSnapshotRow[]>;
  manifests: Record<string, CompositionManifest[]>;
  transitions: Record<string, GateTransition[]>;
  /** Not tenant-scoped: a cold scan happens before anyone is a customer. */
  scans: ScanReport[];
  redesigns: RedesignProposal[];
  ledger: LedgerCell[];
}

function empty(): Shape {
  return {
    tenants: [],
    sessions: {},
    events: {},
    trees: {},
    regions: {},
    surfaceTypes: {},
    registry: {},
    constraints: {},
    contracts: {},
    clusters: {},
    assignments: {},
    diagnoses: {},
    candidates: {},
    predictions: {},
    experiments: {},
    cellStats: {},
    allocationHistory: {},
    manifests: {},
    transitions: {},
    scans: [],
    redesigns: [],
    ledger: [],
  };
}

function bucket<T>(map: Record<string, T[]>, key: string): T[] {
  const existing = map[key];
  if (existing) return existing;
  const created: T[] = [];
  map[key] = created;
  return created;
}

export class MemoryStore implements Store {
  readonly kind = 'memory' as const;
  private data: Shape;
  private writeQueued = false;

  constructor(private readonly file: string) {
    this.data = this.load();
  }

  private load(): Shape {
    try {
      if (!existsSync(this.file)) return empty();
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Shape>;
      return { ...empty(), ...parsed };
    } catch (err) {
      console.warn('[gradient/db] could not read local store, starting empty:', err);
      return empty();
    }
  }

  /**
   * Coalesced atomic write.
   *
   * The window is deliberately generous. Seeding pushes ~70k events through in a
   * few seconds and the whole dataset is re-serialised on every write, so a tight
   * debounce turns a 15MB document into hundreds of megabytes of pointless IO.
   * Durability here is worth less than throughput: the file is a convenience
   * cache, and everything in it is regenerable by re-running the seeder.
   */
  private persist(): void {
    if (this.writeQueued) return;
    this.writeQueued = true;
    setTimeout(() => {
      this.writeQueued = false;
      try {
        mkdirSync(dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
        renameSync(tmp, this.file);
      } catch (err) {
        console.warn('[gradient/db] local store write failed:', err);
      }
    }, 750);
  }

  // ── tenancy ────────────────────────────────────────────────────────────────

  async tenantByKey(publishableKey: string): Promise<Tenant | null> {
    return this.data.tenants.find((t) => t.publishable_key === publishableKey) ?? null;
  }
  async tenants(): Promise<Tenant[]> {
    return [...this.data.tenants];
  }

  async upsertTenant(tenant: Tenant): Promise<void> {
    const at = this.data.tenants.findIndex((t) => t.tenant_id === tenant.tenant_id);
    if (at >= 0) this.data.tenants[at] = tenant;
    else this.data.tenants.push(tenant);
    this.persist();
  }

  // ── capture ────────────────────────────────────────────────────────────────

  async upsertSession(tenantId: string, session: SessionContext): Promise<void> {
    const list = bucket(this.data.sessions, tenantId);
    const at = list.findIndex((s) => s.session_id === session.session_id);
    if (at >= 0) list[at] = session;
    else list.push(session);
    this.persist();
  }

  async insertEvents(tenantId: string, incoming: IngestEvent[]): Promise<number> {
    bucket(this.data.events, tenantId).push(...incoming);
    this.persist();
    return incoming.length;
  }

  async eventsForTenant(tenantId: string): Promise<IngestEvent[]> {
    return this.data.events[tenantId] ?? [];
  }

  async sessionsForTenant(tenantId: string): Promise<SessionContext[]> {
    return this.data.sessions[tenantId] ?? [];
  }

  // ── observation ────────────────────────────────────────────────────────────

  async saveTree(tenantId: string, tree: ComponentTree): Promise<void> {
    const list = bucket(this.data.trees, tenantId);
    // Keep the latest per (surface, viewport, provenance); history isn't useful
    // here and would grow without bound on a page that reloads.
    const at = list.findIndex(
      (t) =>
        t.surface_id === tree.surface_id &&
        t.viewport === tree.viewport &&
        t.provenance === tree.provenance,
    );
    if (at >= 0) list[at] = tree;
    else list.push(tree);
    this.persist();
  }

  async latestTree(tenantId: string, surfaceId: string, viewport: string): Promise<ComponentTree | null> {
    const list = this.data.trees[tenantId] ?? [];
    return (
      list.find((t) => t.surface_id === surfaceId && t.viewport === viewport && t.provenance === 'dom_derived') ??
      null
    );
  }

  async registerSurface(
    tenantId: string,
    declared: DeclaredSurface,
    surfaceType: string,
    source: 'declared' | 'observed' = 'declared',
  ): Promise<void> {
    const key = `${tenantId}:${declared.surface_id}`;
    const existing = this.data.regions[key] ?? [];
    const previouslyOwned = new Set(existing.filter((r) => r.content_owned).map((r) => r.region_id));

    this.data.regions[key] = declared.declared_order.map((regionId, index) => ({
      surface_id: declared.surface_id,
      region_id: regionId,
      declared_index: index,
      // An observed walk cannot see what was handed over for content control, so
      // it preserves whatever a Tier 1 declaration previously established.
      content_owned:
        source === 'declared' ? declared.content_owned.includes(regionId) : previouslyOwned.has(regionId),
    }));
    const types = this.data.surfaceTypes[tenantId] ?? {};
    types[declared.surface_id] = surfaceType;
    this.data.surfaceTypes[tenantId] = types;
    this.persist();
  }

  async regionsFor(tenantId: string, surfaceId: string): Promise<RegionRow[]> {
    return this.data.regions[`${tenantId}:${surfaceId}`] ?? [];
  }

  async surfacesFor(tenantId: string): Promise<Array<{ surface_id: string; surface_type: string }>> {
    return Object.entries(this.data.surfaceTypes[tenantId] ?? {}).map(([surface_id, surface_type]) => ({
      surface_id,
      surface_type,
    }));
  }

  // ── registry ───────────────────────────────────────────────────────────────

  async registryFor(tenantId: string): Promise<RegistryEntry[]> {
    return this.data.registry[tenantId] ?? [];
  }

  async upsertRegistryEntries(tenantId: string, entries: RegistryEntry[]): Promise<void> {
    const list = bucket(this.data.registry, tenantId);
    for (const entry of entries) {
      const at = list.findIndex((e) => e.semantic_id === entry.semantic_id);
      if (at >= 0) list[at] = entry;
      else list.push(entry);
    }
    this.persist();
  }

  async constraintsFor(tenantId: string, surfaceId: string): Promise<CompositionConstraint[]> {
    return this.data.constraints[tenantId]?.[surfaceId] ?? [];
  }

  async addConstraints(tenantId: string, surfaceId: string, list: CompositionConstraint[]): Promise<void> {
    const perTenant = this.data.constraints[tenantId] ?? {};
    perTenant[surfaceId] = list;
    this.data.constraints[tenantId] = perTenant;
    this.persist();
  }

  // ── contract ───────────────────────────────────────────────────────────────

  async saveContract(contract: GrowthContract): Promise<void> {
    bucket(this.data.contracts, contract.tenant_id).push(contract);
    this.persist();
  }

  async activeContract(tenantId: string): Promise<GrowthContract | null> {
    const list = this.data.contracts[tenantId] ?? [];
    return list.length > 0 ? (list[list.length - 1] ?? null) : null;
  }

  // ── segmentation ───────────────────────────────────────────────────────────

  async saveClusters(tenantId: string, definitions: ClusterDefinition[]): Promise<void> {
    this.data.clusters[tenantId] = definitions;
    this.persist();
  }

  async clustersFor(tenantId: string): Promise<ClusterDefinition[]> {
    return this.data.clusters[tenantId] ?? [];
  }

  async assignCluster(tenantId: string, assignment: ClusterAssignment): Promise<void> {
    bucket(this.data.assignments, tenantId).push(assignment);
    this.persist();
  }

  async assignmentAt(tenantId: string, sessionId: string, at: string): Promise<ClusterAssignment | null> {
    const list = (this.data.assignments[tenantId] ?? [])
      .filter((a) => a.session_id === sessionId && a.assigned_at <= at)
      .sort((a, b) => a.assigned_at.localeCompare(b.assigned_at));
    return list.length > 0 ? (list[list.length - 1] ?? null) : null;
  }

  async latestAssignment(tenantId: string, sessionId: string): Promise<ClusterAssignment | null> {
    const list = (this.data.assignments[tenantId] ?? [])
      .filter((a) => a.session_id === sessionId)
      .sort((a, b) => a.assigned_at.localeCompare(b.assigned_at));
    return list.length > 0 ? (list[list.length - 1] ?? null) : null;
  }

  // ── decisioning ────────────────────────────────────────────────────────────

  async saveDiagnoses(tenantId: string, list: Diagnosis[]): Promise<void> {
    this.data.diagnoses[tenantId] = list;
    this.persist();
  }

  async diagnosesFor(tenantId: string): Promise<Diagnosis[]> {
    return this.data.diagnoses[tenantId] ?? [];
  }

  async saveCandidates(tenantId: string, list: Candidate[]): Promise<void> {
    const existing = bucket(this.data.candidates, tenantId);
    for (const candidate of list) {
      const at = existing.findIndex((c) => c.candidate_id === candidate.candidate_id);
      if (at >= 0) existing[at] = candidate;
      else existing.push(candidate);
    }
    this.persist();
  }

  async candidatesFor(tenantId: string, diagnosisId?: string): Promise<Candidate[]> {
    const list = this.data.candidates[tenantId] ?? [];
    return diagnosisId ? list.filter((c) => c.diagnosis_id === diagnosisId) : list;
  }

  async candidateById(tenantId: string, candidateId: string): Promise<Candidate | null> {
    return (this.data.candidates[tenantId] ?? []).find((c) => c.candidate_id === candidateId) ?? null;
  }

  async savePredictions(tenantId: string, list: Prediction[]): Promise<void> {
    const existing = bucket(this.data.predictions, tenantId);
    for (const prediction of list) {
      const at = existing.findIndex((p) => p.prediction_id === prediction.prediction_id);
      if (at >= 0) existing[at] = prediction;
      else existing.push(prediction);
    }
    this.persist();
  }

  async predictionsFor(tenantId: string): Promise<Prediction[]> {
    return this.data.predictions[tenantId] ?? [];
  }

  // ── experiments ────────────────────────────────────────────────────────────

  async saveExperiment(tenantId: string, experiment: Experiment, armRows: ArmRow[]): Promise<void> {
    const list = bucket(this.data.experiments, tenantId);
    const at = list.findIndex((e) => e.experiment.experiment_id === experiment.experiment_id);
    const entry = { experiment, arms: armRows };
    if (at >= 0) list[at] = entry;
    else list.push(entry);
    this.persist();
  }

  async experimentsFor(tenantId: string): Promise<Array<{ experiment: Experiment; arms: ArmRow[] }>> {
    return this.data.experiments[tenantId] ?? [];
  }

  async liveExperimentForSurface(
    tenantId: string,
    surfaceId: string,
  ): Promise<{ experiment: Experiment; arms: ArmRow[] } | null> {
    const list = this.data.experiments[tenantId] ?? [];
    return (
      list.find((e) => e.experiment.surface_id === surfaceId && e.experiment.stopped_at === null) ?? null
    );
  }

  async upsertCellStats(rows: CellStatRow[]): Promise<void> {
    for (const row of rows) {
      const list = bucket(this.data.cellStats, row.experiment_id);
      const at = list.findIndex((r) => r.arm_id === row.arm_id && r.archetype === row.archetype);
      if (at >= 0) list[at] = row;
      else list.push(row);
    }
    this.persist();
  }

  async cellStatsFor(experimentId: string): Promise<CellStatRow[]> {
    return this.data.cellStats[experimentId] ?? [];
  }

  async updateAllocations(experimentId: string, allocations: Record<string, number>): Promise<void> {
    for (const list of Object.values(this.data.experiments)) {
      for (const entry of list) {
        if (entry.experiment.experiment_id !== experimentId) continue;
        for (const arm of entry.arms) {
          const next = allocations[arm.arm_id];
          if (typeof next === 'number') arm.allocation = next;
        }
      }
    }
    this.persist();
  }

  async appendAllocationSnapshot(row: AllocationSnapshotRow): Promise<void> {
    bucket(this.data.allocationHistory, row.experiment_id).push(row);
    this.persist();
  }

  async allocationHistoryFor(experimentId: string): Promise<AllocationSnapshotRow[]> {
    return this.data.allocationHistory[experimentId] ?? [];
  }

  // ── manifests ──────────────────────────────────────────────────────────────

  async saveManifest(tenantId: string, manifest: CompositionManifest): Promise<void> {
    const list = bucket(this.data.manifests, tenantId);
    const at = list.findIndex((m) => m.manifest_id === manifest.manifest_id);
    if (at >= 0) list[at] = manifest;
    else list.push(manifest);
    this.persist();
  }

  async manifestForArm(
    tenantId: string,
    surfaceId: string,
    viewport: string,
    armId: string,
  ): Promise<CompositionManifest | null> {
    return (
      (this.data.manifests[tenantId] ?? []).find(
        (m) => m.surface_id === surfaceId && m.viewport === viewport && m.arm_id === armId,
      ) ?? null
    );
  }

  // ── gate ───────────────────────────────────────────────────────────────────

  async appendTransition(tenantId: string, transition: GateTransition): Promise<void> {
    bucket(this.data.transitions, tenantId).push(transition);
    this.persist();
  }

  async transitionsFor(tenantId: string, candidateId: string): Promise<GateTransition[]> {
    return (this.data.transitions[tenantId] ?? []).filter((t) => t.candidate_id === candidateId);
  }

  async allTransitions(tenantId: string): Promise<GateTransition[]> {
    return this.data.transitions[tenantId] ?? [];
  }

  // ── ledger ─────────────────────────────────────────────────────────────────

  async saveScan(report: ScanReport): Promise<void> {
    const at = this.data.scans.findIndex((s) => s.scan_id === report.scan_id);
    if (at >= 0) this.data.scans[at] = report;
    else this.data.scans.push(report);
    this.persist();
  }

  async scanById(scanId: string): Promise<ScanReport | null> {
    return this.data.scans.find((s) => s.scan_id === scanId) ?? null;
  }

  async recentScans(limit: number): Promise<ScanReport[]> {
    return [...this.data.scans].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  }

  async latestScanForUrl(url: string): Promise<ScanReport | null> {
    return (
      [...this.data.scans]
        .filter((s) => s.url === url)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null
    );
  }
  // ── redesign proposals ─────────────────────────────────────────────────────
  async saveRedesign(proposal: RedesignProposal): Promise<void> {
    const at = this.data.redesigns.findIndex((r) => r.redesign_id === proposal.redesign_id);
    if (at >= 0) this.data.redesigns[at] = proposal;
    else this.data.redesigns.push(proposal);
    this.persist();
  }
  async redesignById(redesignId: string): Promise<RedesignProposal | null> {
    return this.data.redesigns.find((r) => r.redesign_id === redesignId) ?? null;
  }
  async redesignsForScan(scanId: string): Promise<RedesignProposal[]> {
    return [...this.data.redesigns]
      .filter((r) => r.scan_id === scanId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  async latestRedesignForScan(scanId: string, leakId?: string): Promise<RedesignProposal | null> {
    const all = await this.redesignsForScan(scanId);
    // A leak filter has to be exact. Falling back to "any proposal for this scan"
    // would show a proposal for a different problem under this leak's heading.
    return (leakId === undefined ? all : all.filter((r) => r.leak_id === leakId))[0] ?? null;
  }

  async ledgerCells(): Promise<LedgerCell[]> {
    return this.data.ledger;
  }

  async upsertLedgerCells(cells: LedgerCell[]): Promise<void> {
    for (const cell of cells) {
      const key = ledgerKey(cell);
      const at = this.data.ledger.findIndex((c) => ledgerKey(c) === key);
      if (at >= 0) this.data.ledger[at] = cell;
      else this.data.ledger.push(cell);
    }
    this.persist();
  }

  async reset(): Promise<void> {
    this.data = empty();
    this.persist();
  }
}

export function defaultStorePath(): string {
  return fromWorkspaceRoot('.cache/store.json', process.env.GRADIENT_STORE_PATH);
}
