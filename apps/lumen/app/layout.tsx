import { GradientProvider } from '@gradient/react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { CartProvider } from '@/lib/cart';
import { SiteHeader } from '@/components/SiteHeader';
import './globals.css';

export const metadata: Metadata = {
  title: 'Lumen — considered lighting',
  description: 'Brass and oak lighting, made to be dimmed.',
};

/**
 * Lumen's root layout.
 *
 * `GradientProvider` is the entire Tier 1 bootstrap: one component, one key, one
 * origin. It boots the SDK in `external` render mode, so the SDK captures and
 * resolves while React keeps ownership of the DOM.
 *
 * The API origin is :3000 and Lumen is :3001 — genuinely cross-origin, which is
 * what makes CORS a real test rather than a same-origin formality.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <GradientProvider
          apiKey={process.env.NEXT_PUBLIC_GRADIENT_KEY ?? 'pk_lumen_demo'}
          apiOrigin={process.env.NEXT_PUBLIC_GRADIENT_API_ORIGIN ?? 'http://localhost:3000'}
        >
          <CartProvider>
            <SiteHeader />
            <main className="mx-auto max-w-3xl px-4 pb-24">{children}</main>
          </CartProvider>
        </GradientProvider>
      </body>
    </html>
  );
}
