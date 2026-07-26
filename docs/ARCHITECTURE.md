# Gradient — Architecture

How the autonomous growth loop is actually built. Every section is tagged **[MVP]** or **[VISION]**.

Rationale for each choice, and the alternative we turned down, lives in [DECISIONS.md](DECISIONS.md). This document describes the machinery.

---

## Contents

- [System shape](#system-shape-mvp)
- [Rendering: server-driven UI](#rendering-server-driven-ui-mvp)
- [The install ladder](#the-install-ladder-mvp)
- [Capture: owning the analytics layer](#capture-owning-the-analytics-layer-mvp)
- [Onboarding: the Growth Contract](#onboarding-the-growth-contract-mvp)
- [Clustering](#clustering-mvp)
- [Diagnosis](#diagnosis-mvp)
- [Generation](#generation-mvp)
- [Moat: generator/evaluator separation](#moat-generatorevaluator-separation-mvp)
- [Safety](#safety-mvp)
- [Experimentation](#experimentation-mvp)
- [Statistical honesty](#statistical-honesty-mvp)
- [Path A: cold-URL scan](#path-a-cold-url-scan-mvp)
- [Path B: instrumented](#path-b-instrumented-mvp)
- [Data model](#data-model-mvp)
- [Stack and local topology](#stack-and-local-topology-mvp)
- [Known gaps](#known-gaps-mvp)

---

## System shape [MVP]

```
┌─────────────┐   Tier 0: script tag        ┌──────────────────────────────────────┐
│  Customer   │   Tier 1: + surface/region  │        Gradient (Next.js :3000)      │
│   site      │────────────────────────────▶│                                      │
│  (:3001 in  │  POST /ingest (batched)     │  ingestion validator (Zod)           │
│   the demo) │◀────────────────────────────│  manifest resolver (composition)     │
└─────────────┘  GET /manifest/:surface     │  tree resolver     (content)         │
                 GET /tree/:region          │  clustering (nightly)                │
                                            │  diagnosis                           │
┌─────────────┐   POST /scan                │  generator ──▶ validation chain      │
│  Cold URL   │────────────────────────────▶│  Outcome Predictor (GBM)             │
│  (Path A)   │   Playwright crawl          │  approval gate (state machine)       │
└─────────────┘                             │  experiment engine                   │
                                            │  Pattern Ledger                      │
                                            └──────────────┬───────────────────────┘
                                                           │
                                              Supabase Postgres + pgvector
                                              (session pooler :5432)
```

Both entry paths — cold URL and instrumented SDK — converge on one artifact: the **semantic product graph**. Same node schema, same surface identifiers, same registry. That convergence is the reason Path A can produce a credible diagnosis with zero install, and the reason graduating to Path B is additive rather than a migration.

---

## Rendering: server-driven UI [MVP]

The SDK is a renderer, not a mutator. The backend hands down declarative artifacts; the SDK renders them. **It never DOM-patches a page it doesn't own.**

This is the single most consequential decision in the system. It's what makes an autonomous agent safe enough to let near production: every change is a declarative artifact we can lint before it renders, the blast radius is bounded by what the customer explicitly handed over, and reverting is re-serving the previous artifact rather than un-applying a mutation.

### Two capabilities, deliberately orthogonal

Gradient exercises control at two levels. They are separate mechanisms, separately governed, separately tiered.

| | **Composition control** | **Content control** |
| --- | --- | --- |
| **Governs** | order, visibility, and container layout of *regions* across a whole surface | the interior of a region you've handed over |
| **Artifact** | `CompositionManifest` | `ComponentTree` |
| **Your components** | stay yours — treated as opaque leaves that can be moved, hidden, or wrapped | replaced by a Gradient-rendered tree |
| **Fixes** | above-the-fold problems, funnel step order, section priority, sticky elements | copy, hierarchy inside a block, CTA styling, trust signals |
| **Example axis** | `region_order`, `cta_position`, `region_visibility` | `cta_copy`, `social_proof_placement`, `price_framing` |

The key insight: **you don't need to own a component's internals to move it.** Composition control is what lets Gradient fix a layout problem — the demo's planted leak is a CTA at 1,240px on an 844px viewport, and no amount of rewriting the button's interior moves it above the fold. Content control is what lets Gradient rewrite the button once it's there.

Most real wins are composition wins. The ledger reflects this: `cta_position × sticky_mobile_cta` is a composition pattern.

### What this does not mean

Worth stating plainly, because "server-driven UI" reads as a bigger imposition than it is:

- **Your framework is unaffected.** Next.js, React, Vue, Svelte, Rails, plain HTML — all fine. Gradient has no opinion about your stack, your routing, your data fetching, or your build.
- **"Framework-agnostic vanilla TypeScript" describes our SDK's implementation, not a requirement on you.** We wrote the core in vanilla TS precisely so it drops into any stack without a framework peer dependency.
- **Gradient does not render your product.** It does not fetch your data, own your handlers, or reimplement your components. Under composition control your `<ProductGallery>` is a black box we can reposition and nothing more.
- **Nothing outside a declared surface is touched.** Ownership is granted by you, per region, and revoked by deleting a wrapper.

The alternative — Gradient rendering the entire page from one tree — was rejected. It would require us to own your data binding and reimplement your components per page, which is a migration onto our platform rather than an install. See [DECISIONS D-33](DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp). Full-surface Gradient-owned pages exist only for [bridge pages](ROADMAP.md#bridge-pages-vision), which are ours to begin with — **[VISION]**.

### Composition control

You declare a surface and name its regions. Your components go inside them, unchanged.

```tsx
// app/products/[slug]/page.tsx — your React component, your data fetching
import { GradientSurface, GradientRegion } from '@gradient/react';

export default function ProductPage({ product }) {
  return (
    <GradientSurface id="lumen.pdp">
      <GradientRegion id="pdp.gallery"><ProductGallery images={product.images} /></GradientRegion>
      <GradientRegion id="pdp.title"><h1>{product.title}</h1></GradientRegion>
      <GradientRegion id="pdp.price"><Price value={product.price} /></GradientRegion>
      <GradientRegion id="pdp.cta.add_to_cart"><AddToCartButton product={product} /></GradientRegion>
      <GradientRegion id="pdp.reviews"><Reviews productId={product.id} /></GradientRegion>
    </GradientSurface>
  );
}
```

The server resolves a manifest for `(surface_id, viewport, cluster, arm)`:

```ts
// packages/schema/src/composition.ts
export const RegionLayout = z.object({
  position: z.enum(['inline', 'sticky_bottom', 'sticky_top']).default('inline'),
  span:     z.enum(['auto', 'full']).default('auto'),
}).strict();

export const CompositionManifest = z.object({
  manifest_id: z.string().uuid(),
  surface_id:  z.string(),                       // 'lumen.pdp'
  viewport:    z.enum(['mobile', 'tablet', 'desktop']),
  order:       z.array(z.string()),              // region_ids, in render order
  hidden:      z.array(z.string()),              // region_ids omitted this arm
  layout:      z.record(RegionLayout),           // keyed by region_id
  arm_id:      z.string().uuid().nullable(),
}).strict();
```

```json
{
  "surface_id": "lumen.pdp",
  "viewport": "mobile",
  "order": ["pdp.gallery", "pdp.cta.add_to_cart", "pdp.title", "pdp.price", "pdp.reviews"],
  "hidden": ["pdp.badge.promo"],
  "layout": { "pdp.cta.add_to_cart": { "position": "sticky_bottom", "span": "full" } }
}
```

That manifest moves the CTA from position 4 to position 2 on mobile, or pins it to the bottom of the viewport. Either fixes the planted leak. Neither requires Gradient to know what an add-to-cart button does.

**Invariants the manifest must satisfy** (enforced in the validation chain, not by convention):

- `order` ∪ `hidden` must exactly equal the set of regions the SDK declared. A region the server has never heard of renders in its declared position; a region the server drops silently is a bug, so the check is bidirectional.
- Every `layout` key must appear in `order`.
- Composition constraints from the registry must hold — see [Safety](#safety-mvp).

**Unknown-region behaviour:** if the customer adds a region the server hasn't seen, it renders inline in declared position and is reported for registration. New markup never disappears.

### Content control

For regions handed over entirely, the server sends a `ComponentTree` and the SDK renders it in place of the region's children.

### Component tree schema

One node type. Recursive. Shared Zod schema across SDK, ingestion, LLM output validator, and dashboard types.

```ts
// packages/schema/src/tree.ts
export const NodeRole = z.enum([
  'container', 'heading', 'text', 'image', 'cta',
  'price', 'badge', 'input', 'list', 'list_item',
  'trust_signal', 'nav', 'unknown',
]);

export const TreeNode: z.ZodType<TreeNodeT> = z.lazy(() => z.object({
  node_id:     z.string(),                  // stable within a tree
  semantic_id: z.string().nullable(),       // e.g. 'pdp.cta.add_to_cart'
  role:        NodeRole,
  props:       z.record(z.unknown()),       // role-constrained downstream
  style_tokens: z.array(z.string()),        // brand tokens only, never raw CSS
  children:    z.array(TreeNode),
}));

export const ComponentTree = z.object({
  tree_id:     z.string().uuid(),
  surface_id:  z.string(),                  // 'lumen.pdp'
  provenance:  z.enum(['dom_derived', 'gradient_owned']),
  viewport:    z.enum(['mobile', 'tablet', 'desktop']),
  root:        TreeNode,
  captured_at: z.string().datetime(),
});
```

### Dual provenance, one schema

| `provenance` | Produced by | Used for | Renderable? |
| --- | --- | --- | --- |
| `dom_derived` | Tier 0 SDK walk, or Playwright crawl (Path A) | observation, diagnosis, opportunity sizing | no — read-only |
| `gradient_owned` | generator output, validated | control, live variants | yes |

Same type, one discriminator. A `dom_derived` tree can be *diffed against* a `gradient_owned` proposal, which is how the dashboard shows "here's your current PDP, here's the proposed one" before a single region exists.

A `dom_derived` tree also carries the observed **document order** of its top-level blocks, which is what lets Path A and Tier 0 propose composition changes read-only: we know where the CTA currently sits and how far down the page it is.

### Framework integration

Composition control and content control have different integration costs, and the difference is worth being precise about.

**Composition control in React is a children reorder.** `GradientSurface` maps over its children, reads `region_id` from each `GradientRegion`, and renders them in manifest order with `region_id` as the React `key`. That's React reordering its own subtree — component identity is preserved by key, state survives the move, no `ref` mounting, no DOM stomping, no hydration mismatch. It is an ordinary React operation.

**Region detection is structural, through props — not component identity.** This is worth stating because the obvious implementation is broken in two compounding ways. `GradientRegion` is wrapped in `memo()`, and `memo()` returns an object rather than a function, so a `typeof === 'function'` check rejects every region. More fundamentally, a page like `app/products/[slug]/page.tsx` is a **server component**: its region children cross the RSC boundary and arrive as client-reference objects, with no static marker on them at all. Props survive that serialisation; module identity does not.

Both failures are silent in the worst possible way — unrecognised regions fall through to passthrough rendering, so the page looks completely correct while no manifest is ever requested and composition control is inert. So the surface publishes `data-gradient-regions="N"`, the count it actually recognised, and warns in the console when that count is zero with children present. A capability that can fail invisibly needs to announce itself.

Server rendering: the manifest is fetched server-side where possible so first paint is already correct. Where the manifest depends on a cluster only resolvable client-side, the surface renders in declared order and reorders on hydration, with a `hidden`-region flash suppressed by rendering hidden regions as `hidden` attributes rather than omitting them. Reordering after paint is a visible shift, so this is a real cost — see [Known gaps](#known-gaps-mvp).

**Content control has a genuine ownership conflict.** Replacing a region's interior means Gradient-managed DOM inside a tree React believes it owns. The pattern is a `ref`-mounted container that React renders empty, with `suppressHydrationWarning`, and the region memoized so the parent's re-renders don't reconcile into it. That constraint is real and it's why content control is the narrower of the two capabilities.

**Distribution.** The vanilla core is the single source of truth. `@gradient/react` is a thin official wrapper over it — roughly a hundred lines, no logic of its own — and it is the **recommended Tier 1 path for React and Next.js**, which is most of the market we're selling into. For non-React sites the vanilla SDK performs composition by moving declared region elements within their surface container, which is a bounded, declarative reordering of nodes the customer registered, never an edit to their interiors. See [DECISIONS D-34](DECISIONS.md#d-34-gradientreact-is-the-recommended-tier-1-path-mvp).

### Runtime

- Core is framework-agnostic vanilla TypeScript. No framework peer dependency in the core.
- Bundled with **tsup**, shipped from one source as a `<script>` tag (IIFE, for Tier 0 and teams without a build step) and an npm package (ESM + CJS). `@gradient/react` ships alongside as a separate optional entry point.
- Content rendering is direct DOM construction from the tree inside the region element. Style comes only from `style_tokens` resolved against `brand_constraints` — the generator cannot emit arbitrary CSS.
- Composition rendering never writes styles either. `position: sticky_bottom` resolves to a Gradient-owned container class, not to inline CSS the generator authored.

---

## The install ladder [MVP]

### Tier 0 — Observe

```html
<script src="http://localhost:3000/sdk/g.js" data-key="pk_lumen_demo" async></script>
```

Zero migration. On load the SDK:

1. Registers the session, resolves cold-start cluster proxies (device, referral, landing page).
2. Walks the DOM and emits a `dom_derived` component tree per viewport class, including observed document order of top-level blocks.
3. Starts semantic autocapture.

Everything read-only works on day one: **scan, diagnose, rank, hypothesize.** You get a ranked list of leaks and proposed changes — composition and content both — with predicted lift, and you have changed nothing.

What Tier 0 cannot do is ship.

### Tier 1 — Adopt Regions

Wrap the surface, name the regions. Your components stay inside them.

```tsx
<GradientSurface id="lumen.pdp">
  <GradientRegion id="pdp.gallery"><ProductGallery images={product.images} /></GradientRegion>
  <GradientRegion id="pdp.cta.add_to_cart"><AddToCartButton product={product} /></GradientRegion>
  ...
</GradientSurface>
```

Or without a build step:

```html
<div data-gradient-surface="lumen.pdp">
  <div data-gradient-region="pdp.gallery">...your existing markup...</div>
  <div data-gradient-region="pdp.cta.add_to_cart">...your existing button...</div>
</div>
```

Two capabilities unlock, and they unlock separately:

- **Composition** is available for every declared region immediately. The SDK fetches the `CompositionManifest` for `(surface_id, viewport, cluster, arm)` and renders your regions in that order and layout.
- **Content** is available per region, opt-in, when you leave a region empty or mark it `data-gradient-content="own"`. Then the SDK renders a `ComponentTree` in place of its children.

Now the loop closes: proposals can become live experiments.

**Honest about the install cost.** This is a bigger ask than the one-line slot model it replaces — a wrapper plus an id per region is a real diff on the page. What it buys is the ability to fix layout problems, which is where most funnel leaks actually live. It still requires no repo access, no codegen, no migration of component internals, and no change to your data fetching. And it's incremental: declare three regions and Gradient works on those three.

**Fallback contract:** if the manifest fetch fails, times out, or fails validation, regions render in **declared order** — the order you wrote in your source. If a content-owned region's tree fails, that region renders its declared fallback children. A Gradient outage degrades to your original page, not to a broken one.

### No Tier 2 in v1

No pull requests, no codegen against the customer's repo. See [ROADMAP § Tier 2](ROADMAP.md#tier-2--the-pr-graduation-rail-vision) — **[VISION]**.

This constrains the pitch, and the pitch is written to respect it: differentiation rests on automatic segmentation + automatic generation + composition control + the evaluator, **not** on "we ship real code." See [PITCH § Positioning](PITCH.md#positioning-sell-labor-not-tooling-mvp).

Composition control is what makes that honest rather than a consolation prize. Restructuring a mobile PDP so the CTA sits above the fold is a change a growth engineer would have opened a PR for, and Gradient does it without one.

---

## Capture: owning the analytics layer [MVP]

We own the analytics layer. We do not integrate PostHog.

The reason is not ideology. The loop needs events keyed to the same semantic identity that the generator writes against and the registry governs. A third-party event stream keyed to CSS selectors cannot close that loop — the join would break on the customer's next deploy, and we'd be debugging someone else's schema at the exact moment our decision quality depends on it.

### Semantic autocapture

Selector-based autocapture is fragile: `div.pdp > button.btn-primary` dies on a refactor and takes the historical join with it.

Instead:

1. First visit to a screen produces a screen fingerprint (structural hash of the `dom_derived` tree).
2. An LLM assigns **semantic roles** to nodes once: this is the add-to-cart CTA, this is the price, this is the trust signal.
3. The mapping is cached in `semantic_mappings` keyed by fingerprint. Subsequent sessions reuse it — no LLM call.
4. Events carry `semantic_id`. Markup can be refactored freely; as long as the semantics hold, the event stream and its history stay joined.

Re-fingerprinting on structural drift triggers one re-map, not one per session. Cost is O(screens × redesigns), not O(sessions).

### Structured events only

No session replay. Ever, as a product decision — replay is a compliance surface and a bandwidth cost that buys a human watching videos, which is precisely the labor we're replacing.

```ts
export const EventName = z.enum([
  'session_start', 'page_view', 'view',      'scroll_depth',
  'hover',         'click',     'form_focus','form_complete',
  'add_to_cart',   'begin_checkout', 'purchase',
]);

export const IngestEvent = z.object({
  session_id:  z.string().uuid(),
  surface_id:  z.string(),
  semantic_id: z.string().nullable(),
  name:        EventName,
  ts:          z.string().datetime(),
  viewport:    z.enum(['mobile','tablet','desktop']),
  scroll_pct:  z.number().min(0).max(100).optional(),
  value_cents: z.number().int().nonnegative().optional(),
  char_bucket: z.enum(['0','1-3','4-10','11-30','31+']).optional(),
  arm_id:      z.string().uuid().nullable(),
}).strict();   // ← unknown keys REJECTED, not stripped
```

### PII refused at the validator

`.strict()` is the policy, not a lint preference. **Unknown keys are rejected, not stripped.**

A stripping validator silently accepts a payload containing an email address and quietly discards it — which means a customer can ship a bug that sends us PII for a week and nobody finds out. A rejecting validator returns `422` with the offending key named, on the first event. The customer's integration fails loudly and immediately, which is the only failure mode that actually protects anyone.

Form events record **completion and a `char_bucket`**. Never values. There is no code path from the SDK to a form's `value`.

This is a live demo beat — see [PITCH § Beat 3](PITCH.md#beat-3--events-flowing-the-pii-refusal).

### Screenshots are server-side only

- Real sites → **Playwright**, local Chromium, 3 viewports.
- Component trees and generated variants → **our own renderer**, headless.

No `html2canvas`. Client-side rasterization is slow, inconsistent across browsers, silently wrong on cross-origin assets, and — decisively — it would ship pixels of the user's screen off the device. Server-side rendering of a tree we already have means the variant preview is generated from the same artifact that will be served live, so preview and reality cannot diverge.

### Transport

Batched POST, **500–1000 rows** per request, to `POST /ingest`. Flush on batch size, on interval, and on `visibilitychange`.

**Conversions flush immediately.** `add_to_cart`, `begin_checkout`, and `purchase` bypass the interval. A client-side route change is not an unload, so a queued conversion would sit there while the user navigates away — and a conversion event that never arrives is a decision made on wrong data.

**A batch carries many sessions, not one.** The SDK sends exactly one (its own), but a session produces roughly ten events, so a single-session envelope would cap a request at ten rows and make the 500–1000 figure unreachable — which would have forced the seeder onto a side channel. A session list keeps the seeder on the real endpoint at real batch sizes. Referential integrity is enforced at the boundary: an event whose session the batch never declared is rejected, because a row we cannot cluster or attribute to an arm is a row we cannot explain later.

### Operator endpoints [MVP]

Two actions are not ingestion and must not be reachable with a publishable key: writing to the Pattern Ledger, and resetting local state. Both sit behind `x-gradient-admin-token` (`GRADIENT_ADMIN_TOKEN`), and **neither grants CORS to any origin** — they are called from a terminal, so no browser should ever reach them.

- `POST /api/admin/ledger` — upsert `LedgerCell` rows. Note what the schema permits: no `tenant_id`, no free-text field. Even an operator with the token cannot write a customer's copy or tree into the ledger, because there is nowhere to put it. The pooling boundary is enforced by the type, not by the caller's restraint.
- `POST /api/admin/reset` — wipe and re-bootstrap. Refuses to run when `NODE_ENV=production`; a reset endpoint on a deployed instance is a data-loss button regardless of who holds the token. It exists because the file-backed store keeps state in process memory, so deleting `.cache/store.json` while the server runs does nothing — a footgun better solved with a route than with a restart mid-demo.

Inbound adapters for Heap / PostHog / Amplitude: **[VISION]**, see [ROADMAP](ROADMAP.md#analytics-inbound-adapters-vision).

### Ingestion authentication [MVP]

A publishable key is **public by construction** — it ships in a script tag. So the key authenticates nothing on its own. What makes it acceptable is the pair of bounds around it, and all three are enforced on `/ingest`, `/resolve`, and `/observe`:

| Mechanism | Behaviour |
| --- | --- |
| **Publishable key** | Resolved to a tenant on every request. Unknown or missing → `401 unknown_key`. |
| **Origin allowlist** | Checked against the `Origin` header **and** used to decide whether CORS echoes the origin at all. Off-allowlist → `403 origin_not_allowed`, with no `access-control-allow-origin` header. A stolen key is unusable from a foreign origin because the browser never gets permission to read the response, *and* the server refuses independently. |
| **Per-key rate limit** | Fixed one-minute window per key. Over cap → `429 rate_limited` with `retry-after`. A leaked key is a bounded nuisance rather than an open firehose. |

Requests with **no** `Origin` header (the seeder, server-to-server callers) are allowed through the origin check — a non-browser caller cannot be constrained that way — and remain bounded by the key and the rate limit.

**The one real caveat, stated plainly:** the rate-limit counter lives in process memory. That bounds a leaked key on a single local server, which is what this build needs. A multi-instance deployment needs a shared counter — Postgres with a short window, or Redis. The other two mechanisms have no such limitation.

---

## Onboarding: the Growth Contract [MVP]

Onboarding is a chat. Its output is not a transcript — it's a typed artifact.

```ts
export const GrowthContract = z.object({
  contract_id: z.string().uuid(),
  tenant_id:   z.string().uuid(),
  goal_metric: z.object({
    name:      z.string(),            // 'add_to_cart_rate'
    surface_id: z.string().nullable(),
    direction: z.enum(['increase','decrease']),
  }),
  guardrail_metrics: z.array(z.object({
    name:               z.string(),   // 'checkout_completion_rate'
    direction:          z.enum(['increase','decrease']),
    rollback_threshold: z.number(),   // relative degradation that trips rollback
  })).min(1),                         // at least one counter-metric, enforced
  registry_overrides: z.array(z.object({
    semantic_id: z.string(),
    tier:        z.enum(['FROZEN','PROTECTED','FREE']),
  })),
  brand_constraints: z.object({
    tokens:         z.record(z.string()),
    tone:           z.string().nullable(),
    forbidden_claims: z.array(z.string()),
  }),
  autonomy_level: z.enum(['PROPOSE_ONLY','APPROVE_TO_LIVE','AUTO_LIVE']),
  horizon_days:   z.number().int().min(1).max(60),
});
```

**Everything downstream reads the contract, never the transcript.** The generator, the evaluator, the gate, the experiment engine, and the rollback watcher all take `contract_id`. The conversation is a UI for producing a contract; it has no authority of its own. That's what makes the system auditable — you can answer "why did it do that?" by reading one row.

**"Infer first, confirm second, ask last."** The chat proposes a full contract from what we already observed (surfaces, funnel shape, baseline metrics), shows it, and asks the user to correct it. Open-ended questions are the last resort, not the first move. `min(1)` on `guardrail_metrics` means a user cannot omit their way out of a counter-metric — if they don't name one, we propose one and they must accept or replace it.

`horizon_days` is capped at 60 because an experiment without an end is a decision that never gets made.

---

## Clustering [MVP]

### Segment-level, explicitly not per-user

Three grounds, in order of how much they matter:

1. **Statistics.** n=1 cannot reach significance in a 10–15 day window. Per-user personalization that claims measured lift is claiming something it cannot measure. See [Statistical honesty](#statistical-honesty-mvp).
2. **Compliance.** A segment decision is auditable — "mobile social-referral sessions saw variant B" is a sentence you can put in a DPA. Individual behavioural profiling is a materially larger compliance surface for materially less measurable benefit.
3. **Competitive.** Dynamic Yield and Intellimize have *humans* define the segments and *humans* hand-design the variants. Here both halves are automatic. The interesting axis isn't granularity, it's who does the work.

### Method

- **k-means, k=3, fixed and tunable.** Auto-selection of k is out of scope — see [ROADMAP](ROADMAP.md#dynamic-cluster-count-selection-vision).
- Features: device class, referral class, session duration bucket, product views, sort/filter usage, max scroll depth, time-to-first-add.
- **Human-legible labels with visible signatures.** Every cluster gets a name and the feature signature that earned it, rendered in the dashboard. An unnamed cluster is not a finding, it's a number.
- **Cold start from cheap proxies** — device, referral, landing page — assigned at `session_start`, then refined after N interactions once real behavioural features exist.

### Two cadences, deliberately separate

| Job | Cadence | Why |
| --- | --- | --- |
| Recompute cluster *definitions* (centroids, labels) | **nightly** | centroids drifting mid-experiment would silently redefine the population being measured |
| Re-evaluate a session's *assignment* | **per session**, on new evidence | a Quick Browser who starts price-sorting is a Comparison Shopper now |

Assignment history is retained, so an experiment analyzes the cluster a session was in **at assignment time**. Otherwise reassignment leaks into the results.

---

## Diagnosis [MVP]

Per cluster, per surface: build the funnel from semantic events, find the largest drop, and attribute it to a node in the tree — or to that node's **position** in the surface.

The attribution step is what makes it actionable. "Mobile users drop on PDP" is a dashboard finding. "71% of mobile sessions never reach `pdp.cta.add_to_cart`, which renders at 1,240px on an 844px viewport" is a work order — it names the node, the mechanism, and therefore the `variation_axis` to generate against.

Diagnosis also classifies which **capability** the leak calls for, because that determines what can be generated against it:

| Mechanism | Capability | Example axis |
| --- | --- | --- |
| the element is never reached, or reached too late | composition | `region_order`, `cta_position` |
| the element is reached but not acted on | content | `cta_copy`, `price_framing` |
| a section distracts or competes | composition | `region_visibility` |
| the element is reached but not understood | content | `social_proof_placement` |

The planted demo leak is a reach failure, so it is a **composition** diagnosis. That classification is what stops the generator from producing twelve copy variants for a problem copy cannot fix.

Diagnosis emits a typed `diagnosis` row: cluster, surface, funnel step, magnitude, suspected node, mechanism, capability, and an opportunity estimate. Opportunity = structural heuristic × ledger prior, **with the uncertainty interval shown**, never a single-point number.

---

## Generation [MVP]

The LLM writes JSON — a `CompositionManifest` or a `ComponentTree`. Never code, never CSS.

Prompt inputs: the current manifest and tree, the diagnosis and its capability classification, the cluster signature, `brand_constraints`, registry tiers and composition constraints for everything in scope, and the ledger priors for `surface_type × cluster_archetype × variation_axis`.

Generation is **axis-labelled**: each candidate declares its `variation_axis` and the `pattern` it instantiates. Axes span both capabilities:

- **Composition axes** — `region_order`, `cta_position`, `region_visibility`. Patterns like `sticky_mobile_cta`, `cta_above_fold`, `defer_reviews`.
- **Content axes** — `cta_copy`, `social_proof_placement`, `price_framing`. Patterns like `urgency_copy`, `inline_trust_badges`.

Unlabelled variants would be unlearnable — the ledger is keyed on the axis, so an unlabelled candidate teaches nothing even if it wins.

A candidate is one artifact of one kind. We do not generate simultaneous composition and content changes for the same diagnosis, because the resulting win would be unattributable to an axis and therefore unlearnable. Sequencing them is two experiments.

N candidates per diagnosis (12 in the demo). All N go through the validation chain; survivors go to the Outcome Predictor.

**Provider adapter.** Every model call goes through one interface with disk caching by prompt hash, on from the very first call. Two reasons: the same prompt costs nothing twice during development, and the demo can run entirely from cache if the venue wifi dies.

```ts
interface LLMProvider {
  complete(req: { prompt_hash: string; messages: Message[]; schema?: ZodSchema }): Promise<Result>;
}
```

---

## Moat: generator/evaluator separation [MVP]

The central strategic bet, expressed as architecture.

**The base model is a commodity.** It sits behind `LLMProvider`, it is swappable, and it gets better for free without us doing anything. Any moat built on prompt craft evaporates on the next model release. So we don't build one there.

The moat is the two components the model does not contain:

### 1. Pattern Ledger

Aggregated hierarchical posteriors, keyed by:

```
surface_type × cluster_archetype × variation_axis × pattern
```

Each row holds a posterior over effect size, a **sample count**, and a **heterogeneity** measure (how much the effect varies across tenants within the cell).

```ts
export const LedgerCell = z.object({
  surface_type:      z.string(),   // 'product_detail'
  cluster_archetype: z.string(),   // 'quick_browser'
  variation_axis:    z.string(),   // 'cta_position'
  pattern:           z.string(),   // 'sticky_mobile_cta'
  posterior_mean:    z.number(),
  posterior_sd:      z.number(),
  n_experiments:     z.number().int(),
  n_sessions:        z.number().int(),
  heterogeneity:     z.number(),   // between-tenant variance
});
```

**Aggregates, not anecdotes.** No tenant's tree, copy, or event rows are readable from the ledger — a cell is a distribution plus counts. This makes the cross-tenant pooling boundary **structural rather than a policy promise**: there is no query that returns another customer's content, because that content was never stored in the ledger in the first place. It's the difference between "we promise not to look" and "there is nothing to look at."

Hierarchical shrinkage does the rest of the work: a thin cell borrows strength from its parent (same axis, any archetype), and `heterogeneity` controls how much. High heterogeneity means the pooled prior is weak evidence for any individual tenant, and the predictor is told so rather than being allowed to over-trust it.

### 2. Outcome Predictor

A **gradient-boosted regressor. Not an LLM.** Features: tree-structural features of the candidate, cluster features, diagnosis features, and the ledger prior for the cell. Target: observed relative lift.

It does exactly three jobs:

1. **Rank** — cut N generated candidates to top-k, so we never spend traffic on the 9 of 12 that a cheap model already knows are weak.
2. **Seed** — supply the bandit with informative priors, so a decision needs less traffic to reach it.
3. **Calibrate** — log predicted vs actual for every shipped arm, producing a calibration curve.

Why not an LLM as the evaluator: we need a *number with a confidence interval*, trained on our own outcomes, cheap enough to score 12 candidates per diagnosis, and improving with our data rather than with someone else's release schedule. A GBM on ledger features is all four. An LLM asked to score its own output is none of them, and correlates its errors with the generator's.

That separation is the point. The generator is swappable and commoditizing. The evaluator is trained on outcomes only we have.

### How we know it's working

Two tracked metrics, on the dashboard, not in a slide:

- **Win rate** — of shipped top-k arms, what fraction beat control. Measures whether ranking earns its keep.
- **Time-to-decision** — sessions required to reach a decision. Measures whether prior-seeding earns its keep.

Both should improve as the ledger fills. If they don't, the moat isn't real and we'd rather find out from our own dashboard.

**Distillation** — fine-tuning a small generator on ledger-winning patterns — is **[VISION]**, explicitly gated on volume. See [ROADMAP](ROADMAP.md#ledger-maturation-vision).

---

## Safety [MVP]

Three independent mechanisms. Each one assumes the others might fail.

### 1. Registry tiers

Every semantic node and every region carries a tier, and a tier governs **both capabilities**.

| Tier | Meaning | Content | Composition |
| --- | --- | --- | --- |
| `FROZEN` | never touched | interior cannot change | cannot be moved, hidden, or relaid out |
| `PROTECTED` | changeable, human approval always required, autonomy cannot bypass | proposal only | proposal only |
| `FREE` | eligible for autonomous iteration at the contract's autonomy level | full | full |

Defaults are inferred (payment, auth, and legal surfaces default `FROZEN`) and then overridden explicitly by `registry_overrides` in the contract. In the demo, `checkout.cta.complete_purchase` is `FROZEN` and `pdp.cta.add_to_cart` is `FREE`.

**Composition constraints.** Tiers alone can't express relationships between regions, and relationships are where composition goes wrong. So the registry also holds structural constraints:

```ts
export const CompositionConstraint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pinned'),       region_id: z.string(), index: z.number().int() }),
  z.object({ kind: z.literal('precedes'),     region_id: z.string(), before: z.string() }),
  z.object({ kind: z.literal('not_hideable'), region_id: z.string() }),
  z.object({ kind: z.literal('same_viewport'),region_id: z.string(), with: z.string() }),
]);
```

Concretely, on Lumen's checkout: `checkout.summary` **precedes** `checkout.cta.complete_purchase`, and `checkout.total` is **not_hideable**. So even with the CTA left `FREE`, no manifest can put a purchase button above the order total or hide the price. These are inferred for known surface types and overridable in the contract.

This matters because a `FROZEN` *content* tier does not by itself stop a manifest from burying that node at the bottom of a page. Freezing an element's interior and freezing its position are different guarantees, and the registry now expresses both.

### 2. Validation chain on model output

Every candidate, in order, fail-fast:

```
1. schema conformance   → does it parse as ComponentTree or CompositionManifest?
2. completeness check   → (composition) order ∪ hidden == declared regions, exactly
3. registry tier check  → does it touch a FROZEN node or region, or a PROTECTED one
                          beyond proposal?
4. constraint check     → (composition) do all CompositionConstraints hold?
5. design lint          → accessibility (contrast, target size, labels,
                                        DOM order matches visual order)
                          hierarchy  (one h1, no heading skips, CTA prominence)
                          brand      (tokens only, no raw CSS, no forbidden claims)
                          layout     (composition only — render at 3 viewports and
                                      check for overflow, overlap, clipping,
                                      orphaned sticky elements)
6. retry or reject      → one repair attempt with the violation fed back; then reject
```

A model that produces malformed or unsafe output is expected, not exceptional. The chain is the reason we can let a model near a rendered surface at all. Rejections are recorded with their reason and shown in the UI — the count of rejected candidates is a feature, not an embarrassment.

**The layout lint is new work that composition control forces**, and it's worth being precise about what it can and cannot do. Document order carries meaning that reordering can silently break: CSS sibling selectors, grid placement, margin collapse, and — most importantly — **keyboard tab order and screen reader reading order**. So:

- **What it catches:** the candidate manifest is rendered server-side at all three viewports using our own renderer, and the result is checked for overflow, overlap, clipping, and sticky elements with no anchor. Reordering that changes DOM order also gets a focus-order check — visual order and tab order must still agree, which is WCAG 2.4.3 and the failure mode most likely to slip through.
- **What it cannot catch:** whether the new order *looks right*. A manifest can be geometrically valid and aesthetically wrong. That's what the approval gate is for, and it's the honest reason composition changes on `PROTECTED` regions stay human-approved regardless of autonomy level.

Full WCAG conformance still requires manual testing with assistive technology and expert review. The lint catches a specific, mechanical subset.

### 3. Approval gate as an explicit state machine

```
PROPOSED ──approve──▶ APPROVED ──launch──▶ LIVE ──┬──promote──▶ PROMOTED
    │                                              │
    └──reject──▶ (terminal)                        └──rollback──▶ REVERTED
```

- Persisted as rows in `gate_transitions`, with actor and timestamp. Not a boolean on the experiment.
- **Unskippable by omission.** There is no code path from generation to `LIVE`. A candidate with no gate record is `PROPOSED` by definition, and both the manifest resolver and the tree resolver refuse to serve an artifact whose arm is not `LIVE` — falling back to declared order and declared children respectively. Forgetting to configure the gate leaves the system safe rather than open.
- **Autonomy is opt-in and earned per surface, and separately per capability.** `AUTO_LIVE` is granted per `semantic_id` or `region_id`, only for `FREE` entries, and typically after that surface has produced correct decisions under supervision. It is never global and never a default. **Composition autonomy is granted separately from content autonomy** — a customer can let Gradient iterate copy unsupervised while still reviewing every layout change, which is the split most teams actually want, since a bad reorder is more visible than bad copy.
- `REVERTED` is reachable automatically by the guardrail watcher without a human.

---

## Experimentation [MVP]

- **Unit of analysis:** cluster-arm cell. 3 clusters × 2 arms = **6 cells**.
- **Minimum sample per cell**, enforced before any decision is offered. A cell below minimum reports "not yet decidable" rather than a p-value.
- **Fixed horizon or prior-seeded bandit. Never indefinite.** `horizon_days` from the contract bounds every experiment.
- **Bandit:** Thompson sampling, priors seeded from the Outcome Predictor. That's the mechanism behind time-to-decision improving as the ledger fills — a well-seeded arm needs less traffic to be distinguishable.
- **At least one counter-metric with auto-rollback.** The guardrail watcher evaluates `guardrail_metrics` against `rollback_threshold` continuously; a breach drives the state machine to `REVERTED` without human involvement. Enforced by `min(1)` in the contract schema.
- **Assignment** is sticky per session on `(session_id, experiment_id)`, and analyzed against the cluster the session held at assignment time.

Every completed experiment writes one `LedgerCell` update. That write is the loop closing.

---

## Statistical honesty [MVP]

The uncomfortable arithmetic, stated plainly because a judge who finds it themselves will discount everything else.

**The problem.** 3 clusters × 2 arms = 6 cells. Detecting a **10% relative lift on a 5% baseline** (5.0% → 5.5%) at 80% power, α=0.05, two-sided, needs **31,234 sessions per cell**. That's ~187k sessions per experiment. (That figure is computed by `requiredSamplePerCell` in `@gradient/schema`, and the dashboard reads the same function — the number in these docs and the number on screen cannot drift.) Most companies who need this product do not have that traffic in a 10–15 day window.

Anyone claiming per-cluster significance at hackathon-demo volumes is either running a very long experiment or misreporting. We do neither.

**Three mitigations, all designed in, none of them magic:**

1. **Target higher-baseline metrics first.** Required sample scales roughly with `(1-p)/p` for a fixed relative lift. Optimizing scroll-to-CTA reach at a 29% baseline is dramatically cheaper than optimizing purchase rate at 1.5% — and in the demo it's also where the actual leak is. Diagnosis therefore ranks opportunities by *detectability × impact*, not impact alone.
2. **Prior-seeded bandits.** A ledger prior shifts the question from "estimate this effect from scratch" to "update a prior." Traffic buys a decision rather than a full estimate. This does not repeal the arithmetic — it lowers the traffic needed to *act*, and the confidence in the effect size stays honestly wide.
3. **Cluster-agnostic until volume justifies splitting.** Default to a single pooled experiment (2 cells, not 6). Split by cluster only when per-cell volume supports it. Clusters remain useful for *diagnosis and targeting* even when the *decision* is pooled — which is most of the value, most of the time.

**CUPED scope.** CUPED reduces variance using pre-period data for the same unit. It therefore requires per-user pre-period observations, which we only have for **returning, identified users**. On a traffic mix dominated by first-touch anonymous sessions it does nothing. We apply it to the returning-user stratum and say so, rather than quoting a blanket variance reduction.

**What the demo shows.** Seeded volume (~8,570 sessions) is enough for k-means to genuinely separate three clusters and for the leak to be unambiguous, and is *not* enough for a 6-cell significance claim. The dashboard shows the pooled decision as decidable and the per-cluster cells as under-powered, with the required-n visible. Showing an under-powered cell honestly is a stronger demo beat than hiding it.

---

## Path A: cold-URL scan [MVP]

No install. Paste a URL.

1. **Playwright crawl**, local Chromium, bounded depth and page count.
2. **Screenshots at 3 viewports** (mobile 390×844, tablet, desktop), server-side.
3. **DOM → `dom_derived` component trees**, one per page per viewport class, plus a screen fingerprint.
4. **LLM inference** over trees + screenshots: business model, funnel, ICP hypotheses, and likely leaks.
5. **Opportunity estimate** from structural heuristics × ledger priors, **uncertainty shown honestly** as an interval with the driving assumptions listed.
6. **Authenticated screens noted as a gap.** The crawl sees the marketing and pre-auth funnel. Logged-in surfaces are absent, and the report says which ones we inferred but could not observe. Authenticated crawling is **[VISION]**.

Output is a semantic product graph — the same artifact Path B produces from real traffic, with inferred rather than measured edge weights. It is explicitly labelled as inferred.

**Demo risk.** This is the riskiest live moment (network + crawl + model, all on stage). Several URLs are pre-crawled and cached as fallback. See [PITCH § Beat 1](PITCH.md#beat-1--url-drop-growth-model).

---

## Path B: instrumented [MVP]

The Lumen storefront (`:3001`) with the SDK installed. Real events through the real ingestion path, cross-origin.

**Lumen** — a DTC store we build, in Next.js and React, using `@gradient/react` exactly as a customer would. Three surfaces: **Product Detail, Cart, Checkout**. Each declares a `GradientSurface` with named regions; component trees per screen.

Registry pre-wired: `checkout.cta.complete_purchase` = `FROZEN`, `pdp.cta.add_to_cart` = `FREE`. Composition constraints pre-wired too: `checkout.summary` **precedes** `checkout.cta.complete_purchase`, `checkout.total` is **not_hideable**.

Lumen's PDP regions, in declared order — the order that produces the leak:

```
pdp.gallery → pdp.title → pdp.price → pdp.description → pdp.specs
  → pdp.reviews → pdp.cta.add_to_cart        ← 1,240px down on mobile
```

**Seeded traffic**, engineered so k-means genuinely separates three personas — separable in feature space, overlapping in outcome, which is what makes the clustering a finding rather than a tautology:

| Cluster | Signature | Sessions | Add-to-cart |
| --- | --- | --- | --- |
| Quick Browsers | mobile, session < 45s, single product view, social referral | ~4,120 | 6.2% |
| Comparison Shoppers | desktop, 3+ product views, price-sort used, session > 4min | ~2,840 | 14.1% |
| Ready Buyers | direct/email referral, adds within 60s | ~1,610 | 31.4% |

Total ≈ **8,570 sessions**.

**Planted leak:** on mobile PDP, **71% of sessions never scroll to `pdp.cta.add_to_cart`**, which renders at **1,240px on an 844px viewport**. It concentrates in Quick Browsers, so the cluster view makes it visible and the pooled view partly masks it — the clustering earns its place in the demo.

**Seeding mechanics:** the generator POSTs over HTTP through the **real ingestion path** — same endpoint, same Zod validator, same auth, same CORS — batched **500–1000 rows** per request, pre-seeded before the demo. Nothing is inserted directly into the store. If the ingestion path is broken, seeding fails, which is exactly the alarm we want.

Measured on this build: **8,570 sessions and 113,501 events in 141 batches, 3.4 seconds.** Outcomes are planned with exact counts and then shuffled rather than drawn from per-session coin flips, because the rates get said out loud and a run that drifts by a few tenths turns a stated number into an approximation. A fixed PRNG seed makes every run identical.

**Conversions are drawn only from sessions that reached the CTA.** That is the mechanism, not a detail: a session that never saw the button cannot have clicked it, so the reach failure *causes* the conversion gap instead of merely correlating with it. The verification asserts zero impossible conversions.

**Ledger pre-seed:** a simulated experiment corpus populates the Pattern Ledger so priors are non-trivial on stage. It is **clearly labelled as seeded** in the schema (`source = 'simulated'`) and in the UI. Passing simulated priors off as real learning would be the one thing that could actually sink the pitch.

---

## Data model [MVP]

Supabase Postgres, Drizzle, `pgvector` enabled day one.

**Core**
- `tenants` — id, name, publishable_key, origin_allowlist
- `growth_contracts` — the typed contract; every downstream job carries `contract_id`
- `surfaces` — `surface_id`, `surface_type`, tenant
- `regions` — `region_id`, surface, declared_index, `content_owned` (bool), first_seen_at
- `registry_entries` — `semantic_id` or `region_id`, tier, `governs` (`content` | `composition` | `both`), source (`inferred` | `override`)
- `composition_constraints` — the `CompositionConstraint` rows, surface-scoped, source (`inferred` | `override`)

**Observation**
- `component_trees` — tree JSONB, `provenance`, viewport, `fingerprint`, observed document order
- `semantic_mappings` — fingerprint → node/role/semantic_id map (the autocapture cache)
- `sessions` — device, referral, landing page, derived features
- `events` — the `IngestEvent` rows
- `screenshots` — viewport, storage path, source (`playwright` | `renderer`)

**Segmentation**
- `clusters` — `cluster_archetype`, label, centroid, signature, computed_at (nightly)
- `cluster_assignments` — session, cluster, assigned_at, evidence stage (retains history)

**Decisioning**
- `diagnoses` — cluster, surface, funnel step, magnitude, suspected node, mechanism, **capability** (`composition` | `content`), opportunity interval
- `candidates` — `kind` (`composition` | `content`), the `CompositionManifest` or `gradient_owned` tree, `variation_axis`, `pattern`, validation result, rejection reason
- `composition_manifests` — the served manifests, keyed by `(surface_id, viewport, cluster, arm)`
- `predictions` — candidate, predicted lift + interval, then observed lift (the calibration record)
- `experiments`, `arms`, `cell_stats` — 6 cells per clustered experiment, 2 pooled
- `gate_transitions` — from_state, to_state, actor, ts

**Learning**
- `pattern_ledger` — the `LedgerCell` rows, plus `source` (`observed` | `simulated`)
- `pattern_embeddings` — pgvector, for ledger retrieval (**[VISION]**, table present in v1)

**RLS.** Policies are written and shown, scoped by `tenant_id`. **Honest caveat: the service role bypasses RLS**, and the server uses the service role. So in v1, tenant isolation actually rests on application-layer scoping plus the ledger being aggregates-only. RLS is defence in depth and a statement of intent for the multi-tenant build, not the thing currently doing the work. Saying otherwise would be a claim the architecture doesn't support.

---

## Stack and local topology [MVP]

Local only. Nothing deployed.

| Piece | Choice | Note |
| --- | --- | --- |
| Dashboard + API | Next.js, **:3000** | app router, server actions for the gate |
| Lumen | Next.js, **:3001** | genuinely cross-origin — CORS proves third-party install works |
| DB | Supabase cloud Postgres | **session pooler**, `aws-0-<region>.pooler.supabase.com:5432` |
| ORM | Drizzle + **`drizzle-kit push`** | not generate + migrate; schema churns fast in a hackathon |
| Vectors | `create extension vector` | day one, before schema push |
| Schemas | **Zod**, one package | shared by SDK / ingestion / LLM output validator / dashboard types |
| Crawl + shots | Playwright driving **system Chrome** (`channel: 'chrome'`) | 3 viewports |
| SDK build | tsup | script tag + npm from one source |
| UI | Tailwind + shadcn/ui + Recharts | |
| LLM | provider adapter, **disk cache by prompt hash from the first call** | |

**Playwright uses the system Chrome, not a downloaded Chromium.** `playwright install chromium` stalls at ~8MB on some networks, and an aborted download leaves a `__dirlock` in `~/.cache/ms-playwright` that makes every subsequent attempt hang with no output. `channel: 'chrome'` drives an already-installed Chrome instead, which removes a ~150MB download from setup and one more thing that can fail at a venue. If no system Chrome exists, `npx playwright install chromium` is the fallback — and clear the `__dirlock` first if a previous attempt was interrupted.

**Connection gotchas, learned the hard way and worth writing down:**
- The Supabase **direct** connection is **IPv6-only on the free tier** and fails on many ISPs. Use the pooler.
- If prepared-statement errors appear, switch to the **transaction pooler on :6543** with **`prepare: false`**.
- **Verify the pooler string connects from the machine before writing the Drizzle schema.** Discovering a connectivity problem after the schema exists is strictly more expensive than discovering it before.

`DATABASE_URL` in `.env.local`, gitignored.

**Fixture-fallback flag.** `GRADIENT_FIXTURES=1` serves every LLM call and every crawl from disk. Venue wifi failure degrades the demo instead of ending it.

---

## Known gaps [MVP]

| Gap | Status in v1 |
| --- | --- |
| ~~**Unauthenticated ingestion.**~~ | **Closed — built, not deferred.** Publishable key, origin allowlist, and per-key rate limiting are all enforced on `/ingest`, `/resolve`, and `/observe`. See [Ingestion authentication](#ingestion-authentication-mvp) for the mechanism and its one real caveat. |
| **Service role bypasses RLS.** | Documented above. Isolation currently rests on app-layer scoping + aggregates-only ledger. |
| **Authenticated screens invisible to Path A.** | Reported as unobserved rather than guessed. Auth crawling is **[VISION]**. |
| **6-cell significance at demo volume.** | Reported as under-powered with required-n shown. Pooled decision is the decidable one. |
| **CUPED limited to returning users.** | Scoped, not claimed generally. |
| **Ledger partly simulated.** | Labelled `source = 'simulated'` in schema and UI. |
| **No code-shipping rail.** | Tier 1 regions only. The pitch is written not to claim otherwise. |
| **k fixed at 3.** | Tunable constant; auto-selection is **[VISION]**. |
| **Reordering can shift layout after paint.** When the manifest can't be resolved server-side (cluster known only client-side), regions render in declared order and reorder on hydration. That's a visible shift. Mitigated by resolving server-side wherever the cluster is inferable from request headers, and by rendering hidden regions as `hidden` rather than omitting them — but not eliminated. | Known, accepted for v1. |
| **The layout lint checks geometry, not taste.** It catches overflow, overlap, clipping, orphaned sticky elements, and focus-order/visual-order divergence. It cannot tell you a valid ordering looks wrong. | Known. That's what the approval gate is for, and why `PROTECTED` composition stays human-reviewed. |
| **Tier 1 install is larger than a single line.** A surface wrapper plus a region id per child. | Deliberate trade for composition control. Stated in [PITCH § How hard is install](PITCH.md#how-hard-is-install). |
| **Composition control cannot restyle inside your components.** We can move `<Reviews>`; we cannot change what's in it unless you hand that region over for content control. | By design — that boundary is what keeps your components yours. |
