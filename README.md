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
- **Supabase RLS policies are written and shown**, with the caveat that the service role bypasses them. Tenant isolation in v1 rests on application-layer scoping plus the ledger being aggregates-only.
- **The cold-URL crawl can't see authenticated screens.** Logged-in funnels are a known gap.
- **The Pattern Ledger is pre-seeded from a simulated experiment corpus** for the demo, and labelled as seeded everywhere it appears.

---

## Two demo paths [MVP]

Both converge on the same artifact: a **semantic product graph**.

**Path A — cold URL.** Paste any URL. Playwright crawls it, screenshots at 3 viewports, converts DOM to component trees, and an LLM infers business model, funnel, ICPs, and leaks. Opportunity size comes from structural heuristics plus ledger priors, with the uncertainty shown honestly. Authenticated screens are flagged as unseen.

**Path B — instrumented.** The Lumen storefront with the SDK installed: real seeded events through the real ingestion path, clusters, diagnosis, generation, ranking, gate, live experiment.

### Lumen, the demo storefront [MVP]

A DTC store we build in Next.js and React, using `@gradient/react` exactly as a customer would: **Product Detail, Cart, Checkout**, each declaring a surface with named regions.

Registry pre-wired — `checkout.cta.complete_purchase` is `FROZEN`, `pdp.cta.add_to_cart` is `FREE`. Composition constraints pre-wired too — `checkout.summary` precedes `checkout.cta.complete_purchase`, `checkout.total` is not hideable. So even a `FREE` CTA can't be moved above the order total.

Traffic is engineered so k-means genuinely separates three personas:

| Cluster | Signature | Sessions | Add-to-cart |
| --- | --- | --- | --- |
| Quick Browsers | mobile, session < 45s, single product view, social referral | ~4,120 | 6.2% |
| Comparison Shoppers | desktop, 3+ product views, price-sort used, session > 4min | ~2,840 | 14.1% |
| Ready Buyers | direct/email referral, adds within 60s | ~1,610 | 31.4% |

**Planted leak:** on mobile PDP, **71% of sessions never scroll to the CTA** — it sits at 1,240px on an 844px viewport, seven regions down. It is a *reach* failure, so it's a composition diagnosis, and the fix is a manifest that moves the CTA to position 2 or pins it sticky-bottom on mobile.

The generator POSTs over HTTP through the real ingestion path, batched 500–1000 rows, pre-seeded before the demo starts.

---

## Stack [MVP]

Local only. Nothing is deployed.

| Piece | Choice |
| --- | --- |
| Dashboard + API | Next.js on **:3000** |
| Lumen storefront | **:3001** — genuinely cross-origin, so CORS proves the third-party install works |
| Database | Supabase cloud Postgres via the **session pooler**, `aws-0-<region>.pooler.supabase.com:5432` |
| ORM | Drizzle, using **`drizzle-kit push`** — not generate + migrate |
| Vectors | `create extension vector` on day one |
| Validation | Zod schemas shared across SDK / ingestion / LLM output validator / dashboard types |
| Crawling + screenshots | Playwright driving system Chrome (`channel: 'chrome'`) |
| SDK bundle | tsup |
| UI | Tailwind + shadcn/ui + Recharts |
| LLM | Behind a provider adapter, responses disk-cached by prompt hash **from the very first call** |

**Connection notes.** The Supabase *direct* connection is IPv6-only on the free tier and fails on many ISPs — use the pooler. If prepared-statement errors show up, switch to the **transaction pooler on :6543 with `prepare: false`**.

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

**Postgres is optional.** With no `DATABASE_URL` the store falls back to a
file-backed local store at `.cache/store.json`, and everything above works. To
use Supabase instead:

```bash
pnpm db:check           # verify the pooler connects, enable pgvector, diagnose failures
pnpm db:push            # drizzle-kit push (not generate + migrate)
```

Run `pnpm db:check` **before** anything depends on the schema. Finding out that
IPv6 or the pooler host misbehaves after the Drizzle schema is written is the
expensive ordering.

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
