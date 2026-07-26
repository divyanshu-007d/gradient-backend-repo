import Link from 'next/link';

/**
 * The panel's top-level nav.
 *
 * Deliberately short. It used to list the loop pages, which only made sense while
 * there was exactly one site — those pages now live under `/panel/[site]` and the
 * layout has no way of knowing which site is being viewed, so the per-site nav is
 * rendered by the site view itself (see components/site-shell.tsx).
 *
 * The Ledger stays here rather than moving under a site, because it holds
 * cross-tenant aggregates and has no `tenant_id` by construction. Filing it under one
 * site would imply it belonged to that site, which is the opposite of the claim it
 * exists to support.
 */
export function Nav() {
  return (
    <header className="mb-8 border-b border-ink-700 pb-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <Link href="/panel" className="flex items-baseline gap-2">
          <span className="text-lg font-semibold tracking-tight text-ink-200">Gradient</span>
          <span className="text-xs text-ink-400">panel</span>
        </Link>
        <nav aria-label="Sections">
          <ul className="flex flex-wrap items-center gap-1">
            <li>
              <Link
                href="/panel"
                className="rounded px-2.5 py-1 text-sm text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-200"
              >
                Sites
              </Link>
            </li>
            <li>
              <Link
                href="/ledger"
                className="rounded px-2.5 py-1 text-sm text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-200"
              >
                Ledger
              </Link>
            </li>
            <li>
              <Link
                href="/scan"
                className="rounded px-2.5 py-1 text-sm text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-200"
              >
                Scan a URL
              </Link>
            </li>
            <li aria-hidden className="px-1 text-ink-700">
              |
            </li>
            <li>
              <Link href="/" className="rounded px-2.5 py-1 text-sm text-ink-600 transition-colors hover:text-ink-400">
                Home
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
