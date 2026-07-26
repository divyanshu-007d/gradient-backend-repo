import {
  type ComponentTree,
  type NodeRole,
  type ObservedBlock,
  type TreeNodeT,
  type Viewport,
} from '@gradient/schema';
import { ATTR, absoluteTop, fingerprint, isVisible } from './dom.js';
import { uuid } from './session.js';

/**
 * Tier 0 observation — ARCHITECTURE § Install ladder.
 *
 * Walks the DOM and emits a `dom_derived` component tree plus the observed
 * document order and geometry of top-level blocks. That geometry is what lets a
 * read-only install propose a COMPOSITION change: we know the CTA renders at
 * 1,240px on an 844px viewport before the customer has declared a single region.
 *
 * Read-only. Nothing here mutates the page.
 */

const MAX_DEPTH = 12;
const MAX_CHILDREN = 24;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'SVG', 'PATH']);

function roleForElement(el: Element): NodeRole {
  const tag = el.tagName;
  const type = el.getAttribute('type');
  const role = el.getAttribute('role');

  if (tag === 'BUTTON' || role === 'button' || type === 'submit') return 'cta';
  if (tag === 'A' && /add to (cart|bag)|buy|checkout|purchase|subscribe|get started/i.test(el.textContent ?? '')) {
    return 'cta';
  }
  if (/^H[1-6]$/.test(tag)) return 'heading';
  if (tag === 'IMG' || tag === 'PICTURE' || tag === 'FIGURE') return 'image';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return 'input';
  if (tag === 'NAV' || role === 'navigation') return 'nav';
  if (tag === 'UL' || tag === 'OL') return 'list';
  if (tag === 'LI') return 'list_item';
  if (tag === 'P' || tag === 'SPAN' || tag === 'LABEL') return 'text';

  const text = (el.textContent ?? '').trim().slice(0, 80);
  if (/^[$€£¥]\s?\d/.test(text) || /\b\d+\.\d{2}\b/.test(text)) return 'price';
  if (/free shipping|money.back|secure|guarantee|\d+ ?day returns/i.test(text)) return 'trust_signal';
  if (tag === 'DIV' || tag === 'SECTION' || tag === 'MAIN' || tag === 'ARTICLE' || tag === 'HEADER') {
    return 'container';
  }
  return 'unknown';
}

function textProps(el: Element, role: NodeRole): Record<string, unknown> {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  switch (role) {
    case 'heading':
      return { text, level: Number(el.tagName.slice(1)) || 2 };
    case 'cta':
      return { label: text.slice(0, 60), action: el.getAttribute('href') ?? 'submit' };
    case 'image':
      return { src: el.getAttribute('src') ?? '', alt: el.getAttribute('alt') ?? '' };
    case 'input':
      // Label and type only. We never read `value` — there is no code path from
      // here to a form's contents.
      return {
        label: el.getAttribute('aria-label') ?? el.getAttribute('name') ?? '',
        input_type: el.getAttribute('type') ?? 'text',
      };
    case 'text':
    case 'price':
    case 'badge':
    case 'trust_signal':
      return { text };
    default:
      return {};
  }
}

/** Class names are captured as opaque tokens for structural comparison only. */
function styleTokens(el: Element): string[] {
  const cls = el.getAttribute('class');
  if (!cls) return [];
  return cls
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 12)
    .map((c) => c.slice(0, 60));
}

function walk(el: Element, depth: number, counter: { n: number }): TreeNodeT | null {
  if (SKIP_TAGS.has(el.tagName)) return null;
  // Skip only nodes WE rendered. A surface or region wrapper is customer markup
  // that we merely annotated, and skipping those would blind observation to the
  // exact page we most need to see.
  const owned = el.getAttribute(ATTR.owned);
  if (owned === 'node' || owned === 'style') return null;
  if (!isVisible(el)) return null;

  const role = roleForElement(el);
  const node: TreeNodeT = {
    node_id: `n${counter.n++}`,
    semantic_id: el.getAttribute(ATTR.id) ?? el.getAttribute(ATTR.region) ?? null,
    role,
    props: textProps(el, role),
    style_tokens: styleTokens(el),
    children: [],
  };

  if (depth < MAX_DEPTH) {
    let taken = 0;
    for (const child of Array.from(el.children)) {
      if (taken >= MAX_CHILDREN) break;
      const built = walk(child, depth + 1, counter);
      if (built) {
        node.children.push(built);
        taken++;
      }
    }
  }

  // Drop empty wrapper containers so the fingerprint reflects meaningful
  // structure rather than layout scaffolding. A container that holds text but no
  // child elements is NOT empty — it's content, and dropping it would make the
  // observed tree (and therefore the diagnosis) silently incomplete.
  if (node.children.length === 0 && node.role === 'container') {
    const ownText = (el.textContent ?? '').trim();
    if (ownText.length === 0) return null;
    node.role = 'text';
    node.props = { text: ownText.slice(0, 200) };
  }
  return node;
}

function structuralSignature(node: TreeNodeT): string {
  const parts: string[] = [node.role];
  for (const child of node.children) parts.push(structuralSignature(child));
  return `${parts.join('>')}`;
}

/**
 * Top-level blocks with their document order and geometry. Prefers declared
 * regions when present (Tier 1); falls back to the main container's children
 * (Tier 0), which is what makes the leak visible before any adoption.
 */
export function observeBlocks(root: Element): ObservedBlock[] {
  const declared = Array.from(root.querySelectorAll<HTMLElement>(`[${ATTR.region}]`));
  const candidates: Element[] =
    declared.length > 0 ? declared : Array.from(root.children).filter((c) => !SKIP_TAGS.has(c.tagName));

  const blocks: ObservedBlock[] = [];
  candidates.forEach((el, index) => {
    if (!isVisible(el)) return;
    const rect = el.getBoundingClientRect();
    blocks.push({
      node_id: `b${index}`,
      semantic_id: el.getAttribute(ATTR.region) ?? el.getAttribute(ATTR.id) ?? null,
      index,
      offset_px: absoluteTop(el),
      height_px: Math.round(rect.height),
    });
  });
  return blocks;
}

export function observeSurface(input: {
  surfaceId: string;
  viewport: Viewport;
  root?: Element | null;
}): ComponentTree | null {
  const root = input.root ?? document.querySelector('main') ?? document.body;
  if (!root) return null;

  const counter = { n: 0 };
  const tree = walk(root, 0, counter);
  if (!tree) return null;

  return {
    tree_id: uuid(),
    surface_id: input.surfaceId,
    provenance: 'dom_derived',
    viewport: input.viewport,
    root: tree,
    observed_order: observeBlocks(root),
    fingerprint: fingerprint(`${input.surfaceId}|${structuralSignature(tree)}`),
    captured_at: new Date().toISOString(),
  };
}
