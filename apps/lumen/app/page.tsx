import Link from 'next/link';
import { PRODUCTS, formatPrice } from '@/lib/catalog';

export default function HomePage() {
  return (
    <div className="pt-8">
      <h1 className="font-display text-3xl">Considered lighting</h1>
      <p className="mt-2 max-w-prose text-sm text-lumen-muted">
        Brass and oak, made to be dimmed. Two lamps, built properly, shipped from Portland.
      </p>

      <ul className="mt-8 grid gap-6 sm:grid-cols-2">
        {PRODUCTS.map((product) => (
          <li key={product.slug}>
            <Link
              href={`/products/${product.slug}`}
              className="block rounded-lg border border-lumen-line bg-white p-3 transition-colors hover:border-lumen-brand"
              data-gradient-id="listing.product_card"
            >
              <div className="h-48 w-full rounded" style={{ background: product.swatch }} aria-hidden />
              <div className="mt-3 flex items-baseline justify-between">
                <span className="font-display">{product.name}</span>
                <span className="text-sm">{formatPrice(product.priceCents)}</span>
              </div>
              <p className="mt-1 text-xs text-lumen-muted">{product.tagline}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
