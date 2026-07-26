# Gradient — Roadmap

What's deliberately not in the hackathon build, and the **trigger** that unlocks each item.

Everything below is **[VISION]** unless marked otherwise. A roadmap item without a trigger is a wish, so each one names the condition that makes it the right next thing to build.

---

## Ordering logic

Three lanes, worked in this priority order:

1. **Hardening** — what must be true before a real customer's traffic touches this. Not optional, not interesting, blocking.
2. **Reach** — more surfaces the loop can act on (mobile, code rail, bridge pages, authenticated screens).
3. **Depth** — the ledger getting smarter, which is the only lane that compounds.

Depth is the most valuable and the most volume-dependent, which is why it sits last: it needs the first two lanes to produce the data.

---

## Lane 1 — Hardening

### Ingestion authentication [MVP]

**Built, not deferred.** Publishable key, origin allowlist, and per-key rate limiting are all enforced on `/ingest`, `/resolve`, and `/observe`. Mechanism and behaviour in [ARCHITECTURE § Ingestion authentication](ARCHITECTURE.md#ingestion-authentication-mvp).

It moved from roadmap to shipped because it turned out to be about forty lines against a seam that already existed, and leaving the single most obvious security question open would have cost more in a review than it cost to close.

**What remains:** the rate-limit counter is per-process. Sharing it across instances (Postgres with a short window, or Redis) is **[VISION]**, triggered by the first multi-instance deployment. Until then there is exactly one instance, so there is nothing to share.

### Tenant isolation beyond application scoping [VISION]

Today: **there is no row-level security**, because v1 persists to SQLite ([D-40](DECISIONS.md#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp)). Isolation rests on application-layer scoping — every store method takes a `tenant_id` — plus the Pattern Ledger holding aggregates only. The second half is enforced rather than promised: `pnpm db:check` exits non-zero if `pattern_ledger` gains a tenant-scoped or content column.

An earlier version of this entry said policies were "written and shown but bypassed by the service role." That was already a weak position and it is no longer even accurate, so it is corrected rather than quietly carried forward.

**Target:** move to the Postgres schema already in `packages/db/src/schema.ts`, with per-request scoped connections that RLS actually governs, so isolation survives an application-layer bug rather than depending on its absence.

**Trigger:** second paying tenant, or the first security review — whichever comes first.

---

### Evaluate guardrails against the permanent holdback [VISION]

Today: counter-metrics are compared against the **control arm**, which the bandit is actively trying to starve. The conflict is real and was measured — with a uniform 5% allocation floor, control fell to 38 checkout sessions and the guardrail went blind to a 28-point degradation in checkout completion. v1's answer is a protected 15% control floor ([D-36](DECISIONS.md#d-36-the-control-arm-gets-a-protected-allocation-floor-mvp)), which works but pays for safety in forgone conversions on every experiment.

**Target:** guardrails evaluated against the permanent holdback, which by definition never shrinks and is already excluded from every change. That decouples the safety comparison from the bandit entirely, lets the control arm be optimised away like any other arm, and returns the 10 points of traffic the floor currently reserves.

**Why it isn't v1:** the holdback is 5% of traffic and shares the same downstream-denominator problem — a counter-metric below the goal metric in the funnel gets a small slice of a small slice. Making it work needs a larger holdback, a sequential test tuned for small samples, or both, and choosing between those needs real traffic shapes rather than seeded ones.

**Trigger:** the first customer who challenges the 15% control floor on revenue grounds, or the first experiment whose guardrail cannot reach a verdict inside the contract horizon.

---

## Lane 2 — Reach

### Native iOS / Android SDKs [VISION]

Native clients rendering **the same `ComponentTree` and `CompositionManifest` schemas** as the web SDK — same node roles, same `semantic_id` and `region_id` spaces, same registry tiers, same composition and content split.

Both schemas were designed for this. `TreeNode` carries `role` and `style_tokens`, not HTML tags and CSS, so `role: 'cta'` maps to a `UIButton` or a Compose `Button` as naturally as to a `<button>` — that's why the web SDK never emits raw CSS. And `CompositionManifest` is pure ordering and visibility over named regions, which is if anything more natural on native: reordering children of a `LazyColumn` or a `UIStackView` is a first-class operation, with none of the CSS document-order hazards that make the web layout lint necessary.

Consequences worth planning for now:
- Release cadence. App Store review means a native SDK can't hot-fix itself; artifacts are server-driven so *manifests and trees* update freely, but SDK *logic* ships on the customer's release train.
- `dom_derived` has no analogue. Tier 0's zero-migration observe mode depends on walking a DOM. On native, observation needs either a view-hierarchy walk or explicit region declaration — so mobile likely starts at Tier 1.
- Composition likely lands before content on native, being the simpler of the two to implement against a view hierarchy.

**Trigger:** a design partner whose primary funnel is in-app rather than web. Not before — building a second renderer to serve zero mobile-first customers is the fastest way to double maintenance cost for nothing.

### Tier 2 — the PR graduation rail [VISION]

The third rung of the install ladder: Gradient opens a **pull request** against the customer's repository, converting a winning `gradient_owned` tree into native source code in their framework and their conventions.

The third rung is where a *winning* artifact becomes source code. For composition wins that's the more valuable half: a manifest that permanently reorders a surface for everyone is better expressed as the developer's own JSX in the new order, with the `GradientRegion` wrappers removed.

Why it matters strategically: it's the exit from "yet another runtime dependency." A pattern that won can be *retired into the codebase* — the regions go away, the code is theirs, and Gradient moves on to the next surface. The runtime footprint shrinks as value accumulates, which is the opposite of how most platforms behave and a strong answer to lock-in objections.

Why it isn't in v1: it needs repo access, per-framework codegen, style-convention inference, CI awareness, and a review workflow. Each of those is a project. And it is not required for the loop to close — Tier 1 regions already ship changes and measure them.

**The pitch is written to respect this.** "We ship real code" is not claimed anywhere. See [PITCH § Claims audit](PITCH.md#claims-audit-mvp).

**Trigger:** repeated customer request to graduate a *specific* winning pattern into their codebase — i.e. the loop is already producing winners worth keeping permanently. Building the rail before there are winners to graduate is building a pipeline with nothing in it.

**Sequencing when it happens:** one framework first (React + Tailwind, matching the largest slice of Tier 1 adopters), PR as a proposal that a human reviews normally, no auto-merge, ever.

### Bridge pages [VISION]

Gradient-hosted landing surfaces that sit between an ad click and the customer's product — **fully Gradient-owned trees, the one place full-surface ownership is appropriate.** We author the page, so there is no customer data binding to own and no components to reimplement. That's exactly why full-surface ownership was rejected for customer products ([DECISIONS D-33](DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp)) and is fine here.

Why it's attractive: it sidesteps the install ladder entirely. No script tag, no region markup, no adoption friction. It's also the highest-variance surface in a funnel (headline, offer framing, proof, form length) and the one where a growth engineer spends the most time.

Why it's deferred: it's a different product shape — hosting, custom domains, SEO considerations, and a separate analytics join back to the customer's conversion event. It also weakens the "we optimize *your* product" story if it arrives first.

**Trigger:** paid-acquisition-heavy customers asking for it, plus at least one Tier 1 customer already succeeding — so bridge pages read as an extension rather than an admission that install friction won.

### Authenticated crawling [VISION]

Path A is built and sees the pre-auth funnel only. Logged-in surfaces are reported as **unobserved** rather than guessed — `authenticated_gap` is a required field on `ScanReport`, so a report cannot render without stating what it never saw.

A related limitation the demo surfaced on its own: an anonymous crawler reaches `/cart` **empty**, so it correctly reported "no visible path to checkout" for a cart that has a checkout button once it holds an item. Crawling a funnel you cannot transact through has this failure mode independently of authentication, and the fix is the same one — a session that can carry state.

**Target:** credentialed crawl sessions (customer-provided test account, scoped and revocable) so post-login funnels — dashboards, onboarding flows, upgrade paths — enter the semantic product graph.

Meaningful complications: credential custody, crawling side effects (a crawler that clicks "delete workspace" is a support incident), and rate limiting against the customer's own systems. Needs a dry-run mode and an explicit destructive-action denylist before it touches a real account.

**Trigger:** first SaaS customer whose goal metric lives behind a login. For DTC — the demo's shape — the pre-auth funnel is most of the funnel, so this doesn't bind yet.

---

## Lane 3 — Depth

### Dynamic cluster-count selection [VISION]

k is **fixed at 3** and tunable as a constant. Auto-selection is out of scope for v1.

The reason isn't difficulty — silhouette scores and gap statistics are undergraduate material. It's that variable k destabilizes everything downstream: `cluster_archetype` is a **ledger key**, so a customer whose k drifts from 3 to 5 fragments their own history and pollutes the cross-tenant pooling structure. Fixed k keeps the ledger keyspace stable while it's still thin.

**Target:** per-tenant k chosen by cluster stability across nightly recomputes, with archetype identity mapped forward so ledger history survives a k change.

**Trigger:** enough tenants that archetype mapping can be validated against real ledger cells — practically, once the ledger has meaningful `n_experiments` at k=3. Not before, because there'd be nothing to validate the mapping against.

### Ledger maturation [VISION]

Three stages, each with an explicit volume trigger. The ordering is not optional — each stage needs the previous one's data.

#### Stage 1 — Aggregated posteriors [MVP]

Hierarchical posteriors over `surface_type × cluster_archetype × variation_axis × pattern`, with `n_experiments`, `n_sessions`, and `heterogeneity`. Consumed as priors by the Outcome Predictor and as bandit seeds.

Live in v1. Partly seeded from a simulated corpus, labelled `source = 'simulated'`.

#### Stage 2 — RAG retrieval over the ledger [VISION]

Retrieve the most relevant prior experiments — as aggregate cells plus their `variation_axis`/`pattern` labels — and put them in the generator's context, so generation starts from what worked rather than from scratch.

The `pattern_embeddings` table (pgvector) exists in v1 unpopulated, specifically so this doesn't require a schema migration later.

**Trigger:** roughly **200+ completed experiments** with observed outcomes, spread across at least 3 `surface_type` values. Below that, retrieval returns near-neighbours that are mostly noise, and a confidently-retrieved noisy prior is worse than no prior — it biases the generator without adding information.

**Guardrail:** retrieval returns aggregates and axis labels only. Never another tenant's tree, copy, or events. The structural pooling boundary survives this stage intact, which is a design constraint on the feature, not a preference.

#### Stage 3 — Distillation [VISION]

Fine-tune a small, fast generator on ledger-winning patterns. Upside is cost and latency per candidate, which directly raises how many candidates we can afford to generate and rank — and the ranking step is where our edge lives, so cheaper generation compounds.

**Trigger:** roughly **2,000+ completed experiments**, and a demonstrated gap between what retrieval-augmented prompting achieves and what the ledger implies is achievable. Distilling a thin ledger just bakes in noise permanently, at which point you own a worse model that you also have to maintain.

**Explicitly gated on volume.** This is the item most likely to be attempted too early because it sounds like the most impressive one. The base model improving for free is a better deal than a prematurely distilled small model, and it costs nothing.

### Outcome Predictor evolution [VISION]

v1 is a gradient-boosted regressor on tree-structural, cluster, diagnosis, and ledger-prior features. Deliberately boring, and it should stay boring for a while — the tracked metrics are **win rate** and **time-to-decision**, and a GBM moves both.

Later, in order of expected value:
1. **Per-tenant calibration layer** over the shared model, so a tenant whose users behave unusually isn't dragged toward the pooled mean.
2. **Uncertainty-aware ranking** — select candidates for expected *information gain*, not just expected lift, so under-explored ledger cells get filled deliberately.
3. **Learned tree embeddings** replacing hand-built structural features.

**Trigger for each:** the calibration curve showing systematic miscalibration that the current feature set can't explain. Model complexity should be a response to observed error, not to ambition.

### Autonomy dial progression [VISION]

The contract's `autonomy_level` is `PROPOSE_ONLY | APPROVE_TO_LIVE | AUTO_LIVE`, granted **per surface**, **per capability**, and only ever for `FREE` registry entries. Autonomy is earned, never defaulted.

Composition and content autonomy are granted separately, and in practice they should progress at different speeds. A bad copy change is a mild regression the guardrail catches; a bad reorder is visible to every user on that surface immediately, and the layout lint checks geometry rather than taste. Expect content to reach `AUTO_LIVE` well before composition on the same surface.

The progression we intend to support, once there's evidence to base it on:

| Level | State in v1 | Unlock evidence |
| --- | --- | --- |
| `PROPOSE_ONLY` | shipped, default | — |
| `APPROVE_TO_LIVE` | shipped | customer opts in per surface |
| `AUTO_LIVE` (per `FREE` surface) | schema supports it, granted manually | that surface has produced correct decisions under supervision, and the calibration curve is trustworthy in its cells |
| **Auto-graduated autonomy** | **[VISION]** | the system *proposes* raising its own autonomy on a surface, citing its track record; a human still grants it |
| **Portfolio autonomy** | **[VISION]** | Gradient chooses which surface to work on next, not just what to change on an assigned one |

`FROZEN` and `PROTECTED` never become autonomous at any level. That's not a roadmap item, it's the invariant the roadmap is built around.

**Trigger for auto-graduation:** a calibration curve tight enough that predicted lift is trustworthy per-cell, plus a rollback record showing the guardrail watcher catching regressions unaided. Autonomy should be granted on evidence the system produced about itself.

### Analytics inbound adapters [VISION]

Read event streams from **Heap, PostHog, and Amplitude** and map them onto our semantic event schema, so diagnosis can run on a customer's existing history rather than waiting for ours to accumulate.

The strategic point, spelled out because it's the answer to a common objection: an adapter turns those vendors into a **channel, not a rival**. Every product they instrument is a shorter path to a Gradient diagnosis. See [PITCH § Objection drills](PITCH.md#objection-drills-mvp).

Practical shape:
- Their events are selector- or name-keyed; ours are `semantic_id`-keyed. The adapter's real work is a mapping layer, likely LLM-assisted and cached the same way `semantic_mappings` is.
- Imported history is **observation only**. It can seed diagnosis and cluster definitions. It cannot write to the Pattern Ledger, because we didn't control the experiment that produced it and we can't verify the arms.
- Import must pass the same **rejecting** ingestion validator. An adapter that quietly strips unknown keys would undo the PII guarantee in the one code path where the data isn't ours.

**Trigger:** a prospect with 12+ months of instrumented history whose only objection is time-to-first-insight. That's the case where the adapter converts a lost deal.

---

## Explicitly not on the roadmap

Not deferred. Decided against.

| Item | Why |
| --- | --- |
| **Per-user personalization** | n=1 can't reach significance in a 10–15 day window; individual profiling is a much larger compliance surface for unmeasurable benefit. Segment-level is the design, not a stepping stone. See [DECISIONS D-14](DECISIONS.md#d-14-segment-level-not-per-user-mvp). |
| **Session replay** | A compliance surface and a bandwidth cost whose payoff is a human watching videos — precisely the labor we're replacing. |
| **Client-side screenshots (`html2canvas`)** | Slow, browser-inconsistent, wrong on cross-origin assets, and it ships pixels of the user's screen off-device. Server-side rendering of a tree we already hold means preview and reality can't diverge. |
| **PostHog as our analytics layer** | The loop needs events keyed to the same semantic identity the generator writes against and the registry governs. A selector-keyed third-party stream can't hold that join across the customer's next deploy. |
| **An LLM as the evaluator** | We need a number with a confidence interval, trained on our outcomes, cheap enough to score 12 candidates per diagnosis. An LLM scoring its own output is none of those, and correlates its errors with the generator's. |
| **DOM-patching the customer's page** | The whole safety argument — bounded blast radius, lintable artifacts, revert-by-re-serving — depends on server-driven rendering into declared regions. |
| **Full-surface ownership of customer products** | Gradient rendering a customer's whole page from one tree would mean owning their data binding and reimplementing their components per page. That's a migration onto our platform, not an install. Composition control gets whole-page reach without it. Full ownership exists only for [bridge pages](#bridge-pages-vision), which are ours to begin with. See [DECISIONS D-33](DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp). |
| **Indefinite experiments** | An experiment without an end is a decision that never gets made. `horizon_days` is capped at 60 in the contract schema. |
