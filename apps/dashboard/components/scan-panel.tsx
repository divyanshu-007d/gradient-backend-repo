'use client';

import type { ScanReport, SuspectedLeak } from '@gradient/schema';
import Link from 'next/link';
import { useState } from 'react';

/**
 * The public scan panel.
 *
 * A client component because it owns a form, a long-running request, and the
 * progress that request needs to explain. A crawl takes tens of seconds — three
 * page loads at three viewports plus an inference call — so leaving the user with a
 * spinner and no explanation is the difference between "this is working" and "this
 * is broken".
 */

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;

const BASIS_LABEL: Record<string, string> = {
  observed_dom: 'measured in the page',
  structural_heuristic: 'measured, plus a rule',
  ledger_prior: 'from past experiments',
  model_inference: 'read from the copy',
};

const CONFIDENCE_TONE: Record<string, string> = {
  high: 'border-tier-free/50 text-tier-free',
  medium: 'border-tier-protected/50 text-tier-protected',
  low: 'border-ink-600 text-ink-400',
};

/** The steps a scan actually performs, shown while it performs them. */
const STAGES = [
  'Launching a browser',
  'Loading the page at three screen sizes',
  'Deriving a component tree from the DOM',
  'Following funnel links',
  'Working out the growth model',
];

export function ScanPanel({ initial }: { initial: ScanReport | null }) {
  const [url, setUrl] = useState(initial?.url ?? '');
  const [report, setReport] = useState<ScanReport | null>(initial);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [servedFromStore, setServedFromStore] = useState<boolean | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError(null);
    setReport(null);
    setStage(0);
    setServedFromStore(null);

    // Advance the narration on a timer. It is an honest description of the stages
    // the server goes through, not a fake progress bar pretending to know how far
    // along it is — the request gives us no intermediate signal to read.
    const ticker = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 4000);

    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url, max_pages: 3 }),
      });
      const json = await res.json();

      if (!res.ok) {
        setError(
          json.error === 'rate_limited'
            ? `${json.message}. A crawl runs a real browser against a real site, so this is capped.`
            : (json.reason ?? json.message ?? json.error ?? 'the scan failed'),
        );
        return;
      }
      setReport(json as ScanReport);
      setServedFromStore(json.served_from_store === true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      clearInterval(ticker);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <form onSubmit={submit} className="card">
        <label htmlFor="scan-url" className="label">
          Any public URL
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            id="scan-url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/products/something"
            className="min-w-0 flex-1 rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-200 placeholder:text-ink-600"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-ink-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Scanning…' : 'Scan'}
          </button>
        </div>
        <p className="mt-2 text-xs text-ink-400">
          No account, no install, nothing added to the site. Try{' '}
          <button
            type="button"
            onClick={() => setUrl('http://localhost:3001/products/aurora-table-lamp')}
            className="underline hover:text-ink-200"
          >
            the demo storefront
          </button>{' '}
          if you want something with a known problem in it.
        </p>
      </form>

      {busy && (
        <div className="card" role="status" aria-live="polite">
          <p className="text-sm text-ink-200">{STAGES[stage]}…</p>
          <ol className="mt-3 space-y-1">
            {STAGES.map((label, index) => (
              <li
                key={label}
                className={`mono text-xs ${index < stage ? 'text-tier-free' : index === stage ? 'text-ink-200' : 'text-ink-600'}`}
              >
                {index < stage ? 'done' : index === stage ? '····' : '    '} {label}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-ink-400">
            This takes 20–40 seconds. It is loading the page in a real browser rather than fetching HTML, because
            the position of things on screen is the point.
          </p>
        </div>
      )}

      {error && (
        <div className="rounded border border-tier-frozen/40 bg-tier-frozen/5 px-4 py-3">
          <p className="text-sm text-tier-frozen">{error}</p>
        </div>
      )}

      {report && <Report report={report} servedFromStore={servedFromStore} />}
    </div>
  );
}

function Report({ report, servedFromStore }: { report: ScanReport; servedFromStore: boolean | null }) {
  return (
    <div className="space-y-6">
      {/* The caveat comes FIRST, above the findings. A disclaimer under a chart is
          a disclaimer nobody reads. */}
      <div className="rounded border border-tier-protected/30 bg-tier-protected/5 px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-widest text-tier-protected">Read this first</p>
        <p className="mt-2 text-sm leading-relaxed text-tier-protected">{report.authenticated_gap}</p>
      </div>

      <section className="card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-white">{report.origin}</h2>
          <span className="mono text-xs text-ink-600">
            {report.pages.length} {report.pages.length === 1 ? 'page' : 'pages'} ·{' '}
            {report.crawled ? 'real browser' : 'no browser'} · {(report.ms / 1000).toFixed(1)}s
            {servedFromStore ? ' · from a previous scan' : ''}
          </span>
        </div>
        <dl className="mt-4 space-y-3">
          <div>
            <dt className="label">Business model</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-200">{report.business_model}</dd>
          </div>
          <div>
            <dt className="label">Value proposition</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-200">{report.value_proposition}</dd>
          </div>
        </dl>
      </section>

      <section className="card">
        <h3 className="text-sm font-semibold text-ink-200">Funnel</h3>
        <p className="mt-1 text-xs text-ink-400">
          Steps marked unseen were inferred to exist but never crawled — usually because they sit behind a login.
        </p>
        <ol className="mt-4 space-y-2">
          {report.funnel.map((step, index) => (
            <li key={`${step.name}-${index}`} className="flex flex-wrap items-baseline gap-2">
              <span className="mono text-ink-600">{String(index + 1).padStart(2, '0')}</span>
              <span className={`pill ${step.observed ? 'border-tier-free/50 text-tier-free' : 'border-ink-600 text-ink-400'}`}>
                {step.observed ? 'crawled' : 'unseen'}
              </span>
              <span className="text-sm text-ink-200">{step.name}</span>
              {step.note && <span className="text-xs text-ink-400">— {step.note}</span>}
            </li>
          ))}
        </ol>
      </section>

      <section className="card">
        <h3 className="text-sm font-semibold text-ink-200">Who it looks built for</h3>
        <div className="mt-3 space-y-3">
          {report.ideal_customers.map((icp) => (
            <div key={icp.label}>
              <p className="text-sm font-medium text-ink-200">{icp.label}</p>
              <p className="mt-0.5 text-sm leading-relaxed text-ink-400">{icp.evidence}</p>
              {icp.likely_drop && (
                <p className="mt-0.5 text-xs text-ink-600">most likely to drop at: {icp.likely_drop}</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-1 text-sm font-semibold uppercase tracking-widest text-ink-400">
          Suspected leaks, ranked
        </h3>
        <p className="mb-4 text-xs text-ink-400">
          Ranked by how well-grounded the evidence is multiplied by how big the opportunity looks — not by size
          alone. A confident small finding beats a speculative large one.
        </p>
        <div className="space-y-3">
          {report.leaks.map((leak) => (
            <LeakCard key={leak.leak_id} leak={leak} />
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="text-sm font-semibold text-ink-200">What was crawled</h3>
        <div className="mt-4 space-y-6">
          {report.pages.map((page) => (
            <div key={page.url}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="pill border-ink-600 text-ink-400">{page.surface_type}</span>
                <code className="mono text-ink-200">{page.path}</code>
                <span className="mono text-xs text-ink-600">
                  {page.region_count} sections · {page.crawl_ms}ms
                </span>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {(['mobile', 'tablet', 'desktop'] as const).map((viewport) => {
                  const name = page.screenshots[viewport];
                  return (
                    <figure key={viewport}>
                      <figcaption className="label mb-1">
                        {viewport}
                        {page.document_height[viewport] ? ` · ${page.document_height[viewport]}px tall` : ''}
                      </figcaption>
                      {name ? (
                        // eslint-disable-next-line @next/next/no-img-element -- generated artifact served from .cache, not a static asset
                        <img
                          src={`/api/shot?name=${encodeURIComponent(name)}`}
                          alt={`${page.path} at ${viewport} width`}
                          className="w-full rounded border border-ink-700 bg-ink-950"
                          loading="lazy"
                        />
                      ) : (
                        <div className="rounded border border-dashed border-ink-700 px-3 py-6 text-center text-xs text-ink-600">
                          no screenshot
                        </div>
                      )}
                    </figure>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="text-sm font-semibold text-ink-200">What this cannot tell you</h3>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-ink-400">
          <li>· How many people actually drop at each step. There is no event data, so every size here is inferred.</li>
          <li>· Which segments behave differently. Segmentation needs behaviour over time, not one visit.</li>
          <li>· Whether a fix would work. That needs an experiment, which needs the SDK installed.</li>
        </ul>
        <p className="mt-4 text-sm text-ink-200">
          Installing the SDK replaces every estimate above with a measurement.{' '}
          <Link href="/panel" className="text-sky-400 underline">
            See what that looks like
          </Link>{' '}
          on the demo storefront.
        </p>
      </section>
    </div>
  );
}

function LeakCard({ leak }: { leak: SuspectedLeak }) {
  return (
    <article className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-semibold text-ink-200">{leak.title}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <span className="pill border-sky-500/50 text-sky-400">{leak.capability}</span>
          <span className={`pill ${CONFIDENCE_TONE[leak.confidence] ?? 'border-ink-600 text-ink-400'}`}>
            {leak.confidence} confidence
          </span>
        </div>
      </div>

      <p className="mt-2 text-sm leading-relaxed text-ink-200">{leak.evidence}</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <div className="label">Estimated lift</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-ink-200">{pct(leak.opportunity.point)}</div>
          <div className="mt-0.5 mono text-xs text-ink-400">
            range {pct(leak.opportunity.low)} – {pct(leak.opportunity.high)}
          </div>
        </div>
        <div>
          <div className="label">Evidence</div>
          <div className="mt-1 text-sm text-ink-200">{BASIS_LABEL[leak.basis] ?? leak.basis}</div>
        </div>
        <div>
          <div className="label">Where</div>
          <div className="mt-1 mono text-sm text-ink-200">{leak.surface_id}</div>
        </div>
      </div>

      {leak.opportunity.assumptions.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-ink-400">
            what that estimate assumes ({leak.opportunity.assumptions.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {leak.opportunity.assumptions.map((assumption) => (
              <li key={assumption} className="text-xs leading-relaxed text-ink-400">
                · {assumption}
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
