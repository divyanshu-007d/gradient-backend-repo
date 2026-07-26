import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * The public shell — for anyone who has installed nothing.
 *
 * Two entry points, and the order matters: scanning a URL asks for nothing, so it
 * comes first. "Panel" is second because it is only useful once the SDK is in a
 * page, and leading with it would ask a stranger to commit before seeing anything.
 */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-ink-800">
        <div className="mx-auto flex max-w-5xl flex-wrap items-baseline justify-between gap-3 px-6 py-4">
          <Link href="/" className="flex items-baseline gap-2">
            <span className="text-lg font-semibold tracking-tight text-ink-200">Gradient</span>
            <span className="text-xs text-ink-400">autonomous product growth engineer</span>
          </Link>
          <nav aria-label="Main">
            <ul className="flex items-center gap-1">
              <li>
                <Link
                  href="/scan"
                  className="rounded px-2.5 py-1 text-sm text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-200"
                >
                  Scan a URL
                </Link>
              </li>
              <li>
                <Link
                  href="/panel"
                  className="rounded border border-ink-700 px-2.5 py-1 text-sm text-ink-200 transition-colors hover:border-ink-600 hover:bg-ink-800"
                >
                  Open the panel
                </Link>
              </li>
            </ul>
          </nav>
        </div>
      </header>

      <main>{children}</main>

      <footer className="mt-16 border-t border-ink-800">
        <div className="mx-auto max-w-5xl px-6 py-8 text-xs leading-relaxed text-ink-400">
          <p>
            Local build. Nothing is deployed. Numbers shown for the demo storefront are measured from seeded
            traffic; numbers from a cold URL scan are structural estimates and are labelled as such.
          </p>
        </div>
      </footer>
    </div>
  );
}
