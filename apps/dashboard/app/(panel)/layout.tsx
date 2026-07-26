import type { ReactNode } from 'react';
import { Nav } from '@/components/nav';

/**
 * The panel shell — for a customer who has installed the SDK.
 *
 * Everything here reads measured behaviour from their own traffic, so the nav is the
 * decision loop in causal order rather than a set of marketing links.
 */
export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <Nav />
      <main>{children}</main>
    </div>
  );
}
