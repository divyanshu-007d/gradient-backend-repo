import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Gradient — autonomous product growth engineer',
  description:
    'Gradient finds where your product loses people, generates fixes, ships them behind a safety gate, and measures what worked.',
};

/**
 * The root layout carries no chrome.
 *
 * There are two audiences with different needs, so each gets its own shell via a
 * route group: `(public)` for anyone who has not installed anything, and `(panel)`
 * for an instrumented customer. Putting a single nav here would mean showing
 * operator tools to a stranger evaluating the product, or marketing copy to someone
 * mid-experiment.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
