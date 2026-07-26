/**
 * DOM attribute contract. These five attributes are the entire public surface
 * area the customer's markup has to know about.
 */
export const ATTR = {
  /** Marks a surface Gradient may compose. `data-gradient-surface="lumen.pdp"` */
  surface: 'data-gradient-surface',
  /** Marks a region within a surface. `data-gradient-region="pdp.gallery"` */
  region: 'data-gradient-region',
  /** Opts a region into content control. `data-gradient-content="own"` */
  content: 'data-gradient-content',
  /** Semantic identity for autocapture. `data-gradient-id="pdp.cta.add_to_cart"` */
  id: 'data-gradient-id',
  /** Set by us on nodes we rendered, so we never treat them as customer markup. */
  owned: 'data-gradient-owned',
} as const;

export const SELECTOR = {
  surface: `[${ATTR.surface}]`,
  region: `[${ATTR.region}]`,
  id: `[${ATTR.id}]`,
} as const;

/** Accepts an EventTarget so listeners can narrow without casting. */
export function isElement(node: EventTarget | Node | null | undefined): node is Element {
  return !!node && typeof node === 'object' && 'nodeType' in node && (node as Node).nodeType === 1;
}

export function closestSemanticId(start: Element | null): string | null {
  let el: Element | null = start;
  while (el) {
    const id = el.getAttribute(ATTR.id);
    if (id) return id;
    const region = el.getAttribute(ATTR.region);
    if (region) return region;
    el = el.parentElement;
  }
  return null;
}

export function documentHeight(): number {
  const b = document.body;
  const h = document.documentElement;
  return Math.max(b?.scrollHeight ?? 0, h?.scrollHeight ?? 0, h?.clientHeight ?? 0);
}

/** Distance from the top of the document, in CSS pixels. */
export function absoluteTop(el: Element): number {
  const rect = el.getBoundingClientRect();
  return Math.max(0, Math.round(rect.top + window.scrollY));
}

export function isVisible(el: Element): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

/** Cheap stable structural hash. The cache key for the semantic role mapping. */
export function fingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + c) >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 16);
}
