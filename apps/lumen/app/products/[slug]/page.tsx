import { GradientRegion, GradientSurface } from '@gradient/react';
import { notFound } from 'next/navigation';
import {
  AddToCartButton,
  ProductDescription,
  ProductGallery,
  ProductPrice,
  ProductReviews,
  ProductSpecs,
  ProductTitle,
} from '@/components/pdp';
import { PRODUCTS, productBySlug } from '@/lib/catalog';

export function generateStaticParams() {
  return PRODUCTS.map((product) => ({ slug: product.slug }));
}

/**
 * Lumen's product page — a Tier 1 install.
 *
 * This is the whole diff a customer makes: a `GradientSurface` wrapper and a
 * `GradientRegion` id per child. Their components, their data fetching, their
 * handlers, their router. Gradient can reorder these regions, hide them, or pin
 * one sticky; it cannot reach inside any of them.
 *
 * `contentOwn` on the CTA is the one place Lumen has additionally handed over an
 * interior, which is what lets Gradient rewrite the button's copy as well as
 * move it. Every other region is composition-only.
 *
 * DECLARED ORDER MATTERS. It is the fallback whenever a manifest is missing,
 * stale, or refused — and in this order the CTA sits at 1,240px on mobile, which
 * is the leak the demo diagnoses.
 */
export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const product = productBySlug(slug);
  if (!product) notFound();

  return (
    <GradientSurface id="lumen.pdp" className="pt-6">
      <GradientRegion id="pdp.gallery">
        <ProductGallery product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.title">
        <ProductTitle product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.price">
        <ProductPrice product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.description">
        <ProductDescription product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.specs">
        <ProductSpecs product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.reviews">
        <ProductReviews product={product} />
      </GradientRegion>

      <GradientRegion id="pdp.cta.add_to_cart" contentOwn>
        <AddToCartButton product={product} />
      </GradientRegion>
    </GradientSurface>
  );
}
