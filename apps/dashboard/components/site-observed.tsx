import type { RedesignProposal, ScanReport } from '@gradient/schema';
import Link from 'next/link';
import { Card, Caveat, Pill, pct } from '@/components/ui';
import { SiteCrumb } from '@/components/site-shell';
import { CAPABILITIES } from '@/lib/sites';
import { RedesignPanel } from '@/components/redesign-panel';

/**
 * A site Gradient has only crawled.
 *
 * Everything on this page is inference from one anonymous visit, and the page is
 * built so that fact is unavoidable rather than disclosed in a footnote: the caveat
 * renders above the findings, every size is an interval, and the section that would
 * hold measured behaviour instead holds an explanation of why there isn't any.
 *
 * There is deliberately no clusters/experiments/gate content here — not even empty
 * versions. See lib/sites.ts.
 */
export function ObservedSite({
  site,
}: {
  site: { slug: string; name: string; origin: string; scan: ScanReport; proposals: RedesignProposal[] };
}) {
  const { scan } = site;
  const page = scan.pages[0]!;
  const capture = page.capture;

  return (
    <div className="space-y-6">
      <SiteCrumb name={site.name} right={<Pill tone="neutral">no SDK — observed only</Pill>} />

      <p className="max-w-3xl text-sm leading-relaxed text-ink-400">
        Gradient has crawled this site but has never seen a visitor on it. Everything below is
        structural inference from {scan.pages.length} {scan.pages.length === 1 ? 'page' : 'pages'} at
        three screen sizes.
      </p>

      <Caveat>{scan.authenticated_gap}</Caveat>

      {/* ── the growth model ─────────────────────────────────────────────── */}
      <Card title="Growth model" subtitle="What the page says it sells, and to whom.">
        <dl className="space-y-4">
          <div>
            <dt className="label">business model</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-200">{scan.business_model}</dd>
          </div>
          <div>
            <dt className="label">value proposition</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-200">{scan.value_proposition}</dd>
          </div>
          <div>
            <dt className="label">funnel</dt>
            <dd className="mt-2 space-y-1">
              {scan.funnel.map((step, index) => (
                <div key={`${step.name}-${index}`} className="flex flex-wrap items-baseline gap-2">
                  <span className="mono text-ink-600">{String(index + 1).padStart(2, '0')}</span>
                  <span
                    className={`pill ${step.observed ? 'border-tier-free/50 text-tier-free' : 'border-ink-600 text-ink-400'}`}
                  >
                    {step.observed ? 'crawled' : 'unseen'}
                  </span>
                  <span className="text-sm text-ink-200">{step.name}</span>
                  {step.note && <span className="text-xs text-ink-400">— {step.note}</span>}
                </div>
              ))}
            </dd>
          </div>
          <div>
            <dt className="label">who it looks built for</dt>
            <dd className="mt-2 space-y-2">
              {scan.ideal_customers.map((icp) => (
                <div key={icp.label}>
                  <p className="text-sm font-medium text-ink-200">{icp.label}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-ink-400">{icp.evidence}</p>
                </div>
              ))}
            </dd>
          </div>
        </dl>
      </Card>

      {/* ── leaks ────────────────────────────────────────────────────────── */}
      <Card
        title="Suspected leaks"
        subtitle="Ranked by how well-grounded the evidence is times how large the opportunity looks."
        right={<span className="mono text-xs text-ink-600">{scan.leaks.length}</span>}
      >
        <div className="space-y-3">
          {scan.leaks.map((leak) => (
            <div key={leak.leak_id} className="rounded border border-ink-800 px-3 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-ink-200">{leak.title}</span>
                <div className="flex items-center gap-2">
                  <span className="pill border-sky-500/50 text-sky-400">{leak.capability}</span>
                  <span className="pill border-ink-600 text-ink-400">{leak.confidence} confidence</span>
                </div>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">{leak.evidence}</p>
              <div className="mt-2 mono text-xs text-ink-400">
                estimated {pct(leak.opportunity.point)}{' '}
                <span className="text-ink-600">
                  [{pct(leak.opportunity.low)} – {pct(leak.opportunity.high)}] · {leak.basis}
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* ── the redesign ─────────────────────────────────────────────────── */}
      <RedesignPanel
        scanId={scan.scan_id}
        leaks={scan.leaks.map((leak) => ({ leak_id: leak.leak_id, title: leak.title }))}
        initial={site.proposals[0] ?? null}
      />

      {/* ── what was crawled ─────────────────────────────────────────────── */}
      <Card
        title="What was crawled"
        subtitle="The fold is what a visitor sees first; the full page is the evidence for anything said about the rest."
      >
        <div className="space-y-6">
          {scan.pages.map((crawled) => (
            <div key={crawled.url}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="pill border-ink-600 text-ink-400">{crawled.surface_type}</span>
                <code className="mono text-ink-200">{crawled.path}</code>
                <span className="mono text-xs text-ink-600">
                  {crawled.region_count} sections · {crawled.crawl_ms}ms
                </span>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {(['mobile', 'tablet', 'desktop'] as const).map((viewport) => {
                  const fold = crawled.screenshots[viewport];
                  const full = crawled.screenshots_full[viewport];
                  return (
                    <figure key={viewport}>
                      <figcaption className="label mb-1">
                        {viewport}
                        {crawled.document_height[viewport] ? ` · ${crawled.document_height[viewport]}px tall` : ''}
                      </figcaption>
                      {fold ? (
                        // eslint-disable-next-line @next/next/no-img-element -- generated artifact from .cache
                        <img
                          src={`/api/shot?name=${encodeURIComponent(fold)}`}
                          alt={`${crawled.path} above the fold at ${viewport} width`}
                          className="w-full rounded border border-ink-700 bg-ink-950"
                          loading="lazy"
                        />
                      ) : (
                        <div className="rounded border border-dashed border-ink-700 px-3 py-6 text-center text-xs text-ink-600">
                          no screenshot
                        </div>
                      )}
                      {full && (
                        <a
                          href={`/api/shot?name=${encodeURIComponent(full)}`}
                          className="mt-1 inline-block text-xs text-sky-400 underline"
                        >
                          whole page
                        </a>
                      )}
                    </figure>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/**
         * How much of the page the tree covers.
         *
         * Shown because a truncated capture and a genuinely short page look identical
         * in every other number on this screen.
         */}
        {capture && (
          <div className="mt-4 border-t border-ink-800 pt-3">
            <div className="label mb-1">capture coverage</div>
            <p className="mono text-xs text-ink-400">
              {capture.nodes.toLocaleString()} nodes · deepest element at{' '}
              {capture.deepest_node_px.toLocaleString()}px of {capture.document_px.toLocaleString()}px (
              {capture.document_px > 0
                ? `${((capture.deepest_node_px / capture.document_px) * 100).toFixed(1)}%`
                : 'n/a'}
              )
              {capture.images_loaded ? ` · images ${capture.images_loaded}` : ''}
              {capture.truncated ? ' · TREE TRUNCATED' : ''}
              {capture.scroll_settled === false ? ' · page still animating when measured' : ''}
            </p>
            {(capture.truncated || capture.scroll_settled === false) && (
              <p className="mt-1 text-xs leading-relaxed text-tier-protected">
                {capture.truncated
                  ? 'A node or depth cap was hit, so part of the structure was not captured. Coverage above says how far down the page the tree still reached.'
                  : 'The page was still animating when it was measured, so element positions may be offset.'}
              </p>
            )}
          </div>
        )}
      </Card>

      {/* ── what an install would add ────────────────────────────────────── */}
      <Card title="What the SDK would add" subtitle="Everything this page cannot tell you.">
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <div className="label mb-2">not knowable from a crawl</div>
            <ul className="space-y-1.5">
              {CAPABILITIES.observed.cannot.map((item) => (
                <li key={item} className="text-sm leading-relaxed text-ink-400">
                  <span className="text-tier-frozen">×</span> {item}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="label mb-2 text-tier-free">with one script tag</div>
            <ul className="space-y-1.5">
              {CAPABILITIES.instrumented.can.map((item) => (
                <li key={item} className="text-sm leading-relaxed text-ink-200">
                  · {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="mt-4 text-sm text-ink-400">
          The demo storefront has the SDK installed —{' '}
          <Link href="/panel/lumen" className="text-sky-400 underline">
            see what the same engine shows with real sessions
          </Link>
          .
        </p>
      </Card>
    </div>
  );
}
