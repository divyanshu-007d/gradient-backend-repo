import Link from 'next/link';
import { Card, Caveat, Cell, Empty, Pill, Row, StateBadge, Stat, Table, TierBadge, pct } from '@/components/ui';
import { candidatesView } from '@/lib/read';
import { requireInstrumented } from '@/lib/siteParams';

export const dynamic = 'force-dynamic';

/** The six stages, in the order they run. Order is the point: fail fast. */
const CHAIN = [
  'schema',
  'completeness',
  'registry_tier',
  'constraints',
  'design_lint',
  'layout_lint',
] as const;

export default async function CandidatesPage({
  params: routeParams,
  searchParams,
}: {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ diagnosis?: string }>;
}) {
  const site = await requireInstrumented(routeParams);
  const params = await searchParams;
  const { diagnosis, rows, diagnoses, registry } = await candidatesView(params.diagnosis, site.tenant.tenant_id);

  if (!diagnosis) {
    return (
      <Empty>
        No diagnosis to generate against. Run <code className="mono">POST /api/admin/diagnose</code> first.
      </Empty>
    );
  }

  const valid = rows.filter((r) => r.candidate.status === 'valid');
  const rejected = rows.filter((r) => r.candidate.status === 'rejected');

  // Which stage killed each rejected candidate. A stage that never fires is not a
  // stage anyone should trust.
  const byStage = new Map<string, number>();
  for (const row of rejected) {
    const stage = row.candidate.rejections[0]?.stage;
    if (stage) byStage.set(stage, (byStage.get(stage) ?? 0) + 1);
  }

  const frozenTouched = rejected.some((r) => r.candidate.rejections.some((x) => x.code === 'frozen_touched'));

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Candidates</h1>
        <p className="text-sm text-ink-400">
          {diagnosis.archetype ?? 'pooled'} · {diagnosis.surface_id} · {diagnosis.capability}
        </p>
      </header>

      {diagnoses.length > 1 && (
        <nav className="flex flex-wrap gap-1.5" aria-label="Diagnoses">
          {diagnoses.map((d) => (
            <Link
              key={d.diagnosis_id}
              href={`/panel/${site.slug}/candidates?diagnosis=${d.diagnosis_id}`}
              className={`rounded border px-2 py-0.5 text-xs transition-colors ${
                d.diagnosis_id === diagnosis.diagnosis_id
                  ? 'border-sky-500/60 text-sky-400'
                  : 'border-ink-600 text-ink-400 hover:text-ink-200'
              }`}
            >
              {d.archetype ?? 'pooled'} · {d.surface_id.replace('lumen.', '')} · {d.capability}
            </Link>
          ))}
        </nav>
      )}

      {rows.length === 0 ? (
        <Empty>
          Nothing generated for this diagnosis yet. Run{' '}
          <code className="mono">POST /api/admin/generate</code> with this{' '}
          <code className="mono">diagnosis_id</code>.
        </Empty>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Card>
              <Stat label="generated" value={rows.length} />
            </Card>
            <Card>
              <Stat label="valid" value={valid.length} tone={valid.length > 0 ? 'good' : 'bad'} />
            </Card>
            <Card>
              <Stat label="rejected" value={rejected.length} tone={rejected.length > 0 ? 'warn' : 'default'} />
            </Card>
            <Card>
              <Stat
                label="scored"
                value={rows.filter((r) => r.prediction).length}
                hint="predictions recorded"
              />
            </Card>
          </div>

          <Card
            title="Validation chain"
            subtitle="Fail-fast and in this order. A later stage never runs on output an earlier one refused."
          >
            <ol className="flex flex-wrap items-center gap-2">
              {CHAIN.map((stage, index) => {
                const kills = byStage.get(stage) ?? 0;
                return (
                  <li key={stage} className="flex items-center gap-2">
                    {index > 0 && <span className="text-ink-600">→</span>}
                    <span
                      className={`rounded border px-2 py-1 mono ${
                        kills > 0 ? 'border-tier-frozen/50 text-tier-frozen' : 'border-ink-600 text-ink-400'
                      }`}
                    >
                      {stage}
                      {kills > 0 && ` · ${kills}`}
                    </span>
                  </li>
                );
              })}
            </ol>
            {valid.length === 0 && (
              <Caveat>
                Nothing survived. Every candidate died before the layout stage, so no layout measurement ran at
                all — and a lint that did not run must not read as a pass. That is the correct outcome here:
                {frozenTouched
                  ? ' every proposal touched a FROZEN entry.'
                  : ' the chain refused all of them.'}
              </Caveat>
            )}
          </Card>

          <Card title="Candidates" subtitle="Rejections are listed with the survivors. The rejections are the interesting half.">
            <div className="space-y-3">
              {rows.map(({ candidate, gateState, prediction, transitions }) => {
                const tier = registry?.find((e) => e.semantic_id === candidate.region_id)?.tier;
                return (
                  <div
                    key={candidate.candidate_id}
                    className={`rounded border p-3 ${
                      candidate.status === 'valid' ? 'border-ink-700' : 'border-tier-frozen/30 bg-tier-frozen/5'
                    }`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={candidate.kind === 'composition' ? 'info' : 'neutral'}>
                          {candidate.kind}
                        </Pill>
                        <code className="mono text-ink-200">{candidate.pattern}</code>
                        <span className="mono text-ink-600">{candidate.variation_axis}</span>
                        {tier && <TierBadge tier={tier} />}
                      </div>
                      <div className="flex items-center gap-2">
                        {candidate.status === 'valid' ? (
                          <Pill tone="good">valid</Pill>
                        ) : (
                          <Pill tone="bad">rejected</Pill>
                        )}
                        <StateBadge state={gateState} />
                      </div>
                    </div>

                    <p className="mt-2 text-sm leading-relaxed text-ink-400">{candidate.rationale}</p>

                    {prediction && (
                      <div className="mt-3 grid gap-4 sm:grid-cols-3">
                        <Stat
                          label="predicted lift"
                          value={pct(prediction.predicted_lift)}
                          hint={`[${pct(prediction.predicted_low)} – ${pct(prediction.predicted_high)}]`}
                          tone={prediction.predicted_lift > 0 ? 'good' : 'bad'}
                        />
                        <Stat
                          label="ledger prior"
                          value={prediction.prior_mean === null ? '—' : pct(prediction.prior_mean)}
                          hint={`${prediction.prior_n} experiments behind it`}
                        />
                        <Stat
                          label="observed"
                          value={prediction.observed_lift === null ? 'pending' : pct(prediction.observed_lift)}
                          hint={prediction.observed_lift === null ? 'experiment not resolved' : 'calibration point'}
                        />
                      </div>
                    )}

                    {candidate.rejections.length > 0 && (
                      <ul className="mt-3 space-y-1.5">
                        {candidate.rejections.map((rejection, index) => (
                          <li key={index} className="rounded bg-ink-950 px-2.5 py-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {/* One string, not two children: `stage/code` is a
                                  single identifier and should be selectable as one. */}
                              <span className="mono text-tier-frozen">
                                {`${rejection.stage}/${rejection.code}`}
                              </span>
                              {rejection.subject && (
                                <code className="mono text-ink-400">{rejection.subject}</code>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-ink-200">{rejection.message}</p>
                          </li>
                        ))}
                      </ul>
                    )}

                    {candidate.touched.length > 0 && (
                      <p className="mt-2 text-xs text-ink-400">
                        <span className="label">touches</span>{' '}
                        <code className="mono">{candidate.touched.join(', ')}</code>
                      </p>
                    )}

                    {transitions.length > 0 && (
                      <Table head={['from', 'to', 'action', 'actor', 'reason', 'at']}>
                        {transitions.map((t) => (
                          <Row key={t.transition_id}>
                            <Cell mono>{t.from_state}</Cell>
                            <Cell mono>{t.to_state}</Cell>
                            <Cell mono>{t.action}</Cell>
                            <Cell mono className={t.actor.startsWith('system:') ? 'text-tier-protected' : ''}>
                              {t.actor}
                            </Cell>
                            <Cell className="text-ink-400">{t.reason ?? '—'}</Cell>
                            <Cell mono className="text-ink-600">
                              {new Date(t.created_at).toLocaleTimeString()}
                            </Cell>
                          </Row>
                        ))}
                      </Table>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
