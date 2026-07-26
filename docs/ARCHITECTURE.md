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
- [Redesign proposals for a crawled site](#redesign-proposals-for-a-crawled-site-mvp)
- [The public surface](#the-public-surface-mvp)
- [Path B: instrumented](#path-b-instrumented-mvp)
- [Data model](#data-model-mvp)
- [Stack and local topology](#stack-and-local-topology-mvp)
- [Dashboard](#dashboard-mvp)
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

`horizon_days` is capped at 60 because an experiment without an end is a decision that never gets made.

### "Infer first, confirm second, ask last" is enforced by construction [MVP]

Prompt wording cannot guarantee an ordering. `packages/engine/src/onboarding.ts` gets it from the shape of the code instead:

1. **`inferDefaults()` builds a complete, valid draft before any model call**, from the observed surfaces (`Store.surfacesFor`), the registry, and an optional `ScanReport`. If the operator says nothing at all, there is still a contract.
2. **Turn 0 makes no model call whatsoever.** `turns.length === 0` returns that draft with `provider: 'inferred'`. Calling a model to restate an inference it did not make adds latency and a failure mode for nothing.
3. **The model can only revise.** `mergeDraft()` merges field by field onto the baseline and keeps the baseline wherever the model's value is missing or invalid. The model cannot delete a guardrail, blank a goal, invent a `surface_id` or `semantic_id`, or escalate autonomy by omission.
4. **`open_questions` is capped at 3** in code as well as in the schema. That cap is the mechanism behind "ask last".

The `/onboarding` page computes turn 0 **on the server before rendering**, so the contract is populated the moment the operator arrives. An empty chat that then fetches its first message would contradict the claim visually even with the engine behaving correctly.

**What gets inferred, and why those defaults:**

- **Goal surface priority is `product_detail > listing > landing > cart > checkout`** — deliberately *not* checkout, which sounds more valuable but is the most-frozen surface and the smallest population.
- **Exactly one guardrail is always proposed, at a 3% rollback threshold.** `min(1)` in the schema means nobody can omit their way out of a counter-metric.
- **Anything matching `/payment|complete_purchase|place_order|pay|total/` is frozen by default.** A wrongly frozen button costs an experiment; a wrongly free one costs a checkout.
- **`autonomy_level` starts at `APPROVE_TO_LIVE` with zero grants.** Autonomy is opt-in and earned per surface, so it cannot arrive as a default.
- **Brand tone is inferred from a scan's `value_proposition`** when a scan seeded the session — which is how Path A feeds Path B.

**Two guards inside `mergeDraft` worth naming:** `rollback_threshold` is clamped to `[0.005, 1]`, so a model cannot propose a threshold too small to ever trip; and an `AUTO_LIVE` grant on a non-`FREE` registry entry is **dropped**. The launch-time gate check would catch that anyway, but a draft displaying `AUTO_LIVE` on a FROZEN button would be a lie on the very screen the operator is approving.

**Committing applies the registry.** `commitContract()` validates through `GrowthContract.parse`, persists, and then writes `registry_overrides` into the registry with `source: 'override'`. A contract that said an element was FROZEN while the registry still said FREE would be a contract nobody enforces, because the validation chain consults the registry, not the contract. The API and the UI both return requested tier versus actual tier afterwards, as proof the write happened rather than an assurance that it did.

**Commit requires the draft in the request.** Re-deriving it server-side could produce a contract that differs from the one on screen, which would mean the operator approved one thing and got another.

**The UI talks to the engine through server actions, not through `/api/onboard`.** That route is admin-guarded, so a browser calling it would need the operator token shipped into client JavaScript. The HTTP route stays for scripted use.

**The asymmetry between the two routes is deliberate:** `/api/scan` is public because it reads a public page and changes nothing. `/api/onboard` is admin-guarded because it writes the contract governing which elements may be changed and whether a human is required.

**Measured.** Turn 0: `provider = 'inferred'`, goal `add_to_cart_rate` on `lumen.pdp`, guardrail `checkout_completion_rate` at ±3%, three FROZEN checkout entries, `APPROVE_TO_LIVE`, 14 days, zero open questions. One turn of *"Keep it to 8 days and roll back if checkout drops 2%. I care about revenue too."* → `horizon_days` 8, thresholds ±2% and ±3%, a second guardrail, `confirmed_fields` gains `horizon_days` and `guardrail_metrics`, autonomy unchanged. Commit → contract active and all three checkout entries actually FROZEN in the registry. The live model volunteered its own inference and invited correction: *"I've set a 3% drop as the default trigger for revenue since you didn't specify one — let me know if you'd rather adjust that."*

---

## Clustering [MVP]

### Segment-level, explicitly not per-user

Three grounds, in order of how much they matter:

1. **Statistics.** n=1 cannot reach significance in a 10–15 day window. Per-user personalization that claims measured lift is claiming something it cannot measure. See [Statistical honesty](#statistical-honesty-mvp).
2. **Compliance.** A segment decision is auditable — "mobile social-referral sessions saw variant B" is a sentence you can put in a DPA. Individual behavioural profiling is a materially larger compliance surface for materially less measurable benefit.
3. **Competitive.** Dynamic Yield and Intellimize have *humans* define the segments and *humans* hand-design the variants. Here both halves are automatic. The interesting axis isn't granularity, it's who does the work.

### Method

- **k-means, k=3, fixed and tunable.** Auto-selection of k is out of scope — see [ROADMAP](ROADMAP.md#dynamic-cluster-count-selection-vision).
- Features: device class, referral class, session duration, product views, sort/filter usage, max scroll depth, time-to-first-add. All derived from the event stream, never from anything a label declared — otherwise clustering would be rediscovering its own input.
- **Features are z-scored.** `duration_s` spans hundreds while `used_sort_or_filter` is 0 or 1; without normalisation duration alone decides every assignment and the other six features are decoration.
- **Seeded k-means++ init, no `Math.random` anywhere.** `cluster_archetype` is a Pattern Ledger key, so a run that partitioned differently would fragment a tenant's own history.
- **Empty clusters are reseeded** on the point furthest from its centroid, rather than silently returning fewer than k clusters.
- **Archetype mapping is derived from the centroid**, not from cluster index. k-means returns clusters 0/1/2 in an arbitrary order that changes with the data, so each centroid is scored against each archetype's profile and assigned greedily, highest-confidence first. This is the step that makes the archetype usable as a ledger key.
- **Mean silhouette is computed and reported, but never used to choose k.** A poor silhouette is a warning worth surfacing; letting it change k would undermine the ledger keyspace. Sampled, because the exact computation is O(n²) and n is ~8,600.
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
  complete<T>(req: { task: string; messages: Message[]; schema?: ZodSchema }): Promise<CompletionResult<T>>;
}
```

Anthropic, OpenAI, and any OpenAI-compatible gateway are all thin backends, because that is all a backend should be. Caching, JSON extraction, and schema validation live in the adapter, so swapping providers cannot change behaviour. Resolution order: an explicit `GRADIENT_FIXTURES=1` beats everything (its whole purpose is to be reachable when the network is not), then a configured **local gateway**, then an explicitly preferred vendor, then whichever key exists, then fixtures. **A missing key falls back to fixtures rather than throwing** — a freshly cloned repo should run. A *partial* gateway config warns instead of falling through silently, because a run that looks like it consulted a model and did not is worse than an error.

#### The commodity claim, tested [MVP]

"The base model is a commodity, swappable behind an adapter" was an untested assertion until a second provider was wired in. It is now a measured one: generation runs against a **local OpenAI-compatible gateway** (`GRADIENT_LLM_BASE_URL` / `_API_KEY` / `_MODEL`) with no vendor credential in the repo and no dependency on reaching a vendor API from the venue. `claude-sonnet-5` behind that gateway produced **12 of 12 valid composition candidates**, layout measured in a real browser, 36 screenshots, in 104s cold and 12s warm from the disk cache.

Three things broke on first contact with a real model, and all three were our bugs rather than the model's.

**The prompt never stated the output shape.** It described the rules in prose and named no field. Fixtures are written against the schema by definition, so the omission was invisible for the entire build. The first real response contained twelve entirely sensible ideas in an invented shape: no `kind`, no `rationale`, the manifest flattened to the candidate's top level, and its own layout vocabulary — `position: "sticky", anchor: "bottom"` where the schema says `position: "sticky_bottom"`. All twelve were rejected. The chain worked perfectly and the output was worthless, which is the lesson: **a schema the model is never shown is a schema the model will not hit.** The system prompt now carries the exact shape and a worked example, and the machine-readable context carries the legal enum values (`node_roles`, `layout_positions`) — the model had also produced role `trust_badge` where the enum says `trust_signal`, which is obviously what it meant and still invalid.

**Schema failure was an exception, not a rejection.** The chain's documented first step is "schema conformance → retry or reject", and it had never run: a strict parse of the whole batch threw straight out through the HTTP handler as a 500. Now the *envelope* is validated permissively — a real model will echo `surface_id` back at the top level, and that should not discard eleven good candidates — and each candidate is checked individually, so a malformed one becomes a recorded rejection at stage `schema` with the offending field named. There is also exactly one repair retry that quotes the validation errors back to the model. One, not a loop: a model that cannot produce the shape when handed its own errors will not find it on the fourth attempt.

**A provider failure surfaced as a stack trace.** Generation calls out to a model, so timeouts, gateway errors, and prose-only responses are normal operating conditions. `/api/admin/generate` now returns **502 with the reason named** and a hint to set `GRADIENT_FIXTURES=1`, rather than an unhandled 500.

#### Why the demo still runs on fixtures [MVP]

With the prompt fixed, the real model produced **no invalid candidates at all** on the PDP surface. That is a good result for the model and a bad one for the demo, because two of the pitch's beats are rejections — and [a generator that only emits valid output leaves the chain untested](#what-the-chain-actually-rejected-mvp).

So the two paths are kept for different jobs, and the difference is stated rather than blurred:

| | Fixtures | Live gateway (`claude-sonnet-5`) |
| --- | --- | --- |
| PDP composition | 11 valid / 1 rejected | **12 valid / 0 rejected** |
| Checkout content | 0 valid / 9 rejected, `registry_tier/frozen_touched` | 0 valid / 9 rejected, `completeness/region_not_content_owned` |
| Evaluator veto | fires on `urgency_copy` | does not fire — the model never proposed it |
| Determinism | exact, every run | exact once cached; first call varies |
| Time | instant | 104s cold, 12s warm |

The checkout row is worth reading closely. Both providers are refused, for **different reasons at different stages**, and both are correct. Fixtures deliberately touch the FROZEN `checkout.cta.complete_purchase` and die at the registry check. The real model instead proposed *content* for that region — which was never handed over for content control at all — so it dies one stage earlier at ownership. Fail-fast ordering means the tier check never runs, and it does not need to: there are two independent reasons that change cannot ship.

The gateway is configured and active in this build, so generation is genuinely model-driven. **Set `GRADIENT_FIXTURES=1` before rehearsing or presenting** the two rejection beats and the evaluator veto, because those depend on a generator that deliberately emits invalid output. The numbers quoted in [PITCH § Beat 5](PITCH.md#beat-5--registry-generation-and-two-rejections) are fixture numbers, and that is a claim about the validation chain, not about the model.

**Validate before caching.** Caching malformed output would make a transient bad response permanent and every later run would inherit it.

**The fixture generator is not a canned blob.** It reads the same machine-readable `<context>` block the real prompt carries — declared regions, registry tiers, brand tokens, forbidden claims — and synthesises candidates against the actual surface. It also generates candidates that *should* fail on purpose: a manifest that drops a region, one that pins two stickies to the same edge, one that reaches for a `FROZEN` entry, copy containing a forbidden claim, and an unlabelled CTA. A generator that only ever produced valid output would leave the validation chain untested, which is the opposite of useful.

**Determinism, measured.** A repeated generation is served from the disk cache with an identical prompt hash and produces an identical valid/rejected split. The demo's two rejections land in the same place every run.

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

#### The circularity trap, and how the predictor avoids it

The obvious implementation trains a model on ledger cells with the ledger prior as a feature. That teaches it the identity function and produces a confident, useless number.

So **the GBM never predicts lift directly. It predicts the residual** — what the prior gets wrong, from candidate-specific structural features. Final prediction is `prior + learned correction`.

One consequence has to be stated rather than hidden: with no observed outcomes there is no residual to learn, so the predictor is **honestly prior-only**. It reports `mode: 'prior_only'` and `training_rows: 0` rather than implying a model it does not have. Below 24 observed outcomes it does not train at all.

18 features, spanning the prior (mean, sd, n, shrinkage), the axis and capability, the diagnosis (magnitude, detectability), and the candidate's own structure (does it move the target toward the top, by how many positions, how much order churn, how many regions hidden, is anything sticky, label length, token count).

#### Measured [MVP]

On the seeded Lumen data, ranking 11 surviving candidates for the quick-browser reach diagnosis:

| | Prior-only (cold start) | GBM (trained) |
| --- | --- | --- |
| Mode reported | `prior_only`, 0 training rows | `gbm`, 162 training rows |
| Mean absolute error | 13.98pp | **0.73pp** |
| Top-3 predictions | 19.3% / 19.3% / 19.3% | 45.4% / 40.6% / **35.8%** |

The middle row is the moat claim, tested: the residual model beats using the prior alone by a factor of nineteen on this corpus.

The bottom row is the subtler result. Prior-only assigns **the same score to every candidate sharing a pattern** — three `sticky_mobile_cta` variants tie at 19.3%, so ranking is arbitrary among them. The trained model separates them, because structural features distinguish a sticky CTA moved to position 2 from one left at position 7. Learned feature importance, in order: `is_composition`, `target_index_delta`, `label_length`, `diagnosis_magnitude`, `has_sticky`, `hidden_region_count` — it discovered that *how far the change moves the target toward the top* is the second most informative thing about it, which is exactly the mechanism the diagnosis identified.

**These are figures from one recorded run**, and the same is true of every measured table downstream of generation. The candidate set comes from a live model, so its size and content change between runs and the error figures move with it — a later run reported 0.76pp against 13.46pp prior-only on the same 162 rows. The ratio holds; the third digit does not. Read them as evidence the mechanism works, not as constants.

**What this proves and what it does not.** The 162 training rows are `source: 'simulated'`, labelled in the schema and reported by the API. Ground truth in that corpus deliberately differs from the ledger prior — it includes structural effects and interactions the prior cannot represent — because if observed lift were merely the prior plus noise there would be no residual to learn and a passing result would be meaningless. So this demonstrates that **the machinery works**: features flow, residuals train, predictions are recorded and compared. It says nothing about real-world accuracy, and it must not be presented as if it did.

#### The evaluator veto [MVP]

Ranking can also **refuse** a candidate outright. When the ledger cell for a candidate's `pattern` shows a loss beyond a threshold with at least 5 experiments behind it, the candidate is vetoed regardless of its score.

Measured: a content candidate instantiating `urgency_copy` was refused with

> *the ledger has seen "urgency_copy" lose 9.2% on product_detail × quick_browser across 22 experiments*

That candidate **passed the entire validation chain** — schema, completeness, registry tier, constraints, brand lint, accessibility lint. It was well-formed, legal, and on-brand. No syntactic check could have caught it. Only an outcome corpus can, and that is the clearest statement of why the evaluator is a separate component from the generator.

#### Calibration, precisely scoped [MVP]

Predicted-vs-actual is recorded for every candidate that reaches top-k, with the feature vector stored alongside it so retraining happens against exactly what was scored rather than a recomputed approximation.

The curve currently available is bucketed over 162 simulated rows and is **monotonic** (predicted −8.3% → observed −7.7%, rising to predicted 19.3% → observed 40.0%), with an optimism ratio of 0.22.

The precise thing that measures: those rows recorded the **prior** as their prediction, so the curve is the *prior's* calibration, not the GBM's — and a ratio of 0.22 says the prior under-predicts badly, which is the gap the residual model exists to close. The GBM's own calibration cannot be measured until its predictions are recorded and then resolved by a real experiment, which is the loop closing in [Experimentation](#experimentation-mvp). Reporting the prior's curve as the model's would be the easiest and most misleading chart in the product.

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

**The layout lint is new work that composition control forces**, and it's worth being precise about what it can and cannot do. Document order carries meaning that reordering can silently break: CSS sibling selectors, grid placement, margin collapse, and — most importantly — **keyboard tab order and screen reader reading order**.

The candidate manifest is rendered **in a real browser at all three viewports** and measured. A browser rather than arithmetic because sticky positioning, margin collapse, and flow order are layout-engine behaviour — and because the resulting screenshot is generated from the same artifact that would be served live, so the approval screen cannot diverge from reality.

The harness replaces each region's interior with a spacer of its **observed height**. That is sound precisely because composition control does not change what is inside a region, and it means the lint never executes the customer's JavaScript.

- **What it catches:** overflow, region overlap in the flow, a sticky element occluding more than a third of the viewport, an orphaned sticky (layout on a hidden region), competing stickies on the same edge, an empty surface, and DOM-order/visual-order divergence (WCAG 2.4.3 — the failure most likely to slip through unnoticed).
- **What it cannot catch:** whether the new order *looks right*. A manifest can be geometrically valid and aesthetically wrong. That's what the approval gate is for, and it's the honest reason composition changes on `PROTECTED` regions stay human-approved regardless of autonomy level.

Full WCAG conformance still requires manual testing with assistive technology and expert review. The lint catches a specific, mechanical subset.

**A lint that did not run must never read as a pass.** The generation response carries `layout_rendered`, and it is `false` whenever no candidate reached the render stage or no browser was available. Measured on this build: generating for the PDP diagnosis rendered **27 screenshots** (9 surviving composition candidates × 3 viewports); generating for the checkout diagnosis reported `layout_rendered: false`, because every candidate died at the registry before it could be rendered.

### What the chain actually rejected [MVP]

Measured, on the seeded Lumen data, with the fixture generator:

| Surface | Generated | Valid | Rejected | Stages that fired |
| --- | --- | --- | --- | --- |
| `lumen.pdp` (composition) | 12 | 10 | 2 | completeness, design lint |
| `lumen.checkout` (content) | 9 | **0** | 9 | completeness, registry tier |

Two rejections worth naming, because they are the demo's safety beats:

- **`competing_sticky`** — a manifest pinning two regions to the bottom edge. Schema-valid, registry-legal, constraint-clean, and it would have stacked two elements on top of each other. Only a geometry check catches that.
- **`frozen_touched`** — on checkout, `"checkout.cta.complete_purchase" is FROZEN — it cannot be changed or moved`. The generator reached for the purchase button; the registry refused.

**Gradient currently cannot improve Lumen's checkout at all** — zero of nine candidates survived. That is the intended outcome, not a failure: payment and purchase are `FROZEN`, so the only honest answer is "nothing here is mine to change."

One consequence of fail-fast ordering worth stating: on Lumen's checkout the **relational constraints are unreachable**, because any reorder also touches `checkout.payment`, which is `FROZEN`, and the tier check runs first. The constraints are belt-and-braces behind the tiers — they would start mattering the moment a human loosened one.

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

**Measured [MVP].** The gate refuses, in order of how easy each would be to get wrong:

| Attempt | Result |
| --- | --- |
| `launch` straight from `PROPOSED` | refused — `cannot launch from PROPOSED` |
| `approve` a candidate the validation chain rejected | refused, naming the rejection code — the gate cannot be used to override the registry by hand |
| `system:autonomy` launching a composition change | refused — `autonomy for composition on "pdp.title" is APPROVE_TO_LIVE; a human has to approve this launch` |
| Same candidate, `launch` by a named human after `approve` | `LIVE` |

Every transition is a row carrying actor, reason and timestamp, so the audit trail reads as `PROPOSED → APPROVED (divyanshu, "reviewed the mobile mock") → LIVE (divyanshu) → REVERTED (system:guardrail_watcher, "…")` rather than as a boolean that changed at some point.

The autonomy check runs at `launch`, not at generation, because launch is the moment a change becomes visible to users — so it is the moment that has to answer "was a human required?". It also re-checks the registry tier, so an `AUTO_LIVE` grant can never carry a change onto a `PROTECTED` or `FROZEN` entry.

---

## Experimentation [MVP]

- **Unit of analysis:** cluster-arm cell. 3 clusters × 2 arms = **6 cells**.
- **Minimum sample per cell**, enforced before any decision is offered. A cell below minimum reports "not yet decidable" rather than a p-value.
- **Fixed horizon or prior-seeded bandit. Never indefinite.** `horizon_days` from the contract bounds every experiment.
- **Bandit:** Thompson sampling, priors seeded from the Outcome Predictor. That's the mechanism behind time-to-decision improving as the ledger fills — a well-seeded arm needs less traffic to be distinguishable.
- **At least one counter-metric with auto-rollback.** The guardrail watcher evaluates `guardrail_metrics` against `rollback_threshold` continuously; a breach drives the state machine to `REVERTED` without human involvement. Enforced by `min(1)` in the contract schema.
- **Assignment** is sticky per session on `(session_id, experiment_id)`, and analyzed against the cluster the session held at assignment time.
- **One experiment per surface.** Launching while another is live on the same surface is refused. Two experiments reordering the same regions confound each other and neither result is attributable. Resolving an experiment stamps `stopped_at`, which is also what frees the surface — without that, the decided experiment kept serving its arms forever and a newly launched one silently received zero traffic.

Every completed experiment writes one `LedgerCell` update. That write is the loop closing.

### Measured: allocation, and what the bandit actually does [MVP]

Launch on the quick-browser reach diagnosis, two treatment arms, pooled analysis, 3 cells, required n/cell **3,491** (lower than the headline 31,234 because the goal metric here has a much higher baseline — see [Statistical honesty](#statistical-honesty-mvp)).

The bandit starts seeded rather than uniform. Priors from the Outcome Predictor, as Beta pseudo-counts at strength 60:

| Arm | Seeded prior | Predicted lift |
| --- | --- | --- |
| control (declared order) | Beta(18.9, 41.1) | — |
| `sticky_mobile_cta` #1 | Beta(27.5, 32.5) | +45.4% |
| `sticky_mobile_cta` #2 | Beta(26.6, 33.4) | +40.6% |

Allocation over two rounds of ~1,800 sessions each, all assigned by the real resolver:

| Arm | Start | After tick 1 | After tick 2 | Sessions | Add-to-cart |
| --- | --- | --- | --- | --- | --- |
| control | 33% | 13% | 13% | 777 | 6.8% |
| `sticky_mobile_cta` #1 | 33% | 46% | 37% | 1,223 | 20.2% |
| `sticky_mobile_cta` #2 | 33% | 41% | 50% | 1,190 | 20.5% |

Two things in that table are worth reading carefully.

The bandit moved traffic to the treatments (33% → 87% combined) and held it there. But it did **not** converge on one treatment, because at 20.2% versus 20.5% the two are statistically indistinguishable — so it keeps splitting between them. That is correct behaviour, and a demo that showed a clean single winner here would be showing a bandit that is overconfident.

Control does not go to zero. It is floored at a **protected 15%**, higher than the 5% floor the other arms get, for a reason discussed next.

**Two caveats on reading that table.** The floor is applied to each arm's raw win share and the result is then renormalised to sum to 1, so control's **final** share sits a little under 15% whenever the other arms are also floored — measured at 12.5% and 18.8% on two separate runs. "15% floor" describes the pre-normalisation guarantee, not the number on screen. And the arm-level figures are **one recorded run**: the candidate set comes from a live model, so the exact shares, the winner and the final lift differ between runs. What is stable across runs is the shape — treatments gain, the weaker arm starves, control holds a floor.

### The control arm is the measurement baseline, not just another arm [MVP]

There is a genuine tension between a bandit and a guardrail, and it took a failing test to see it clearly.

Treating control as an equal arm, the bandit starved it to the 5% floor — 78 sessions out of 1,800. The counter-metric sits *downstream* of the goal metric, so on the arm that fails the goal metric its denominator shrinks twice: control ended up with **38 checkout sessions**. Against that, a true 28-point degradation in checkout completion could not reach significance. **The bandit working well had made the safety check blind.**

Hence a protected control floor of 15%. It costs real conversions during an experiment and it is the right trade: it is the price of being able to detect harm. Evaluating guardrails against the permanent holdback instead — which by definition never shrinks — is the cleaner structural answer and is **[VISION]**, not wired up in v1.

### A guardrail must require significance, not just a threshold [MVP]

The first implementation rolled back whenever the relative change passed `rollback_threshold`. On healthy traffic where both arms had a true checkout-completion rate of 58%, it read control at 65.2% on n=23 against a variant at 56.1% on n=57, called that a −13.9% breach of a 3% threshold, and **automatically reverted two winning arms.** Sampling error on a 58% rate at n=23 is around 10pp, so the check was measuring the bandit's own starvation of the control arm.

A breach now requires being **both material and significant** — past the threshold, and past a one-sided two-proportion z of 1.645. A verdict of `material_but_not_significant` is surfaced in the readout and explicitly not acted on.

Measured discrimination, same code, same thresholds:

| Traffic | Control | Variant | Relative | z | Verdict | Action |
| --- | --- | --- | --- | --- | --- | --- |
| Healthy | 58.3% (n=24) | 55.9% (n=152) | −4.1% | −0.22 | `material_but_not_significant` | none |
| Healthy | 58.3% (n=24) | 57.0% (n=149) | −2.2% | −0.12 | `green` | none |
| Damaged checkout | 57.1% (n=35) | 30.0% (n=100) | −47.5% | **−2.86** | `breached` | **auto-reverted** |

The rollback fired on the first tick after the damage appeared, driving the state machine to `REVERTED` with actor `system:guardrail_watcher` and the reason recorded in full, denominators included:

> `checkout_completion_rate moved -47.5% against a 3.0% rollback threshold (z=-2.86, control n=35, variant n=100)`

An auto-rollback that fires on noise does not make the system safer. It makes it unable to keep a win, which is a failure mode that looks like caution.

### Resolution refuses before it reports [MVP]

Asked to resolve with ~1,200 sessions per cell against a required 3,491, the engine returns no winner and says why:

> `not yet decidable: 3,491 sessions needed per cell (floor 200)`

Forcing it produces a decision *and* keeps the caveat attached — `resolved under force: cells are under-powered and the effect size is not trustworthy`. Under force, the measured outcome was a **+200.6% relative lift** (20.5% versus 6.8% control).

That number is far larger than the diagnosis's own estimate of 31.5% [20.5–42.6%], and the honest reading is that both are behaving as designed. The planted leak is extreme — 71% of mobile sessions never reach the CTA — so fixing reachability multiplies conversion rather than nudging it, and the opportunity estimator is deliberately conservative (it blends toward a thin ledger prior). The gap is a real calibration finding, and it is now recorded as one rather than smoothed over: the predictor under-called this experiment badly, and the calibration record says so.

Resolution then closes the loop:

- 4 recorded predictions resolved with their observed lift, which is what finally makes the **GBM's own** calibration measurable rather than the prior's.
- The ledger cell `product_detail × quick_browser × cta_position × sticky_mobile_cta` moved from mean 25.8% (n=3) to **47.1% (n=4)**, heterogeneity rising to 0.53 to record that the effect varies a lot across those four experiments.
- That cell's `source` became **`mixed`**, not `observed`. It was seeded with simulated priors and has now absorbed one real outcome; calling it `observed` would let simulated evidence launder itself into a claim about reality, and leaving it `simulated` would understate a genuine result.

The lift and the resulting posterior are **one recorded run** — a later run resolved at +213.9% and moved the same cell to 38.9% (n=4). The refusal, the force caveat, the `mixed` relabelling and the prediction resolution are invariant; the magnitudes are not.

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

No install, no account, no key. Paste a URL. `POST /api/scan` → `packages/engine/src/crawl.ts` → `packages/engine/src/scan.ts` → `ScanReport`.

1. **URL vetting first** (`vetUrl`). http/https only; `169.254.*` (cloud metadata), `10.*`, `192.168.*`, `172.16–31.*`, `0.*`, `*.internal`, `*.local` refused with a reason. `localhost` is permitted **only** so the demo can scan its own storefront, gated on `GRADIENT_ALLOW_LOCAL_CRAWL=0` — the line to remove before untrusted callers, flagged as such in the code.
2. **Crawl in real Chrome** (`channel: 'chrome'`), up to 6 same-origin pages, chosen by following funnel-prioritised links (checkout > cart > product > pricing > collection).
3. **Scroll the whole page, then wait for it to stop moving.** See [Reading a whole page](#reading-a-whole-page-not-the-first-screenful-mvp) — this step is the difference between describing a page and describing the top of one.
4. **Three viewports per page** — mobile 390×844, tablet 834×1112, desktop 1440×900 — captured **twice**: the fold, clipped from the document's top-left rectangle, and the whole document. Both go to `.cache/screenshots`, served through `/api/shot`. They are separate because they are evidence for different claims: the fold is what a visitor saw before doing anything, the full page is the argument for anything said about the rest of it.
5. **DOM → `dom_derived` component tree**, one per page. The same artifact Tier 0 observation produces, which is what lets a crawled surface flow into diagnosis unchanged ([dual provenance](#dual-provenance-one-schema)). The walk is a string evaluated in the page realm: nothing from the page reaches our process except returned JSON, capped at 2,400 nodes and depth 20. **No per-element model call** — roles are assigned structurally. On a Tier 1 site the walk also reads `data-gradient-region`, so a crawl of an instrumented site names regions exactly as the SDK does.
6. **Model inference** over the crawl evidence: business model, value proposition, funnel step names, ICP hypotheses, and which structural facts amount to a problem.
7. **Every quantity computed in code**, never asked of the model. See below.
8. **`authenticated_gap` is a required, non-nullable string** on `ScanReport`, assembled from what the crawl actually saw (a password field? a checkout link that was never crawled?). A UI cannot render a report without stating that logged-in funnels were never observed. Authenticated crawling is **[VISION]**.

### Reading a whole page, not the first screenful [MVP]

The first version of this crawler described the top of a page and stopped. Three separate mechanisms were responsible, and each failed **silently** — the numbers simply came out wrong, which is the worst way for a measurement to break.

**Content that only exists after a scroll.** Most marketing pages reveal sections with `IntersectionObserver`, start elements at `opacity: 0`, or lazy-load images with no intrinsic height. A walk that never scrolls reads those as invisible and drops them, and lazy images contribute no height, so `document_height` comes out short — and every fold claim is a comparison against that number. So the crawl now scrolls a viewport at a time (one jump to the bottom skips straight past every observer in between), then returns to the top.

**Depth-first truncation drops the bottom of the document.** The node cap was 400, which a real 13,791px landing page exceeded partway down. Because the walk is depth-first, the nodes it loses are the ones furthest down — exactly where a below-fold finding lives. A truncated tree is indistinguishable from a shorter page. Caps are now 2,400 nodes and depth 20, and more importantly `capture.truncated` is **reported**, alongside `capture.deepest_node_px` against `capture.document_px`. Those are two fields on purpose: vercel.com came back `truncated: true` with 100% height coverage, meaning a deep branch was cut but the page's full extent was still measured. One number could not say that.

**A page can still be moving when you measure it.** Smooth-scroll libraries translate content and lerp toward the target over several hundred milliseconds. A fixed wait after `scrollTo(0, 0)` caught enfacial.app mid-animation: its header measured at **5,879px** on a page where it sits at 0, and the mobile fold screenshot came out blank white. The crawl now polls until `scrollY` is 0 *and* a reference element has stopped moving, reports `capture.scroll_settled`, and — belt and braces — takes the fold shot by **clipping the document's top-left rectangle** rather than photographing wherever the viewport happens to be. That removes the dependency on scroll position entirely.

Measured after all three: enfacial.app 636 nodes, `truncated: false`, deepest element at 13,791px of 13,791px — **100% coverage** — images 2/2, header at 0px, and a fold screenshot that shows the hero.

**One CTA-selection rule also changed, and it matters more than it sounds.** The primary action used to be the *last* intent-matching element in document order, on the reasoning that the first is usually a header link. That was right about the problem and wrong about the fix: on a waitlist page it selected the footer's "Request access" at 12,664px over the hero's "Get Early Access" at 457px, turning an above-fold CTA into a **false below-fold finding**. It now takes the *first* match that is not inside `header`, `nav`, `footer` or their ARIA equivalents.

### The division of labour is the whole design [MVP]

The model is asked only for things that require reading a page like a person. It is **never asked for a number**. A model asked "how much would fixing this lift conversion?" answers fluently with a figure it has no way to know, and that figure would then propagate into a ranking and onto a screen.

So `scanOpportunity()` computes every quantity from measured geometry:

```
structural = max(0, model_lift) × RECOVERABLE[capability] × BASIS_DETECTABILITY[basis]
             RECOVERABLE: composition 0.5, content 0.28
point      = blend(structural, ledger_prior, w) where w = min(0.4, n / (n + 12))
half_width = max(computed, 0.6 × |point| × CONFIDENCE_PENALTY[confidence])
             CONFIDENCE_PENALTY: high 1.0, medium 1.25, low 1.6
```

Two numbers there are deliberately harsher than the instrumented path. The prior blend is capped at **0.4** against Path B's 0.6, because these priors are pooled across archetypes *and* across other sites. The interval floor is **0.6 × |point|** against Path B's 0.35, so cold-scan intervals come out visibly wider — measured relative widths of 1.5–4.5. An unrecognised `basis` defaults to `model_inference`, the **weakest** value, because guessing upward would inflate both the estimate and the rank.

Ranking is `scanPriority() = BASIS_DETECTABILITY × CONFIDENCE_WEIGHT × opportunity.point`, so a well-grounded small finding outranks a speculative large one.

### Measured [MVP]

Against the Lumen PDP with no instrumentation whatsoever, the crawler finds the planted leak: 7 regions, primary CTA `"Add to cart — $189.00"` at **1,261px** on an 844px mobile viewport, `below_fold = true`.

**1,261px here versus 1,240px in Path B is not a discrepancy to hide.** The crawler measures the button element's own offset; the SDK measures the offset of the region containing it. Both are correct measurements of different things, and a reader who spots the difference should find it explained rather than smoothed over.

Live model output on that scan (kr/claude-sonnet-5, 29.7s): business model "Direct-to-consumer ecommerce selling premium brass-and-oak lighting"; funnel Landing / Add to Cart / Cart observed, Checkout **unseen** ("no checkout link or form found"); three leaks, top one at **7.0% [0.0–15.6%]**, `basis = blended` after borrowing from 40 pooled ledger experiments. Offline against fixtures the same URL yields one leak at **8.7% [0.2–17.3%]**.

External sites, for the same run: `example.com` 1 region; `gymshark.com` 10 regions, 9,542px document, CTA at 8,961px; `vercel.com` 4 regions, "Deploy now" at 624px via the fallback.

### Known limitations, not over-fitted away [MVP]

These are real and left in place, because a crawler tuned until three specific sites look perfect is a crawler that will mislead on the fourth.

- **Path-based surface classification is crude.** `vercel.com/products/observability` classifies as `product_detail` because the path contains `/products/`.
- **The CTA is whichever intent-matching element is found, even in a footer.** On the gymshark.com landing page the only purchase-intent match is the footer newsletter signup, so `cta_top` reads 8,961px. `primary_cta.matched_intent` records whether the CTA was an intent match or the largest-button fallback, so a reach claim can be weighed rather than trusted.
- **Empty-state pages produce true findings about the wrong thing.** The live scan reported "Cart page has no visible path to checkout" — correct, because the crawler visited `/cart` with an empty cart. Nobody planted that. It is a genuine limitation of crawling a funnel you cannot transact through.

**Demo risk.** Network, crawl, and model all on stage. The crawl is disk-cached at `.cache/crawl`, keyed on URL and page count, so a rehearsed URL replays in 0–1ms against 8.1s live. See [PITCH § Beat 1](PITCH.md#beat-1--url-drop-growth-model).

---

## Redesign proposals for a crawled site [MVP]

A finding with no proposed fix is half an answer, so `POST /api/redesign` → `packages/engine/src/redesign.ts` turns a leak into a concrete restructured page. Everything about this feature is shaped by one constraint: **a picture of a changed page is the easiest thing in the product to over-read.**

**The model proposes structure; arithmetic produces every number.** It returns an ordering, optional hidden regions, optional copy rewrites, a repeat-CTA anchor, and a one-sentence reason per region. The prompt forbids percentages, uplift, conversion and revenue outright, and says any number it writes will be removed. Where the primary action *lands* afterwards is then computed: the CTA sits at a known offset inside its own region, so its new position is the summed observed heights of whatever now precedes that region, plus that offset. Every input is measured and the illustration cannot influence a figure.

**It goes through the real validation chain**, against a registry inferred from the crawled regions — so a section headed "Order total" or "Payment" comes out non-`FREE` and the chain refuses to move it, exactly as on an instrumented surface. `contentOwned` is empty, because nothing on a crawled site has been handed over for content control; that is why copy rewrites are reported as *requiring an install* rather than as changes Gradient could make. **If the chain refuses the ordering, the illustration shows the page unchanged** and the rejection is displayed. Showing a rejected arrangement as "the proposal" would be showing something the safety machinery already said no to.

**Three things it is not, stated in the type rather than a caption:**

| Not | Why it is enforced |
| --- | --- |
| **Not applied** | `applicability.applicable` is `z.literal(false)` — unrepresentable as true. There is no render path on someone else's site and no permission to use one. `requires` names the Tier 1 install, plus content handover when copy changed. |
| **Not a mock of their page** | Both images come from Gradient's own content-aware renderer, not the site's stylesheet. Rendering their CSS and calling the result a mock would be a screenshot of a guess. Using the *same* renderer both sides is what makes the pair a fair comparison instead of a flattering one. |
| **Not measured** | `expected_effect` is the leak's own interval, carried across unchanged. A proposal does not get to sound more certain than the finding that motivated it. |

**Why a second renderer.** The layout lint's harness ([validation chain](#2-validation-chain-on-model-output)) draws every region as an identical grey box labelled with its id — correct for measuring geometry, useless as a redesign, because nobody can judge two columns of grey rectangles. This harness draws the extracted heading, the CTA as a real-looking button, rewritten copy, and position numbers, at the real measured region heights, with moved and added regions marked.

**Measured.** On the Lumen PDP the live model proposed *"Move the Add to cart action directly under the product title and price so it appears on the first mobile screen, ahead of the detail sections"* — mobile CTA **1,261px → 561px** against an 844px fold, validation passed, 8 plan rows, six renders. On enfacial.app it declined to reorder at all, because that page's CTA is already above the fold, and proposed a mid-page repeat instead. A proposal engine that always finds something to move is one that will move things for no reason.

---

## The public surface [MVP]

Path A needs a front door that asks for nothing, and the panel needs one that assumes you have installed the SDK. Those are different audiences, so they get different shells — `app/(public)/` and `app/(panel)/` as route groups. A single shared nav would either show operator tools to a stranger evaluating the product or marketing copy to someone mid-experiment.

| Route | Audience | Auth |
| --- | --- | --- |
| `/` | anyone | none — landing page |
| `/scan` | anyone | none — paste a URL, read a report |
| `POST /api/scan` | anyone | **none by design** |
| `GET /api/shot?name=` | anyone | none — serves a crawl or proposal screenshot |
| `POST /api/redesign` | anyone | **none by design**, and bounded by the *same* limiter as scanning |
| `/panel` | anyone with the link | the site index: which sites Gradient knows about, and which have an install |
| `/panel/[site]` | anyone with the link | one site, rendered by install state — see [the panel](#the-panel-is-per-site-and-branches-on-install-state-mvp) |
| `/panel/[site]/{clusters,diagnoses,candidates,experiments,contract}` | an instrumented customer | `404` for a site with no SDK, deliberately |
| `/ledger` | anyone with the link | **not** per-site: the ledger holds cross-tenant aggregates and has no `tenant_id` |

**`/api/redesign` shares the scan limiter rather than getting its own.** Both spend a browser launch, so a caller capped at four scans a minute but free to generate unlimited proposals has simply found a longer route to the same cost. It can also only run against a scan that already exists, which bounds it again — there is no path that redesigns a URL nobody has looked at.

**`/api/scan` is public deliberately.** Requiring a key would reinstate exactly the friction Path A exists to remove. It is bounded instead, and the order of operations matters:

1. `vetUrl` **first** — a refused URL must not consume anyone's rate-limit budget.
2. **Serve a stored report if one exists.** Showing someone the report they already generated costs nothing, and charging a refresh against their quota would punish the wrong behaviour.
3. **Then** the rate limit: `GRADIENT_SCAN_LIMIT_PER_MIN` per caller (default 4) **and** `GRADIENT_SCAN_GLOBAL_PER_MIN` overall (default 20). The global cap exists because a per-caller cap is worthless against a caller who can change address.
4. **Then** crawl.

The reason for any cap at all: a crawl spends a browser launch and three page loads **on somebody else's server**. Unbounded, this endpoint is an amplification tool pointed at third parties. Measured, 8 concurrent requests return `200,200,200,429,200,429,429,429`, and each 429 names the scope it tripped, both limits, and a `retry-after`.

`fresh: true` is **admin-only**. Letting an anonymous caller force a re-crawl would turn the cache from a protection into a suggestion.

**Honest limits:** the counters live in process memory, and the caller key is read from `x-forwarded-for`, a header the caller controls. Both are fine for a single local server and neither is sufficient for a deployment.

**`/api/shot` turns a query parameter into a filesystem read**, so it has three independent containment layers: an allowlist regex (`^[A-Za-z0-9][\w.-]{0,120}\.png$`), `basename(name) === name`, and a resolved-path prefix check against the screenshot directory. Screenshots stay in `.cache/screenshots` rather than `public/` on purpose — they are generated artifacts about third-party sites, and the static directory would make every one of them permanently and publicly addressable by anyone who guessed a filename.

The landing page reads its own figures — ledger cell count, experiment count, `requiredSamplePerCell(0.05, 0.10)` — **from the live store**. A page that hardcodes the numbers it uses to claim the product measures things is the first page to go stale.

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

**Seeded traffic composition** — the personas the generator produces, separable in feature space and overlapping in outcome, which is what makes the clustering a finding rather than a tautology:

| Seeded persona | Signature | Sessions | Add-to-cart | Reaches CTA |
| --- | --- | --- | --- | --- |
| Quick Browsers | mobile, session < 45s, single product view, social referral | 4,120 | 6.2% | 18.7% |
| Comparison Shoppers | desktop, 3+ product views, price-sort used, session > 4min | 2,840 | 14.1% | 93.0% |
| Ready Buyers | direct/email referral, adds within 60s | 1,610 | 31.4% | 96.8% |

Total **8,570 sessions / 113,534 events**.

**What clustering actually recovers, which is not the same thing.** k-means is given only behaviour — no persona label — and returns:

| Discovered cluster | Sessions | Centroid highlights |
| --- | --- | --- |
| Quick Browsers | 4,969 | mobile, ~44s, 1.1 product views, 64% max scroll |
| Comparison Shoppers | 2,830 | desktop, ~8.6min, 4.2 product views, price-sort used, 88% max scroll |
| Ready Buyers | 771 | 58% mobile, ~1.4min, single product view, 91% max scroll |

Mean silhouette **0.53**, converged in 2 iterations.

Comparison Shoppers come back almost exactly (2,830 vs 2,840). Ready Buyers do not: **771 recovered against 1,610 seeded**, with the difference absorbed into Quick Browsers. That is not a bug, and it is worth saying out loud rather than hiding — only 31.4% of Ready Buyers add to cart, so for the other 69% the `time_to_first_add_s` sentinel, the short session, and the single product view are *indistinguishable* from a Quick Browser. Referral class is the only feature separating them, and one dimension out of seven does not move a centroid.

The honest reading: clustering recovers the segments that behave differently, and merges the ones that only differ in provenance. A system that claimed exact recovery of its own generated labels would be describing a lookup, not a discovery.

**Planted leak:** on mobile PDP, **71.0% of sessions never scroll to `pdp.cta.add_to_cart`** (3,382 of 4,764), which renders at **1,240px on an 844px viewport** — position 7 of 7, verified in Chrome.

Two denominators, both true and worth keeping straight: **71.0%** is mobile sessions; the diagnosis reports **68.4%** because it is scoped to the discovered Quick Browsers cluster, which includes a minority of desktop sessions.

**The pooled view genuinely masks it, and that is the demonstration.** Run against the same data:

| Scope | Mechanism | Capability | Priority |
| --- | --- | --- | --- |
| Quick Browsers | `never_reached` | **composition** | 0.177 |
| Comparison Shoppers | `not_acted_on` | content | 0.071 |
| **Pooled (all sessions)** | `not_acted_on` | **content** | 0.030 |

Pooled, the largest single drop moves to the click step and the system concludes it has a copy problem. Segmented, it finds a layout problem and ranks it first at nearly six times the priority. The clustering is not decoration on the diagnosis; it changes the answer.

**Seeding mechanics:** the generator POSTs over HTTP through the **real ingestion path** — same endpoint, same Zod validator, same auth, same CORS — batched **500–1000 rows** per request, pre-seeded before the demo. Nothing is inserted directly into the store. If the ingestion path is broken, seeding fails, which is exactly the alarm we want.

Measured on this build: **8,570 sessions and 113,501 events in 141 batches, 3.4 seconds.** Outcomes are planned with exact counts and then shuffled rather than drawn from per-session coin flips, because the rates get said out loud and a run that drifts by a few tenths turns a stated number into an approximation. A fixed PRNG seed makes every run identical.

**Conversions are drawn only from sessions that reached the CTA.** That is the mechanism, not a detail: a session that never saw the button cannot have clicked it, so the reach failure *causes* the conversion gap instead of merely correlating with it. The verification asserts zero impossible conversions.

**Ledger pre-seed:** a simulated experiment corpus populates the Pattern Ledger so priors are non-trivial on stage. It is **clearly labelled as seeded** in the schema (`source = 'simulated'`) and in the UI. Passing simulated priors off as real learning would be the one thing that could actually sink the pitch.

---

## Data model [MVP]

**v1 persists to local SQLite** via `node:sqlite`, which ships inside Node 24 — no credentials, no network, no native build. The Drizzle **Postgres** schema stays in `packages/db/src/schema.ts` as the multi-tenant target, and `pgvector` belongs to that target rather than to v1. See [D-40](DECISIONS.md#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp).

The entity list below is the logical model, and both schemas implement it. In SQLite each entity stores its identifying and queried fields as indexed columns plus the Zod-validated object in a `doc` column: the Zod schema is already the single source of truth for shape, so re-declaring twelve schema modules as DDL would create two definitions that drift while the validator kept doing the actual enforcement.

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
- `pattern_ledger` — the `LedgerCell` rows, plus `source` (`observed` | `simulated` | `mixed`)
- `allocation_snapshots` — one row per bandit tick, so the allocation curve can be drawn from history rather than from current arm state
- `pattern_embeddings` — pgvector, for ledger retrieval (**[VISION]**; belongs to the Postgres target, absent from the SQLite store)

### The tenant boundary is checkable, not asserted [MVP]

`pattern_ledger` has **no `tenant_id` column, and no column that could hold customer content.** That is what makes cross-tenant pooling safe by construction rather than by a permission check somebody has to remember to write: there is no query that returns another tenant's copy from this table, because there is nowhere for it to live.

Moving to SQLite made that claim *testable*. `pnpm db:check` reads `PRAGMA table_info(pattern_ledger)`, prints the columns, and **exits non-zero** if a tenant-scoped or content-shaped column ever appears. The strongest claim in the pitch is now enforced by a build step rather than by discipline.

**RLS: honestly downgraded.** Earlier versions of this document claimed Postgres RLS policies "written and shown, with the service role bypassing them." SQLite has no row-level security, so **v1 has no RLS at all** — not policies that are bypassed, none. Tenant isolation in v1 rests entirely on application-layer scoping (every store method takes a `tenant_id`) plus the ledger holding aggregates only. RLS moves to the Postgres target and to [ROADMAP § Tenant isolation](ROADMAP.md#tenant-isolation-beyond-application-scoping-vision). Leaving the previous wording in place would have been the more flattering option and a false one.

---

## Stack and local topology [MVP]

Local only. Nothing deployed.

| Piece | Choice | Note |
| --- | --- | --- |
| Dashboard + API | Next.js, **:3000** | app router, server actions for the gate |
| Lumen | Next.js, **:3001** | genuinely cross-origin — CORS proves third-party install works |
| DB | **local SQLite** via `node:sqlite` | ships inside Node 24 — no credentials, no network, no native build |
| DB (target) | Postgres + Drizzle, `drizzle-kit push` | schema kept in `schema.ts` for the multi-tenant build; not what v1 runs on |
| Vectors | `pgvector` | **[VISION]**, on the Postgres target only |
| Schemas | **Zod**, one package | shared by SDK / ingestion / LLM output validator / dashboard types |
| Crawl + shots | Playwright driving **system Chrome** (`channel: 'chrome'`) | 3 viewports |
| SDK build | tsup | script tag + npm from one source |
| UI | Tailwind + hand-rolled shadcn-style primitives + Recharts | server components read the store directly; only charts are client components |
| LLM | provider adapter, **disk cache by prompt hash from the first call** | |

**Playwright uses the system Chrome, not a downloaded Chromium.** `playwright install chromium` stalls at ~8MB on some networks, and an aborted download leaves a `__dirlock` in `~/.cache/ms-playwright` that makes every subsequent attempt hang with no output. `channel: 'chrome'` drives an already-installed Chrome instead, which removes a ~150MB download from setup and one more thing that can fail at a venue. If no system Chrome exists, `npx playwright install chromium` is the fallback — and clear the `__dirlock` first if a previous attempt was interrupted.

**SQLite tuning, and the one tradeoff worth naming.** `journal_mode = WAL` with `synchronous = NORMAL`. WAL plus NORMAL is crash-safe — a process killed mid-write recovers a consistent database — and gives up durability only against sudden power loss, where the last few commits may be missing.

That was measured rather than assumed. Seeding performs roughly **17,000 separate commits** (a session upsert and a cluster assignment per session, on top of batched event inserts), and at `synchronous = FULL` each one waits on an fsync: seeding took **51.6s**. At `NORMAL` it takes **7.7s**. Everything in this database is regenerable by re-running the seeder, so paying 44 seconds per reset to guard against a power cut during a local demo is the wrong way round.

**Postgres connection gotchas, kept for when the target build happens:**
- The Supabase **direct** connection is **IPv6-only on the free tier** and fails on many ISPs. Use the pooler.
- If prepared-statement errors appear, switch to the **transaction pooler on :6543** with **`prepare: false`**.
- Verify the pooler string connects from the machine *before* writing schema against it. Discovering a connectivity problem afterwards is strictly more expensive.

`DATABASE_URL` is **not required by v1**. `pnpm db:check` and `pnpm db:push` operate on the SQLite file; the `:pg` variants remain for the Postgres target. If a connection string is ever used, it belongs in `.env.local`, which is gitignored.

**Fixture-fallback flag.** `GRADIENT_FIXTURES=1` serves every LLM call and every crawl from disk. Venue wifi failure degrades the demo instead of ending it — and because the local gateway runs on `localhost`, generation does not need the venue's network at all.

**LLM configuration.** `GRADIENT_LLM_BASE_URL`, `GRADIENT_LLM_API_KEY` and `GRADIENT_LLM_MODEL` point the generator at any OpenAI-compatible endpoint. All three are required together. Two gateway behaviours worth knowing, both found the hard way: `stream: false` must be sent **explicitly**, because some gateways stream by default when the field is absent and this client parses a single JSON body; and `response_format: {type:'json_object'}` is an OpenAI-only feature that Anthropic-family models behind a shim reject, so JSON mode is opt-in per backend rather than always on.

---

## Dashboard [MVP]

The panel opens on a **site index**, and everything below it hangs off one site: `/panel/[site]`, then the loop in causal order — **Overview → Clusters → Diagnoses → Candidates → Experiments → Contract**. Reading left to right walks the pipeline in the order the pitch narrates it. The public pages are separate and described under [The public surface](#the-public-surface-mvp).

### The panel is per-site, and branches on install state [MVP]

Gradient knows about sites two different ways, and they are not comparable:

- **Instrumented** — the SDK is on the page. Real sessions, so real segments, real diagnosis, real experiments, and a render path to ship through.
- **Observed** — somebody pasted the URL. One anonymous visit's worth of structure and nothing else.

That difference is a **discriminated union**, not a boolean, and the loop pages `404` for an observed site rather than rendering empty. The reasoning is worth stating because the friendly alternative is worse: a clusters page reading "0 clusters" for a site we have never seen a visitor on is a claim about *their traffic*, when the truth is a statement about *our access*. An empty chart says "we looked and found nothing". A 404 plus an explanation says "we cannot look".

For the same reason the two views are separate components rather than one with conditionals — neither can quietly borrow a claim that only holds for the other.

**`/ledger` stays outside the per-site tree.** It holds cross-tenant aggregates and has no `tenant_id` by construction; filing it under one site would imply it belonged to that site, which is the opposite of the claim it exists to support.

**What an install looks like on screen.** The instrumented view carries a "Live on the site now" card showing, per arm, the region order and layout overrides *actually being served* — diffed against the region rows the SDK itself registered, so the comparison is against what the site says its own layout is. It does **not** offer a "preview this arm" link: assignment is deterministic per session and a URL that pins an arm is an experiment-integrity hole the moment it escapes, so the card says which arm you get is not knowable from here.

One bug worth recording, because it made a real change look like no change: the card originally diffed *order only*, and the pattern this demo ships — `sticky_mobile_cta` — changes `layout` and leaves order untouched. It rendered as identical to control. A manifest can change a page without reordering it.

**Measured on the real storefront**, clearing storage and revisiting until both branches appeared: control serves the CTA `position: static` at 1,240px, unreachable without scrolling; the treatment serves it `position: sticky; bottom: 0`, reachable; and the third arm was refused at serve time with reason `gate_state_PROPOSED` — the approval gate blocking an unapproved arm on a real request, not just in the admin API.

**Server components read the store directly.** The pages run in the same process as the store, so calling the admin API over HTTP would add a serialisation hop and a second failure mode for nothing. Only the charts are client components, because Recharts measures the DOM.

**Derived numbers are computed once, by the engine's own functions.** `requiredSamplePerCell`, `decidability`, and `calibrationCurve` are imported, not reimplemented. A dashboard that computes a metric its own way is a second implementation of that metric, and the two drift silently until someone reads a chart out loud on stage.

### Provenance is a component, not a convention

`SourceBadge` renders `observed` / `simulated` / `mixed (seeded + real)` and appears wherever a ledger- or calibration-derived number does. The badge reads the schema field directly rather than taking a colour from its caller.

That is the one dishonest thing this UI could plausibly do — show a seeded corpus as if it were real — so the label travels with the number rather than living in a caption someone might drop. `TierBadge` works the same way: FROZEN renders in the frozen colour because the registry is a safety surface and should read as one.

### What each page is obliged to show

| Page | Non-negotiable |
| --- | --- |
| Site index | which sites have an install and which do not, and what each state therefore permits — never a list that reads as though the two are equivalent |
| Overview (instrumented) | the Growth Contract with its guardrail thresholds and per-capability autonomy grants; registry tiers; that `checkout.cta.complete_purchase` is FROZEN; the region order being served right now |
| Overview (observed) | the caveat *above* the findings; every size as an interval; capture coverage, so a truncated read cannot pass as a short page; and an explicit list of what cannot be known without an install |
| Clusters | discovered size *beside* seeded size, and the partial-recovery caveat naming why Ready Buyers do not come back |
| Diagnoses | the segmented-versus-pooled comparison; opportunity as an **interval** with its basis and its assumptions expandable |
| Candidates | the six-stage chain with which stage killed what; every rejection's `stage/code` and its verbatim message |
| Experiments | required n per cell; per-cell decidability; the permanent holdback; the allocation curve; the transition log with actors |
| Ledger | that a ledger row has no `tenant_id`; heterogeneity per cell; the calibration diagonal; volume triggers measured against *real* outcomes |
| Contract | which fields were **inferred**, which the operator **confirmed**, and which are bare defaults — the provenance of the artifact governing everything else; and after commit, requested tier *beside* the tier the registry now holds |

### Measured [MVP]

44 rendering assertions pass against live seeded data, plus a real-browser pass in system Chrome across all six loop pages: **zero console errors**, tables carry header cells, the allocation curve paints one line per arm with a legend naming arms rather than uuids, the calibration scatter paints with its perfect-calibration diagonal, the FROZEN badge computes to `rgb(229, 72, 77)`, and the first tab stop has a visible focus ring — the same rule the design lint enforces on generated output.

A later end-to-end pass covers all **eleven** pages including the public two, the site index and both kinds of site page: every route 200, **zero console errors and zero failing requests across the set**, crawl screenshots loading through `/api/shot`, the scan report's caveat block provably rendered above its findings, and the onboarding chat driving a contract from inferred through confirmed to committed with the registry change visible afterwards.

The same pass asserts the install-state split from the outside: an instrumented site says so and shows what is live on it, an observed site says it has no SDK, states its caveat, shows capture coverage, offers a redesign, and contains **no cluster data at all** — while its loop pages return 404. That negative assertion matters more than the positive ones, because the failure it guards against (an empty chart implying a claim about someone's traffic) renders perfectly.

Two real bugs surfaced during that verification, both invisible to typechecking:

- **A formatter callback passed from a server component to a chart.** React refuses to serialise functions across the boundary, so `/clusters` returned 500 at render time. The prop is now a string (`format="percent"`), which cannot fail this way.
- **A stale `dist`.** The allocation curve rendered its empty state because the engine had been typechecked but not rebuilt after gaining snapshot writes. Worth recording as a workflow hazard: in this monorepo a package must be **rebuilt**, not just typechecked, before an app can see the change.

---

## Known gaps [MVP]

| Gap | Status in v1 |
| --- | --- |
| ~~**Unauthenticated ingestion.**~~ | **Closed — built, not deferred.** Publishable key, origin allowlist, and per-key rate limiting are all enforced on `/ingest`, `/resolve`, and `/observe`. See [Ingestion authentication](#ingestion-authentication-mvp) for the mechanism and its one real caveat. |
| **No row-level security of any kind.** | SQLite has none to configure, so this is weaker than "policies a service role bypasses" — there are no policies. Isolation rests entirely on application-layer scoping plus the ledger holding aggregates only, and the ledger half of that is [checkable](#the-tenant-boundary-is-checkable-not-asserted-mvp). See [D-40](DECISIONS.md#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp). |
| **Authenticated screens invisible to Path A.** | Reported as unobserved rather than guessed — `authenticated_gap` is a required field, so a report cannot omit it. Auth crawling is **[VISION]**. |
| **Path A classifies surfaces from URL paths and picks the CTA heuristically.** | Real and left in place: `/products/observability` reads as `product_detail`, and a footer newsletter can be "the CTA". `primary_cta.matched_intent` records which. See [Path A limitations](#known-limitations-not-over-fitted-away-mvp). |
| **Path A crawls empty-state pages and draws true conclusions about the wrong thing.** | An empty cart genuinely has no checkout button, and the scan says so. A crawler cannot transact through a funnel. |
| **`/api/scan` rate limits are per-process and trust a client header.** | Adequate for one local server; a deployment needs a shared counter and a trustworthy caller identity. See [The public surface](#the-public-surface-mvp). |
| **`localhost` is crawlable.** | Deliberate, so the demo can scan its own storefront. Gated on `GRADIENT_ALLOW_LOCAL_CRAWL=0` and flagged in `vetUrl` as the line to remove before untrusted callers. |
| **6-cell significance at demo volume.** | Reported as under-powered with required-n shown. Pooled decision is the decidable one. |
| **CUPED limited to returning users.** | Scoped, not claimed generally. |
| **Ledger partly simulated.** | Labelled `source = 'simulated'` in schema and UI. |
| **No code-shipping rail.** | Tier 1 regions only. The pitch is written not to claim otherwise. |
| **k fixed at 3.** | Tunable constant; auto-selection is **[VISION]**. |
| **Reordering can shift layout after paint.** When the manifest can't be resolved server-side (cluster known only client-side), regions render in declared order and reorder on hydration. That's a visible shift. Mitigated by resolving server-side wherever the cluster is inferable from request headers, and by rendering hidden regions as `hidden` rather than omitting them — but not eliminated. | Known, accepted for v1. |
| **The layout lint checks geometry, not taste.** It catches overflow, overlap, clipping, orphaned sticky elements, and focus-order/visual-order divergence. It cannot tell you a valid ordering looks wrong. | Known. That's what the approval gate is for, and why `PROTECTED` composition stays human-reviewed. |
| **Tier 1 install is larger than a single line.** A surface wrapper plus a region id per child. | Deliberate trade for composition control. Stated in [PITCH § How hard is install](PITCH.md#how-hard-is-install). |
| **Composition control cannot restyle inside your components.** We can move `<Reviews>`; we cannot change what's in it unless you hand that region over for content control. | By design — that boundary is what keeps your components yours. |
