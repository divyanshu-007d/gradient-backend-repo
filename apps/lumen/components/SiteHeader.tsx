'use client';

import Link from 'next/link';
import { useCart } from '@/lib/cart';

export function SiteHeader() {
  const { count } = useCart();

  return (
    <header className="border-b border-lumen-line bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4">
        <Link href="/" className="font-display text-xl tracking-tight" data-gradient-id="nav.home">
          Lumen
        </Link>
        <Link
          href="/cart"
          className="text-sm text-lumen-muted hover:text-lumen-ink"
          data-gradient-id="nav.cart"
        >
          Cart{count > 0 ? ` (${count})` : ''}
        </Link>
      </div>
    </header>
  );
}
