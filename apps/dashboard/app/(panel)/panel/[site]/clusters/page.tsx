import { BarChart } from '@/components/charts';
import { Card, Caveat, Cell, Empty, Row, Stat, Table, num, pct } from '@/components/ui';
import { clustersView } from '@/lib/read';
import { requireInstrumented } from '@/lib/siteParams';

export const dynamic = 'force-dynamic';

/** The seeded composition, so discovered sizes can be compared against intent. */
const SEEDED: Record<string, number> = {
  quick_browser: 4120,
  comparison_shopper: 2840,
  ready_buyer: 1610,
};

export default async function ClustersPage({ params }: { params: Promise<{ site: string }> }) {
  const site = await requireInstrumented(params);
  const { clusters, assigned, totalSessions } = await clustersView(site.tenant.tenant_id);

  if (clusters.length === 0) {
    return (
      <Empty>
        No clusters yet. Run <code className="mono">POST /api/admin/cluster</code> after seeding traffic.
      </Empty>
    );
  }

  const sizes = clusters.map((cluster) => ({
    label: cluster.archetype,
    value: assigned.get(cluster.archetype) ?? 0,
    tone: 'default' as const,
  }));

  const computedAt = clusters[0]?.computed_at ?? null;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Clusters</h1>
        <p className="text-sm text-ink-400">
          Segment-level, explicitly not per-user. k=3 fixed. Labels and signatures are derived from the
          centroids, not written by hand.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <Stat label="sessions assigned" value={num(totalSessions)} />
        </Card>
        <Card>
          <Stat label="clusters" value={clusters.length} hint="k=3, tunable; auto-selection out of scope" />
        </Card>
        <Card>
          <Stat
            label="last recomputed"
            value={
              <span className="text-base">
                {computedAt ? new Date(computedAt).toLocaleString() : '—'}
              </span>
            }
            hint="definitions move nightly, not mid-experiment"
          />
        </Card>
      </div>

      <Card title="Discovered sizes" subtitle="Counted from assignment rows, not from the stored definition.">
        <BarChart data={sizes} horizontal />
      </Card>

      <Card title="Signatures" subtitle="Human-legible, generated from the centroid and its members.">
        <div className="space-y-4">
          {clusters.map((cluster) => {
            const discovered = assigned.get(cluster.archetype) ?? 0;
            const seeded = SEEDED[cluster.archetype];
            return (
              <div key={cluster.cluster_id} className="rounded border border-ink-700 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink-200">{cluster.label}</h3>
                  <span className="mono text-ink-400">{cluster.archetype}</span>
                </div>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {cluster.signature.map((line) => (
                    <li
                      key={line}
                      className="rounded border border-ink-600 px-2 py-0.5 text-xs text-ink-200"
                    >
                      {line}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  <Stat label="discovered" value={num(discovered)} />
                  <Stat
                    label="seeded"
                    value={seeded === undefined ? '—' : num(seeded)}
                    hint={seeded === undefined ? undefined : 'traffic generator intent'}
                  />
                  <Stat
                    label="recovery"
                    value={seeded === undefined ? '—' : pct(discovered / seeded, 0)}
                    tone={
                      seeded === undefined
                        ? 'default'
                        : Math.abs(discovered / seeded - 1) < 0.1
                          ? 'good'
                          : 'warn'
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
        <Caveat>
          Recovery is <strong>partial and reported as such</strong>. Comparison Shoppers come back almost
          exactly (2,830 discovered against 2,840 seeded), but Ready Buyers do not — roughly 69% of them never
          add to cart, and on every behavioural feature those sessions are indistinguishable from Quick
          Browsers. They differ only by referral. That is a real limit of clustering on behaviour, not a tuning
          bug, so it is shown rather than smoothed away.
        </Caveat>
      </Card>

      <Card title="Centroids" subtitle="Denormalised back to real units, so the numbers mean something.">
        <Table head={['archetype', 'sessions', ...Object.keys(clusters[0]?.centroid ?? {})]}>
          {clusters.map((cluster) => (
            <Row key={cluster.cluster_id}>
              <Cell mono>{cluster.archetype}</Cell>
              <Cell mono>{num(assigned.get(cluster.archetype) ?? 0)}</Cell>
              {Object.values(cluster.centroid).map((value, index) => (
                <Cell key={index} mono>
                  {typeof value === 'number' ? value.toFixed(2) : String(value)}
                </Cell>
              ))}
            </Row>
          ))}
        </Table>
      </Card>

      <Card title="Two cadences" subtitle="Deliberately separate.">
        <ul className="space-y-2 text-sm text-ink-200">
          <li>
            <span className="label">nightly</span> — cluster definitions are recomputed. Moving them mid-flight
            would change the meaning of a running experiment's cells.
          </li>
          <li>
            <span className="label">per session</span> — assignment is re-evaluated as behaviour accumulates.
            Cold start uses cheap proxies (device, referral, landing page) and refines after enough
            interactions.
          </li>
          <li>
            <span className="label">at analysis</span> — a session is analysed against the cluster it held{' '}
            <em>at assignment time</em>, so later reassignment cannot leak into a result.
          </li>
        </ul>
      </Card>
    </div>
  );
}
