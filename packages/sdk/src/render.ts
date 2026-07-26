import type { NodeRole, TreeNodeT } from '@gradient/schema';
import { ATTR } from './dom.js';

/**
 * Content rendering — direct DOM construction from a validated tree.
 *
 * Style comes only from `style_tokens`, resolved against the brand token map the
 * server sends. The generator cannot emit arbitrary CSS, and this function has
 * no code path that would let it: there is no `style` attribute written here and
 * no `innerHTML` anywhere.
 */

const TAG_FOR_ROLE: Record<NodeRole, string> = {
  container: 'div',
  heading: 'h2',
  text: 'p',
  image: 'img',
  cta: 'button',
  price: 'span',
  badge: 'span',
  input: 'input',
  list: 'ul',
  list_item: 'li',
  trust_signal: 'span',
  nav: 'nav',
  unknown: 'div',
};

function str(props: Record<string, unknown>, key: string): string | null {
  const value = props[key];
  return typeof value === 'string' ? value : null;
}

function int(props: Record<string, unknown>, key: string): number | null {
  const value = props[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatPrice(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountCents / 100);
  } catch {
    return `${(amountCents / 100).toFixed(2)} ${currency}`;
  }
}

export interface RenderContext {
  /** style_token -> class name. Unknown tokens are dropped, never passed through. */
  tokenClasses: Record<string, string>;
}

function applyTokens(el: HTMLElement, tokens: string[], ctx: RenderContext): void {
  for (const token of tokens) {
    const cls = ctx.tokenClasses[token];
    if (cls) el.classList.add(cls);
  }
}

function renderNode(node: TreeNodeT, ctx: RenderContext): HTMLElement {
  const role = node.role;
  const el = document.createElement(TAG_FOR_ROLE[role] ?? 'div');
  el.setAttribute(ATTR.owned, 'node');
  if (node.semantic_id) el.setAttribute(ATTR.id, node.semantic_id);

  switch (role) {
    case 'heading': {
      const level = int(node.props, 'level') ?? 2;
      const heading = document.createElement(`h${Math.min(Math.max(level, 1), 6)}`);
      heading.setAttribute(ATTR.owned, 'node');
      if (node.semantic_id) heading.setAttribute(ATTR.id, node.semantic_id);
      heading.textContent = str(node.props, 'text') ?? '';
      applyTokens(heading, node.style_tokens, ctx);
      return heading;
    }
    case 'cta': {
      const button = el as HTMLButtonElement;
      button.type = 'button';
      button.textContent = str(node.props, 'label') ?? '';
      const action = str(node.props, 'action');
      // The action is a declarative name the host page dispatches on. We never
      // receive or execute code from the model.
      if (action) button.setAttribute('data-gradient-action', action);
      break;
    }
    case 'image': {
      const img = el as HTMLImageElement;
      const src = str(node.props, 'src');
      if (src) img.src = src;
      img.alt = str(node.props, 'alt') ?? '';
      img.loading = 'lazy';
      break;
    }
    case 'price': {
      const amount = int(node.props, 'amount_cents');
      const currency = str(node.props, 'currency') ?? 'USD';
      el.textContent = amount === null ? '' : formatPrice(amount, currency);
      break;
    }
    case 'input': {
      const input = el as HTMLInputElement;
      input.type = str(node.props, 'input_type') ?? 'text';
      const label = str(node.props, 'label');
      // Accessible name is mandatory: the design lint rejects an unlabelled
      // input, and this is the render-side half of that guarantee.
      if (label) {
        input.setAttribute('aria-label', label);
        input.placeholder = label;
      }
      break;
    }
    case 'text':
    case 'badge':
    case 'trust_signal': {
      el.textContent = str(node.props, 'text') ?? '';
      break;
    }
    default:
      break;
  }

  applyTokens(el, node.style_tokens, ctx);

  for (const child of node.children) {
    el.appendChild(renderNode(child, ctx));
  }
  return el;
}

/**
 * Replace a region's interior with a rendered tree.
 *
 * The original children are retained in a detached fragment so a rollback is a
 * re-attach, not a re-render of markup we no longer have.
 */
export function renderTreeInto(
  region: HTMLElement,
  root: TreeNodeT,
  ctx: RenderContext,
): { restore: () => void } {
  const original = document.createDocumentFragment();
  while (region.firstChild) original.appendChild(region.firstChild);

  region.appendChild(renderNode(root, ctx));
  region.setAttribute('data-gradient-content-state', 'rendered');

  return {
    restore: () => {
      while (region.firstChild) region.removeChild(region.firstChild);
      region.appendChild(original);
      region.setAttribute('data-gradient-content-state', 'declared');
    },
  };
}
