# Gradient

**An autonomous product growth engineer.** You give it a goal and a guardrail. It reads your product, segments your traffic, finds where users fall out, writes UI variants, predicts which ones will win, ships the survivors behind an approval gate, measures them, rolls back losers, and writes what it learned into a ledger that makes the next decision cheaper.

Not a dashboard that tells an analyst what to do. The thing that does it.

Built for the Entrepreneurs First selection hackathon. Runs entirely locally — no deployment.

---

## Contents

| Doc | What's in it |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it works: rendering, capture, clustering, generator/evaluator split, safety machinery, data model, stack |
| [docs/PITCH.md](docs/PITCH.md) | Positioning, pricing, objection drills, the 6-minute demo run-of-show |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Every locked decision, with the alternative we rejected and why |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What's deliberately not in v1, and the trigger that unlocks each item |

### Tagging convention

Every scope-bearing section is tagged **[MVP]** (built for the hackathon demo) or **[VISION]** (designed, deliberately deferred, with an unlock trigger in the roadmap).

- Tags sit on the section heading and **inherit to subsections**. A subsection under an `[MVP]` heading is `[MVP]` unless it says otherwise.
- Untagged headings are navigation or grouping only — `Contents`, `Index`, the roadmap's lane groupings, the decision-record categories. They carry no scope.
- Where a subsection's scope differs from its parent, it's tagged explicitly. Example: [ARCHITECTURE § No Tier 2 in v1](docs/ARCHITECTURE.md#no-tier-2-in-v1) sits under an `[MVP]` section and is marked `[VISION]` in its body.

---

## The loop [MVP]

```
Growth Contract ──▶ Observe ──▶ Cluster ──▶ Diagnose ──▶ Generate ──▶ Rank ──▶ Gate ──▶ Experiment ──▶ Ledger
      ▲                                                                                                  │
      └──────────────────────────────── priors make the next pass cheaper ◀───────────────────────────────┘
```

1. **Contract** — a chat conversation compiles into a typed `growth_contract`: `goal_metric`, `guardrail_metrics` with rollback thresholds, `registry_overrides`, `brand_constraints`, `autonomy_level`, `horizon_days`. Everything downstream reads the contract, never the transcript.
2. **Observe** — the SDK autocaptures structured events keyed to *semantic* component identity, not CSS selectors.
3. **Cluster** — k-means over session features, k=3, segment-level and explicitly not per-user. Clusters get human-legible labels and visible signatures.
4. **Diagnose** — where does each cluster leak, which surface is responsible, and whether the fix is a *composition* change (something is in the wrong place) or a *content* change (something says the wrong thing).
5. **Generate** — an LLM proposes N variants as JSON: a `CompositionManifest` reordering the surface, or a `ComponentTree` replacing a region's interior. Constrained by the registry, the composition constraints, and the brand tokens.
6. **Rank** — an Outcome Predictor (gradient-boosted regressor, not an LLM) scores candidates and cuts N down to top-k, using Pattern Ledger priors.
7. **Gate** — `PROPOSED → APPROVED → LIVE → PROMOTED | REVERTED`. Unskippable by omission. Autonomy is opt-in and earned per surface.
8. **Experiment** — fixed horizon or prior-seeded bandit, never indefinite. Minimum sample per cluster-arm cell. At least one counter-metric with auto-rollback.
9. **Ledger** — the outcome is written back as an aggregated posterior, keyed by `surface_type × cluster_archetype × variation_axis × pattern`.

The base model is a commodity and improves for free behind a provider adapter. The Pattern Ledger and the Outcome Predictor are the parts that compound. See [ARCHITECTURE § Moat](docs/ARCHITECTURE.md#moat-generatorevaluator-separation-mvp).

---

## Install ladder [MVP]

Server-driven UI. The backend hands down declarative artifacts and the SDK renders them. It never DOM-patches a page it doesn't own.

| Tier | What you do | What Gradient can do |
| --- | --- | --- |
| **Tier 0 — Observe** | Drop one script tag. Zero migration. | Autocapture, DOM-derived component tree, so **scan / diagnose / rank / hypothesize all work day one**. Read-only. |
| **Tier 1 — Adopt Regions** | Wrap a surface, name its regions. Your components stay inside them, unchanged. | **Composition control** over the whole surface, plus **content control** on regions you hand over. Can now **ship**. |

Tier 0 earns the right to make a claim before you've changed a line of product code. Tier 1 converts the claim into a shipped change.

```html
<!-- Tier 0. That is the entire install. -->
<script src="http://localhost:3000/sdk/g.js" data-key="pk_lumen_demo" async></script>
```

```tsx
// Tier 1. Name the regions you already have; the components inside are untouched.
<GradientSurface id="lumen.pdp">
  <GradientRegion id="pdp.gallery"><ProductGallery /></GradientRegion>
  <GradientRegion id="pdp.cta.add_to_cart" contentOwn><AddToCartButton /></GradientRegion>
</GradientSurface>
```

### Two capabilities [MVP]

| | **Composition control** | **Content control** |
| --- | --- | --- |
| Governs | order, visibility, and layout of regions across a whole surface | the interior of a region you've handed over |
| Artifact | `CompositionManifest` | `ComponentTree` |
| Your components | stay yours — moved, hidden, or wrapped, never rewritten | replaced by a Gradient-rendered tree |
| Fixes | above-the-fold problems, section priority, funnel step order, sticky elements | copy, hierarchy inside a block, trust signals |

**You don't need to own a component's internals to move it.** That's the whole point of composition control, and it's what lets Gradient fix the demo's planted leak — a CTA sitting at 1,240px on an 844px viewport. No rewrite of that button's interior moves it above the fold.

### What this is not

- **Your framework is unaffected.** Next.js, React, Vue, Svelte, Rails, plain HTML. Gradient has no opinion about your stack, routing, data fetching, or build.
- **Gradient does not render your product.** It doesn't fetch your data, own your handlers, or reimplement your components. Under composition control your `<ProductGallery>` is an opaque block we can reposition.
- **"Framework-agnostic vanilla TypeScript" is our SDK's implementation, not a demand on you.** The core has no framework peer dependency so it fits anywhere. `@gradient/react` is a thin optional wrapper and the recommended path for React and Next.js.
- **Nothing outside a declared surface is touched.** You grant ownership per region and revoke it by deleting a wrapper.

**Dual provenance, one schema.** DOM-derived trees (observation) and Gradient-owned trees (control) are the same node type with a `provenance` discriminator. That's what makes Tier 0 → Tier 1 a graduation rather than a rewrite.

There is **no PR / codegen rail in v1**. Gradient does not open pull requests against your repo. That's Tier 2 and it lives in [ROADMAP](docs/ROADMAP.md#tier-2--the-pr-graduation-rail-vision) as **[VISION]**. Full-page Gradient-owned surfaces exist only for [bridge pages](docs/ROADMAP.md#bridge-pages-vision) — also **[VISION]**.

Native mobile is **[VISION]**.

---

## What we own, deliberately [MVP]

Gradient owns the analytics layer. We do not sit on top of PostHog.

- **Semantic autocapture.** An LLM assigns component roles once per screen; the mapping is cached and reused. Events key to semantic identity (`pdp.cta.add_to_cart`) rather than to a selector that breaks on the next deploy.
- **Structured events only.** No session replay.
- **Screenshots are server-side only** — Playwright for real sites, our own renderer for component trees and generated variants. No `html2canvas`.
- **PII is refused at the ingestion validator**, not scrubbed downstream. Unknown keys are *rejected*, not stripped. Form events record completion and a char-count bucket. Never values.

Inbound adapters for Heap / PostHog / Amplitude are **[VISION]** — and strategically, they make those tools a channel rather than a rival. See [PITCH § Objection drills](docs/PITCH.md#objection-drills-mvp).

---

## Honest limits, stated up front [MVP]

We'd rather ship these in the docs than have a judge find them.

- **Sample size arithmetic is brutal.** 3 clusters × 2 arms = 6 cells. Detecting a 10% relative lift on a 5% baseline needs roughly **31k sessions per cell**. Three mitigations, all in the design: target higher-baseline metrics first, seed bandits with ledger priors, stay cluster-agnostic until volume justifies splitting. Full working in [ARCHITECTURE § Statistical honesty](docs/ARCHITECTURE.md#statistical-honesty-mvp).
- **CUPED needs per-user pre-period data**, so it applies to returning users only. Not a general-purpose variance reduction win.
- **Ingestion auth is built** — publishable key, origin allowlist, per-key rate limiting, all enforced. One honest caveat: the rate-limit counter is per-process, so a multi-instance deployment would need a shared counter.
- **There is no row-level security in v1**, because v1 persists to SQLite. Not policies that get bypassed — none at all. Tenant isolation rests on application-layer scoping plus the Pattern Ledger holding aggregates only, and that second half is enforced: `pnpm db:check` fails if `pattern_ledger` ever gains a `tenant_id` or a content column. RLS belongs to the Postgres target ([D-40](docs/DECISIONS.md#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp)).
- **The cold-URL crawl can't see authenticated screens.** Logged-in funnels are a known gap.
- **The Pattern Ledger is pre-seeded from a simulated experiment corpus** for the demo, and labelled as seeded everywhere it appears.

---

## Two demo paths [MVP]

Both converge on the same artifact: a **semantic product graph**.

**Path A — cold URL.** Open [localhost:3000/scan](http://localhost:3000/scan) and paste any URL. No account, no key, nothing installed. Real Chrome loads up to 6 same-origin pages at 3 viewports, the DOM becomes a `dom_derived` component tree, and the model infers business model, funnel, ICPs, and which structural facts are problems. **The model is never asked for a number** — every opportunity figure and the ranking are computed in code from measured geometry blended with ledger priors, and shown as an interval with its assumptions listed. `authenticated_gap` is a required field, so a report cannot render without stating that logged-in funnels were never seen.

Measured on the demo storefront: the crawler finds the planted leak with zero instrumentation — CTA at **1,261px on an 844px** mobile viewport. (Path B reports 1,240px for the same leak: the crawler measures the button, the SDK measures the region containing it.)

```bash
curl -s localhost:3000/api/scan -H 'content-type: application/json' \
  -d '{"url":"http://localhost:3001/products/aurora-table-lamp","max_pages":3}' | jq '.leaks[0]'
```

`POST /api/scan` is public on purpose — requiring a key would reinstate the friction Path A exists to remove — and bounded instead: 4/min per caller and 20/min globally (`GRADIENT_SCAN_LIMIT_PER_MIN`, `GRADIENT_SCAN_GLOBAL_PER_MIN`), with SSRF-refused URLs returning 422 before they cost anyone quota.

**Path B — instrumented.** The Lumen storefront with the SDK installed: real seeded events through the real ingestion path, clusters, diagnosis, generation, ranking, gate, live experiment.

**The contract is where the two paths meet.** [localhost:3000/onboarding](http://localhost:3000/onboarding) is a chat whose output is the typed `growth_contract`, and a stored scan can seed it — brand tone and business model come from the crawl rather than from a question. The contract arrives complete before you type anything (`provider: 'inferred'`, no model call); conversation only revises it.

### Lumen, the demo storefront [MVP]

A DTC store we build in Next.js and React, using `@gradient/react` exactly as a customer would: **Product Detail, Cart, Checkout**, each declaring a surface with named regions.

Registry pre-wired — `checkout.cta.complete_purchase` is `FROZEN`, `pdp.cta.add_to_cart` is `FREE`. Composition constraints pre-wired too — `checkout.summary` precedes `checkout.cta.complete_purchase`, `checkout.total` is not hideable. So even a `FREE` CTA can't be moved above the order total.

Traffic is engineered so k-means genuinely separates three personas — **8,570 sessions, 113,534 events**, all pushed through the real ingestion endpoint:

| Seeded persona | Signature | Sessions | Add-to-cart | Reaches CTA |
| --- | --- | --- | --- | --- |
| Quick Browsers | mobile, session < 45s, single product view, social referral | 4,120 | 6.2% | 18.7% |
| Comparison Shoppers | desktop, 3+ product views, price-sort used, session > 4min | 2,840 | 14.1% | 93.0% |
| Ready Buyers | direct/email referral, adds within 60s | 1,610 | 31.4% | 96.8% |

Clustering is given behaviour only, and recovers 4,969 / 2,830 / 771 at a silhouette of 0.53. Comparison Shoppers come back almost exactly; Ready Buyers only partly, because the 69% who don't add look identical to a Quick Browser on every feature except referral. [Full detail and why that's the honest result.](docs/ARCHITECTURE.md#path-b-instrumented-mvp)

**Planted leak:** on mobile PDP, **71% of sessions never scroll to the CTA** — it sits at 1,240px on an 844px viewport, seven regions down. It is a *reach* failure, so it's a composition diagnosis, and the fix is a manifest that moves the CTA to position 2 or pins it sticky-bottom on mobile.

The generator POSTs over HTTP through the real ingestion path, batched 500–1000 rows, pre-seeded before the demo starts.

---

## Stack [MVP]

Local only. Nothing is deployed.

| Piece | Choice |
| --- | --- |
| Dashboard + API | Next.js on **:3000** |
| Lumen storefront | **:3001** — genuinely cross-origin, so CORS proves the third-party install works |
| Database | **local SQLite** via `node:sqlite` — built into Node 24, so no credentials, no network, no native build |
| Database (target) | Postgres + Drizzle `push`, schema kept in `packages/db/src/schema.ts` for the multi-tenant build |
| Vectors | `pgvector` — **[VISION]**, on the Postgres target only |
| Validation | Zod schemas shared across SDK / ingestion / LLM output validator / dashboard types |
| Crawling + screenshots | Playwright driving system Chrome (`channel: 'chrome'`) |
| SDK bundle | tsup |
| UI | Tailwind + shadcn/ui + Recharts |
| LLM | Behind a provider adapter, responses disk-cached by prompt hash **from the very first call**. Anthropic, OpenAI, or any OpenAI-compatible gateway — including one on `localhost`, so generation needs no vendor credential |

**SQLite notes.** `journal_mode = WAL`, `synchronous = NORMAL`. Crash-safe; gives up durability only against sudden power loss. That is a deliberate trade — seeding makes ~17,000 commits and `synchronous = FULL` turned a 7.7s seed into 51.6s, to protect data that `pnpm seed:events` regenerates anyway.

**Postgres notes, for the target build.** The Supabase *direct* connection is IPv6-only on the free tier and fails on many ISPs — use the pooler. If prepared-statement errors show up, switch to the **transaction pooler on :6543 with `prepare: false`**.

`DATABASE_URL` lives in `.env.local`, gitignored.

**Fixture-fallback flag.** A single env switch makes every LLM call and every crawl serve from disk fixtures. Dead venue wifi degrades the demo instead of killing it.

---

## Quickstart [MVP]

```bash
pnpm install
cp .env.example .env.local

# 1. build the workspace packages (the apps consume them via `exports`,
#    exactly as a customer would — no transpilePackages)
pnpm build

# 2. run both origins, in two terminals
pnpm dev                # dashboard + API  :3000
pnpm dev:lumen          # Lumen storefront :3001

# 3. seed, through the real ingestion path — the dashboard must be running
pnpm seed:events        # 8,570 sessions / 113,501 events, ~800 rows per POST
pnpm seed:ledger        # simulated experiment corpus, labelled source=simulated
```

Then drive the loop. Every step is an operator endpoint; `ADMIN` is the header
`-H 'x-gradient-admin-token: dev-admin-token'`.

```bash
curl -X POST localhost:3000/api/admin/cluster   $ADMIN   # k-means over stored sessions
curl -X POST localhost:3000/api/admin/diagnose  $ADMIN   # funnel drops, per cluster and pooled
curl -X POST localhost:3000/api/admin/generate  $ADMIN   # candidates through the 6-step chain
curl -X POST localhost:3000/api/admin/rank      $ADMIN \
  -d '{"top_k":2,"seed_training_corpus":true}'           # rank, veto, record predictions

# launch, then take it live through the gate — there is no path that skips this
curl -X POST localhost:3000/api/admin/experiment $ADMIN -d '{"action":"launch","top_k":2}'
curl -X POST localhost:3000/api/admin/gate       $ADMIN \
  -d '{"candidate_id":"<id>","action":"approve","actor":"you"}'
curl -X POST localhost:3000/api/admin/gate       $ADMIN \
  -d '{"candidate_id":"<id>","action":"launch","actor":"you"}'

pnpm seed:experiment                                     # arms assigned by the real resolver
curl -X POST localhost:3000/api/admin/experiment $ADMIN -d '{"action":"tick"}'
curl -X POST localhost:3000/api/admin/experiment $ADMIN -d '{"action":"resolve"}'
```

`resolve` will **refuse** while cells are under-powered, and say how many sessions
it needs. Add `"force":true` to override — the answer then carries the caveat with
it. Add `-- --breach` to `pnpm seed:experiment` to make the variant damage
checkout and watch the guardrail revert it automatically.

## The pages [MVP]

Two audiences, two shells. `app/(public)/` is for anyone who has installed nothing; `app/(panel)/` is for an instrumented customer. A shared nav would show operator tools to a stranger, or marketing copy to someone mid-experiment.

**Public — no install, no account:**

| Page | What it shows |
| --- | --- |
| `/` | what the product does, the two entry paths, and its own live figures — ledger cell and experiment counts read from the store, not hardcoded |
| `/scan` | paste a URL; crawl screenshots at 3 viewports, growth model, ranked leaks with intervals, and what a cold scan cannot tell you |

**Panel — per site, because the two kinds of site are not comparable:**

| Page | What it shows |
| --- | --- |
| `/panel` | the site index: which sites have the SDK and which have only been crawled, and what each state therefore permits |
| `/panel/lumen` | **instrumented**: contract, top diagnosis, registry, install snippets, and the region order *actually being served* right now per arm |
| `/panel/enfacial-app` | **observed**: growth model, ranked leaks, a proposed redesign with before/after, capture coverage, and what an install would add |
| `/panel/[site]/clusters` | discovered sizes beside seeded sizes, signatures, the partial-recovery caveat |
| `/panel/[site]/diagnoses` | segmented vs pooled, opportunity intervals with their assumptions |
| `/panel/[site]/candidates` | the validation chain, and every rejection with its stage, code and message |
| `/panel/[site]/experiments` | required n per cell, allocation curve, gate state machine, transition log |
| `/panel/[site]/contract` | the chat, the contract materialising field by field with inferred / confirmed / default provenance, and commit |
| `/ledger` | posteriors with heterogeneity, calibration curve, tenant boundary |

The loop pages **404 for a site with no SDK**, on purpose. "0 clusters" for a site
we have never seen a visitor on is a claim about their traffic; the truth is a
statement about our access. `/ledger` is the one page that is not per-site, because
the Pattern Ledger holds cross-tenant aggregates and has no `tenant_id` at all.

The old flat paths (`/clusters`, `/onboarding`, …) redirect to their `/panel/lumen/…`
equivalents, so anything already written down still resolves.

Numbers derived from seeded data are labelled `simulated`; a seeded cell that has
absorbed one real outcome is labelled `mixed`. Nothing on screen presents seeded
evidence as real.

**No database setup required.** v1 persists to a local SQLite file at
`.cache/gradient.db` through `node:sqlite`, which ships inside Node 24 — no
credentials, no network, no native build. `pnpm db:push` creates the schema (it is
idempotent) and `pnpm db:check` reports row counts and verifies the ledger's tenant
boundary.

```bash
pnpm db:push            # create or update the local SQLite schema
pnpm db:check           # row counts + assert pattern_ledger has no tenant_id
```

`GRADIENT_STORE=memory` forces the older JSON file store, which is occasionally
useful for throwaway runs where durability is a cost rather than a benefit.

**Postgres is the multi-tenant target, not a v1 requirement.** The Drizzle schema
lives in `packages/db/src/schema.ts` and `db:check:pg` / `db:push:pg` operate on it.
```bash
pnpm db:check:pg        # verify the pooler connects, enable pgvector, diagnose failures
pnpm db:push:pg         # drizzle-kit push (not generate + migrate)
```

Verify the pooler connects *before* writing schema against it — the direct
connection is IPv6-only on the Supabase free tier and fails on many ISPs.

**Keeping these docs honest is a build step.** `pnpm docs:check` verifies that every
relative link and anchor resolves, that superseded figures appear nowhere, that
load-bearing facts are present where they are claimed, that every number the pitch
quotes is also stated in the architecture, and that every claim-making section is
tagged `[MVP]` or `[VISION]`. It exists because these documents make numeric claims
measured from the running system, and a figure corrected in one file and left stale
in another is the first error a reader finds.



**Starting over:** `curl -X POST localhost:3000/api/admin/reset -H 'x-gradient-admin-token: dev-admin-token'`.
Deleting `.cache/store.json` while the dashboard is running does nothing — the
store keeps its state in process memory and will just rewrite the file.

**After changing a workspace package:** rebuild it, then delete the consuming
app's `.next` and restart its dev server. Otherwise a stale client bundle is
served and you will debug a fix that is already applied.

---

## Not in v1

Named here so scope is unambiguous; each has a trigger in [ROADMAP](docs/ROADMAP.md).

- PR / codegen rail (Tier 2) — **[VISION]**
- Full-page Gradient-owned surfaces (Gradient rendering your whole page from one tree) — **rejected** for customer products; it would mean owning your data binding and reimplementing your components. Lives only in [bridge pages](docs/ROADMAP.md#bridge-pages-vision) as **[VISION]**. See [DECISIONS D-33](docs/DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp)
- Native iOS / Android SDKs — **[VISION]**
- Ledger → RAG retrieval → distillation — **[VISION]**, each gated on volume
- Bridge pages — **[VISION]**
- Authenticated crawling — **[VISION]**
- Dynamic cluster-count selection (k is fixed at 3, tunable) — **[VISION]**
- Heap / PostHog / Amplitude inbound adapters — **[VISION]**
- RLS-governed tenant isolation — **[VISION]**, and the [blocking item](docs/ROADMAP.md#lane-1--hardening) before real multi-tenant traffic (ingestion auth itself is built)
- Per-user personalization — **rejected**, not deferred. See [DECISIONS D-14](docs/DECISIONS.md#d-14-segment-level-not-per-user-mvp)
