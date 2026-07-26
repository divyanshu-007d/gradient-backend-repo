import { AllocationChart, type AllocationPoint } from '@/components/charts';
import { Card, Caveat, Cell, Empty, Pill, Row, StateBadge, Stat, Table, num, pct } from '@/components/ui';
import { experimentsView, gateLog } from '@/lib/read';
import { requireInstrumented } from '@/lib/siteParams';

export const dynamic = 'force-dynamic';

const STATES = ['PROPOSED', 'APPROVED', 'LIVE', 'PROMOTED'] as const;

/** The state machine, drawn. `REVERTED` hangs off LIVE because that is the only place it can be reached from. */
function GateMachine({ current }: { current: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {STATES.map((state, index) => (
        <div key={state} className="flex items-center gap-2">
          {index > 0 && <span className="text-ink-600">→</span>}
          <span
            className={`rounded border px-2 py-1 mono ${
              state === current
                ? 'border-tier-free/60 bg-tier-free/10 text-tier-free'
                : 'border-ink-600 text-ink-400'
            }`}
          >
            {state}
          </span>
        </div>
      ))}
      <span className="text-ink-600">|</span>
      <span
        className={`rounded border px-2 py-1 mono ${
          current === 'REVERTED'
            ? 'border-tier-frozen/60 bg-tier-frozen/10 text-tier-frozen'
            : 'border-ink-600 text-ink-400'
        }`}
      >
        REVERTED
      </span>
    </div>
  );
}

export default async function ExperimentsPage({ params }: { params: Promise<{ site: string }> }) {
  const site = await requireInstrumented(params);
  const [{ rows, contract }, transitions] = await Promise.all([experimentsView(site.tenant.tenant_id), gateLog()]);

  if (rows.length === 0) {
    return (
      <Empty>
        No experiments yet. Run <code className="mono">POST /api/admin/experiment</code> with{' '}
        <code className="mono">{'{"action":"launch"}'}</code>.
      </Empty>
    );
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Experiments</h1>
        <p className="text-sm text-ink-400">
          Bounded by construction: a fixed horizon from the contract, a minimum sample per cell before any
          decision is offered, and at least one counter-metric with automatic rollback.
        </p>
      </header>

      {rows.map((row) => {
        const control = row.arms.find((a) => a.is_control) ?? null;
        const treatments = row.arms.filter((a) => !a.is_control);
        const live = row.experiment.stopped_at === null;

        // The curve is keyed by arm LABEL so the legend reads, not by uuid.
        const labelFor = new Map(row.arms.map((a) => [a.arm_id, a.label]));
        const points: AllocationPoint[] = row.history.map((snapshot) => {
          const point: AllocationPoint = { tick: snapshot.tick };
          for (const [armId, share] of Object.entries(snapshot.allocations)) {
            point[labelFor.get(armId) ?? armId] = share;
          }
          return point;
        });

        return (
          <Card
            key={row.experiment.experiment_id}
            title={`${row.experiment.surface_id} · ${row.experiment.goal_metric}`}
            subtitle={`${row.experiment.mode} · ${row.experiment.analysis_unit} analysis · horizon ${row.experiment.horizon_days} days`}
            right={live ? <Pill tone="good">live</Pill> : <Pill>stopped</Pill>}
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label="required n / cell"
                value={num(row.requiredN)}
                hint={`absolute floor ${row.floor}`}
              />
              <Stat
                label="decidable"
                value={row.decidable ? 'yes' : 'not yet'}
                tone={row.decidable ? 'good' : 'warn'}
                hint={row.decidable ? undefined : 'resolution is refused'}
              />
              <Stat
                label="holdback"
                value={pct(row.experiment.holdback_pct, 0)}
                hint="permanent, never receives changes"
              />
              <Stat
                label="ends"
                value={<span className="text-base">{new Date(row.experiment.ends_at).toLocaleDateString()}</span>}
                hint="never indefinite"
              />
            </div>

            <div className="mt-5">
              <div className="label mb-2">arms</div>
              <Table head={['arm', 'gate', 'allocation', 'sessions', 'goal rate', 'guardrail', 'decidability']}>
                {row.arms.map((arm) => (
                  <Row key={arm.arm_id}>
                    <Cell>
                      <div className="flex items-center gap-2">
                        {arm.is_control && <Pill>control</Pill>}
                        <code className="mono">{arm.label}</code>
                      </div>
                    </Cell>
                    <Cell>{arm.gateState ? <StateBadge state={arm.gateState} /> : <Pill>n/a</Pill>}</Cell>
                    <Cell mono>{pct(arm.allocation, 0)}</Cell>
                    <Cell mono>{num(arm.sessions)}</Cell>
                    <Cell mono className={arm.rate > 0 ? 'text-ink-200' : 'text-ink-600'}>
                      {pct(arm.rate)}
                    </Cell>
                    <Cell mono className="text-ink-400">
                      {arm.guardrailSessions === 0 ? '—' : `${pct(arm.guardrailRate)} (n=${arm.guardrailSessions})`}
                    </Cell>
                    <Cell>
                      <Pill tone={arm.status === 'not_yet_decidable' ? 'warn' : 'good'}>{arm.status}</Pill>
                    </Cell>
                  </Row>
                ))}
              </Table>
            </div>

            {points.length > 0 ? (
              <div className="mt-5">
                <div className="label mb-2">allocation curve</div>
                <AllocationChart data={points} arms={row.arms.map((a) => a.label)} />
                <p className="mt-2 text-xs leading-relaxed text-ink-400">
                  Thompson sampling over prior-seeded Beta posteriors. Treatment arms are floored at 5%, and{' '}
                  <strong className="text-ink-200">control is floored at 15%</strong> — it is the measurement
                  baseline, not just another arm to optimise away.
                </p>
              </div>
            ) : (
              <p className="mt-5 text-xs text-ink-400">
                No allocation history yet. Run a <code className="mono">tick</code> once traffic exists.
              </p>
            )}

            {control && treatments.length > 1 && (
              <Caveat>
                Where two treatments sit within noise of each other, the bandit keeps splitting between them
                rather than picking. A converged allocation across indistinguishable arms would be
                overconfidence, not a decision.
              </Caveat>
            )}

            {!row.decidable && (
              <Caveat>
                Cells are under-powered against {num(row.requiredN)} sessions each, so{' '}
                <code className="mono">resolve</code> will refuse rather than return a winner with a p-value
                attached. It can be forced, and the forced answer keeps the caveat attached to it.
              </Caveat>
            )}
          </Card>
        );
      })}

      <Card
        title="Gate state machine"
        subtitle="Unskippable by omission: a candidate with no transitions is PROPOSED by definition, and the resolvers refuse to serve it."
      >
        <GateMachine current={transitions[0]?.to_state ?? null} />
        {contract && (
          <p className="mt-3 text-xs leading-relaxed text-ink-400">
            Contract autonomy level is <code className="mono">{contract.autonomy_level}</code>. Autonomy is
            checked at <strong className="text-ink-200">launch</strong>, not at generation — launch is the moment
            a user can see the change — and it re-checks the registry tier, so an{' '}
            <code className="mono">AUTO_LIVE</code> grant can never carry a change onto a PROTECTED or FROZEN
            entry.
          </p>
        )}
      </Card>

      <Card title="Transition log" subtitle="Actor and reason on every row. Not a boolean that changed at some point.">
        {transitions.length === 0 ? (
          <Empty>No transitions recorded. Every candidate is still PROPOSED.</Empty>
        ) : (
          <Table head={['from', 'to', 'action', 'actor', 'reason', 'at']}>
            {transitions.slice(0, 40).map((t) => (
              <Row key={t.transition_id}>
                <Cell mono className="text-ink-400">
                  {t.from_state}
                </Cell>
                <Cell>
                  <StateBadge state={t.to_state} />
                </Cell>
                <Cell mono>{t.action}</Cell>
                <Cell mono className={t.actor.startsWith('system:') ? 'text-tier-protected' : 'text-ink-200'}>
                  {t.actor}
                </Cell>
                <Cell className="max-w-md text-xs text-ink-400">{t.reason ?? '—'}</Cell>
                <Cell mono className="text-ink-600">
                  {new Date(t.created_at).toLocaleTimeString()}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        <p className="mt-3 text-xs leading-relaxed text-ink-400">
          Rows attributed to <code className="mono">system:guardrail_watcher</code> are automatic rollbacks. A
          rollback requires the counter-metric to be both past its threshold{' '}
          <em>and</em> statistically significant — a threshold alone fires on noise, which reverts winners while
          looking like caution.
        </p>
      </Card>
    </div>
  );
}
