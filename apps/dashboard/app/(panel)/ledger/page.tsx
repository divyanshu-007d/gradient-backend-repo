import { CalibrationChart, type CalibrationPoint } from '@/components/charts';
import {
  Card,
  Caveat,
  Cell,
  Empty,
  Pill,
  Row,
  SourceBadge,
  Stat,
  Table,
  num,
  pct,
} from '@/components/ui';
import { ledgerView } from '@/lib/read';

export const dynamic = 'force-dynamic';

export default async function LedgerPage() {
  const { cells, calibration, bySource, totals } = await ledgerView();

  const points: CalibrationPoint[] = calibration.buckets.map((bucket) => ({
    predicted: bucket.mean_predicted,
    observed: bucket.mean_observed,
    n: bucket.n,
  }));

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Pattern Ledger</h1>
        <p className="text-sm text-ink-400">
          Aggregated hierarchical posteriors keyed by surface type × cluster archetype × variation axis ×
          pattern. Aggregates, not anecdotes.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <Stat label="cells" value={num(totals.cells)} />
        </Card>
        <Card>
          <Stat label="experiments behind them" value={num(totals.experiments)} />
        </Card>
        <Card>
          <Stat
            label="real evidence"
            value={`${totals.observed + totals.mixed}`}
            hint={`${totals.observed} observed · ${totals.mixed} mixed`}
            tone={totals.observed + totals.mixed > 0 ? 'good' : 'default'}
          />
        </Card>
        <Card>
          <Stat
            label="simulated only"
            value={num(totals.simulated)}
            hint="seeded, and labelled"
            tone={totals.simulated > 0 ? 'warn' : 'default'}
          />
        </Card>
      </div>

      <Card
        title="The tenant boundary is structural"
        subtitle="Not a policy promise — there is no column to leak."
      >
        <p className="text-sm leading-relaxed text-ink-200">
          A ledger row holds a distribution and counts. It has{' '}
          <strong>no <code className="mono">tenant_id</code></strong>, no copy, no markup, no customer content
          of any kind. There is no query that returns another customer&apos;s content from here, because that
          content was never written here in the first place. That is what makes cross-tenant pooling safe by
          construction rather than by permission checks somebody has to remember to write.
        </p>
      </Card>

      <Card
        title="Calibration"
        subtitle="Predicted against observed, bucketed. The dashed diagonal is perfect calibration."
        right={
          <div className="flex items-center gap-2">
            <Pill tone={bySource.observed > 0 ? 'good' : 'neutral'}>{bySource.observed} observed</Pill>
            <Pill tone="neutral">{bySource.simulated} simulated</Pill>
          </div>
        }
      >
        {points.length === 0 ? (
          <Empty>
            No resolved predictions yet. Rank candidates, then resolve an experiment — a prediction that was
            never recorded cannot be checked.
          </Empty>
        ) : (
          <>
            <CalibrationChart data={points} />
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <Stat label="points" value={num(calibration.n)} hint="bubble size is bucket n" />
              <Stat
                label="mean absolute error"
                value={`${(calibration.meanAbsoluteError * 100).toFixed(1)}pp`}
              />
              <Stat
                label="optimism ratio"
                value={calibration.optimismRatio.toFixed(2)}
                hint=">1 optimistic, <1 conservative"
                tone={calibration.optimismRatio > 1.2 ? 'bad' : 'default'}
              />
            </div>
            {bySource.simulated > 0 && (
              <Caveat>
                {bySource.observed === 0
                  ? 'Every point here is simulated, and the rows recorded the ledger prior as their prediction — so this is the prior’s calibration curve, not the trained model’s. '
                  : `${bySource.simulated} of these ${calibration.n} points are simulated. `}
                An optimism ratio well below 1 means predictions are under-calling outcomes, which is exactly the
                gap the residual model exists to close. The model&apos;s own curve only becomes measurable once
                real experiments resolve its recorded predictions.
              </Caveat>
            )}
          </>
        )}
      </Card>

      <Card
        title="Cells"
        subtitle="Sorted by evidence. Heterogeneity says how much the effect varies within a cell — a high value is a warning against trusting the mean."
      >
        {cells.length === 0 ? (
          <Empty>
            Ledger is empty. Run <code className="mono">pnpm seed:ledger</code>.
          </Empty>
        ) : (
          <Table
            head={[
              'surface',
              'archetype',
              'axis',
              'pattern',
              'posterior',
              'sd',
              'n exp',
              'sessions',
              'heterogeneity',
              'source',
            ]}
          >
            {cells.slice(0, 60).map((cell) => (
              <Row key={`${cell.surface_type}-${cell.cluster_archetype}-${cell.variation_axis}-${cell.pattern}`}>
                <Cell mono>{cell.surface_type}</Cell>
                <Cell mono>{cell.cluster_archetype}</Cell>
                <Cell mono className="text-ink-400">
                  {cell.variation_axis}
                </Cell>
                <Cell mono>{cell.pattern}</Cell>
                <Cell mono className={cell.posterior_mean >= 0 ? 'text-tier-free' : 'text-tier-frozen'}>
                  {cell.posterior_mean >= 0 ? '+' : ''}
                  {pct(cell.posterior_mean)}
                </Cell>
                <Cell mono className="text-ink-400">
                  {pct(cell.posterior_sd)}
                </Cell>
                <Cell mono>{cell.n_experiments}</Cell>
                <Cell mono className="text-ink-400">
                  {num(cell.n_sessions)}
                </Cell>
                <Cell mono className={cell.heterogeneity > 0.4 ? 'text-tier-protected' : 'text-ink-400'}>
                  {cell.heterogeneity.toFixed(2)}
                </Cell>
                <Cell>
                  <SourceBadge source={cell.source} />
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        {cells.length > 60 && (
          <p className="mt-2 text-xs text-ink-400">Showing the 60 best-evidenced of {cells.length} cells.</p>
        )}
      </Card>

      <Card title="What the ledger is not big enough to do yet" subtitle="Volume triggers from the roadmap.">
        <Table head={['capability', 'trigger', 'status']}>
          <Row>
            <Cell>Hierarchical priors seeding bandits</Cell>
            <Cell className="text-ink-400">any evidence at all</Cell>
            <Cell>
              <Pill tone="good">active</Pill>
            </Cell>
          </Row>
          <Row>
            <Cell>RAG retrieval over past experiments</Cell>
            <Cell className="text-ink-400">~1,000 real experiments</Cell>
            <Cell>
              <Pill tone={totals.experiments >= 1000 ? 'good' : 'neutral'}>
                {totals.observed + totals.mixed} cells with real evidence
              </Pill>
            </Cell>
          </Row>
          <Row>
            <Cell>Distillation into a specialised generator</Cell>
            <Cell className="text-ink-400">~10,000 real experiments</Cell>
            <Cell>
              <Pill tone="neutral">not started</Pill>
            </Cell>
          </Row>
        </Table>
        <Caveat>
          The {num(totals.experiments)} experiments counted above are overwhelmingly seeded. Volume triggers are
          measured against <em>real</em> outcomes, which is why the middle row counts cells with observed or
          mixed evidence rather than the headline total.
        </Caveat>
      </Card>
    </div>
  );
}
