import Link from 'next/link';
import { Card, Pill, num } from '@/components/ui';
import { bootstrap } from '@/lib/bootstrap';
import { CAPABILITIES, listSites } from '@/lib/sites';

export const dynamic = 'force-dynamic';

/**
 * The site index.
 *
 * The panel used to open straight onto the demo tenant's overview, which was fine
 * while there was exactly one site and wrong the moment a stranger scanned their own.
 * Now it answers "which sites does Gradient know about?" first, and makes the install
 * state the primary thing on each row — because that is what determines whether the
 * numbers behind it are measurements or estimates.
 */
export default async function PanelIndex() {
  await bootstrap();
  const sites = await listSites();

  const instrumented = sites.filter((site) => site.install === 'instrumented');
  const observed = sites.filter((site) => site.install === 'observed');

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Sites</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-ink-400">
          Pick a site. What Gradient can show you depends entirely on whether the SDK is
          installed on it — with an install it reads real sessions and can ship changes;
          without one it has a single anonymous visit and can only read and propose.
        </p>
      </header>

      {/* ── instrumented ─────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">SDK installed</h2>
          <span className="mono text-xs text-ink-600">{instrumented.length}</span>
        </div>

        {instrumented.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-400">
              No instrumented sites. Add the script tag and the loop pages start filling in.
            </p>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {instrumented.map((site) => (
              <Link key={site.slug} href={`/panel/${site.slug}`} className="block">
                <Card>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold text-white">{site.name}</span>
                    <Pill tone="good">SDK installed</Pill>
                  </div>
                  <p className="mono mt-1 text-xs text-ink-600">{site.origin}</p>

                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <div>
                      <div className="label">sessions</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{num(site.sessions)}</div>
                    </div>
                    <div>
                      <div className="label">surfaces</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{site.surfaces}</div>
                    </div>
                    <div>
                      <div className="label">also crawled</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{site.scan_id ? 'yes' : 'no'}</div>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-ink-400">
                    Measured behaviour. Segments, diagnosis, generated candidates, the gate, live
                    experiments and the outcome.
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* ── observed ─────────────────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-ink-400">Scanned only</h2>
          <span className="mono text-xs text-ink-600">{observed.length}</span>
        </div>

        {observed.length === 0 ? (
          <Card>
            <p className="text-sm text-ink-400">
              Nothing scanned yet.{' '}
              <Link href="/scan" className="text-sky-400 underline">
                Paste a URL
              </Link>{' '}
              — no install, no account.
            </p>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {observed.map((site) => (
              <Link key={site.slug} href={`/panel/${site.slug}`} className="block">
                <Card>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-lg font-semibold text-white">{site.name}</span>
                    <Pill tone="neutral">no SDK — observed only</Pill>
                  </div>
                  <p className="mono mt-1 text-xs text-ink-600">
                    crawled {site.last_seen ? new Date(site.last_seen).toLocaleDateString() : 'recently'}
                  </p>

                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <div>
                      <div className="label">pages</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{site.surfaces}</div>
                    </div>
                    <div>
                      <div className="label">suspected leaks</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{site.leaks}</div>
                    </div>
                    <div>
                      <div className="label">proposals</div>
                      <div className="mono mt-0.5 text-sm text-ink-200">{site.proposals}</div>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-ink-400">
                    Structural estimates from one anonymous visit. No sessions, no segments, nothing
                    shipped.
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* ── the difference, stated once ──────────────────────────────────── */}
      <Card
        title="Why the two lists differ"
        subtitle="The same engine, with and without access to real behaviour."
      >
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <div className="label mb-2 text-tier-free">with the SDK</div>
            <ul className="space-y-1.5">
              {CAPABILITIES.instrumented.can.map((item) => (
                <li key={item} className="text-sm leading-relaxed text-ink-200">
                  · {item}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="label mb-2">scanned only</div>
            <ul className="space-y-1.5">
              {CAPABILITIES.observed.can.map((item) => (
                <li key={item} className="text-sm leading-relaxed text-ink-200">
                  · {item}
                </li>
              ))}
              {CAPABILITIES.observed.cannot.map((item) => (
                <li key={item} className="text-sm leading-relaxed text-ink-600">
                  <span className="text-tier-frozen">×</span> {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
