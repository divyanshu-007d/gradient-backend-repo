import Link from 'next/link';
import { Card, Caveat, Cell, Empty, Pill, Row, Stat, Table, pct } from '@/components/ui';
import { diagnosesView } from '@/lib/read';
import { requireInstrumented } from '@/lib/siteParams';

export const dynamic = 'force-dynamic';

export default async function DiagnosesPage({ params }: { params: Promise<{ site: string }> }) {
  const site = await requireInstrumented(params);
  const rows = await diagnosesView(site.tenant.tenant_id);

  if (rows.length === 0) {
    return (
      <Empty>
        No diagnoses yet. Run <code className="mono">POST /api/admin/diagnose</code> after clustering.
      </Empty>
    );
  }

  const pooled = rows.filter((r) => r.diagnosis.archetype === null);
  const segmented = rows.filter((r) => r.diagnosis.archetype !== null);
  const topSegmented = segmented[0] ?? null;
  const topPooled = pooled[0] ?? null;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Diagnoses</h1>
        <p className="text-sm text-ink-400">
          Every funnel drop above the reporting threshold, per segment and pooled. Ranked by detectability ×
          impact, not impact alone.
        </p>
      </header>

      {topSegmented && topPooled && (
        <Card
          title="Segmented against pooled"
          subtitle="The same data, analysed two ways. This is the argument for segmentation, not an illustration of it."
        >
          <Table head={['view', 'suspected node', 'mechanism', 'capability', 'priority']}>
            <Row>
              <Cell>
                <Pill tone="good">{topSegmented.diagnosis.archetype}</Pill>
              </Cell>
              <Cell mono>{topSegmented.diagnosis.suspected_node ?? '—'}</Cell>
              <Cell mono>{topSegmented.diagnosis.mechanism}</Cell>
              <Cell mono>{topSegmented.diagnosis.capability}</Cell>
              <Cell mono className="text-tier-free">
                {topSegmented.diagnosis.priority.toFixed(3)}
              </Cell>
            </Row>
            <Row>
              <Cell>
                <Pill>pooled</Pill>
              </Cell>
              <Cell mono>{topPooled.diagnosis.suspected_node ?? '—'}</Cell>
              <Cell mono>{topPooled.diagnosis.mechanism}</Cell>
              <Cell mono>{topPooled.diagnosis.capability}</Cell>
              <Cell mono className="text-ink-400">
                {topPooled.diagnosis.priority.toFixed(3)}
              </Cell>
            </Row>
          </Table>
          <Caveat>
            The pooled view concludes this is a copy problem. The segmented view finds a layout problem at
            roughly {(topSegmented.diagnosis.priority / Math.max(topPooled.diagnosis.priority, 1e-6)).toFixed(0)}×
            the priority. Averaging the segments away does not just lose precision here — it points at the wrong
            fix entirely.
          </Caveat>
        </Card>
      )}

      <div className="space-y-4">
        {rows.map(({ diagnosis, candidates }) => {
          const valid = candidates.filter((c) => c.status === 'valid').length;
          return (
            <Card
              key={diagnosis.diagnosis_id}
              title={`${diagnosis.archetype ?? 'pooled'} · ${diagnosis.surface_id}`}
              subtitle={diagnosis.funnel_step}
              right={
                <div className="flex items-center gap-2">
                  <Pill tone={diagnosis.capability === 'composition' ? 'info' : 'neutral'}>
                    {diagnosis.capability}
                  </Pill>
                  <Pill>{diagnosis.mechanism}</Pill>
                </div>
              }
            >
              <p className="text-sm leading-relaxed text-ink-200">{diagnosis.evidence}</p>

              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Stat label="magnitude" value={pct(diagnosis.magnitude)} hint="sessions lost at this step" />
                <Stat label="detectability" value={diagnosis.detectability.toFixed(2)} />
                <Stat label="priority" value={diagnosis.priority.toFixed(3)} />
                <Stat
                  label="opportunity"
                  value={pct(diagnosis.opportunity.point)}
                  hint={`[${pct(diagnosis.opportunity.low)} – ${pct(diagnosis.opportunity.high)}] ${diagnosis.opportunity.basis}`}
                />
                <Stat
                  label="candidates"
                  value={candidates.length === 0 ? '—' : `${valid} / ${candidates.length}`}
                  hint={candidates.length === 0 ? 'not generated yet' : 'valid / generated'}
                  tone={valid > 0 ? 'good' : 'default'}
                />
              </div>

              {diagnosis.opportunity.assumptions.length > 0 && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs text-ink-400">
                    assumptions behind the estimate ({diagnosis.opportunity.assumptions.length})
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {diagnosis.opportunity.assumptions.map((assumption) => (
                      <li key={assumption} className="text-xs leading-relaxed text-ink-400">
                        · {assumption}
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {candidates.length > 0 && (
                <Link
                  href={`/panel/${site.slug}/candidates?diagnosis=${diagnosis.diagnosis_id}`}
                  className="mt-3 inline-block text-xs text-sky-400 underline"
                >
                  see candidates and rejections
                </Link>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
