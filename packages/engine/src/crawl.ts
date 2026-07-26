import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fromWorkspaceRoot } from './paths.js';
import {
  type ComponentTree,
  type CrawledPage,
  type NodeRole,
  type SurfaceType,
  VIEWPORT_HEIGHTS,
  VIEWPORT_WIDTHS,
  type Viewport,
} from '@gradient/schema';

/**
 * Path A: the cold crawl — ARCHITECTURE § Path A.
 *
 * Paste a URL, get a component graph. No install, no instrumentation, nothing
 * asked of the site owner beyond a page being public.
 *
 * This produces exactly the same artifact Tier 0 observation produces — a
 * `dom_derived` `ComponentTree` with `observed_order` geometry — which is the
 * point of dual provenance (DECISIONS D-03). Diagnosis, ranking and the ledger
 * cannot tell whether a tree came from a crawl or from an installed SDK, so
 * everything downstream works on a site we have never been given access to.
 *
 * Playwright drives the SYSTEM CHROME for the same reason the layout lint does:
 * the bundled Chromium download stalls on some networks and an interrupted attempt
 * leaves a lock that makes retries hang silently.
 */

/** Where crawl results are cached, so a rehearsed URL works with no network. */
function crawlCacheDir(): string {
  return fromWorkspaceRoot('.cache/crawl', process.env.GRADIENT_CRAWL_CACHE);
}

function screenshotDir(): string {
  return fromWorkspaceRoot('.cache/screenshots', process.env.GRADIENT_SCREENSHOT_DIR);
}

export function crawlCacheKey(url: string, maxPages: number): string {
  return createHash('sha256').update(`${url}|${maxPages}`).digest('hex').slice(0, 32);
}

/**
 * Find a cached crawl for a URL without knowing how many pages it asked for.
 *
 * The cache key includes `maxPages`, which the caller of a later step does not
 * necessarily know — a stored scan report says how many pages it *got*, not how many
 * it *requested*, and those differ on any site with fewer links than the budget.
 * Guessing wrong means re-crawling a page we already have, so instead: read the
 * directory and match on the entry URL inside each result.
 *
 * Returns the most page-complete match, because a crawl that reached the cart is
 * strictly more evidence than one that stopped at the landing page.
 */
export function findCachedCrawl(url: string): CrawlResult | null {
  const dir = crawlCacheDir();
  if (!existsSync(dir)) return null;

  let best: CrawlResult | null = null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const result = JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as CrawlResult;
      const entry = result.pages[0]?.url;
      if (!entry) continue;
      // Compare without a trailing slash: the cache is keyed on the normalised URL
      // and a caller may hold either form.
      const same = entry.replace(/\/$/, '') === url.replace(/\/$/, '');
      if (!same) continue;
      if (!best || result.pages.length > best.pages.length) best = result;
    } catch {
      /* a corrupt cache entry is a cache miss, not a crash */
    }
  }
  return best;
}

// ── URL safety ───────────────────────────────────────────────────────────────

/**
 * Refuse anything that is not a public http(s) URL.
 *
 * A crawler that fetches whatever it is handed is a server-side request forgery
 * primitive: paste `http://169.254.169.254/` and a cloud host will happily return
 * instance credentials. Localhost is allowed **only** because this build is local
 * and the demo scans its own Lumen storefront — that exception is explicitly the
 * thing to remove before this is ever exposed to an untrusted caller, and it is
 * gated on an env flag rather than being unconditional.
 */
const BLOCKED_HOSTS = [
  /^169\.254\./, // cloud instance metadata
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
  /\.internal$/,
  /\.local$/,
];

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

export interface UrlVerdict {
  ok: boolean;
  url?: URL;
  reason?: string;
}

export function vetUrl(raw: string): UrlVerdict {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'not a valid URL' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: "only http and https URLs can be scanned" };
  }

  const host = url.hostname.toLowerCase();

  if (LOCAL_HOSTS.includes(host)) {
    // Allowed by default in this local build; the demo scans Lumen on :3001.
    if (process.env.GRADIENT_ALLOW_LOCAL_CRAWL === '0') {
      return { ok: false, reason: 'local addresses are not scannable' };
    }
    return { ok: true, url };
  }

  if (BLOCKED_HOSTS.some((pattern) => pattern.test(host))) {
    return { ok: false, reason: 'private and link-local addresses are not scannable' };
  }

  return { ok: true, url };
}

// ── in-page DOM walk ─────────────────────────────────────────────────────────

/**
 * The DOM-to-tree walk, as a string evaluated inside the page.
 *
 * It is a string rather than a function reference because it runs in the browser's
 * realm with no access to anything here, and because keeping it self-contained
 * makes the boundary obvious: nothing from the crawled page ever reaches our
 * process except the JSON returned at the end.
 *
 * Role assignment is structural — tag names, ARIA roles, and a small amount of
 * class-name evidence. It deliberately does NOT call a model per element: that is
 * the semantic-autocapture cache's job on an instrumented site, and doing it here
 * would mean an LLM call per node on a page we know nothing about.
 */
const WALK = `(() => {
  /**
   * Caps sized for a whole long page, not the first screenful.
   *
   * These were 400 and 14, and on a real 13,791px landing page that truncated the
   * tree partway down — the walk is depth-first, so the nodes it drops are the ones
   * furthest down the document, which is exactly where a below-fold finding lives.
   * A truncated tree does not announce itself: it just quietly looks like a shorter
   * page. So the caps are raised and, more importantly, whether one was hit is
   * REPORTED (see truncated below) instead of being invisible.
   */
  const MAX_NODES = 2400;
  const MAX_DEPTH = 20;
  let counter = 0;
  let truncated = false;

  const roleFor = (el) => {
    const tag = el.tagName.toLowerCase();
    const aria = (el.getAttribute('role') || '').toLowerCase();
    const cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    const text = (el.textContent || '').trim().toLowerCase();

    if (aria === 'navigation' || tag === 'nav') return 'nav';
    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') return 'heading';
    if (tag === 'img' || tag === 'picture' || tag === 'svg' || tag === 'video') return 'image';
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return 'input';
    if (tag === 'ul' || tag === 'ol') return 'list';
    if (tag === 'li') return 'list_item';
    if (tag === 'button' || aria === 'button' || (tag === 'a' && /add to (cart|bag)|buy now|checkout|subscribe|get started|sign up|start free|book|try/.test(text))) return 'cta';
    if (/\\$|€|£|₹|\\bprice\\b/.test(text) && text.length < 40) return 'price';
    if (/badge|trust|guarantee|secure|rating|review|star/.test(cls)) return 'trust_signal';
    if (tag === 'section' || tag === 'header' || tag === 'footer' || tag === 'main' || tag === 'aside' || tag === 'form' || tag === 'div') return 'container';
    return 'text';
  };

  const visible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const label = (el) => {
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.trim())
      .join(' ')
      .trim();
    const text = own || (el.getAttribute('aria-label') || '').trim() || (el.getAttribute('alt') || '').trim();
    return text.slice(0, 160);
  };

  const walk = (el, depth) => {
    if (counter >= MAX_NODES || depth > MAX_DEPTH) {
      truncated = true;
      return null;
    }
    if (!visible(el)) return null;

    const role = roleFor(el);
    const children = [];
    for (const child of Array.from(el.children)) {
      const built = walk(child, depth + 1);
      if (built) children.push(built);
    }

    const text = label(el);
    // A container with neither children nor text carries no information.
    if (role === 'container' && children.length === 0 && !text) return null;

    counter += 1;
    const rect = el.getBoundingClientRect();
    return {
      node_id: 'n' + counter,
      role,
      semantic_id: null,
      props: text ? { label: text } : {},
      style_tokens: [],
      children,
      _top: Math.round(rect.top + window.scrollY),
      _height: Math.round(rect.height),
      _tag: el.tagName.toLowerCase(),
    };
  };

  const root = document.body ? walk(document.body, 0) : null;

  /**
   * Top-level sections become the "regions" of this surface.
   *
   * On an instrumented site regions are declared by the developer. Here we infer
   * them from the largest direct children of the main content, which is the same
   * granularity a developer would reach for and enough for composition reasoning.
   */
  /**
   * Descend through wrapper elements before taking children as regions.
   *
   * Naively reading \`main.children\` finds one element on any site that wraps its
   * content in a layout div — which is most of them, and was measured returning a
   * single "region" on the demo storefront. So walk down while there is exactly one
   * substantial child, then take that level's children.
   */
  const pickContainer = (start) => {
    let node = start;
    for (let depth = 0; depth < 6; depth++) {
      const kids = Array.from(node.children).filter((el) => {
        if (!visible(el)) return false;
        return el.getBoundingClientRect().height > 24;
      });
      if (kids.length >= 3) return node;
      if (kids.length === 0) return node;
      // One or two children: descend into the tallest and look again.
      const tallest = kids.reduce((a, b) =>
        a.getBoundingClientRect().height >= b.getBoundingClientRect().height ? a : b,
      );
      if (tallest === node) return node;
      node = tallest;
    }
    return node;
  };

  const start = document.querySelector('main') || document.body;
  let container = pickContainer(start);
  const childrenOf = (node) =>
    Array.from(node ? node.children : []).filter((el) => visible(el) && el.getBoundingClientRect().height > 24);
  /**
   * If descent found nothing, fall back to where we started.
   *
   * A very simple page can descend into a leaf and yield zero regions, which then
   * reads as "this site has no structure" rather than "this site is one block".
   */
  if (childrenOf(container).length === 0) container = start;

  const regions = Array.from(container ? container.children : [])
    .filter((el) => visible(el))
    .map((el, index) => {
      const rect = el.getBoundingClientRect();
      const heading = el.querySelector('h1,h2,h3');
      const cta = el.querySelector('button, a[href]');
      return {
        index,
        tag: el.tagName.toLowerCase(),
        id: el.id || null,
        classes: (typeof el.className === 'string' ? el.className : '').slice(0, 120),
        heading: heading ? (heading.textContent || '').trim().slice(0, 80) : null,
        cta_text: cta ? (cta.textContent || '').trim().slice(0, 60) : null,
        /*
         * A little visible text, for regions with no heading.
         *
         * An image gallery or a bare div has nothing a heading selector can find,
         * and naming it "div block 3" tells a reader nothing and gives the model
         * nothing to reason about. The first line of real text is usually enough to
         * recognise the section.
         */
        text_sample: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 90) || null,
        /*
         * A region the site has already declared to Gradient.
         *
         * Present only on a Tier 1 install. When it is there it is authoritative —
         * the developer named this region themselves, and any name we infer from
         * headings is a worse version of a name we were handed.
         */
        declared_region: el.getAttribute('data-gradient-region') || null,
        /* A gallery has no text at all, so describe it by what it holds instead. */
        media_count: el.querySelectorAll('img, picture, svg, video').length,
        media_alt: (() => {
          const img = el.querySelector('img[alt]');
          const alt = img ? (img.getAttribute('alt') || '').trim() : '';
          return alt ? alt.slice(0, 80) : null;
        })(),
        top: Math.round(rect.top + window.scrollY),
        height: Math.round(rect.height),
      };
    })
    .filter((r) => r.height > 24);

  return {
    title: document.title || '',
    description: (document.querySelector('meta[name="description"]') || {}).content || '',
    document_height: document.documentElement.scrollHeight,
    root,
    regions,
    /*
     * How much of the page the tree actually represents.
     *
     * deepest_node_px is the bottom edge of the lowest node captured. Compared
     * against document_height it says, checkably, whether the walk reached the end
     * of the page — the difference between "nothing down there" and "we stopped
     * looking". No backticks in this comment: it lives inside a template literal.
     */
    coverage: {
      nodes: counter,
      truncated,
      deepest_node_px: (() => {
        let deepest = 0;
        const visit = (node) => {
          if (!node) return;
          const bottom = (node._top || 0) + (node._height || 0);
          if (bottom > deepest) deepest = bottom;
          for (const child of node.children || []) visit(child);
        };
        visit(root);
        return Math.round(deepest);
      })(),
    },
    /** Signals used to guess surface type and to spot a login wall. */
    /**
     * The primary action's absolute position.
     *
     * Measured off the element itself, not off whichever region happens to contain
     * a link — reading a region's top found the site header's cart link and
     * reported the CTA as being 61px down a page where it actually sits past
     * 1200px. This number is the whole basis of a reach claim, so it is taken from
     * the deepest element whose text reads like a purchase action.
     */
    primary_cta: (() => {
      /**
       * The accessible name, not raw text.
       *
       * Reading \`textContent\` alone produced markup as a label on a real site —
       * some elements contain serialised HTML as text — and produced NOTHING on a
       * button whose only content is an image. So: aria-label, then visible text
       * with tags and whitespace stripped, then image alt text.
       */
      const nameOf = (el) => {
        const aria = (el.getAttribute('aria-label') || '').trim();
        if (aria) return aria;
        const value = (el.value || '').trim();
        if (value) return value;
        const text = (el.innerText || el.textContent || '')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\\s+/g, ' ')
          .trim();
        if (text) return text;
        const img = el.querySelector('img[alt]');
        return img ? (img.getAttribute('alt') || '').trim() : '';
      };

      // Pre-launch sites convert to a waitlist rather than a cart, and their CTA is
      // the primary action on the page. Measured need: enfacial.app's "Get Early
      // Access" matched nothing and fell through to the size-based fallback.
      const wanted = /add to (cart|bag)|buy now|buy it now|checkout|complete purchase|place order|order now|subscribe|get started|start (deploying|free|building|now)|start for free|sign up|create account|book (now|a demo)|request a demo|try (it )?free|shop now|(get|request|join) (early )?access|join (the )?waitlist|join the list|get notified/i;

      const interactive = Array.from(
        document.querySelectorAll('button, a[href], input[type="submit"], [role="button"]'),
      ).filter((el) => {
        if (!visible(el)) return false;
        const tag = el.tagName.toLowerCase();
        // Elements whose text content is not rendered text.
        if (tag === 'noscript' || tag === 'script' || tag === 'template' || tag === 'style') return false;
        const rect = el.getBoundingClientRect();
        // A real action is tappable, not a 2px tracking pixel or a whole-page overlay.
        return rect.height >= 20 && rect.height <= 200 && rect.width >= 40;
      });

      const named = interactive
        .map((el) => ({ el, name: nameOf(el) }))
        .filter((c) => c.name.length > 0 && c.name.length <= 60);

      /*
       * Intent match wins, and among intent matches the FIRST one that is not site
       * chrome.
       *
       * This used to take the last match in document order, on the reasoning that
       * the first is usually a header link. That reasoning was right about the
       * problem and wrong about the fix: taking the last one lands on the footer.
       * Measured both ways on real sites — a waitlist page has "Get Early Access"
       * in its hero at 457px and again in its footer at 12,664px, and reporting the
       * footer one turns a page whose CTA is above the fold into a false
       * below-fold finding.
       *
       * So exclude header/nav/footer explicitly and take the earliest remaining,
       * which is the in-content action a funnel actually turns on. If every match
       * is chrome, fall back to the last one rather than claiming no CTA exists.
       */
      const chromeSelector = 'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"]';
      const inChrome = (el) => !!(el.closest && el.closest(chromeSelector));

      const intent = named.filter((c) => wanted.test(c.name));
      const inContent = intent.filter((c) => !inChrome(c.el));
      let chosen = inContent.length > 0 ? inContent[0] : intent.length > 0 ? intent[intent.length - 1] : null;

      /**
       * Fallback for sites whose primary action is worded in a way no list
       * predicts. Measured need: a major site's hero button read "Start
       * Deploying", matched nothing, and the scan reported no CTA at all — which is
       * worse than a guess, because a reach claim then cannot be made either way.
       * So: the largest button-like element in the first two screenfuls.
       */
      if (!chosen) {
        const early = named.filter((c) => {
          const r = c.el.getBoundingClientRect();
          return r.top + window.scrollY < window.innerHeight * 2;
        });
        const buttons = early.filter((c) => {
          const tag = c.el.tagName.toLowerCase();
          const style = window.getComputedStyle(c.el);
          const looksLikeButton =
            tag === 'button' ||
            c.el.getAttribute('role') === 'button' ||
            style.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
            /btn|button|cta/i.test(typeof c.el.className === 'string' ? c.el.className : '');
          return looksLikeButton;
        });
        const pool = buttons.length > 0 ? buttons : early;
        chosen =
          pool.length > 0
            ? pool.reduce((a, b) => {
                const ra = a.el.getBoundingClientRect();
                const rb = b.el.getBoundingClientRect();
                return ra.width * ra.height >= rb.width * rb.height ? a : b;
              })
            : null;
      }

      if (!chosen) return null;
      const rect = chosen.el.getBoundingClientRect();
      return {
        label: chosen.name.slice(0, 60),
        top: Math.round(rect.top + window.scrollY),
        height: Math.round(rect.height),
        /** Whether the label matched a known purchase intent, or was a fallback. */
        matched_intent: wanted.test(chosen.name),
      };
    })(),
    signals: {
      has_password_field: !!document.querySelector('input[type="password"]'),
      has_cart_link: !!document.querySelector('a[href*="cart"], a[href*="basket"]'),
      has_checkout_link: !!document.querySelector('a[href*="checkout"]'),
      has_price: /\\$|€|£|₹/.test(document.body ? document.body.innerText.slice(0, 4000) : ''),
      form_count: document.querySelectorAll('form').length,
      link_count: document.querySelectorAll('a[href]').length,
      internal_links: Array.from(document.querySelectorAll('a[href]'))
        .map((a) => a.getAttribute('href'))
        .filter((h) => h && !/^(mailto:|tel:|javascript:|#)/.test(h))
        .slice(0, 60),
    },
  };
})()`;

export interface WalkRegion {
  index: number;
  tag: string;
  id: string | null;
  classes: string;
  heading: string | null;
  cta_text: string | null;
  /** First line of visible text, for regions with no heading. */
  text_sample?: string | null;
  /** For regions that are purely visual, like a product gallery. */
  media_count?: number;
  media_alt?: string | null;
  /** `data-gradient-region`, when the site has a Tier 1 install. Authoritative. */
  declared_region?: string | null;
  top: number;
  height: number;
}

interface WalkNode {
  node_id: string;
  role: string;
  semantic_id: string | null;
  props: Record<string, unknown>;
  style_tokens: string[];
  children: WalkNode[];
  _top: number;
  _height: number;
  _tag: string;
}

interface WalkResult {
  title: string;
  description: string;
  document_height: number;
  root: WalkNode | null;
  regions: WalkRegion[];
  /** Whether the tree reached the bottom of the document. */
  coverage: { nodes: number; truncated: boolean; deepest_node_px: number };
  primary_cta: { label: string; top: number; height: number; matched_intent: boolean } | null;
  signals: {
    has_password_field: boolean;
    has_cart_link: boolean;
    has_checkout_link: boolean;
    has_price: boolean;
    form_count: number;
    link_count: number;
    internal_links: string[];
  };
}

// ── surface classification ───────────────────────────────────────────────────

/**
 * Guess the surface type from the URL and page signals, in ledger vocabulary.
 *
 * It has to be ledger vocabulary or the crawl cannot borrow priors: a cold scan's
 * only quantitative grounding is `surface_type × pattern` cells the ledger already
 * holds, so a page classified as `other` learns nothing from anyone.
 */
export function classifySurface(url: URL, walk: WalkResult): SurfaceType {
  const path = url.pathname.toLowerCase();
  const s = walk.signals;

  if (/checkout|payment|\/pay\b/.test(path)) return 'checkout';
  if (/\/cart|\/basket|\/bag\b/.test(path)) return 'cart';
  if (/\/product\/|\/products\/|\/item\/|\/p\//.test(path)) return 'product_detail';
  if (/\/collections?\/|\/category|\/shop\b|\/catalog/.test(path)) return 'listing';
  if (path === '/' || path === '') return 'landing';
  /**
   * Signal-based fallback, deliberately narrow.
   *
   * An earlier version asked only for a price and few forms, and classified a
   * newsletter sign-up page on a real store as `product_detail` — a currency
   * symbol in the footer was enough. A detail page needs an actual purchase
   * action, so the CTA has to have matched a buying intent rather than been
   * guessed at by the fallback.
   */
  if (s.has_price && walk.primary_cta?.matched_intent && /add to (cart|bag)|buy/i.test(walk.primary_cta.label)) {
    return 'product_detail';
  }
  return 'other';
}

/** A stable surface id derived from the URL, in the same namespace as declared ids. */
export function surfaceIdFor(url: URL, surfaceType: SurfaceType): string {
  const host = url.hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  const suffix =
    surfaceType === 'landing'
      ? 'home'
      : surfaceType === 'other'
        ? (url.pathname.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase() || 'page').slice(0, 40)
        : surfaceType;
  return `${host}.${suffix}`.replace(/_+/g, '_').slice(0, 120);
}

// ── the crawl ────────────────────────────────────────────────────────────────

type Browserish = {
  newPage: (options: { viewport: { width: number; height: number } }) => Promise<Pageish>;
  close: () => Promise<void>;
};
type Pageish = {
  goto: (url: string, options?: { waitUntil?: string; timeout?: number }) => Promise<{ status: () => number } | null>;
  evaluate: <T>(script: string) => Promise<T>;
  screenshot: (options: {
    path: string;
    fullPage: boolean;
    clip?: { x: number; y: number; width: number; height: number };
  }) => Promise<unknown>;
  close: () => Promise<void>;
  waitForTimeout: (ms: number) => Promise<void>;
};

async function launchBrowser(): Promise<Browserish | null> {
  try {
    const mod = (await import('playwright')) as unknown as {
      chromium: { launch: (o: { headless: boolean; channel?: string }) => Promise<Browserish> };
    };
    try {
      return await mod.chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      return await mod.chromium.launch({ headless: true });
    }
  } catch {
    return null;
  }
}

export interface CrawlResult {
  origin: string;
  pages: CrawledPage[];
  trees: ComponentTree[];
  /** Per page, the raw evidence the inference step reasons over. */
  evidence: Array<{
    surface_id: string;
    url: string;
    title: string;
    description: string;
    surface_type: SurfaceType;
    regions: WalkRegion[];
    signals: WalkResult['signals'];
    /** Fold analysis per viewport — the structural half of a leak. */
    fold: Array<{
      viewport: Viewport;
      viewport_height: number;
      below_fold: string[];
      cta_top: number | null;
      cta_label: string | null;
 cta_matched_intent: boolean | null;
      cta_below_fold: boolean | null;
    }>;
  }>;
  /** False when no browser was available. The caller must say so. */
  crawled: boolean;
  cached: boolean;
  ms: number;
}

const VIEWPORTS: Viewport[] = ['mobile', 'tablet', 'desktop'];

/**
 * Scroll the whole page before walking it, then return to the top.
 *
 * Two reasons, both measured rather than theoretical. First, most marketing pages
 * reveal content on scroll — `IntersectionObserver` reveals, lazy images with no
 * intrinsic size, animation libraries that start elements at `opacity: 0`. A walk
 * that runs without scrolling reads those as invisible and drops them, so the tree
 * describes the top of the page and silently omits the rest. Second, lazy images
 * that have not loaded contribute no height, so `document_height` measured before a
 * scroll pass is short — and every fold claim is a comparison against that number.
 *
 * It returns to the top afterwards because the fold screenshot has to be the fold.
 * The step is a viewport at a time rather than one jump to the bottom, since a
 * single jump skips straight past every observer in between without triggering it.
 */
const SCROLL_PASS = `(async () => {
  const step = window.innerHeight;
  const limit = 40; // ~40 screens is enough for any real page and bounds a scroll-jacked one
  let previousHeight = -1;
  for (let i = 0; i < limit; i++) {
    const height = document.documentElement.scrollHeight;
    const position = i * step;
    if (position > height) break;
    window.scrollTo(0, position);
    await new Promise((r) => setTimeout(r, 120));
    // Infinite scroll would grow the document forever; stop once it is still
    // growing after we have already gone well past the original bottom.
    if (height === previousHeight && position > height) break;
    previousHeight = height;
  }
  window.scrollTo(0, document.documentElement.scrollHeight);
  await new Promise((r) => setTimeout(r, 250));

  /*
   * Return to the top and WAIT UNTIL IT ACTUALLY HAPPENS.
   *
   * A fixed 250ms wait was wrong on the first real site tested. Smooth-scroll
   * libraries translate the content and lerp toward the target over several hundred
   * milliseconds, so measuring immediately after scrollTo(0,0) caught the page
   * mid-animation: a header measured at 5,879px on a page where it sits at 0, and a
   * fold screenshot that came out blank white because the content was still
   * translated off-screen. Neither failure announced itself — the numbers just came
   * out wrong, and every fold claim is built on them.
   *
   * So poll until scrollY is 0 AND a reference element has stopped moving, bounded
   * at ~4s, and report whether it settled.
   */
  const reference = document.body ? document.body.firstElementChild : null;
  let settled = false;
  let previousTop = null;
  for (let i = 0; i < 40; i++) {
    if (window.scrollY !== 0) window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 100));
    const top = reference ? Math.round(reference.getBoundingClientRect().top) : 0;
    if (window.scrollY === 0 && previousTop !== null && previousTop === top) {
      settled = true;
      break;
    }
    previousTop = top;
  }

  return {
    height: document.documentElement.scrollHeight,
    settled,
    images: document.querySelectorAll('img').length,
    images_loaded: Array.from(document.querySelectorAll('img')).filter((i) => i.complete && i.naturalWidth > 0).length,
  };
})()`;

/**
 * Crawl a URL and up to `maxPages - 1` same-origin links from it.
 *
 * Breadth is deliberately shallow. The goal is a funnel sketch, not a site map,
 * and every extra page is a browser navigation on someone else's server. Links are
 * prioritised toward funnel-shaped paths (product, cart, checkout, pricing) rather
 * than taken in document order, because those are the pages a growth model needs.
 */
export async function crawlSite(input: {
  url: string;
  maxPages?: number;
  /** Skip the cache and re-crawl. */
  fresh?: boolean;
}): Promise<CrawlResult> {
  const started = Date.now();
  const maxPages = Math.min(input.maxPages ?? 3, 6);

  const verdict = vetUrl(input.url);
  if (!verdict.ok || !verdict.url) throw new Error(`cannot scan that URL: ${verdict.reason}`);
  const entry = verdict.url;

  const cacheFile = resolve(crawlCacheDir(), `${crawlCacheKey(entry.toString(), maxPages)}.json`);
  if (!input.fresh && existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(readFileSync(cacheFile, 'utf8')) as CrawlResult;
      // A cached crawl is what makes a rehearsed URL work with no network at all.
      return { ...cached, cached: true, ms: Date.now() - started };
    } catch {
      /* fall through and re-crawl */
    }
  }

  const browser = await launchBrowser();
  if (!browser) {
    throw new Error(
      'no browser available for crawling — install Chrome, or run `npx playwright install chromium`',
    );
  }

  const pages: CrawledPage[] = [];
  const trees: ComponentTree[] = [];
  const evidence: CrawlResult['evidence'] = [];
  const queue: string[] = [entry.toString()];
  const seen = new Set<string>();

  try {
    while (queue.length > 0 && pages.length < maxPages) {
      const target = queue.shift()!;
      const normalised = target.split('#')[0]!;
      if (seen.has(normalised)) continue;
      seen.add(normalised);

      const pageStarted = Date.now();
      let walkResult: WalkResult | null = null;
      let status = 0;
      const shots: Partial<Record<Viewport, string>> = {};
      const fullShots: Partial<Record<Viewport, string>> = {};
      const heights: Partial<Record<Viewport, number>> = {};
      const fold: CrawlResult['evidence'][number]['fold'] = [];
      let scrollPass: { height: number; settled: boolean; images: number; images_loaded: number } | null = null;

      for (const viewport of VIEWPORTS) {
        const page = await browser.newPage({
          viewport: { width: VIEWPORT_WIDTHS[viewport], height: VIEWPORT_HEIGHTS[viewport] },
        });
        try {
          const response = await page.goto(normalised, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          status = response?.status() ?? 0;
          // Give late-arriving layout a moment; a hard network-idle wait hangs on
          // sites with long-polling or analytics beacons.
          await page.waitForTimeout(900);

          // Reveal the whole page before measuring any of it.
          try {
            const pass = await page.evaluate<{
              height: number;
              settled: boolean;
              images: number;
              images_loaded: number;
            }>(SCROLL_PASS);
            if (viewport === 'mobile') scrollPass = pass;
          } catch {
            /* a page that refuses to scroll is still worth walking */
          }

          const walk = await page.evaluate<WalkResult>(WALK);
          if (viewport === 'mobile' || walkResult === null) walkResult = walk;
          heights[viewport] = walk.document_height;

          // The structural half of a leak, computed here rather than guessed by a
          // model: which regions begin below the first viewport, and where the
          // primary action sits.
          const viewportHeight = VIEWPORT_HEIGHTS[viewport];
          fold.push({
            viewport,
            viewport_height: viewportHeight,
            below_fold: walk.regions.filter((r) => r.top >= viewportHeight).map((r) => regionLabel(r)),
            cta_top: walk.primary_cta ? walk.primary_cta.top : null,
            cta_label: walk.primary_cta ? walk.primary_cta.label : null,
 cta_matched_intent: walk.primary_cta ? walk.primary_cta.matched_intent : null,
            /** The claim a reach diagnosis rests on, computed not guessed. */
            cta_below_fold: walk.primary_cta ? walk.primary_cta.top >= viewportHeight : null,
          });

          /**
           * Two screenshots per viewport, because they answer different questions.
           *
           * The fold shot is what a visitor sees before doing anything, which is
           * the evidence behind a reach claim. The full-page shot is the whole
           * document, which is what makes "16 screens with one CTA" inspectable
           * rather than merely asserted. Showing only the fold hides the argument;
           * showing only the full page makes a 13,791px image where the fold is an
           * invisible sliver.
           */
          try {
            mkdirSync(screenshotDir(), { recursive: true });
            const key = crawlCacheKey(normalised, maxPages).slice(0, 10);

            /**
             * The fold shot is CLIPPED OUT OF THE FULL DOCUMENT, not captured at
             * the current scroll offset.
             *
             * `fullPage: false` photographs wherever the viewport happens to be,
             * which makes the shot depend on a scroll position we had to restore —
             * and on the first real site tested that produced a blank image. Asking
             * for the document's top-left rectangle instead removes the dependency
             * entirely: it is the fold whether or not the page scrolled back.
             */
            const foldLabel = `scan-${key}-${viewport}.png`;
            await page.screenshot({
              path: resolve(screenshotDir(), foldLabel),
              fullPage: true,
              clip: { x: 0, y: 0, width: VIEWPORT_WIDTHS[viewport], height: VIEWPORT_HEIGHTS[viewport] },
            });
            shots[viewport] = foldLabel;

            const fullLabel = `scan-${key}-${viewport}-full.png`;
            await page.screenshot({ path: resolve(screenshotDir(), fullLabel), fullPage: true });
            fullShots[viewport] = fullLabel;
          } catch {
            /* a screenshot failure must not fail a crawl */
          }
        } catch (err) {
          // One viewport failing should not lose the page.
          console.warn(`[gradient/crawl] ${normalised} @ ${viewport}: ${(err as Error).message}`);
        } finally {
          await page.close();
        }
      }

      if (!walkResult) continue;

      const url = new URL(normalised);
      const surfaceType = classifySurface(url, walkResult);
      const surfaceId = surfaceIdFor(url, surfaceType);

      pages.push({
        url: normalised,
        path: url.pathname + url.search,
        title: walkResult.title.slice(0, 300),
        surface_type: surfaceType,
        surface_id: surfaceId,
        status,
        screenshots: shots as Record<Viewport, string>,
        screenshots_full: fullShots as Record<Viewport, string>,
        document_height: heights as Record<Viewport, number>,
        region_count: walkResult.regions.length,
        crawl_ms: Date.now() - pageStarted,
        capture: {
          nodes: walkResult.coverage.nodes,
          truncated: walkResult.coverage.truncated,
          deepest_node_px: walkResult.coverage.deepest_node_px,
          // Mobile is the reference viewport for the tree, so compare against it.
          document_px: heights.mobile ?? walkResult.document_height,
          images_loaded: scrollPass ? `${scrollPass.images_loaded}/${scrollPass.images}` : null,
          scroll_settled: scrollPass ? scrollPass.settled : null,
        },
      });

      trees.push(toComponentTree(surfaceId, walkResult));
      evidence.push({
        surface_id: surfaceId,
        url: normalised,
        title: walkResult.title.slice(0, 300),
        description: walkResult.description.slice(0, 400),
        surface_type: surfaceType,
        regions: walkResult.regions,
        signals: walkResult.signals,
        fold,
      });

      for (const link of prioritiseLinks(walkResult.signals.internal_links, url)) {
        if (queue.length + pages.length >= maxPages + 2) break;
        if (!seen.has(link)) queue.push(link);
      }
    }
  } finally {
    await browser.close();
  }

  if (pages.length === 0) throw new Error('crawl produced no pages — the URL may be unreachable');

  const result: CrawlResult = {
    origin: entry.hostname,
    pages,
    trees,
    evidence,
    crawled: true,
    cached: false,
    ms: Date.now() - started,
  };

  try {
    mkdirSync(crawlCacheDir(), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify(result), 'utf8');
  } catch (err) {
    console.warn('[gradient/crawl] cache write failed:', err);
  }

  return result;
}

function regionLabel(region: WalkRegion): string {
  return (
    region.heading ??
    region.cta_text ??
    region.id ??
    `${region.tag}#${region.index}`
  ).slice(0, 60);
}

/** Funnel-shaped paths first. A site map is not the goal. */
function prioritiseLinks(links: readonly string[], base: URL): string[] {
  const score = (href: string): number => {
    const l = href.toLowerCase();
    if (/checkout/.test(l)) return 5;
    if (/cart|basket|bag/.test(l)) return 4;
    if (/product|\/p\/|item/.test(l)) return 3;
    if (/pricing|plans|signup|sign-up|register|trial/.test(l)) return 3;
    if (/collection|category|shop|catalog/.test(l)) return 2;
    return 0;
  };

  const absolute: Array<{ url: string; score: number }> = [];
  for (const href of links) {
    try {
      const url = new URL(href, base);
      // Same origin only. Following an outbound link would crawl a third party
      // nobody asked us to touch.
      if (url.hostname !== base.hostname) continue;
      if (url.pathname === base.pathname) continue;
      const s = score(url.pathname);
      if (s === 0) continue;
      absolute.push({ url: url.toString().split('#')[0]!, score: s });
    } catch {
      /* skip unparseable hrefs */
    }
  }

  const deduped = new Map<string, number>();
  for (const entry of absolute) {
    deduped.set(entry.url, Math.max(deduped.get(entry.url) ?? 0, entry.score));
  }
  return [...deduped.entries()].sort((a, b) => b[1] - a[1]).map(([url]) => url);
}

/**
 * Convert the walk into a `dom_derived` ComponentTree.
 *
 * Same schema as Tier 0 observation, which is what lets a crawled surface flow
 * into diagnosis unchanged. `observed_order` carries the geometry the layout
 * reasoning needs.
 */
function toComponentTree(surfaceId: string, walk: WalkResult): ComponentTree {
  // Named interface rather than an inline return type: the node type is recursive,
  // and a self-referencing arrow function cannot infer its own shape.
  interface StrippedNode {
    node_id: string;
    role: NodeRole;
    semantic_id: string | null;
    props: Record<string, unknown>;
    style_tokens: string[];
    children: StrippedNode[];
  }

  const strip = (node: WalkNode): StrippedNode => ({
    node_id: node.node_id,
    role: node.role as NodeRole,
    semantic_id: node.semantic_id,
    props: node.props,
    style_tokens: node.style_tokens,
    children: node.children.map(strip),
  });

  return {
    tree_id: crypto.randomUUID(),
    surface_id: surfaceId,
    viewport: 'mobile',
    provenance: 'dom_derived',
    root: walk.root
      ? strip(walk.root)
      : { node_id: 'n0', role: 'container', semantic_id: null, props: {}, style_tokens: [], children: [] },
    observed_order: walk.regions.map((region) => ({
      semantic_id: `${surfaceId}.${slugFor(region)}`,
      height_px: region.height,
    })),
    fingerprint: null,
    captured_at: new Date().toISOString(),
  } as ComponentTree;
}

function slugFor(region: WalkRegion): string {
  const base = region.heading ?? region.cta_text ?? region.id ?? `${region.tag}_${region.index}`;
  return (
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || `block_${region.index}`
  );
}
