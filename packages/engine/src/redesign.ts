import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  type Applicability,
  type BrandConstraints,
  type RedesignProposal,
  RedesignEnvelope,
  type RegionPlan,
  type RegistryEntry,
  type ScanReport,
  VIEWPORT_HEIGHTS,
  VIEWPORT_WIDTHS,
  type Viewport,
  buildTierIndex,
  inferTier,
} from '@gradient/schema';
import { getStore } from '@gradient/db';
import { type CrawlResult, type WalkRegion, crawlSite, findCachedCrawl } from './crawl.js';
import { getProvider } from './llm/index.js';
import { fromWorkspaceRoot } from './paths.js';
import { validateCandidate } from './validation.js';

/**
 * Redesign proposals for a site Gradient has only crawled.
 *
 * This answers the obvious next question after a scan — "you found a problem, what
 * would you actually do?" — for a site with no SDK. Three constraints shape the
 * whole module, and each one is a place where it would be easy to overclaim:
 *
 * **The numbers come from arithmetic over measured heights, not from the render and
 * not from the model.** The model proposes an ordering and some copy. Where the
 * primary action lands afterwards is then computed by summing the observed heights
 * of whatever now precedes it, anchored on the CTA's real measured position. No
 * model is asked "how far up does this move the button?", and the illustration is
 * never the source of a number.
 *
 * **The proposal goes through the real validation chain**, against a registry
 * inferred from the crawled page. A model that proposes burying a total or
 * reordering a payment field gets refused here exactly as it would on an
 * instrumented surface — which is the point of having one chain rather than a
 * separate, laxer path for prospects.
 *
 * **It cannot be applied, and says so in the type.** `applicable` is a literal
 * `false`. There is no render path on someone else's site, and a proposal that
 * implied otherwise would be the single most dishonest thing this product could
 * show a stranger.
 */

const SYSTEM_PROMPT = `You are a senior conversion designer restructuring one page.

You are given the page's regions in document order, each with a heading or button text, its measured height, and where it sits on the page. You are also given the specific problem to solve.

Return JSON only:
{
  "summary": "one sentence on the intent of the change",
  "order": ["region_id", ...],        // every region_id given, in your proposed order
  "hidden": ["region_id", ...],       // regions to hide entirely; usually empty
  "copy": { "region_id": "new text" },// optional copy rewrites, short and specific
  "repeat_cta_after": "region_id",    // optional: repeat the action after this region
  "reasons": { "region_id": "why this region moved, one sentence" }
}

Rules:
- Use ONLY the region_ids given. Do not invent, merge or rename them.
- "order" must contain every region_id exactly once, minus anything in "hidden".
- Never move a page header out of first position or a footer out of last.
- Do NOT reorder legal, total, or payment regions.
- Give a reason for every region whose position you change.
- Say nothing about percentages, uplift, conversion rates or revenue. You do not know them and any number you write will be removed.
- Copy rewrites must be plain and specific. No urgency invention, no "guaranteed", no "best", no claims the page does not already support.`;

/** Region ids have to satisfy SemanticId, and a heading is the readable part. */
function slugFor(region: WalkRegion, index: number): string {
  const raw = (region.heading ?? region.cta_text ?? region.tag ?? 'section')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  // The index stays in the id: two regions can share a heading, and a duplicate
  // region_id would silently collapse two rows of the plan into one.
  return `r${index}${raw ? `_${raw}` : ''}`;
}

function labelFor(region: WalkRegion, index: number): string {
  // A declared region id wins: the developer named it, so it is not a guess.
  if (region.declared_region) return region.declared_region.slice(0, 120);
  // Then heading, the action's own words, any visible text. Only fall back to a
  // positional name when the region genuinely has no readable content — calling a
  // product gallery "div block 3" is worse than useless in a proposal a stranger is
  // being asked to judge.
  const text = region.heading ?? region.cta_text ?? region.text_sample ?? null;
  if (text && text.trim()) return text.trim().slice(0, 120);
  if (region.media_count && region.media_count > 0) {
    const count = region.media_count === 1 ? 'image' : `${region.media_count} images`;
    return region.media_alt ? `${count}: ${region.media_alt}` : `Gallery (${count})`;
  }
  return `${region.tag} block ${index + 1}`;
}

/**
 * The harness that draws the proposal.
 *
 * Deliberately NOT `layout-render.ts`'s harness. That one renders every region as an
 * identical grey box labelled with its id, which is right for geometry linting and
 * useless as a redesign: a stranger looking at two columns of grey rectangles cannot
 * see what changed or judge whether it is better. This one draws the text the crawl
 * actually extracted, so the two images read as pages.
 *
 * It is still not a mock of their site. It is Gradient's rendering of Gradient's
 * model of their content, at the real measured region heights, and both the before
 * and after images come from this same function — which is what makes the pair a
 * fair comparison instead of a flattering one.
 */
const STYLE = `
*{box-sizing:border-box;margin:0}
body{background:#f7f7f8;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#18181b}
[data-region]{position:relative;background:#fff;border-bottom:1px solid #e6e6e9;padding:20px;overflow:hidden;display:flex;flex-direction:column;gap:10px;justify-content:center}
.idx{position:absolute;top:8px;left:8px;font:600 11px/1 ui-monospace,monospace;color:#a1a1aa;letter-spacing:.04em}
.rid{position:absolute;top:8px;right:8px;font:11px/1 ui-monospace,monospace;color:#c4c4cc}
.h{font-size:26px;font-weight:650;letter-spacing:-.02em;max-width:34ch}
.cta{align-self:flex-start;background:#2563eb;color:#fff;font-weight:600;padding:11px 20px;border-radius:8px;font-size:15px}
.copy{color:#52525b;max-width:52ch}
.tag{font:600 10px/1 ui-monospace,monospace;letter-spacing:.08em;color:#a1a1aa;text-transform:uppercase}
.moved{box-shadow:inset 4px 0 0 #2563eb}
.moved .idx{color:#2563eb}
.rewritten{box-shadow:inset 4px 0 0 #16a34a}
.added{box-shadow:inset 4px 0 0 #16a34a;background:#f0fdf4}
[hidden]{display:none}
.note{font:600 11px/1 ui-monospace,monospace;color:#2563eb;letter-spacing:.04em}
`;

interface RenderRegion {
  region_id: string;
  label: string;
  cta_text: string | null;
  height: number;
  tag: string;
  /** Marks the region so a reader can see what the proposal touched. */
  mark: 'moved' | 'rewritten' | 'added' | null;
  new_copy: string | null;
  original_index: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPageHarness(regions: readonly RenderRegion[], hidden: readonly string[]): string {
  const hiddenSet = new Set(hidden);
  const body = regions
    .map((region, position) => {
      const classes = [region.mark ?? ''].filter(Boolean).join(' ');
      const isHidden = hiddenSet.has(region.region_id);
      const parts = [
        `<span class="idx">${String(position + 1).padStart(2, '0')}</span>`,
        `<span class="rid">${escapeHtml(region.region_id)}</span>`,
        `<span class="tag">${escapeHtml(region.tag)}</span>`,
        `<div class="h">${escapeHtml(region.label)}</div>`,
      ];
      if (region.new_copy) parts.push(`<div class="copy">${escapeHtml(region.new_copy)}</div>`);
      if (region.cta_text) parts.push(`<span class="cta">${escapeHtml(region.cta_text)}</span>`);
      if (region.mark === 'moved') {
        parts.push(`<span class="note">moved from position ${region.original_index + 1}</span>`);
      }
      if (region.mark === 'added') parts.push('<span class="note">repeated action</span>');
      if (region.mark === 'rewritten') parts.push('<span class="note">copy rewritten</span>');

      return (
        `<div data-region="${escapeHtml(region.region_id)}"${classes ? ` class="${classes}"` : ''}` +
        `${isHidden ? ' hidden' : ''} style="min-height:${Math.max(120, region.height)}px">` +
        parts.join('') +
        '</div>'
      );
    })
    .join('\n');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${STYLE}</style></head><body>${body}</body></html>`;
}

type ChromiumLauncher = {
  launch: (o: { headless: boolean; channel?: string }) => Promise<Browserish>;
};
type Browserish = {
  newPage: (o: { viewport: { width: number; height: number } }) => Promise<Pageish>;
  close: () => Promise<void>;
};
type Pageish = {
  setContent: (html: string, o?: { waitUntil?: string }) => Promise<void>;
  screenshot: (o: { path: string; fullPage: boolean }) => Promise<unknown>;
  close: () => Promise<void>;
};

async function launchBrowser(): Promise<Browserish | null> {
  try {
    const mod = (await import('playwright')) as unknown as { chromium: ChromiumLauncher };
    try {
      return await mod.chromium.launch({ headless: true, channel: 'chrome' });
    } catch {
      return await mod.chromium.launch({ headless: true });
    }
  } catch {
    return null;
  }
}

async function renderPair(input: {
  before: readonly RenderRegion[];
  after: readonly RenderRegion[];
  hidden: readonly string[];
  key: string;
}): Promise<{ before: Partial<Record<Viewport, string>>; after: Partial<Record<Viewport, string>>; rendered: boolean }> {
  const browser = await launchBrowser();
  if (!browser) return { before: {}, after: {}, rendered: false };

  const dir = fromWorkspaceRoot('.cache/screenshots', process.env.GRADIENT_SCREENSHOT_DIR);
  mkdirSync(dir, { recursive: true });

  const before: Partial<Record<Viewport, string>> = {};
  const after: Partial<Record<Viewport, string>> = {};

  try {
    for (const side of ['before', 'after'] as const) {
      const html = buildPageHarness(side === 'before' ? input.before : input.after, side === 'before' ? [] : input.hidden);
      for (const viewport of ['mobile', 'tablet', 'desktop'] as Viewport[]) {
        const page = await browser.newPage({
          viewport: { width: VIEWPORT_WIDTHS[viewport], height: VIEWPORT_HEIGHTS[viewport] },
        });
        try {
          await page.setContent(html, { waitUntil: 'load' });
          const label = `redesign-${input.key}-${side}-${viewport}.png`;
          await page.screenshot({ path: resolve(dir, label), fullPage: true });
          (side === 'before' ? before : after)[viewport] = label;
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  return { before, after, rendered: true };
}

/** Coerce whatever the model returned into something usable, or fall back. */
function coercePlan(
  raw: unknown,
  regionIds: readonly string[],
): { summary: string; order: string[]; hidden: string[]; copy: Record<string, string>; repeat: string | null; reasons: Record<string, string> } {
  const parsed = RedesignEnvelope.safeParse(raw);
  const value = parsed.success ? parsed.data : {};
  const known = new Set(regionIds);

  // Keep only ids that exist, drop duplicates, then append anything the model
  // forgot in its original relative position. A model that omits half the page is
  // proposing to delete it by accident, which is not the same as hiding it.
  const seen = new Set<string>();
  const order: string[] = [];
  for (const id of Array.isArray(value.order) ? value.order : []) {
    if (known.has(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of regionIds) if (!seen.has(id)) order.push(id);

  const hidden = (Array.isArray(value.hidden) ? value.hidden : []).filter((id) => known.has(id));
  const copy: Record<string, string> = {};
  for (const [id, text] of Object.entries(value.copy ?? {})) {
    if (known.has(id) && typeof text === 'string' && text.trim()) copy[id] = text.trim().slice(0, 400);
  }
  const reasons: Record<string, string> = {};
  for (const [id, text] of Object.entries(value.reasons ?? {})) {
    if (known.has(id) && typeof text === 'string') reasons[id] = text.trim().slice(0, 400);
  }

  const repeat =
    typeof value.repeat_cta_after === 'string' && known.has(value.repeat_cta_after) ? value.repeat_cta_after : null;

  return {
    summary:
      typeof value.summary === 'string' && value.summary.trim()
        ? value.summary.trim().slice(0, 400)
        : 'Reordered the page so the primary action is reachable sooner.',
    order: order.filter((id) => !hidden.includes(id)),
    hidden,
    copy,
    repeat,
    reasons,
  };
}

export interface RedesignInput {
  scan: ScanReport;
  /** Which leak to address. Defaults to the highest-priority one. */
  leakId?: string;
}

export async function proposeRedesign(input: RedesignInput): Promise<RedesignProposal> {
  const started = Date.now();
  const scan = input.scan;

  const leak = input.leakId ? (scan.leaks.find((l) => l.leak_id === input.leakId) ?? null) : (scan.leaks[0] ?? null);

  /**
   * Re-read the crawl rather than storing regions on the report.
   *
   * The scan report keeps a summary per page; the region text and heights live in
   * the crawl result, which is already on disk keyed by URL. Reading it back costs
   * nothing and keeps one copy of the evidence. If the cache has been cleared we
   * crawl again — slower, but a stale proposal against a page we can no longer see
   * would be worse.
   */
  let crawl: CrawlResult | null = findCachedCrawl(scan.url);
  if (!crawl) crawl = await crawlSite({ url: scan.url, maxPages: Math.max(1, scan.pages.length) });

  const targetSurface = leak?.surface_id ?? crawl.evidence[0]?.surface_id ?? scan.pages[0]!.surface_id;
  const evidence = crawl.evidence.find((e) => e.surface_id === targetSurface) ?? crawl.evidence[0];
  if (!evidence || evidence.regions.length === 0) {
    throw new Error('no crawled regions to redesign');
  }

  const page = scan.pages.find((p) => p.surface_id === evidence.surface_id) ?? scan.pages[0]!;
  const regions = evidence.regions;

  // ── ids, labels, and an inferred registry ─────────────────────────────────
  const ids = regions.map((region, index) => slugFor(region, index));
  const surfaceId = evidence.surface_id;

  const registry: RegistryEntry[] = ids.map((id, index) => ({
    semantic_id: `${surfaceId}.${id}`,
    surface_id: surfaceId,
    tier: inferTier(`${surfaceId}.${id}`),
    governs: 'both' as const,
    source: 'inferred' as const,
  }));
  /**
   * The registry is inferred from region text, so a section headed "Order total"
   * or "Payment" comes out FROZEN and the chain will refuse to move it. That is
   * the same inference an instrumented tenant starts from, and it is deliberately
   * cautious: over-freezing costs a proposal, under-freezing proposes moving
   * someone's payment form.
   */
  const tierIndex = buildTierIndex(registry);
  const protectedRegions = registry.filter((entry) => entry.tier !== 'FREE').map((entry) => entry.semantic_id);

  const geometry = ids.map((id, index) => ({ region_id: id, height_px: Math.max(1, regions[index]!.height) }));

  // ── ask the model for a plan ──────────────────────────────────────────────
  const context = {
    url: scan.url,
    surface_type: page.surface_type,
    problem: leak
      ? { title: leak.title, evidence: leak.evidence, capability: leak.capability }
      : { title: 'No specific leak selected', evidence: 'General structural review.', capability: 'composition' },
    document_height_px: page.document_height,
    mobile_viewport_px: VIEWPORT_HEIGHTS.mobile,
    regions: regions.map((region, index) => ({
      region_id: ids[index],
      heading: region.heading,
      button_text: region.cta_text,
      top_px: region.top,
      height_px: region.height,
      tag: region.tag,
      tier: tierIndex.get(`${surfaceId}.${ids[index]}`) ?? 'FREE',
    })),
    primary_cta: evidence.fold.map((f) => ({
      viewport: f.viewport,
      label: f.cta_label,
      top_px: f.cta_top,
      below_fold: f.cta_below_fold,
    })),
  };

  const provider = getProvider();
  const completion = await provider.complete<Record<string, unknown>>({
    task: `redesign:${scan.origin}:${surfaceId}:${leak?.leak_id ?? 'general'}`,
    schema: RedesignEnvelope,
    repairOnSchemaFailure: true,
    temperature: 0,
    maxTokens: 2000,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `<context>${JSON.stringify(context, null, 2)}</context>` },
    ],
  });

  const plan = coercePlan(completion.value, ids);

  /**
   * Drop rewrites that do not rewrite anything.
   *
   * A model echoing a heading back unchanged would otherwise be reported as a copy
   * change and rendered with a "copy rewritten" marker, which is a change claimed
   * where none exists — the exact species of small dishonesty that makes a reader
   * distrust everything else on the page.
   */
  for (const [id, text] of Object.entries(plan.copy)) {
    const index = ids.indexOf(id);
    if (index >= 0 && text.trim() === labelFor(regions[index]!, index).trim()) delete plan.copy[id];
  }

  // ── validate it through the same chain generated output goes through ──────
  const brand: BrandConstraints = {
    tokens: {},
    tone: scan.value_proposition.slice(0, 200),
    forbidden_claims: ['guaranteed', 'best', 'risk free', 'act now'],
  };

  const outcome = await validateCandidate(
    {
      kind: 'composition',
      variation_axis: 'cta_position',
      pattern: 'cta_above_fold',
      rationale: plan.summary,
      manifest: {
        surface_id: surfaceId,
        viewport: 'mobile',
        order: plan.order,
        hidden: plan.hidden,
        layout: {},
      },
    },
    {
      declaredOrder: ids,
      // Nothing on a crawled site has been handed over for content control, so this
      // is empty and honest. It is why copy rewrites are reported as requiring an
      // install rather than presented as changes we could make.
      contentOwned: [],
      geometry,
      tierIndex,
      constraints: [],
      brand,
      autonomous: false,
      // We render our own before/after below; the lint's grey-box pass would add a
      // second browser launch to measure geometry we already have.
      skipLayoutRender: true,
    },
  );

  /**
   * If the chain refused the model's ordering, fall back to the declared order for
   * everything that is rendered and measured.
   *
   * Showing a rejected arrangement as "the proposal" would be showing something the
   * safety machinery already said no to. The rejection is still reported.
   */
  const finalOrder = outcome.ok ? plan.order : [...ids];

  // ── where the primary action actually lands, by arithmetic ────────────────
  /**
   * Anchored on the REAL measured CTA position, not on the render.
   *
   * The CTA sits at some offset inside its own region. After a reorder it sits at
   * that same offset inside the same region, only preceded by different regions —
   * so the new position is the summed height of whatever now comes before it, plus
   * that offset. Every input is measured; nothing here is estimated, and the
   * illustration below cannot influence it.
   */
  const heightById = new Map(geometry.map((g) => [g.region_id, g.height_px] as const));
  const ctaRegionIndex = (() => {
    const mobileFold = evidence.fold.find((f) => f.viewport === 'mobile');
    if (!mobileFold || mobileFold.cta_top === null) return -1;
    return regions.findIndex(
      (region) => mobileFold.cta_top! >= region.top && mobileFold.cta_top! < region.top + region.height,
    );
  })();

  const ctaPosition: RedesignProposal['cta_position'] = evidence.fold.map((f) => {
    if (ctaRegionIndex === -1 || f.cta_top === null) {
      return { viewport: f.viewport, viewport_height: f.viewport_height, before_px: f.cta_top, after_px: null };
    }
    const ctaRegionId = ids[ctaRegionIndex]!;
    const offsetInRegion = f.cta_top - regions[ctaRegionIndex]!.top;
    const positionInNewOrder = finalOrder.indexOf(ctaRegionId);
    const preceding =
      positionInNewOrder === -1
        ? 0
        : finalOrder
            .slice(0, positionInNewOrder)
            .reduce((sum, id) => sum + (heightById.get(id) ?? 0), 0);
    return {
      viewport: f.viewport,
      viewport_height: f.viewport_height,
      before_px: f.cta_top,
      after_px: Math.max(0, Math.round(preceding + offsetInRegion)),
    };
  });

  // ── the plan, per region ──────────────────────────────────────────────────
  const regionPlan: RegionPlan[] = ids.map((id, index) => {
    const toIndex = plan.hidden.includes(id) ? -1 : finalOrder.indexOf(id);
    const rewritten = plan.copy[id] !== undefined;
    const action: RegionPlan['action'] = plan.hidden.includes(id)
      ? 'hidden'
      : toIndex < index
        ? 'moved_up'
        : toIndex > index
          ? 'moved_down'
          : rewritten
            ? 'rewritten'
            : 'unchanged';
    return {
      region_id: id,
      label: labelFor(regions[index]!, index),
      from_index: index,
      to_index: toIndex,
      action,
      new_copy: plan.copy[id] ?? null,
      reason:
        plan.reasons[id] ??
        (action === 'unchanged' ? 'Left where it is.' : 'Moved as part of the reordering above.'),
    };
  });

  // ── render before and after ───────────────────────────────────────────────
  const renderRegions = (order: readonly string[], marked: boolean): RenderRegion[] =>
    order
      .map((id): RenderRegion => {
        const index = ids.indexOf(id);
        const region = regions[index]!;
        const entry = regionPlan[index]!;
        const mark: RenderRegion['mark'] = !marked
          ? null
          : entry.action === 'moved_up' || entry.action === 'moved_down'
            ? 'moved'
            : entry.action === 'rewritten'
              ? 'rewritten'
              : null;
        return {
          region_id: id,
          // The label always stays the region's own heading, even when copy was
          // rewritten — the rewrite renders beneath it, so a reader can see both
          // what the section is and what would change about it.
          label: labelFor(region, index),
          cta_text: region.cta_text,
          height: region.height,
          tag: region.tag,
          mark,
          new_copy: marked ? entry.new_copy : null,
          original_index: index,
        };
      })
      .filter((r) => ids.includes(r.region_id));

  const afterRegions = renderRegions(finalOrder, true);
  // The repeated action is an ADDED region, so it exists only in the after image.
  if (plan.repeat && outcome.ok) {
    const anchor = afterRegions.findIndex((r) => r.region_id === plan.repeat);
    const ctaRegion = ctaRegionIndex >= 0 ? regions[ctaRegionIndex] : null;
    if (anchor >= 0 && ctaRegion?.cta_text) {
      afterRegions.splice(anchor + 1, 0, {
        region_id: `${plan.repeat}_repeat_cta`,
        label: 'Second chance to act',
        cta_text: ctaRegion.cta_text,
        height: 160,
        tag: 'added',
        mark: 'added',
        new_copy: null,
        original_index: -1,
      });
      regionPlan.push({
        region_id: `${plan.repeat}_repeat_cta`,
        label: `Repeat of "${ctaRegion.cta_text}"`,
        from_index: -1,
        to_index: anchor + 1,
        action: 'added',
        new_copy: null,
        reason: plan.reasons[plan.repeat] ?? 'A visitor who reads this far has no action available without scrolling back.',
      });
    }
  }

  const shots = await renderPair({
    before: renderRegions(ids, false),
    after: afterRegions,
    hidden: plan.hidden,
    key: `${scan.scan_id.slice(0, 8)}-${(leak?.leak_id ?? 'general').slice(0, 8)}`,
  });

  const applicability: Applicability = {
    applicable: false,
    requires:
      Object.keys(plan.copy).length > 0
        ? 'Gradient has no render path on this site. Reordering needs the Tier 1 install (one markup attribute per region); the copy rewrites additionally need those regions handed over for content control.'
        : 'Gradient has no render path on this site. Shipping this needs the Tier 1 install — one markup attribute per region — after which the same change can be run as a measured experiment rather than a proposal.',
  };

  const proposal: RedesignProposal = {
    redesign_id: randomUUID(),
    scan_id: scan.scan_id,
    url: scan.url,
    surface_id: surfaceId,
    leak_id: leak?.leak_id ?? null,
    leak_title: leak?.title ?? null,
    summary: plan.summary,
    plan: regionPlan,
    order_before: [...ids],
    order_after: finalOrder,
    screenshots_before: shots.before as Record<Viewport, string>,
    screenshots_after: shots.after as Record<Viewport, string>,
    cta_position: ctaPosition,
    // Carried across, never re-derived. A proposal does not get to sound more
    // certain than the finding that motivated it.
    expected_effect: leak
      ? {
          point: leak.opportunity.point,
          low: leak.opportunity.low,
          high: leak.opportunity.high,
          basis: leak.opportunity.basis,
        }
      : null,
    validation: {
      passed: outcome.ok,
      rejections: outcome.rejections.map((r) => ({ stage: r.stage, code: r.code, message: r.message })),
      protected_regions: protectedRegions,
    },
    applicability,
    provider: completion.provider,
    rendered: shots.rendered,
    created_at: new Date().toISOString(),
    ms: Date.now() - started,
  };

  // Persist before returning, so the proposal has a shareable id and survives a
  // restart. Same reason scanUrl saves its report: a rendered artifact that only
  // exists in one response cannot be linked to or re-read.
  await getStore().saveRedesign(proposal);
  return proposal;
}
