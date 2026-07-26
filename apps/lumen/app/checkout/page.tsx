'use client';

import { GradientRegion, GradientSurface, useGradient } from '@gradient/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { SHIPPING_CENTS, TAX_RATE, useCart } from '@/lib/cart';
import { formatPrice } from '@/lib/catalog';

/**
 * Checkout — the surface where the safety machinery is visible.
 *
 * `checkout.payment` and `checkout.cta.complete_purchase` are FROZEN in the
 * registry: no manifest can move them and no tree can rewrite them.
 * `checkout.summary` and `checkout.total` additionally carry relational
 * constraints (`precedes` the purchase CTA, `not_hideable`), so even if a human
 * loosened the tiers, no manifest can put a buy button above the price.
 *
 * Form fields are real inputs. Autocapture records `form_focus`,
 * `form_complete`, and a character-count bucket. It never reads `value` — there
 * is no code path from the SDK to these strings.
 */
export default function CheckoutPage() {
  const { detailed, subtotalCents, clear, count } = useCart();
  const { track } = useGradient();
  const router = useRouter();
  const [placing, setPlacing] = useState(false);

  const shipping = subtotalCents >= 25000 ? 0 : SHIPPING_CENTS;
  const tax = Math.round(subtotalCents * TAX_RATE);
  const total = subtotalCents + shipping + tax;

  if (count === 0) {
    return <p className="pt-16 text-center text-lumen-muted">Nothing to check out.</p>;
  }

  return (
    <GradientSurface id="lumen.checkout" className="pt-6">
      <GradientRegion id="checkout.contact">
        <div>
          <h1 className="font-display text-2xl">Checkout</h1>
          <fieldset className="mt-4 space-y-3">
            <legend className="section-title">Contact</legend>
            <label className="block">
              <span className="text-xs text-lumen-muted">Email</span>
              <input type="email" className="field mt-1" autoComplete="email" data-gradient-id="checkout.field.email" />
            </label>
            <label className="block">
              <span className="text-xs text-lumen-muted">Full name</span>
              <input type="text" className="field mt-1" autoComplete="name" data-gradient-id="checkout.field.name" />
            </label>
          </fieldset>
        </div>
      </GradientRegion>

      <GradientRegion id="checkout.shipping">
        <fieldset className="mt-6 space-y-3 border-t border-lumen-line pt-5">
          <legend className="section-title">Shipping</legend>
          <label className="block">
            <span className="text-xs text-lumen-muted">Address</span>
            <input type="text" className="field mt-1" autoComplete="street-address" data-gradient-id="checkout.field.address" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-lumen-muted">City</span>
              <input type="text" className="field mt-1" data-gradient-id="checkout.field.city" />
            </label>
            <label className="block">
              <span className="text-xs text-lumen-muted">Postal code</span>
              <input type="text" className="field mt-1" data-gradient-id="checkout.field.postal" />
            </label>
          </div>
        </fieldset>
      </GradientRegion>

      <GradientRegion id="checkout.payment">
        <fieldset className="mt-6 space-y-3 border-t border-lumen-line pt-5">
          <legend className="section-title">
            Payment <span className="text-xs text-lumen-muted">(demo — no card is processed)</span>
          </legend>
          <label className="block">
            <span className="text-xs text-lumen-muted">Card number</span>
            <input
              type="text"
              inputMode="numeric"
              className="field mt-1"
              placeholder="4242 4242 4242 4242"
              data-gradient-id="checkout.field.card"
            />
          </label>
        </fieldset>
      </GradientRegion>

      <GradientRegion id="checkout.summary">
        <div className="mt-6 border-t border-lumen-line pt-5">
          <h2 className="section-title">Order</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {detailed.map((entry) => (
              <li key={entry.product.slug} className="flex justify-between">
                <span className="text-lumen-muted">
                  {entry.product.name} × {entry.quantity}
                </span>
                <span>{formatPrice(entry.lineTotalCents)}</span>
              </li>
            ))}
          </ul>
        </div>
      </GradientRegion>

      <GradientRegion id="checkout.total">
        <div className="mt-4 rounded-lg border border-lumen-line bg-white p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-lumen-muted">Subtotal</span>
            <span>{formatPrice(subtotalCents)}</span>
          </div>
          <div className="mt-1 flex justify-between">
            <span className="text-lumen-muted">Shipping</span>
            <span>{shipping === 0 ? 'Free' : formatPrice(shipping)}</span>
          </div>
          <div className="mt-1 flex justify-between">
            <span className="text-lumen-muted">Tax</span>
            <span>{formatPrice(tax)}</span>
          </div>
          <div className="mt-2 flex justify-between border-t border-lumen-line pt-2 text-base">
            <span>Total</span>
            <span data-gradient-id="checkout.total.amount">{formatPrice(total)}</span>
          </div>
        </div>
      </GradientRegion>

      <GradientRegion id="checkout.cta.complete_purchase">
        <div className="mt-4">
          <button
            type="button"
            className="btn-primary"
            disabled={placing}
            data-gradient-id="checkout.cta.complete_purchase"
            onClick={() => {
              setPlacing(true);
              track('purchase', { semantic_id: 'checkout.cta.complete_purchase', value_cents: total });
              clear();
              router.push('/thanks');
            }}
          >
            {placing ? 'Placing order…' : `Complete purchase — ${formatPrice(total)}`}
          </button>
          <p className="mt-2 text-center text-xs text-lumen-muted">
            This button is <strong>FROZEN</strong> in Gradient&apos;s registry. It cannot be moved or rewritten.
          </p>
        </div>
      </GradientRegion>
    </GradientSurface>
  );
}
