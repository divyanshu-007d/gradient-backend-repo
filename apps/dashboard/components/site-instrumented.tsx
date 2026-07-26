import type { CompositionConstraint } from '@gradient/schema';
import type { Tenant } from '@gradient/db';
import type { ScanReport } from '@gradient/schema';
import Link from 'next/link';
import { SiteCrumb, LoopNav } from '@/components/site-shell';
import { Card, Cell, Empty, Pill, Row, Stat, Table, TierBadge, num, pct } from '@/components/ui';
import { liveOnSite, overview } from '@/lib/read';

/**
 * A site with the SDK installed.
 *
 * Everything here is measured, which is the only reason the loop pages exist for it.
 * The four things this page is obliged to show, in order: what the contract says
 * Gradient is allowed to do, what the registry forbids, what the diagnosis found, and
 * whether anything is live right now.
 */
export async function InstalledSite({
  site,
}: {
  site: { slug: string; name: string; origin: string; tenant: Tenant; scan: ScanReport | null };
}) {
  const [data, serving] = await Promise.all([overview(site.tenant.tenant_id), liveOnSite(site.tenant.tenant_id)]);
  const siteUrl = site.tenant.origin_allowlist[0] ?? `http://${site.origin}`;

  const live = data.experiments.find((entry) => entry.experiment.stopped_at === null) ?? null;
  const topDiagnosis = data.diagnoses[0] ?? null;
  const valid = data.candidates.filter((candidate) => candidate.status === 'valid').length;
  const rejected = data.candidates.length - valid;
  const frozen = data.registry.filter((entry) => entry.tier === 'FROZEN');

  return (
    <div className="space-y-6">
      <SiteCrumb name={site.name} right={<Pill tone="good">SDK installed</Pill>} />
      <LoopNav slug={site.slug} current="" />

      <p className="text-sm text-ink-400">
        <code className="mono">{site.origin}</code> · store <code className="mono">{data.store}</code> ·
        measured from real sessions
        {site.scan && (
          <>
            {' '}
            · also{' '}
            <Link href={`/scan?scan_id=${site.scan.scan_id}`} className="text-sky-400 underline">
              crawled
            </Link>
          </>
        )}
      </p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <Stat label="sessions" value={num(data.sessions)} hint={`${num(data.events)} events`} />
        </Card>
        <Card>
          <Stat label="clusters" value={data.clusters.length} hint="k=3, fixed" />
        </Card>
        <Card>
          <Stat
            label="candidates"
            value={`${valid} / ${data.candidates.length}`}
            hint={`${rejected} rejected by the chain`}
            tone={valid > 0 ? 'good' : 'default'}
          />
        </Card>
        <Card>
          <Stat
            label="live experiment"
            value={live ? '1' : '0'}
            hint={live ? live.experiment.surface_id : 'none running'}
            tone={live ? 'good' : 'default'}
          />
        </Card>
      </div>

      {/* ── the contract ─────────────────────────────────────────────────── */}
      {data.contract ? (
        <Card
          title="Growth Contract"
          subtitle="Everything downstream reads this, never the chat transcript."
          right={<Pill tone={data.contract.autonomy_level === 'AUTO_LIVE' ? 'warn' : 'neutral'}>
            {data.contract.autonomy_level}
          </Pill>}
        >
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <div className="label">goal metric</div>
              <div className="mono mt-1 text-sm text-ink-200">{data.contract.goal_metric.name}</div>
              <div className="mono mt-0.5 text-xs text-ink-600">{data.contract.goal_metric.direction}</div>
            </div>
            <div>
              <div className="label">guardrails</div>
              {data.contract.guardrail_metrics.map((guardrail) => (
                <div key={guardrail.name} className="mono mt-1 text-sm text-ink-200">
                  {guardrail.name}
                  <span className="text-tier-protected"> ±{pct(guardrail.rollback_threshold, 0)}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="label">horizon</div>
              <div className="mono mt-1 text-sm text-ink-200">{data.contract.horizon_days} days</div>
            </div>
            <div>
              <div className="label">autonomy grants</div>
              {data.contract.autonomy_grants.length === 0 ? (
                <div className="mt-1 text-xs leading-relaxed text-ink-400">
                  None. Every launch needs a human.
                </div>
              ) : (
                data.contract.autonomy_grants.map((grant) => (
                  <div key={`${grant.target}-${grant.capability}`} className="mono mt-1 text-xs text-ink-200">
                    {grant.level} · {grant.capability} on {grant.target}
                  </div>
                ))
              )}
            </div>
          </div>
          <p className="mt-4 text-xs text-ink-400">
            <Link href={`/panel/${site.slug}/contract`} className="text-sky-400 underline">
              Change it in the chat
            </Link>{' '}
            — the conversation can only revise this object, never replace it wholesale.
          </p>
        </Card>
      ) : (
        <Empty>
          No active contract.{' '}
          <Link href={`/panel/${site.slug}/contract`} className="text-sky-400 underline">
            Set one
          </Link>
          .
        </Empty>
      )}

      {/* ── top diagnosis ────────────────────────────────────────────────── */}
      {topDiagnosis ? (
        <Card
          title="Top diagnosis"
          subtitle={`${topDiagnosis.archetype} · ${topDiagnosis.surface_id}`}
          right={
            <Link href={`/panel/${site.slug}/diagnoses`} className="text-xs text-sky-400 underline">
              all diagnoses
            </Link>
          }
        >
          <p className="text-sm leading-relaxed text-ink-200">{topDiagnosis.evidence}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-4">
            <div>
              <div className="label">mechanism</div>
              <div className="mono mt-1 text-sm text-ink-200">{topDiagnosis.mechanism}</div>
            </div>
            <div>
              <div className="label">capability</div>
              <div className="mono mt-1 text-sm text-ink-200">{topDiagnosis.capability}</div>
            </div>
            <div>
              <div className="label">priority</div>
              <div className="mono mt-1 text-sm text-ink-200">{topDiagnosis.priority.toFixed(3)}</div>
            </div>
            <div>
              <div className="label">opportunity</div>
              <div className="mono mt-1 text-sm text-ink-200">{pct(topDiagnosis.opportunity.point)}</div>
              <div className="mono mt-0.5 text-xs text-ink-600">
                [{pct(topDiagnosis.opportunity.low)} – {pct(topDiagnosis.opportunity.high)}]
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <Empty>
          No diagnoses yet. Run <code className="mono">POST /api/admin/diagnose</code>.
        </Empty>
      )}

      {/* ── what the SDK is actually serving ─────────────────────────────── */}
      {serving.length > 0 ? (
        serving.map((entry) => (
          <Card
            key={entry.surfaceId}
            title="Live on the site now"
            subtitle={`${entry.surfaceId} · the region order a visitor is actually being sent`}
            right={
              <a
                href={siteUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-sky-400 underline"
              >
                open the storefront ↗
              </a>
            }
          >
            <div className="space-y-4">
              {entry.arms.map((arm) => (
                <div key={arm.armId}>
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-medium text-ink-200">{arm.label}</span>
                    <span className="mono text-xs text-ink-400">{pct(arm.allocation, 0)} of traffic</span>
                    {arm.gateState && <Pill tone={arm.gateState === 'LIVE' ? 'good' : 'neutral'}>{arm.gateState}</Pill>}
                  </div>

                  {arm.servedOrder ? (
                    <ol className="mt-2 space-y-0.5">
                      {arm.servedOrder.map((regionId, index) => {
                        const declaredIndex = entry.declaredOrder.indexOf(regionId);
                        const moved = declaredIndex !== index && declaredIndex !== -1;
                        return (
                          <li key={regionId} className="mono text-xs">
                            <span className="text-ink-600">{String(index + 1).padStart(2, '0')} </span>
                            <span className={moved ? 'text-sky-400' : 'text-ink-400'}>{regionId}</span>
                            {moved && (
                              <span className="text-ink-600"> ← was {declaredIndex + 1}</span>
                            )}
                          </li>
                        );
                      })}
                      {arm.hidden.map((regionId) => (
                        <li key={regionId} className="mono text-xs text-tier-frozen">
                          hidden {regionId}
                        </li>
                      ))}
                    </ol>
                  ) : arm.layout.length === 0 ? (
                    <p className="mt-1 text-xs text-ink-400">
                      {arm.isControl
                        ? 'Serves the order the site declared. Nothing is fetched and nothing is patched.'
                        : 'No manifest stored for this arm yet.'}
                    </p>
                  ) : null}

                  {/* A manifest can change the page without reordering it. */}
                  {arm.layout.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {arm.layout.map((entry) => (
                        <li key={entry.region_id} className="mono text-xs text-sky-400">
                          {entry.region_id}
                          <span className="text-ink-400">
                            {' → '}
                            {[entry.position, entry.span].filter(Boolean).join(' · ')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {arm.servedOrder === null && arm.layout.length > 0 && (
                    <p className="mt-1 text-xs leading-relaxed text-ink-400">
                      Same order as declared — this arm changes how a region is positioned, not where it sits in
                      the document.
                    </p>
                  )}
                </div>
              ))}
            </div>

            {/**
             * Which arm a given visitor gets is not something this page can promise.
             * Saying so is better than a "preview this arm" link that would have to
             * pin an assignment — and a URL that pins an arm is an experiment
             * integrity hole the moment it escapes into the wild.
             */}
            <p className="mt-4 border-t border-ink-800 pt-3 text-xs leading-relaxed text-ink-400">
              Opening the storefront shows whichever arm your own session buckets into — assignment is
              deterministic per session, not switchable from here. {pct(entry.holdbackPct, 0)} of traffic is a
              permanent holdback that never receives any Gradient change, which is what keeps measured uplift
              measurable.
            </p>
          </Card>
        ))
      ) : (
        <Card title="Live on the site now" subtitle="Nothing is being served yet.">
          <p className="text-sm leading-relaxed text-ink-400">
            No live experiment on any surface, so every visitor sees the order the site declared. That is the
            resting state: with nothing approved and launched, Gradient changes nothing.
          </p>
        </Card>
      )}

      {/* ── install ──────────────────────────────────────────────────────── */}
      <Card title="How this site is wired" subtitle="What the two tiers actually cost in markup.">
        <div className="space-y-4">
          <div>
            <div className="label mb-1">Tier 0 — observe (one script tag, zero migration)</div>
            <pre className="mono overflow-x-auto rounded border border-ink-800 bg-ink-950 px-3 py-2 text-xs text-ink-300">
              {`<script src="http://localhost:3000/sdk/g.js" data-key="${site.tenant.publishable_key}" async></script>`}
            </pre>
          </div>
          <div>
            <div className="label mb-1">Tier 1 — adopt regions (one attribute per region, now shippable)</div>
            <pre className="mono overflow-x-auto rounded border border-ink-800 bg-ink-950 px-3 py-2 text-xs text-ink-300">
              {`<section data-gradient-region="pdp.cta.add_to_cart">…</section>`}
            </pre>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">
              The crawler reads these too, so a scan of this site names the same regions the SDK does.
            </p>
          </div>
        </div>
      </Card>

      {/* ── registry ─────────────────────────────────────────────────────── */}
      <Card
        title="Registry"
        subtitle="Tiers govern position and content. FROZEN is unreachable by any manifest."
        right={<span className="mono text-xs text-ink-600">{data.registry.length} entries</span>}
      >
        {data.registry.length === 0 ? (
          <p className="text-sm text-ink-400">Nothing registered yet.</p>
        ) : (
          <Table head={['semantic id', 'surface', 'tier', 'governs', 'source']}>
            {data.registry.slice(0, 12).map((entry) => (
              <Row key={entry.semantic_id}>
                <Cell mono>{entry.semantic_id}</Cell>
                <Cell mono>
                  {entry.surface_id}
                </Cell>
                <Cell>
                  <TierBadge tier={entry.tier} />
                </Cell>
                <Cell mono>
                  {entry.governs}
                </Cell>
                <Cell mono>
                  {entry.source}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
        {frozen.length > 0 && (
          <p className="mt-3 text-xs leading-relaxed text-ink-400">
            {frozen.length} frozen{' '}
            {frozen.length === 1 ? 'entry' : 'entries'}, including{' '}
            <code className="mono text-tier-frozen">{frozen[0]!.semantic_id}</code>. No generated change can
            touch these, and the check runs before anything is rendered.
          </p>
        )}
      </Card>
    </div>
  );
}
