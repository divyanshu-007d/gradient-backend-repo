import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fromWorkspaceRoot } from './paths.js';
import { DatabaseSync } from 'node:sqlite';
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
import { ledgerKey } from '@gradient/schema';
import type { AllocationSnapshotRow, ArmRow, CellStatRow, RegionRow, Store, Tenant } from './types.js';

/**
 * SQLite store — the default persistence for v1.
 *
 * Uses `node:sqlite`, which ships inside Node 24. No native build, no download, no
 * credentials, no network. That matters more than it sounds: the two things that
 * have actually failed on this machine were a native browser download and a cloud
 * connection string, and a store with neither dependency cannot fail either way.
 *
 * WHY THIS RATHER THAN THE MEMORY STORE
 *
 * The file-backed store re-serialised the entire dataset on a 750ms debounce, which
 * meant durability was best-effort and a process killed at the wrong moment lost
 * work. Here every write is a committed transaction.
 *
 * WHY THIS RATHER THAN POSTGRES, IN V1
 *
 * Nothing is deployed and nothing is multi-tenant yet, so a network hop bought
 * latency realism and cost a whole class of failure — IPv6-only direct connections,
 * pooler hostnames, prepared-statement incompatibilities, and a credential in a
 * dotfile. The Drizzle Postgres schema stays in `schema.ts` as the multi-tenant
 * target; this is what v1 actually runs on. See DECISIONS D-40.
 *
 * SHAPE: IDENTIFIERS AS COLUMNS, PAYLOAD AS JSON
 *
 * Each entity gets its real identifying and queried fields as indexed columns, plus
 * a `doc` column holding the Zod-validated object. The Zod schema is already the
 * single source of truth for shape — re-declaring twelve schema modules as DDL
 * would create two definitions that drift, and the validator would still be the one
 * enforcing correctness. So columns exist where the database needs to index, filter
 * or join, and the document carries the rest.
 *
 * The one place that rule is worth stating out loud is `pattern_ledger`: it has no
 * `tenant_id` column, by construction, and `PRAGMA table_info(pattern_ledger)`
 * proves it. The cross-tenant pooling boundary is checkable rather than asserted.
 */

const SCHEMA = `
PRAGMA journal_mode = WAL;
/**
 * synchronous = NORMAL, not FULL.
 *
 * With WAL, NORMAL is crash-safe — a process killed mid-write still recovers a
 * consistent database. What it gives up is durability against sudden power loss,
 * where the last few committed transactions may be missing.
 *
 * That trade is worth measuring rather than assuming. Seeding performs ~17,000
 * separate commits (a session upsert and a cluster assignment per session, on top
 * of the batched event inserts), and at FULL each one waits on an fsync: seeding
 * took 51.6s. At NORMAL it is a few seconds. Since everything in this database is
 * regenerable by re-running the seeder, paying 45 seconds per reset to protect
 * against a power cut during a local demo is the wrong way round.
 */
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id       TEXT PRIMARY KEY,
  publishable_key TEXT NOT NULL UNIQUE,
  doc             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  tenant_id  TEXT NOT NULL,
  session_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  doc        TEXT NOT NULL,
  PRIMARY KEY (tenant_id, session_id)
);

CREATE TABLE IF NOT EXISTS events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id  TEXT NOT NULL,
  session_id TEXT NOT NULL,
  surface_id TEXT NOT NULL,
  name       TEXT NOT NULL,
  ts         TEXT NOT NULL,
  arm_id     TEXT,
  doc        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_tenant_idx  ON events (tenant_id, seq);
CREATE INDEX IF NOT EXISTS events_session_idx ON events (tenant_id, session_id);
CREATE INDEX IF NOT EXISTS events_arm_idx     ON events (arm_id);

CREATE TABLE IF NOT EXISTS trees (
  tenant_id  TEXT NOT NULL,
  surface_id TEXT NOT NULL,
  viewport   TEXT NOT NULL,
  provenance TEXT NOT NULL,
  doc        TEXT NOT NULL,
  PRIMARY KEY (tenant_id, surface_id, viewport, provenance)
);

CREATE TABLE IF NOT EXISTS regions (
  tenant_id      TEXT NOT NULL,
  surface_id     TEXT NOT NULL,
  region_id      TEXT NOT NULL,
  declared_index INTEGER NOT NULL,
  content_owned  INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, surface_id, region_id)
);

CREATE TABLE IF NOT EXISTS surface_types (
  tenant_id    TEXT NOT NULL,
  surface_id   TEXT NOT NULL,
  surface_type TEXT NOT NULL,
  PRIMARY KEY (tenant_id, surface_id)
);

CREATE TABLE IF NOT EXISTS registry (
  tenant_id   TEXT NOT NULL,
  semantic_id TEXT NOT NULL,
  tier        TEXT NOT NULL,
  doc         TEXT NOT NULL,
  PRIMARY KEY (tenant_id, semantic_id)
);

CREATE TABLE IF NOT EXISTS constraints (
  tenant_id  TEXT NOT NULL,
  surface_id TEXT NOT NULL,
  doc        TEXT NOT NULL,
  PRIMARY KEY (tenant_id, surface_id)
);

CREATE TABLE IF NOT EXISTS contracts (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  contract_id TEXT NOT NULL UNIQUE,
  doc         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS contracts_tenant_idx ON contracts (tenant_id, seq);

CREATE TABLE IF NOT EXISTS clusters (
  tenant_id  TEXT NOT NULL,
  cluster_id TEXT NOT NULL,
  archetype  TEXT NOT NULL,
  doc        TEXT NOT NULL,
  PRIMARY KEY (tenant_id, cluster_id)
);

CREATE TABLE IF NOT EXISTS assignments (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id   TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  archetype   TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  doc         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS assignments_lookup_idx ON assignments (tenant_id, session_id, assigned_at);

CREATE TABLE IF NOT EXISTS diagnoses (
  tenant_id    TEXT NOT NULL,
  diagnosis_id TEXT NOT NULL,
  ordinal      INTEGER NOT NULL,
  doc          TEXT NOT NULL,
  PRIMARY KEY (tenant_id, diagnosis_id)
);
CREATE INDEX IF NOT EXISTS diagnoses_order_idx ON diagnoses (tenant_id, ordinal);

CREATE TABLE IF NOT EXISTS candidates (
  tenant_id    TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  diagnosis_id TEXT NOT NULL,
  status       TEXT NOT NULL,
  ordinal      INTEGER NOT NULL,
  doc          TEXT NOT NULL,
  PRIMARY KEY (tenant_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS candidates_diagnosis_idx ON candidates (tenant_id, diagnosis_id, ordinal);

CREATE TABLE IF NOT EXISTS predictions (
  tenant_id     TEXT NOT NULL,
  prediction_id TEXT NOT NULL,
  candidate_id  TEXT NOT NULL,
  source        TEXT NOT NULL,
  ordinal       INTEGER NOT NULL,
  doc           TEXT NOT NULL,
  PRIMARY KEY (tenant_id, prediction_id)
);
CREATE INDEX IF NOT EXISTS predictions_tenant_idx ON predictions (tenant_id, ordinal);

CREATE TABLE IF NOT EXISTS experiments (
  tenant_id     TEXT NOT NULL,
  experiment_id TEXT NOT NULL,
  surface_id    TEXT NOT NULL,
  stopped_at    TEXT,
  ordinal       INTEGER NOT NULL,
  doc           TEXT NOT NULL,
  PRIMARY KEY (tenant_id, experiment_id)
);
CREATE INDEX IF NOT EXISTS experiments_live_idx ON experiments (tenant_id, surface_id, stopped_at);

CREATE TABLE IF NOT EXISTS arms (
  experiment_id TEXT NOT NULL,
  arm_id        TEXT NOT NULL,
  ordinal       INTEGER NOT NULL,
  allocation    REAL NOT NULL,
  doc           TEXT NOT NULL,
  PRIMARY KEY (experiment_id, arm_id)
);
CREATE INDEX IF NOT EXISTS arms_order_idx ON arms (experiment_id, ordinal);

CREATE TABLE IF NOT EXISTS cell_stats (
  experiment_id TEXT NOT NULL,
  arm_id        TEXT NOT NULL,
  -- '' rather than NULL: SQLite treats NULLs as distinct in a UNIQUE constraint, so
  -- a nullable archetype would let the pooled cell be inserted repeatedly.
  archetype_key TEXT NOT NULL,
  doc           TEXT NOT NULL,
  PRIMARY KEY (experiment_id, arm_id, archetype_key)
);

CREATE TABLE IF NOT EXISTS allocation_snapshots (
  experiment_id TEXT NOT NULL,
  tick          INTEGER NOT NULL,
  doc           TEXT NOT NULL,
  PRIMARY KEY (experiment_id, tick)
);

CREATE TABLE IF NOT EXISTS manifests (
  tenant_id   TEXT NOT NULL,
  manifest_id TEXT NOT NULL,
  surface_id  TEXT NOT NULL,
  viewport    TEXT NOT NULL,
  arm_id      TEXT,
  doc         TEXT NOT NULL,
  PRIMARY KEY (tenant_id, manifest_id)
);
CREATE INDEX IF NOT EXISTS manifests_serve_idx ON manifests (tenant_id, surface_id, viewport, arm_id);

CREATE TABLE IF NOT EXISTS gate_transitions (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id     TEXT NOT NULL,
  transition_id TEXT NOT NULL UNIQUE,
  candidate_id  TEXT NOT NULL,
  doc           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS transitions_candidate_idx ON gate_transitions (tenant_id, candidate_id, seq);

-- Cold-URL scans. No tenant_id: a scan happens before anyone is a customer,
-- which is the whole point of Path A.
CREATE TABLE IF NOT EXISTS scans (
  scan_id    TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  origin     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  doc        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scans_url_idx    ON scans (url, created_at);
CREATE INDEX IF NOT EXISTS scans_recent_idx ON scans (created_at);

-- Redesign proposals against a scan. Also no tenant_id, for the same reason: the
-- site this describes is not a customer, and may never be one.
CREATE TABLE IF NOT EXISTS redesigns (
  redesign_id TEXT PRIMARY KEY,
  scan_id     TEXT NOT NULL,
  url         TEXT NOT NULL,
  leak_id     TEXT,
  created_at  TEXT NOT NULL,
  doc         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS redesigns_scan_idx   ON redesigns (scan_id, created_at);
CREATE INDEX IF NOT EXISTS redesigns_recent_idx ON redesigns (created_at);

-- No tenant_id. Deliberately, and permanently.
--
-- The Pattern Ledger holds aggregated posteriors and counts, never customer
-- content, which is what makes cross-tenant pooling safe by construction rather
-- than by a permission check somebody has to remember to write. There is no query
-- that returns another tenant's content from this table because there is no column
-- that could hold it — and PRAGMA table_info('pattern_ledger') is the proof.
CREATE TABLE IF NOT EXISTS pattern_ledger (
  cell_key          TEXT PRIMARY KEY,
  surface_type      TEXT NOT NULL,
  cluster_archetype TEXT NOT NULL,
  variation_axis    TEXT NOT NULL,
  pattern           TEXT NOT NULL,
  posterior_mean    REAL NOT NULL,
  n_experiments     INTEGER NOT NULL,
  source            TEXT NOT NULL,
  doc               TEXT NOT NULL
);
`;

/** Tables in dependency-free order, used by reset(). */
const TABLES = [
  'tenants',
  'sessions',
  'events',
  'trees',
  'regions',
  'surface_types',
  'registry',
  'constraints',
  'contracts',
  'clusters',
  'assignments',
  'diagnoses',
  'candidates',
  'predictions',
  'experiments',
  'arms',
  'cell_stats',
  'allocation_snapshots',
  'manifests',
  'gate_transitions',
  // Not tenant-scoped, but still local demo state: a reset that left stale scans
  // and proposals behind would show the landing page and the panel site index
  // reporting sites that no longer have anything behind them. `scans` was
  // documented as being cleared here and in fact was not — the docs were right
  // about the intent and the code did not match.
  'scans',
  'redesigns',
  'pattern_ledger',
] as const;

const json = <T>(row: { doc: string }): T => JSON.parse(row.doc) as T;

export class SqliteStore implements Store {
  readonly kind = 'sqlite' as const;
  private readonly db: DatabaseSync;

  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
  }

  /** Wrap a batch so a partial write can never be observed. */
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private all<T>(sql: string, ...params: Array<string | number | null>): T[] {
    return (this.db.prepare(sql).all(...params) as Array<{ doc: string }>).map((r) => json<T>(r));
  }

  private one<T>(sql: string, ...params: Array<string | number | null>): T | null {
    const row = this.db.prepare(sql).get(...params) as { doc: string } | undefined;
    return row ? json<T>(row) : null;
  }

  private nextOrdinal(table: string, where: string, ...params: Array<string | number>): number {
    const row = this.db.prepare(`SELECT COALESCE(MAX(ordinal), -1) + 1 AS next FROM ${table} WHERE ${where}`).get(
      ...params,
    ) as { next: number };
    return row.next;
  }

  // ── tenancy ────────────────────────────────────────────────────────────────

  async tenantByKey(publishableKey: string): Promise<Tenant | null> {
    return this.one<Tenant>('SELECT doc FROM tenants WHERE publishable_key = ?', publishableKey);
  }

  async tenants(): Promise<Tenant[]> {
    return this.all<Tenant>('SELECT doc FROM tenants ORDER BY rowid');
  }

  async upsertTenant(tenant: Tenant): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO tenants (tenant_id, publishable_key, doc) VALUES (?, ?, ?)
         ON CONFLICT(tenant_id) DO UPDATE SET publishable_key = excluded.publishable_key, doc = excluded.doc`,
      )
      .run(tenant.tenant_id, tenant.publishable_key, JSON.stringify(tenant));
  }

  // ── capture ────────────────────────────────────────────────────────────────

  async upsertSession(tenantId: string, session: SessionContext): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO sessions (tenant_id, session_id, started_at, doc) VALUES (?, ?, ?, ?)
         ON CONFLICT(tenant_id, session_id) DO UPDATE SET started_at = excluded.started_at, doc = excluded.doc`,
      )
      .run(tenantId, session.session_id, session.started_at, JSON.stringify(session));
  }

  async insertEvents(tenantId: string, incoming: IngestEvent[]): Promise<number> {
    if (incoming.length === 0) return 0;
    // One prepared statement inside one transaction: seeding pushes >100k rows and
    // a commit per row would make it minutes rather than seconds.
    const stmt = this.db.prepare(
      `INSERT INTO events (tenant_id, session_id, surface_id, name, ts, arm_id, doc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    return this.tx(() => {
      for (const event of incoming) {
        stmt.run(
          tenantId,
          event.session_id,
          event.surface_id,
          event.name,
          event.ts,
          event.arm_id ?? null,
          JSON.stringify(event),
        );
      }
      return incoming.length;
    });
  }

  async eventsForTenant(tenantId: string): Promise<IngestEvent[]> {
    // Ordered by insertion, matching the append-only semantics callers rely on.
    return this.all<IngestEvent>('SELECT doc FROM events WHERE tenant_id = ? ORDER BY seq', tenantId);
  }

  async sessionsForTenant(tenantId: string): Promise<SessionContext[]> {
    return this.all<SessionContext>('SELECT doc FROM sessions WHERE tenant_id = ? ORDER BY rowid', tenantId);
  }

  // ── observation ────────────────────────────────────────────────────────────

  async saveTree(tenantId: string, tree: ComponentTree): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO trees (tenant_id, surface_id, viewport, provenance, doc) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, surface_id, viewport, provenance) DO UPDATE SET doc = excluded.doc`,
      )
      .run(tenantId, tree.surface_id, tree.viewport, tree.provenance, JSON.stringify(tree));
  }

  async latestTree(tenantId: string, surfaceId: string, viewport: string): Promise<ComponentTree | null> {
    return this.one<ComponentTree>(
      `SELECT doc FROM trees
       WHERE tenant_id = ? AND surface_id = ? AND viewport = ? AND provenance = 'dom_derived'`,
      tenantId,
      surfaceId,
      viewport,
    );
  }

  async registerSurface(
    tenantId: string,
    declared: DeclaredSurface,
    surfaceType: string,
    source: 'declared' | 'observed' = 'declared',
  ): Promise<void> {
    this.tx(() => {
      const previouslyOwned = new Set(
        (
          this.db
            .prepare('SELECT region_id FROM regions WHERE tenant_id = ? AND surface_id = ? AND content_owned = 1')
            .all(tenantId, declared.surface_id) as Array<{ region_id: string }>
        ).map((r) => r.region_id),
      );

      // Replaced wholesale: the declared order is authoritative, and a region that
      // disappeared from the declaration must not linger with a stale index.
      this.db.prepare('DELETE FROM regions WHERE tenant_id = ? AND surface_id = ?').run(tenantId, declared.surface_id);

      const stmt = this.db.prepare(
        `INSERT INTO regions (tenant_id, surface_id, region_id, declared_index, content_owned)
         VALUES (?, ?, ?, ?, ?)`,
      );
      declared.declared_order.forEach((regionId, index) => {
        // An observed walk cannot see what was handed over for content control, so
        // it preserves whatever a Tier 1 declaration previously established.
        const owned =
          source === 'declared' ? declared.content_owned.includes(regionId) : previouslyOwned.has(regionId);
        stmt.run(tenantId, declared.surface_id, regionId, index, owned ? 1 : 0);
      });

      this.db
        .prepare(
          `INSERT INTO surface_types (tenant_id, surface_id, surface_type) VALUES (?, ?, ?)
           ON CONFLICT(tenant_id, surface_id) DO UPDATE SET surface_type = excluded.surface_type`,
        )
        .run(tenantId, declared.surface_id, surfaceType);
    });
  }

  async regionsFor(tenantId: string, surfaceId: string): Promise<RegionRow[]> {
    const rows = this.db
      .prepare(
        `SELECT surface_id, region_id, declared_index, content_owned
         FROM regions WHERE tenant_id = ? AND surface_id = ? ORDER BY declared_index`,
      )
      .all(tenantId, surfaceId) as Array<{
      surface_id: string;
      region_id: string;
      declared_index: number;
      content_owned: number;
    }>;
    return rows.map((r) => ({
      surface_id: r.surface_id,
      region_id: r.region_id,
      declared_index: r.declared_index,
      content_owned: r.content_owned === 1,
    }));
  }

  async surfacesFor(tenantId: string): Promise<Array<{ surface_id: string; surface_type: string }>> {
    return this.db
      .prepare('SELECT surface_id, surface_type FROM surface_types WHERE tenant_id = ? ORDER BY surface_id')
      .all(tenantId) as Array<{ surface_id: string; surface_type: string }>;
  }

  // ── registry ───────────────────────────────────────────────────────────────

  async registryFor(tenantId: string): Promise<RegistryEntry[]> {
    return this.all<RegistryEntry>('SELECT doc FROM registry WHERE tenant_id = ? ORDER BY semantic_id', tenantId);
  }

  async upsertRegistryEntries(tenantId: string, entries: RegistryEntry[]): Promise<void> {
    const stmt = this.db.prepare(
      `INSERT INTO registry (tenant_id, semantic_id, tier, doc) VALUES (?, ?, ?, ?)
       ON CONFLICT(tenant_id, semantic_id) DO UPDATE SET tier = excluded.tier, doc = excluded.doc`,
    );
    this.tx(() => {
      for (const entry of entries) {
        stmt.run(tenantId, entry.semantic_id, entry.tier, JSON.stringify(entry));
      }
    });
  }

  async constraintsFor(tenantId: string, surfaceId: string): Promise<CompositionConstraint[]> {
    return this.one<CompositionConstraint[]>(
      'SELECT doc FROM constraints WHERE tenant_id = ? AND surface_id = ?',
      tenantId,
      surfaceId,
    ) ?? [];
  }

  async addConstraints(tenantId: string, surfaceId: string, list: CompositionConstraint[]): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO constraints (tenant_id, surface_id, doc) VALUES (?, ?, ?)
         ON CONFLICT(tenant_id, surface_id) DO UPDATE SET doc = excluded.doc`,
      )
      .run(tenantId, surfaceId, JSON.stringify(list));
  }

  // ── contract ───────────────────────────────────────────────────────────────

  async saveContract(contract: GrowthContract): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO contracts (tenant_id, contract_id, doc) VALUES (?, ?, ?)
         ON CONFLICT(contract_id) DO UPDATE SET doc = excluded.doc`,
      )
      .run(contract.tenant_id, contract.contract_id, JSON.stringify(contract));
  }

  async activeContract(tenantId: string): Promise<GrowthContract | null> {
    // Most recently written wins, matching "the latest contract is the active one".
    return this.one<GrowthContract>(
      'SELECT doc FROM contracts WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1',
      tenantId,
    );
  }

  // ── segmentation ───────────────────────────────────────────────────────────

  async saveClusters(tenantId: string, definitions: ClusterDefinition[]): Promise<void> {
    this.tx(() => {
      // Definitions are replaced as a set: a nightly recompute that produced two
      // clusters must not leave a third behind.
      this.db.prepare('DELETE FROM clusters WHERE tenant_id = ?').run(tenantId);
      const stmt = this.db.prepare(
        'INSERT INTO clusters (tenant_id, cluster_id, archetype, doc) VALUES (?, ?, ?, ?)',
      );
      for (const definition of definitions) {
        stmt.run(tenantId, definition.cluster_id, definition.archetype, JSON.stringify(definition));
      }
    });
  }

  async clustersFor(tenantId: string): Promise<ClusterDefinition[]> {
    return this.all<ClusterDefinition>('SELECT doc FROM clusters WHERE tenant_id = ? ORDER BY rowid', tenantId);
  }

  async assignCluster(tenantId: string, assignment: ClusterAssignment): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO assignments (tenant_id, session_id, archetype, assigned_at, doc) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        tenantId,
        assignment.session_id,
        assignment.archetype,
        assignment.assigned_at,
        JSON.stringify(assignment),
      );
  }

  /**
   * The assignment a session held AT a point in time.
   *
   * Analysis uses this rather than the latest one, so a session that converts and is
   * later reclassified cannot credit the wrong cluster.
   */
  async assignmentAt(tenantId: string, sessionId: string, at: string): Promise<ClusterAssignment | null> {
    return this.one<ClusterAssignment>(
      `SELECT doc FROM assignments
       WHERE tenant_id = ? AND session_id = ? AND assigned_at <= ?
       ORDER BY assigned_at DESC, seq DESC LIMIT 1`,
      tenantId,
      sessionId,
      at,
    );
  }

  async latestAssignment(tenantId: string, sessionId: string): Promise<ClusterAssignment | null> {
    return this.one<ClusterAssignment>(
      `SELECT doc FROM assignments
       WHERE tenant_id = ? AND session_id = ?
       ORDER BY assigned_at DESC, seq DESC LIMIT 1`,
      tenantId,
      sessionId,
    );
  }

  // ── decisioning ────────────────────────────────────────────────────────────

  async saveDiagnoses(tenantId: string, list: Diagnosis[]): Promise<void> {
    this.tx(() => {
      // A diagnosis run replaces the previous one wholesale; ordinal preserves the
      // priority ranking the engine produced, which callers depend on.
      this.db.prepare('DELETE FROM diagnoses WHERE tenant_id = ?').run(tenantId);
      const stmt = this.db.prepare(
        'INSERT INTO diagnoses (tenant_id, diagnosis_id, ordinal, doc) VALUES (?, ?, ?, ?)',
      );
      list.forEach((diagnosis, index) => {
        stmt.run(tenantId, diagnosis.diagnosis_id, index, JSON.stringify(diagnosis));
      });
    });
  }

  async diagnosesFor(tenantId: string): Promise<Diagnosis[]> {
    return this.all<Diagnosis>('SELECT doc FROM diagnoses WHERE tenant_id = ? ORDER BY ordinal', tenantId);
  }

  async saveCandidates(tenantId: string, list: Candidate[]): Promise<void> {
    this.tx(() => {
      let next = this.nextOrdinal('candidates', 'tenant_id = ?', tenantId);
      const stmt = this.db.prepare(
        `INSERT INTO candidates (tenant_id, candidate_id, diagnosis_id, status, ordinal, doc)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, candidate_id)
         DO UPDATE SET diagnosis_id = excluded.diagnosis_id, status = excluded.status, doc = excluded.doc`,
      );
      for (const candidate of list) {
        stmt.run(
          tenantId,
          candidate.candidate_id,
          candidate.diagnosis_id,
          candidate.status,
          next++,
          JSON.stringify(candidate),
        );
      }
    });
  }

  async candidatesFor(tenantId: string, diagnosisId?: string): Promise<Candidate[]> {
    return diagnosisId
      ? this.all<Candidate>(
          'SELECT doc FROM candidates WHERE tenant_id = ? AND diagnosis_id = ? ORDER BY ordinal',
          tenantId,
          diagnosisId,
        )
      : this.all<Candidate>('SELECT doc FROM candidates WHERE tenant_id = ? ORDER BY ordinal', tenantId);
  }

  async candidateById(tenantId: string, candidateId: string): Promise<Candidate | null> {
    return this.one<Candidate>(
      'SELECT doc FROM candidates WHERE tenant_id = ? AND candidate_id = ?',
      tenantId,
      candidateId,
    );
  }

  async savePredictions(tenantId: string, list: Prediction[]): Promise<void> {
    this.tx(() => {
      let next = this.nextOrdinal('predictions', 'tenant_id = ?', tenantId);
      const stmt = this.db.prepare(
        `INSERT INTO predictions (tenant_id, prediction_id, candidate_id, source, ordinal, doc)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, prediction_id)
         DO UPDATE SET candidate_id = excluded.candidate_id, source = excluded.source, doc = excluded.doc`,
      );
      for (const prediction of list) {
        stmt.run(
          tenantId,
          prediction.prediction_id,
          prediction.candidate_id,
          prediction.source,
          next++,
          JSON.stringify(prediction),
        );
      }
    });
  }

  async predictionsFor(tenantId: string): Promise<Prediction[]> {
    return this.all<Prediction>('SELECT doc FROM predictions WHERE tenant_id = ? ORDER BY ordinal', tenantId);
  }

  // ── experiments ────────────────────────────────────────────────────────────

  async saveExperiment(tenantId: string, experiment: Experiment, armRows: ArmRow[]): Promise<void> {
    this.tx(() => {
      const existing = this.db
        .prepare('SELECT ordinal FROM experiments WHERE tenant_id = ? AND experiment_id = ?')
        .get(tenantId, experiment.experiment_id) as { ordinal: number } | undefined;
      const ordinal = existing?.ordinal ?? this.nextOrdinal('experiments', 'tenant_id = ?', tenantId);

      this.db
        .prepare(
          `INSERT INTO experiments (tenant_id, experiment_id, surface_id, stopped_at, ordinal, doc)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id, experiment_id)
           DO UPDATE SET surface_id = excluded.surface_id, stopped_at = excluded.stopped_at, doc = excluded.doc`,
        )
        .run(
          tenantId,
          experiment.experiment_id,
          experiment.surface_id,
          experiment.stopped_at,
          ordinal,
          JSON.stringify(experiment),
        );

      const stmt = this.db.prepare(
        `INSERT INTO arms (experiment_id, arm_id, ordinal, allocation, doc) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(experiment_id, arm_id)
         DO UPDATE SET ordinal = excluded.ordinal, allocation = excluded.allocation, doc = excluded.doc`,
      );
      armRows.forEach((arm, index) => {
        stmt.run(experiment.experiment_id, arm.arm_id, index, arm.allocation, JSON.stringify(arm));
      });
    });
  }

  private armsFor(experimentId: string): ArmRow[] {
    const rows = this.db
      .prepare('SELECT doc, allocation FROM arms WHERE experiment_id = ? ORDER BY ordinal')
      .all(experimentId) as Array<{ doc: string; allocation: number }>;
    // `allocation` is the column, not the document: it is updated in place by the
    // bandit, and reading it from the stale doc would silently show the launch split.
    return rows.map((r) => ({ ...(JSON.parse(r.doc) as ArmRow), allocation: r.allocation }));
  }

  async experimentsFor(tenantId: string): Promise<Array<{ experiment: Experiment; arms: ArmRow[] }>> {
    const experiments = this.all<Experiment>(
      'SELECT doc FROM experiments WHERE tenant_id = ? ORDER BY ordinal',
      tenantId,
    );
    return experiments.map((experiment) => ({
      experiment,
      arms: this.armsFor(experiment.experiment_id),
    }));
  }

  async liveExperimentForSurface(
    tenantId: string,
    surfaceId: string,
  ): Promise<{ experiment: Experiment; arms: ArmRow[] } | null> {
    const experiment = this.one<Experiment>(
      `SELECT doc FROM experiments
       WHERE tenant_id = ? AND surface_id = ? AND stopped_at IS NULL
       ORDER BY ordinal LIMIT 1`,
      tenantId,
      surfaceId,
    );
    return experiment ? { experiment, arms: this.armsFor(experiment.experiment_id) } : null;
  }

  async upsertCellStats(rows: CellStatRow[]): Promise<void> {
    const stmt = this.db.prepare(
      `INSERT INTO cell_stats (experiment_id, arm_id, archetype_key, doc) VALUES (?, ?, ?, ?)
       ON CONFLICT(experiment_id, arm_id, archetype_key) DO UPDATE SET doc = excluded.doc`,
    );
    this.tx(() => {
      for (const row of rows) {
        stmt.run(row.experiment_id, row.arm_id, row.archetype ?? '', JSON.stringify(row));
      }
    });
  }

  async cellStatsFor(experimentId: string): Promise<CellStatRow[]> {
    return this.all<CellStatRow>('SELECT doc FROM cell_stats WHERE experiment_id = ?', experimentId);
  }

  async updateAllocations(experimentId: string, allocations: Record<string, number>): Promise<void> {
    const stmt = this.db.prepare('UPDATE arms SET allocation = ? WHERE experiment_id = ? AND arm_id = ?');
    this.tx(() => {
      for (const [armId, share] of Object.entries(allocations)) {
        stmt.run(share, experimentId, armId);
      }
    });
  }

  async appendAllocationSnapshot(row: AllocationSnapshotRow): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO allocation_snapshots (experiment_id, tick, doc) VALUES (?, ?, ?)
         ON CONFLICT(experiment_id, tick) DO UPDATE SET doc = excluded.doc`,
      )
      .run(row.experiment_id, row.tick, JSON.stringify(row));
  }

  async allocationHistoryFor(experimentId: string): Promise<AllocationSnapshotRow[]> {
    return this.all<AllocationSnapshotRow>(
      'SELECT doc FROM allocation_snapshots WHERE experiment_id = ? ORDER BY tick',
      experimentId,
    );
  }

  // ── manifests ──────────────────────────────────────────────────────────────

  async saveManifest(tenantId: string, manifest: CompositionManifest): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO manifests (tenant_id, manifest_id, surface_id, viewport, arm_id, doc)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, manifest_id) DO UPDATE SET doc = excluded.doc`,
      )
      .run(
        tenantId,
        manifest.manifest_id,
        manifest.surface_id,
        manifest.viewport,
        manifest.arm_id ?? null,
        JSON.stringify(manifest),
      );
  }

  async manifestForArm(
    tenantId: string,
    surfaceId: string,
    viewport: string,
    armId: string,
  ): Promise<CompositionManifest | null> {
    return this.one<CompositionManifest>(
      `SELECT doc FROM manifests
       WHERE tenant_id = ? AND surface_id = ? AND viewport = ? AND arm_id = ?
       ORDER BY rowid DESC LIMIT 1`,
      tenantId,
      surfaceId,
      viewport,
      armId,
    );
  }

  // ── gate ───────────────────────────────────────────────────────────────────

  async appendTransition(tenantId: string, transition: GateTransition): Promise<void> {
    // Append-only. The gate log is an audit trail, so nothing here updates.
    this.db
      .prepare(
        `INSERT INTO gate_transitions (tenant_id, transition_id, candidate_id, doc) VALUES (?, ?, ?, ?)
         ON CONFLICT(transition_id) DO NOTHING`,
      )
      .run(tenantId, transition.transition_id, transition.candidate_id, JSON.stringify(transition));
  }

  async transitionsFor(tenantId: string, candidateId: string): Promise<GateTransition[]> {
    return this.all<GateTransition>(
      'SELECT doc FROM gate_transitions WHERE tenant_id = ? AND candidate_id = ? ORDER BY seq',
      tenantId,
      candidateId,
    );
  }

  async allTransitions(tenantId: string): Promise<GateTransition[]> {
    return this.all<GateTransition>('SELECT doc FROM gate_transitions WHERE tenant_id = ? ORDER BY seq', tenantId);
  }

  // ── scans ──────────────────────────────────────────────────────────────────

  async saveScan(report: ScanReport): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO scans (scan_id, url, origin, created_at, doc) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scan_id) DO UPDATE SET doc = excluded.doc`,
      )
      .run(report.scan_id, report.url, report.origin, report.created_at, JSON.stringify(report));
  }

  async scanById(scanId: string): Promise<ScanReport | null> {
    return this.one<ScanReport>('SELECT doc FROM scans WHERE scan_id = ?', scanId);
  }

  async recentScans(limit: number): Promise<ScanReport[]> {
    return this.all<ScanReport>('SELECT doc FROM scans ORDER BY created_at DESC LIMIT ?', limit);
  }

  async latestScanForUrl(url: string): Promise<ScanReport | null> {
    return this.one<ScanReport>('SELECT doc FROM scans WHERE url = ? ORDER BY created_at DESC LIMIT 1', url);
  }

  // ── redesign proposals ─────────────────────────────────────────────────────

  async saveRedesign(proposal: RedesignProposal): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO redesigns (redesign_id, scan_id, url, leak_id, created_at, doc) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(redesign_id) DO UPDATE SET doc = excluded.doc`,
      )
      .run(
        proposal.redesign_id,
        proposal.scan_id,
        proposal.url,
        proposal.leak_id,
        proposal.created_at,
        JSON.stringify(proposal),
      );
  }

  async redesignById(redesignId: string): Promise<RedesignProposal | null> {
    return this.one<RedesignProposal>('SELECT doc FROM redesigns WHERE redesign_id = ?', redesignId);
  }

  async redesignsForScan(scanId: string): Promise<RedesignProposal[]> {
    return this.all<RedesignProposal>(
      'SELECT doc FROM redesigns WHERE scan_id = ? ORDER BY created_at DESC',
      scanId,
    );
  }

  async latestRedesignForScan(scanId: string, leakId?: string): Promise<RedesignProposal | null> {
    // The leak filter is exact when given. Widening it to "any proposal for this
    // scan" would render a proposal for one problem under another problem's heading.
    if (leakId === undefined) {
      return this.one<RedesignProposal>(
        'SELECT doc FROM redesigns WHERE scan_id = ? ORDER BY created_at DESC LIMIT 1',
        scanId,
      );
    }
    return this.one<RedesignProposal>(
      'SELECT doc FROM redesigns WHERE scan_id = ? AND leak_id = ? ORDER BY created_at DESC LIMIT 1',
      scanId,
      leakId,
    );
  }

  // ── ledger ─────────────────────────────────────────────────────────────────

  async ledgerCells(): Promise<LedgerCell[]> {
    return this.all<LedgerCell>('SELECT doc FROM pattern_ledger ORDER BY n_experiments DESC, cell_key');
  }

  async upsertLedgerCells(cells: LedgerCell[]): Promise<void> {
    const stmt = this.db.prepare(
      `INSERT INTO pattern_ledger
         (cell_key, surface_type, cluster_archetype, variation_axis, pattern, posterior_mean, n_experiments, source, doc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cell_key) DO UPDATE SET
         posterior_mean = excluded.posterior_mean,
         n_experiments  = excluded.n_experiments,
         source         = excluded.source,
         doc            = excluded.doc`,
    );
    this.tx(() => {
      for (const cell of cells) {
        stmt.run(
          ledgerKey(cell),
          cell.surface_type,
          cell.cluster_archetype,
          cell.variation_axis,
          cell.pattern,
          cell.posterior_mean,
          cell.n_experiments,
          cell.source,
          JSON.stringify(cell),
        );
      }
    });
  }

  async reset(): Promise<void> {
    this.tx(() => {
      for (const table of TABLES) this.db.exec(`DELETE FROM ${table}`);
      // Reset AUTOINCREMENT so ordering-sensitive tests start from a known state.
      this.db.exec("DELETE FROM sqlite_sequence WHERE name IN ('events','contracts','assignments','gate_transitions')");
    });
  }

  /** Row counts per table, for `pnpm db:check`. */
  counts(): Array<{ table: string; rows: number }> {
    return TABLES.map((table) => ({
      table,
      rows: (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
    }));
  }

  /** Column names of a table, so the ledger's missing tenant_id is checkable. */
  columns(table: string): string[] {
    return (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((r) => r.name);
  }

  close(): void {
    this.db.close();
  }
}

export function defaultSqlitePath(): string {
  return fromWorkspaceRoot('.cache/gradient.db', process.env.GRADIENT_SQLITE_PATH);
}
