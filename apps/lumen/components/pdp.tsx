'use client';

import { useRouter } from 'next/navigation';
import { useGradient } from '@gradient/react';
import { formatPrice, type Product } from '@/lib/catalog';
import { useCart } from '@/lib/cart';

/**
 * Lumen's PDP components.
 *
 * Every one of these is a black box as far as Gradient is concerned. Composition
 * control moves them; it never reads or rewrites what's inside. The min-heights
 * are what make the planted leak reproducible — see REGION_HEIGHTS_MOBILE.
 */

export function ProductGallery({ product }: { product: Product }) {
  return (
    <div className="min-h-[390px] md:min-h-[420px]">
      <div
        className="h-[344px] w-full rounded-lg md:h-[380px]"
        style={{ background: product.swatch }}
        role="img"
        aria-label={`${product.name} — product photograph`}
      />
      <div className="mt-2 flex gap-2">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-8 w-8 rounded border border-lumen-line"
            style={{ background: product.swatch, opacity: index === 0 ? 1 : 0.55 }}
            aria-hidden
          />
        ))}
      </div>
    </div>
  );
}

export function ProductTitle({ product }: { product: Product }) {
  return (
    <div className="min-h-[90px] pt-4">
      <h1 className="font-display text-2xl leading-tight">{product.name}</h1>
      <p className="mt-1 text-sm text-lumen-muted">{product.tagline}</p>
    </div>
  );
}

export function ProductPrice({ product }: { product: Product }) {
  return (
    <div className="flex min-h-[60px] items-center gap-3">
      <span className="text-xl">{formatPrice(product.priceCents)}</span>
      {product.compareAtCents ? (
        <>
          <span className="text-sm text-lumen-muted line-through">{formatPrice(product.compareAtCents)}</span>
          <span className="rounded bg-lumen-accent/10 px-2 py-0.5 text-xs text-lumen-accent">
            Save {formatPrice(product.compareAtCents - product.priceCents)}
          </span>
        </>
      ) : null}
    </div>
  );
}

/**
 * Details, collapsed on mobile with a "Read more" affordance.
 *
 * The mobile height is FIXED rather than a minimum. That is what makes the
 * planted leak reproducible: with a min-height, real copy overflows and the CTA
 * drifts down the page by whatever the content happens to measure, so the
 * diagnosis becomes incidental instead of designed. Truncating a long
 * description behind an expander is also just what storefronts do.
 */
export function ProductDescription({ product }: { product: Product }) {
  return (
    <div className="relative h-[215px] overflow-hidden border-t border-lumen-line pt-5 md:h-auto md:overflow-visible">
      <h2 className="section-title">Details</h2>
      <div className="mt-3 space-y-3">
        {product.description.map((paragraph) => (
          <p key={paragraph.slice(0, 24)} className="text-sm leading-relaxed text-lumen-muted">
            {paragraph}
          </p>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-lumen-bg to-transparent md:hidden" />
      <span className="absolute bottom-0 left-0 text-xs underline text-lumen-muted md:hidden">Read more</span>
    </div>
  );
}

export function ProductSpecs({ product }: { product: Product }) {
  return (
    <div className="min-h-[240px] border-t border-lumen-line pt-5">
      <h2 className="section-title">Specifications</h2>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
        {product.specs.map((spec) => (
          <div key={spec.label} className="flex justify-between border-b border-lumen-line/60 py-1">
            <dt className="text-lumen-muted">{spec.label}</dt>
            <dd>{spec.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Reviews, collapsed on mobile for the same reason. Fixed height, not minimum. */
export function ProductReviews({ product }: { product: Product }) {
  const average = product.reviews.reduce((sum, r) => sum + r.stars, 0) / Math.max(product.reviews.length, 1);
  return (
    <div className="relative h-[160px] overflow-hidden border-t border-lumen-line pt-5 md:h-auto md:overflow-visible">
      <h2 className="section-title">
        Reviews <span className="text-sm text-lumen-muted">({average.toFixed(1)} average)</span>
      </h2>
      <span className="absolute right-0 top-5 text-xs underline text-lumen-muted md:hidden">
        See all {product.reviews.length}
      </span>
      <ul className="mt-3 space-y-3">
        {product.reviews.map((review) => (
          <li key={review.author} className="text-sm">
            <div className="flex items-center gap-2">
              <span className="text-lumen-brand" aria-label={`${review.stars} out of 5 stars`}>
                {'\u2605'.repeat(review.stars)}
                <span className="text-lumen-line">{'\u2605'.repeat(5 - review.stars)}</span>
              </span>
              <span className="text-lumen-muted">{review.author}</span>
            </div>
            <p className="mt-1 text-lumen-muted">{review.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The CTA. In declared order this is region seven, which puts it at 1,240px on
 * a 390×844 viewport — below the fold, where 71% of mobile sessions never reach.
 *
 * `data-gradient-id` is what makes autocapture semantic: the event keys to
 * `pdp.cta.add_to_cart` rather than to a class name that dies on the next
 * refactor.
 */
export function AddToCartButton({ product }: { product: Product }) {
  const { add } = useCart();
  const { track } = useGradient();
  const router = useRouter();

  return (
    <div className="border-t border-lumen-line pt-5">
      <button
        type="button"
        className="btn-primary"
        data-gradient-id="pdp.cta.add_to_cart"
        onClick={() => {
          add(product.slug);
          // Value is Lumen's to report — Gradient cannot infer a price from the
          // DOM and shouldn't guess. `add_to_cart` itself is autocaptured from
          // the semantic id; this call only attaches the amount.
          track('add_to_cart', { semantic_id: 'pdp.cta.add_to_cart', value_cents: product.priceCents });
          router.push('/cart');
        }}
      >
        Add to cart — {formatPrice(product.priceCents)}
      </button>
      <p className="mt-2 text-center text-xs text-lumen-muted">
        Free shipping over $250 · 30-day returns
      </p>
    </div>
  );
}
