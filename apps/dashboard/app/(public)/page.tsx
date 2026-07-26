import Link from 'next/link';
import { getStore } from '@gradient/db';
import { requiredSamplePerCell } from '@gradient/schema';
import { bootstrap } from '@/lib/bootstrap';

export const dynamic = 'force-dynamic';

/**
 * The landing page.
 *
 * It states what the product does and shows the two ways in. The numbers on it are
 * read from the live store rather than typed in — a landing page that hardcodes its
 * own metrics is the first thing to go stale, and this one is claiming the product
 * measures things.
 */
export default async function Landing() {
  await bootstrap();
  const store = getStore();
  const [ledger, scans] = await Promise.all([store.ledgerCells(), store.recentScans(3)]);

  const experiments = ledger.reduce((sum, cell) => sum + cell.n_experiments, 0);

  return (
    <div className="mx-auto max-w-5xl px-6">
      <section className="pt-16 pb-12">
        <p className="text-xs uppercase tracking-widest text-ink-400">Autonomous product growth engineer</p>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
          It finds where your product loses people, fixes it, and proves whether the fix worked.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-ink-200">
          Not a dashboard that tells an analyst what to do. Gradient segments your traffic, diagnoses the
          drop-off, writes the change, ships it behind a safety gate, runs the experiment, and folds the result
          into what it knows for next time.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/scan"
            className="rounded-md bg-sky-500 px-4 py-2.5 text-sm font-medium text-ink-950 transition-colors hover:bg-sky-400"
          >
            Scan a URL — no install
          </Link>
          <Link
            href="/panel"
            className="rounded-md border border-ink-700 px-4 py-2.5 text-sm font-medium text-ink-200 transition-colors hover:border-ink-600 hover:bg-ink-900"
          >
            Open the panel
          </Link>
        </div>
      </section>

      {/* ── the two entry paths ─────────────────────────────────────────────── */}
      <section className="grid gap-4 border-t border-ink-800 py-12 md:grid-cols-2">
        <article className="card">
          <p className="label">No site connected</p>
          <h2 className="mt-2 text-xl font-semibold text-white">Paste a URL</h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-200">
            A real browser crawls the page at three screen sizes, derives a component tree from the DOM, and works
            out what the site sells, who it is for, and where the funnel leaks. You get a ranked list of suspected
            problems with an estimated size for each.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-ink-400">
            Every number is a structural estimate from a single anonymous visit, shown as a range with its
            assumptions listed. A crawler cannot log in, so anything behind a password is reported as unseen
            rather than guessed at.
          </p>
          <Link href="/scan" className="mt-4 inline-block text-sm text-sky-400 underline">
            Scan a URL
          </Link>
        </article>

        <article className="card">
          <p className="label">SDK installed</p>
          <h2 className="mt-2 text-xl font-semibold text-white">Watch the loop run</h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-200">
            One script tag starts the measurement. Name the regions you already have and Gradient can ship changes
            to them — reordering, hiding, or rewriting what is inside, without touching your components.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-ink-400">
            The panel shows real segments, the diagnosis, every generated candidate including the rejected ones,
            the approval gate, the live experiment, and the calibration of its own predictions.
          </p>
          <Link href="/panel" className="mt-4 inline-block text-sm text-sky-400 underline">
            Open the panel
          </Link>
        </article>
      </section>

      {/* ── the loop ────────────────────────────────────────────────────────── */}
      <section className="border-t border-ink-800 py-12">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">The loop</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Segment', 'k-means over behaviour, not demographics. Three archetypes with human-readable signatures.'],
            ['Diagnose', 'Which step leaks, for which segment, and by what mechanism — never reached, or reached and ignored.'],
            ['Generate', 'Declarative artifacts, never code. Every candidate passes a six-stage validation chain or is rejected with a reason.'],
            ['Decide', 'A prior-seeded bandit with a mandatory counter-metric. It refuses to call a winner before it has the sample to do so.'],
          ].map(([title, body], index) => (
            <li key={title} className="card">
              <span className="mono text-ink-600">{String(index + 1).padStart(2, '0')}</span>
              <h3 className="mt-1 text-base font-semibold text-ink-200">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-400">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── what makes it not-a-linter ──────────────────────────────────────── */}
      <section className="border-t border-ink-800 py-12">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">Why it gets better</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <div className="card">
            <h3 className="text-base font-semibold text-ink-200">A ledger of outcomes</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">
              Every finished experiment updates a posterior keyed by surface type, segment archetype and pattern.
              It holds distributions and counts — no customer content, so there is no column that could leak one
              customer&apos;s work to another.
            </p>
            <p className="mt-2 mono text-ink-600">
              {ledger.length} cells · {experiments.toLocaleString()} experiments
            </p>
          </div>
          <div className="card">
            <h3 className="text-base font-semibold text-ink-200">A separate evaluator</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">
              A gradient-boosted regressor scores candidates and refuses ones the ledger has already watched lose.
              The generator is a commodity model behind an adapter; the thing that judges its output is trained on
              outcomes.
            </p>
          </div>
          <div className="card">
            <h3 className="text-base font-semibold text-ink-200">Arithmetic it will not dodge</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-400">
              Detecting a 10% relative lift on a 5% baseline needs{' '}
              <span className="mono text-ink-200">{requiredSamplePerCell(0.05, 0.1).toLocaleString()}</span>{' '}
              sessions per cell. Under-powered cells are labelled under-powered, and it will decline to declare a
              winner rather than dress one up.
            </p>
          </div>
        </div>
      </section>

      {/* ── safety ──────────────────────────────────────────────────────────── */}
      <section className="border-t border-ink-800 py-12">
        <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">What it will not do</h2>
        <ul className="mt-6 space-y-3 text-sm leading-relaxed text-ink-200">
          <li>
            <span className="pill border-tier-frozen/50 text-tier-frozen">FROZEN</span>{' '}
            Elements you mark frozen are unreachable by any generated change. Payment controls are frozen by
            default, and the check runs before anything is rendered.
          </li>
          <li>
            <span className="pill border-ink-600 text-ink-400">PROPOSED</span>{' '}
            Nothing goes live without passing an approval gate. A candidate with no gate record is proposed by
            definition, so forgetting to configure it leaves the system safe rather than open.
          </li>
          <li>
            <span className="pill border-tier-protected/50 text-tier-protected">ROLLBACK</span>{' '}
            Every experiment carries a counter-metric. A change that materially and significantly damages it is
            reverted automatically, without waiting for a human.
          </li>
        </ul>
      </section>

      {scans.length > 0 && (
        <section className="border-t border-ink-800 py-12">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">Recent scans</h2>
          <ul className="mt-4 space-y-2">
            {scans.map((scan) => (
              <li key={scan.scan_id}>
                <Link
                  href={`/scan?scan_id=${scan.scan_id}`}
                  className="mono text-sm text-ink-400 underline hover:text-ink-200"
                >
                  {scan.origin}
                </Link>
                <span className="ml-2 text-xs text-ink-600">
                  {scan.leaks.length} suspected {scan.leaks.length === 1 ? 'leak' : 'leaks'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
