'use client';

import { GradientRegion, GradientSurface, useGradient } from '@gradient/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SHIPPING_CENTS, useCart } from '@/lib/cart';
import { formatPrice } from '@/lib/catalog';

export default function CartPage() {
  const { detailed, subtotalCents, setQuantity, remove, count } = useCart();
  const { track } = useGradient();
  const router = useRouter();

  if (count === 0) {
    return (
      <div className="pt-16 text-center">
        <p className="text-lumen-muted">Your cart is empty.</p>
        <Link href="/" className="mt-4 inline-block text-sm underline" data-gradient-id="cart.continue_shopping">
          Keep looking
        </Link>
      </div>
    );
  }

  return (
    <GradientSurface id="lumen.cart" className="pt-6">
      <GradientRegion id="cart.items">
        <div>
          <h1 className="font-display text-2xl">Cart</h1>
          <ul className="mt-4 space-y-4">
            {detailed.map((entry) => (
              <li key={entry.product.slug} className="flex gap-4 border-b border-lumen-line pb-4">
                <div className="h-20 w-20 shrink-0 rounded" style={{ background: entry.product.swatch }} aria-hidden />
                <div className="flex-1">
                  <div className="flex justify-between">
                    <span className="font-display">{entry.product.name}</span>
                    <span className="text-sm">{formatPrice(entry.lineTotalCents)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-lumen-muted">{entry.product.material}</p>
                  <div className="mt-2 flex items-center gap-3">
                    <label className="text-xs text-lumen-muted" htmlFor={`qty-${entry.product.slug}`}>
                      Qty
                    </label>
                    <input
                      id={`qty-${entry.product.slug}`}
                      type="number"
                      min={1}
                      max={9}
                      value={entry.quantity}
                      onChange={(event) => setQuantity(entry.product.slug, Number(event.target.value))}
                      className="w-16 rounded border border-lumen-line px-2 py-1 text-sm"
                      data-gradient-id="cart.quantity"
                    />
                    <button
                      type="button"
                      onClick={() => remove(entry.product.slug)}
                      className="text-xs text-lumen-muted underline"
                      data-gradient-id="cart.remove_item"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </GradientRegion>

      <GradientRegion id="cart.summary">
        <div className="mt-4 rounded-lg border border-lumen-line bg-white p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-lumen-muted">Subtotal</span>
            <span>{formatPrice(subtotalCents)}</span>
          </div>
          <div className="mt-1 flex justify-between">
            <span className="text-lumen-muted">Shipping</span>
            <span>{subtotalCents >= 25000 ? 'Free' : formatPrice(SHIPPING_CENTS)}</span>
          </div>
        </div>
      </GradientRegion>

      <GradientRegion id="cart.cta.begin_checkout">
        <div className="mt-4">
          <button
            type="button"
            className="btn-primary"
            data-gradient-id="cart.cta.begin_checkout"
            onClick={() => {
              track('begin_checkout', { semantic_id: 'cart.cta.begin_checkout', value_cents: subtotalCents });
              router.push('/checkout');
            }}
          >
            Checkout
          </button>
        </div>
      </GradientRegion>
    </GradientSurface>
  );
}
