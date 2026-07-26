import Link from 'next/link';
import type { ReactNode } from 'react';
import { LOOP_PAGES } from '@/lib/sites';

/**
 * Header for a single site.
 *
 * Lives here rather than in the page file because a Next page module may only export
 * a default component and a fixed set of config fields; a named export beside them
 * fails the generated route type check.
 */
export function SiteCrumb({ name, right }: { name: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <div className="flex items-baseline gap-2">
        <Link href="/panel" className="text-sm text-ink-400 underline hover:text-ink-200">
          Sites
        </Link>
        <span aria-hidden className="text-ink-700">
          /
        </span>
        <h1 className="text-2xl font-semibold text-white">{name}</h1>
      </div>
      {right}
    </div>
  );
}

/**
 * The loop nav, for an instrumented site only.
 *
 * It is rendered by the site views rather than by the panel layout, because the
 * layout does not know which site is being viewed — and a nav that guessed would link
 * to pages that `notFound()` for half the sites in the index.
 */
export function LoopNav({ slug, current }: { slug: string; current: string }) {
  return (
    <nav aria-label="This site" className="border-b border-ink-800 pb-2">
      <ul className="flex flex-wrap items-center gap-1">
        {LOOP_PAGES.map((page) => {
          const href = page.segment ? `/panel/${slug}/${page.segment}` : `/panel/${slug}`;
          const active = current === page.segment;
          return (
            <li key={page.segment || 'overview'}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`rounded px-2.5 py-1 text-sm transition-colors ${
                  active ? 'bg-ink-800 text-ink-200' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-200'
                }`}
              >
                {page.label}
              </Link>
            </li>
          );
        })}
        <li aria-hidden className="px-1 text-ink-700">
          |
        </li>
        <li>
          {/* The ledger is deliberately NOT per-site: it holds cross-tenant
              aggregates and has no tenant_id by construction. */}
          <Link href="/ledger" className="rounded px-2.5 py-1 text-sm text-ink-600 hover:text-ink-400">
            Ledger (all sites)
          </Link>
        </li>
      </ul>
    </nav>
  );
}
