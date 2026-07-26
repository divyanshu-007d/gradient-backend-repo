'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { PRODUCTS, type Product } from './catalog';

/**
 * Lumen's own cart state. Entirely Lumen's concern.
 *
 * Worth noting for the demo: Gradient never touches this. Composition control
 * moves `<AddToCartButton>` around the page; it has no idea what the button
 * does, no access to this context, and no way to reach it. That separation is
 * the reason a customer can hand over layout without handing over their app.
 */

export interface CartLine {
  slug: string;
  quantity: number;
}

interface CartValue {
  lines: CartLine[];
  add: (slug: string, quantity?: number) => void;
  setQuantity: (slug: string, quantity: number) => void;
  remove: (slug: string) => void;
  clear: () => void;
  count: number;
  subtotalCents: number;
  detailed: Array<{ product: Product; quantity: number; lineTotalCents: number }>;
}

const STORAGE_KEY = 'lumen.cart';

const CartContext = createContext<CartValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setLines(JSON.parse(raw) as CartLine[]);
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      /* ignore */
    }
  }, [lines, hydrated]);

  const add = useCallback((slug: string, quantity = 1) => {
    setLines((current) => {
      const existing = current.find((line) => line.slug === slug);
      if (existing) {
        return current.map((line) => (line.slug === slug ? { ...line, quantity: line.quantity + quantity } : line));
      }
      return [...current, { slug, quantity }];
    });
  }, []);

  const setQuantity = useCallback((slug: string, quantity: number) => {
    setLines((current) =>
      quantity <= 0
        ? current.filter((line) => line.slug !== slug)
        : current.map((line) => (line.slug === slug ? { ...line, quantity } : line)),
    );
  }, []);

  const remove = useCallback((slug: string) => {
    setLines((current) => current.filter((line) => line.slug !== slug));
  }, []);

  const clear = useCallback(() => setLines([]), []);

  const value = useMemo<CartValue>(() => {
    const detailed = lines.flatMap((line) => {
      const product = PRODUCTS.find((p) => p.slug === line.slug);
      if (!product) return [];
      return [{ product, quantity: line.quantity, lineTotalCents: product.priceCents * line.quantity }];
    });
    return {
      lines,
      add,
      setQuantity,
      remove,
      clear,
      count: lines.reduce((sum, line) => sum + line.quantity, 0),
      subtotalCents: detailed.reduce((sum, entry) => sum + entry.lineTotalCents, 0),
      detailed,
    };
  }, [lines, add, setQuantity, remove, clear]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartValue {
  const value = useContext(CartContext);
  if (!value) throw new Error('useCart must be used inside CartProvider');
  return value;
}

export const SHIPPING_CENTS = 1200;
export const TAX_RATE = 0.0825;
