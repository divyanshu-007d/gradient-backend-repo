# Gradient — Decisions

Locked decisions, each with the alternative we turned down and the reason. Tagged **[MVP]** (in the hackathon build) or **[VISION]** (decided, deferred, with a trigger in [ROADMAP.md](ROADMAP.md)).

The mechanics of each decision live in [ARCHITECTURE.md](ARCHITECTURE.md). This file is the *why*, so that a future contributor — or a future us at 2am — can tell a considered constraint from an accident.

**On numbering.** Records are grouped by topic, not sorted by number, and numbers are never reused or reassigned — so a link to D-14 always means the same decision. Later records that revise earlier ones sit with their topic and carry an **Amends** line; the record they amend carries a matching **Amended** note. [D-33](#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp) and [D-34](#d-34-gradientreact-is-the-recommended-tier-1-path-mvp) are the current examples, both under Rendering. The revision history is deliberately visible: the original slot-only rendering model could not express a layout change, which meant it could not fix the demo's own headline leak, and that's worth showing rather than quietly overwriting.

---

## Index

**Rendering** — [D-01](#d-01-server-driven-ui-mvp) · [D-02](#d-02-three-tier-install-ladder-no-pr-rail-in-v1-mvp) · [D-03](#d-03-dual-provenance-trees-one-schema-mvp) · [D-04](#d-04-one-framework-agnostic-web-sdk-mvp) · [D-33](#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp) · [D-34](#d-34-gradientreact-is-the-recommended-tier-1-path-mvp)
**Capture** — [D-05](#d-05-own-the-analytics-layer-mvp) · [D-06](#d-06-semantic-autocapture-with-a-cached-role-mapping-mvp) · [D-07](#d-07-structured-events-only-no-session-replay-mvp) · [D-08](#d-08-screenshots-server-side-only-mvp) · [D-09](#d-09-pii-refused-at-the-ingestion-validator-mvp)
**Onboarding** — [D-10](#d-10-chat-compiles-to-a-typed-growth-contract-mvp) · [D-11](#d-11-infer-first-confirm-second-ask-last-mvp) · [D-43](#d-43-the-onboarding-ui-reaches-the-engine-through-server-actions-mvp)
**Moat** — [D-12](#d-12-generatorevaluator-separation-mvp) · [D-13](#d-13-the-outcome-predictor-is-a-gbm-not-an-llm-mvp)
**Clustering** — [D-14](#d-14-segment-level-not-per-user-mvp) · [D-15](#d-15-k3-fixed-and-tunable-mvp) · [D-16](#d-16-human-legible-labels-with-visible-signatures-mvp) · [D-17](#d-17-cold-start-from-cheap-proxies-mvp) · [D-18](#d-18-separate-cadences-for-definitions-and-assignment-mvp)
**Safety** — [D-19](#d-19-registry-tiers-frozen--protected--free-mvp) · [D-20](#d-20-validation-chain-on-model-output-mvp) · [D-21](#d-21-approval-gate-as-an-explicit-state-machine-mvp) · [D-22](#d-22-bounded-experiments-minimum-cell-sample-mandatory-counter-metric-mvp) · [D-35](#d-35-a-guardrail-breach-requires-significance-not-just-a-threshold-mvp) · [D-36](#d-36-the-control-arm-gets-a-protected-allocation-floor-mvp) · [D-37](#d-37-one-experiment-per-surface-and-resolving-stops-it-mvp)
**Honesty** — [D-23](#d-23-publish-the-sample-size-arithmetic-mvp) · [D-24](#d-24-scope-cuped-to-returning-users-mvp) · [D-25](#d-25-enforce-the-three-ingestion-bounds-mvp) · [D-39](#d-39-a-seeded-ledger-cell-updated-by-a-real-outcome-is-mixed-mvp)
**Demo** — [D-26](#d-26-two-paths-converging-on-the-semantic-product-graph-mvp) · [D-27](#d-27-seed-lumen-through-the-real-ingestion-path-mvp) · [D-28](#d-28-pre-seed-the-ledger-and-label-it-seeded-mvp) · [D-41](#d-41-the-scan-model-is-asked-for-judgement-never-for-numbers-mvp) · [D-42](#d-42-apiscan-is-public-and-bounded-not-gated-mvp) · [D-45](#d-45-the-crawl-reads-the-whole-page-and-reports-how-much-of-it-it-read-mvp) · [D-46](#d-46-a-redesign-proposal-is-illustrated-by-our-own-renderer-and-can-never-claim-to-be-applied-mvp)
**Business** — [D-29](#d-29-traffic-tiered-platform-fee-plus-capped-performance-mvp) · [D-30](#d-30-sell-labor-not-tooling-mvp)
**Stack** — [D-31](#d-31-local-only-supabase-pooler-drizzle-kit-push-shared-zod-mvp) · [D-32](#d-32-provider-adapter-with-disk-cache-and-fixture-fallback-mvp) · [D-38](#d-38-the-store-is-a-process-singleton-on-globalthis-mvp) · [D-40](#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp) · [D-44](#d-44-public-and-panel-are-separate-route-groups-mvp) · [D-47](#d-47-the-panel-is-per-site-and-install-state-is-a-union-rather-than-a-flag-mvp)

---

## Rendering

### D-01 Server-driven UI [MVP]

**Decision.** The backend hands down declarative artifacts — a `CompositionManifest` or a `ComponentTree`. The SDK renders them. It never DOM-patches a page it doesn't own.

**Rejected.** Selector-based DOM mutation, the way every visual A/B tool works.

**Why.** This is the decision the entire safety argument rests on, and it's what makes an autonomous agent tolerable near production. DOM patching gives you an unbounded blast radius (a selector can match anything), an unlintable artifact (a mutation script is code, not a structure you can validate), flicker, and a revert path that means un-applying a mutation on a page that has since changed. Server-driven rendering gives you a blast radius bounded by what the customer explicitly declared, a declarative artifact we can run a schema check, a constraint check, and a design lint against *before* it renders, and revert-by-re-serving-the-previous-artifact.

The cost is real: we can only change what the customer declared, so Tier 1 requires customer markup. We took that cost deliberately. Without it, "we let a language model change your production UI" is a sentence no engineering lead accepts.

**Amended.** Originally this decision described one artifact — a component tree rendered into a slot. That was too narrow: it could not express a layout change, and layout is where most funnel leaks live. Superseded in scope by [D-33](#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp), which adds composition as a second artifact. The server-driven principle is unchanged.

---

### D-02 Three-tier install ladder, no PR rail in v1 [MVP]

**Decision.** **Tier 0 Observe** — one script tag, zero migration; autocapture plus a DOM-derived tree, so scan, diagnose, rank, and hypothesize all work day one, read-only. **Tier 1 Adopt Regions** — wrap a surface, name its regions; Gradient gets composition control over the surface and content control over regions you hand over, and can now ship. **No PR / codegen rail in v1**; that's Tier 2 and it's **[VISION]**.

**Rejected.** Requiring region adoption before delivering any value; and building the PR rail in v1.

**Why Tier 0 exists.** Value before migration inverts the sales conversation. Instead of "install this and trust us," it's "here's what it already found in your funnel." The prospect risks a script tag, not a sprint. And because a `dom_derived` tree uses the same schema as a `gradient_owned` one ([D-03](#d-03-dual-provenance-trees-one-schema-mvp)) and carries observed document order, everything upstream of shipping genuinely works — including proposing composition changes. The diagnosis isn't a demo, it's the real pipeline running read-only.

**Why no PR rail in v1.** It needs repo access, per-framework codegen, style-convention inference, CI awareness, and a review workflow — each a project — and the loop closes without it. Tier 1 already ships changes and measures them.

**The install cost we accept.** Tier 1 is a surface wrapper plus an id per region, not the single line of markup this decision originally specified. That's a real diff on the customer's page. It buys the ability to fix layout, which is where most leaks are, and it still requires no repo access, no codegen, and no change to component internals or data fetching. [PITCH § How hard is install](PITCH.md#how-hard-is-install) states the larger ask plainly rather than implying a one-liner.

**The consequence we accept.** Differentiation cannot rest on "we ship real code." It rests on automatic segmentation + automatic generation + composition control + the evaluator. [PITCH.md](PITCH.md) is written to that constraint, and the claims audit there explicitly marks the code-shipping claim as **not claimed**.

**Amended.** Tier 1 was originally "Adopt Slots," one line per slot, content-only. See [D-33](#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp).

---

### D-03 Dual-provenance trees, one schema [MVP]

**Decision.** One `ComponentTree` type with a `provenance` discriminator: `dom_derived` for observation, `gradient_owned` for control.

**Rejected.** Separate types for "the page as we found it" and "the page as we propose it."

**Why.** Two types would mean two parsers, two validators, two diff implementations, and a genuine rewrite at the Tier 0 → Tier 1 boundary — exactly the friction the ladder exists to avoid. One schema means the dashboard can diff observed against proposed with one code path, the design linter runs against both, and graduating a surface to Tier 1 changes a provenance flag rather than a data model.

It also keeps Path A and Path B honest: a Playwright crawl and a Tier 0 SDK walk produce the same artifact, so a cold-URL diagnosis and an instrumented one are the same computation on differently-sourced input.

---

### D-04 One framework-agnostic web SDK [MVP]

**Decision.** A single vanilla-TypeScript **core**, no framework dependency, shipped both as a script tag (IIFE) and as an npm package from one source, bundled with tsup. Thin optional framework wrappers sit on top of it.

**Rejected.** Per-framework SDKs as the primary implementation (React, Vue, Svelte each with their own logic). Also rejected: npm-only distribution.

**Why.** Per-framework implementations multiply maintenance by the number of frameworks and gate adoption on the customer's stack, for a renderer whose job is direct DOM construction. And the two distribution channels serve genuinely different moments: the script tag is what makes Tier 0 zero-migration (works in a tag manager, on a Shopify theme, with no build step), while npm is what a Tier 1 team wants once regions are part of their component tree.

Cost: we hand-write DOM construction instead of leaning on a framework's reconciler. For rendering a bounded tree into a region, that's a small amount of code and it's ours.

**Amended.** "No framework peer dependency" now describes the *core* only. Composition control in React is a children reorder, which is dramatically safer done by React than by moving DOM nodes underneath it — so `@gradient/react` exists and is the recommended Tier 1 path. It holds no logic of its own. See [D-34](#d-34-gradientreact-is-the-recommended-tier-1-path-mvp).

Native mobile is **[VISION]** ([ROADMAP](ROADMAP.md#native-ios--android-sdks-vision)), and the schema was designed for it — `role` and `style_tokens` rather than tags and CSS.

---

### D-33 Composition control and content control as orthogonal capabilities [MVP]

**Amends** [D-01](#d-01-server-driven-ui-mvp), [D-02](#d-02-three-tier-install-ladder-no-pr-rail-in-v1-mvp), [D-19](#d-19-registry-tiers-frozen--protected--free-mvp), [D-20](#d-20-validation-chain-on-model-output-mvp).

**Decision.** Gradient exercises control at two separate levels, with separate artifacts and separate governance.

- **Composition control** — order, visibility, and container layout of *regions* across a whole surface. Artifact: `CompositionManifest`. The customer's components are opaque leaves that can be moved, hidden, or wrapped, never rewritten.
- **Content control** — the interior of a region handed over explicitly. Artifact: `ComponentTree`. This is the original slot model, now one capability among two.

**Rejected — the original slot-only design.** Content control alone cannot fix a layout problem. The demo's planted leak is a CTA at 1,240px on an 844px viewport, and no rewrite of that button's interior moves it above the fold. Worse, the Pattern Ledger's own worked example is `cta_position × sticky_mobile_cta` — a composition pattern. The architecture as first written could not produce the artifact the pitch closed on. That was an internal contradiction, not a scope choice.

**Rejected — full-surface ownership (Gradient renders the whole page from one tree).** This is the other obvious way to get whole-page control, and it's much worse. It requires Gradient to own the customer's data binding, reimplement their components, and replicate their API surface per page. That's a migration onto our platform rather than an install, it collapses under the first question about data fetching, and it throws away the property that makes Tier 1 adoptable — that your components stay yours. Full-surface ownership survives only for [bridge pages](ROADMAP.md#bridge-pages-vision), which are Gradient-hosted to begin with — **[VISION]**.

**Why the split is the right shape.**

1. **You don't need to own a component's internals to move it.** That single observation is what makes whole-page control possible without whole-page ownership. Reordering `<ProductGallery>` requires knowing nothing about galleries.
2. **Most real wins are composition wins.** Above-the-fold placement, section priority, funnel step order, sticky CTAs. Copy is the smaller half of the growth engineer's job, and it was the only half the original design could do.
3. **It's a stronger position.** "It rewrote your button copy" is a CRO tool. "It restructured your mobile PDP so the CTA is above the fold, and proved it with a guarded experiment" is a growth engineer. Given no PR rail in v1 ([D-02](#d-02-three-tier-install-ladder-no-pr-rail-in-v1-mvp)), composition control is what makes the differentiation claim honest rather than a consolation prize.
4. **In React it's safer than content control.** Composition is a children reorder keyed by `region_id` — component identity preserved, state preserved, no `ref` mounting, no hydration mismatch. Content control is the one with the genuine DOM ownership conflict, and it's now the narrower capability.
5. **Diagnosis can route to the right capability.** A reach failure gets composition candidates; an act failure gets content candidates. That stops the generator producing twelve copy variants for a problem copy cannot fix.

**What it costs, all four of them real.**

- **A larger Tier 1 install** — a surface wrapper plus an id per region, not one line. Stated plainly in the pitch.
- **A new class of lint.** Reordering breaks CSS sibling selectors, grid placement, margin collapse, and tab order. Hence the layout lint and the focus-order check in [D-20](#d-20-validation-chain-on-model-output-mvp) — which catch geometry, not taste.
- **A new class of registry rule.** Tiers had to extend to composition, and relational constraints (`precedes`, `not_hideable`) had to be added, because freezing an element's interior does not freeze its position ([D-19](#d-19-registry-tiers-frozen--protected--free-mvp)).
- **Possible layout shift after paint** when the cluster is only resolvable client-side. Mitigated by server-side manifest resolution wherever the cluster is inferable from request headers, not eliminated.

**One candidate, one kind.** We never generate a simultaneous composition and content change for the same diagnosis. A combined win is unattributable to a `variation_axis` and therefore unlearnable, which defeats the ledger. Sequencing them is two experiments.

---

### D-34 `@gradient/react` is the recommended Tier 1 path [MVP]

**Amends** [D-04](#d-04-one-framework-agnostic-web-sdk-mvp).

**Decision.** The vanilla core stays the single source of truth and holds all logic. `@gradient/react` is a thin official wrapper — roughly a hundred lines, exporting `GradientSurface` and `GradientRegion` — and it is the **recommended Tier 1 path for React and Next.js**. The script-tag path remains fully supported: Tier 0 unchanged, and Tier 1 composition performed by moving declared region elements within their surface container.

**Rejected.** Keeping the wrapper unofficial or absent, on the strength of D-04's framework-agnostic stance. Also rejected: making React a dependency of the core.

**Why this is a deliberate shift, not a drift.** D-04's reasoning was that a renderer doing direct DOM construction needs no framework. That holds for *content* control. It does not hold for *composition* control in a React app: moving DOM nodes underneath React's reconciler is exactly the class of bug D-01 exists to prevent, whereas letting React reorder its own keyed children is trivially safe and preserves component state. Refusing a wrapper on principle would mean shipping the less safe integration to the majority of our market.

**What keeps D-04 intact.** The wrapper contains no logic — no fetching, no validation, no rendering decisions. Delete it and everything still works through the vanilla path. Vue and Svelte wrappers become mechanical if demand appears, and their absence costs those users nothing but ergonomics.

**Honest cost.** React is now first-class and the others are merely supported. That's a real ranking where D-04 implied none, and it will show up as better-tested React behaviour. Given Next.js dominance in the segment we're selling into, that's the ranking we'd choose anyway — but it should be a choice on the record, not something that happened.

---

## Capture

### D-05 Own the analytics layer [MVP]

**Decision.** Gradient owns capture end to end. We do not integrate PostHog.

**Rejected.** Sitting on top of PostHog (or Segment, or Amplitude) as the event layer.

**Why.** The loop needs events keyed to the same semantic identity that the generator writes against and the registry governs. A third-party stream keyed to CSS selectors or hand-named events cannot hold that join across the customer's next deploy — and the join breaking is silent, discovered later, at the moment our decision quality depends on it. Owning capture also means the PII guarantee in [D-09](#d-09-pii-refused-at-the-ingestion-validator-mvp) is enforceable at our validator rather than delegated to someone else's config.

The obvious counter — "integrating is faster and reduces install friction" — is answered by [D-02](#d-02-three-tier-install-ladder-no-pr-rail-in-v1-mvp): our install friction is already one script tag.

Reading *from* those tools later is a different thing and we want it: inbound adapters are **[VISION]** ([ROADMAP](ROADMAP.md#analytics-inbound-adapters-vision)), and they turn those vendors into a channel rather than a competitor.

---

### D-06 Semantic autocapture with a cached role mapping [MVP]

**Decision.** An LLM assigns component roles **once per screen**, keyed by a structural fingerprint of the `dom_derived` tree. The mapping is cached in `semantic_mappings` and reused. Events carry `semantic_id`.

**Rejected.** Selector-based autocapture. Also rejected: asking the customer to hand-annotate every element.

**Why.** `div.pdp > button.btn-primary` dies on a refactor and takes the historical join with it — you don't just lose future events, you lose the ability to compare against the past. Semantic identity survives markup change, which is exactly the property a system that *makes* markup changes needs.

Hand-annotation is the honest alternative and it's a migration, which contradicts Tier 0.

Cost is bounded because the mapping is cached: LLM spend is O(screens × redesigns), not O(sessions). Re-fingerprinting on structural drift triggers one re-map.

---

### D-07 Structured events only, no session replay [MVP]

**Decision.** Structured events. No session replay, as a product decision rather than a scope cut.

**Rejected.** Session replay, which every analytics vendor ships and every buyer asks about.

**Why.** Replay's payoff is a human watching videos to form a hypothesis. That is precisely the labor we're replacing — building it would be funding the workflow we're arguing against. It's also a large compliance surface (replay captures whatever is on screen, including things nobody intended to send us) and a meaningful bandwidth cost.

We accept losing a familiar checkbox in demos. The counter-position is stronger: our diagnosis is computed, not watched.

---

### D-08 Screenshots server-side only [MVP]

**Decision.** Playwright (local Chromium) for real sites; our own renderer for component trees and generated variants. No `html2canvas`.

**Rejected.** Client-side rasterization.

**Why.** `html2canvas` is slow on the user's main thread, inconsistent across browsers, silently wrong on cross-origin assets and many CSS features, and it ships pixels of the user's screen off-device — which reopens everything [D-09](#d-09-pii-refused-at-the-ingestion-validator-mvp) closes.

The decisive reason is different, though: rendering a variant server-side from the same tree that will be served live means **preview and reality cannot diverge.** The approval screen shows the artifact, not an approximation of it. That matters when a human is being asked to approve something on the basis of what they see.

---

### D-09 PII refused at the ingestion validator [MVP]

**Decision.** Zod `.strict()` at ingestion. **Unknown keys are rejected, not stripped** — `422` with the offending key named. Form events record completion and a `char_bucket`. Never values.

**Rejected.** Stripping unknown keys, or scrubbing PII downstream.

**Why.** A stripping validator accepts a payload containing an email address and quietly discards it. The customer can ship that bug and run it for a week, and nobody finds out — least of all them. A rejecting validator fails their integration loudly on the first event, which is the only failure mode that actually protects the end user. Loud failure at the boundary beats silent correctness after it.

Downstream scrubbing is worse still: it means the PII was accepted, transported, and written before anyone looked at it.

Cost: we will occasionally break a customer's integration over a harmless extra field. That's the intended behaviour, and the error names the key so the fix takes a minute. There is no code path from the SDK to a form's `value`.

---

## Onboarding

### D-10 Chat compiles to a typed Growth Contract [MVP]

**Decision.** Onboarding is a conversation whose output is a typed `growth_contract` — `goal_metric`, `guardrail_metrics` with rollback thresholds, `registry_overrides`, `brand_constraints`, `autonomy_level`, `horizon_days`. **Everything downstream reads the contract, never the transcript.**

**Rejected.** Passing conversation context into the generator, agent-style. Also rejected: a traditional settings form.

**Why.** A transcript is not auditable and not diffable. "Why did it change that?" has to resolve to a row you can read, not a conversation you have to interpret — and a model re-reading a transcript can reach a different conclusion on Tuesday than it did on Monday. The contract makes intent an artifact with a version.

It's also where invariants get enforced: `guardrail_metrics` has `min(1)`, so a user cannot omit their way out of a counter-metric, and `horizon_days` caps at 60, so no experiment runs forever.

A form would achieve the same typing and lose the thing chat is genuinely good at — inferring most of the contract from what we already observed, so the user is correcting rather than composing.

---

### D-11 Infer first, confirm second, ask last [MVP]

**Decision.** The chat proposes a complete contract from observed surfaces, funnel shape, and baselines. It shows it. It asks the user to correct it. Open questions are the last resort.

**Rejected.** An interview that asks the user to specify each field.

**Why.** Correcting a wrong guess is faster and more accurate than composing from nothing, and it demonstrates competence in the first thirty seconds — the system shows it already read the product. It also fails better: a user who abandons onboarding halfway has a usable contract, because the defaults were inferred rather than empty.

The risk is a confidently wrong inference passing unnoticed. Mitigated by showing every field explicitly and requiring an accept, not by asking fewer questions.

---

## Moat

### D-12 Generator/evaluator separation [MVP]

**Decision.** The base model is a commodity, swappable behind a provider adapter, and improves for free. The moat is the **Pattern Ledger** (aggregated hierarchical posteriors keyed by `surface_type × cluster_archetype × variation_axis × pattern`, with sample counts and heterogeneity) plus the **Outcome Predictor** trained on it.

**Rejected.** Building the moat on prompt engineering, agent scaffolding, or a fine-tuned generator.

**Why.** Anything built on prompt craft evaporates on the next model release. Building on that is choosing to be disrupted by your own vendor's roadmap. Meanwhile the outcome corpus — which pattern won, on which surface type, for which cluster archetype — is not on the internet and cannot be bought. It only accumulates by running the loop.

**Aggregates, not anecdotes.** A ledger cell is a posterior plus counts plus heterogeneity. No tenant's tree, copy, or events are stored there. That makes the cross-tenant pooling boundary **structural rather than a policy promise**: there is no query that returns another customer's content because the content was never written. "We promise not to look" and "there is nothing to look at" are different products in a security review.

**Measured, not asserted.** Two dashboard metrics: **win rate** (do ranked candidates beat control?) and **time-to-decision** (does prior-seeding reduce required traffic?). Both should improve as the ledger fills. If they don't, the moat isn't real, and we'd rather learn that from our own dashboard than from a customer.

Distillation is **[VISION]**, explicitly gated on volume ([ROADMAP](ROADMAP.md#ledger-maturation-vision)) — distilling a thin ledger bakes in noise permanently.

---

### D-13 The Outcome Predictor is a GBM, not an LLM [MVP]

**Decision.** A gradient-boosted regressor over tree-structural, cluster, diagnosis, and ledger-prior features. Three jobs: **rank** N candidates to top-k, **seed** the bandit with priors, **calibrate** by logging predicted vs actual.

**Rejected.** An LLM-as-judge scoring its own generated candidates.

**Why.** We need four properties simultaneously: a number with a confidence interval; training on *our* outcomes rather than someone's pretraining corpus; cheap enough to score 12 candidates per diagnosis on every pass; and improvement driven by our data rather than a vendor's release schedule. A GBM on ledger features has all four.

An LLM judge has none of them, and adds a specific failure: its errors correlate with the generator's, because it shares the generator's priors. A model that likes its own bad idea twice is worse than no evaluator, because it launders the mistake as a score.

The separation is the strategic point. The generator commoditizes; the evaluator compounds. When everyone can generate 50 plausible variants, knowing which 3 to run is the scarce thing.

---

## Clustering

### D-14 Segment-level, not per-user [MVP]

**Decision.** Clustering is segment-level. Per-user personalization is **rejected, not deferred.**

**Rejected.** Individual-level personalization, which is what the category's marketing promises.

**Why**, on three independent grounds:

1. **Statistics.** n=1 cannot reach significance in a 10–15 day window. A system claiming *measured* per-user lift is claiming something it cannot measure. We'd be doing what we criticize incumbents for: producing confident numbers that don't survive inspection. See [ARCHITECTURE § Statistical honesty](ARCHITECTURE.md#statistical-honesty-mvp).
2. **Compliance.** "Mobile social-referral sessions saw variant B" is a sentence that goes in a DPA and survives an audit. Individual behavioural profiling is a materially larger compliance surface — consent, access requests, retention, cross-border — for benefit we just established is unmeasurable.
3. **Competitive.** The axis that matters isn't granularity, it's who does the work. Dynamic Yield and Intellimize have **humans** define segments and **humans** hand-design variants. Here both halves are automatic. Competing on granularity would concede their frame; competing on labor changes the question.

Segments also stay useful when volume is thin: clusters drive diagnosis and targeting even when the *decision* is pooled ([D-23](#d-23-publish-the-sample-size-arithmetic-mvp)).

---

### D-15 k=3, fixed and tunable [MVP]

**Decision.** k-means with **k=3**, fixed as a tunable constant. Auto-selection of k is out of scope — **[VISION]**.

**Rejected.** Silhouette/gap-statistic selection of k per tenant.

**Why.** Not difficulty — this is undergraduate material. `cluster_archetype` is a **Pattern Ledger key**. A tenant whose k drifts from 3 to 5 fragments their own ledger history and pollutes the cross-tenant pooling structure, and there is no way to validate an archetype-mapping-forward scheme while the ledger is thin. Fixed k keeps the keyspace stable during the period when stability matters most.

Three is also the right number for the sample-size reality: 3 clusters × 2 arms = 6 cells is already more than most target customers can power ([D-23](#d-23-publish-the-sample-size-arithmetic-mvp)). More clusters would be more findings and fewer decisions.

Trigger for revisiting: [ROADMAP](ROADMAP.md#dynamic-cluster-count-selection-vision).

---

### D-16 Human-legible labels with visible signatures [MVP]

**Decision.** Every cluster gets a name and its feature signature rendered in the dashboard — "Quick Browsers: mobile, session < 45s, single product view, social referral."

**Rejected.** Opaque cluster IDs, on the grounds that the system acts on them anyway.

**Why.** An unnamed cluster is not a finding, it's a number. The approval gate asks a human to authorize a change targeted at a segment; they cannot exercise judgment on "Cluster 2." The signature is also our own debugging surface — a cluster whose signature reads as noise is a clustering bug we'd otherwise ship, and a legible label is the cheapest possible check that k-means found structure rather than a partition of nothing.

It's also the demo beat that lands hardest: nobody defined those segments, and you can read them.

---

### D-17 Cold start from cheap proxies [MVP]

**Decision.** Assign a cluster at `session_start` from device, referral, and landing page. Refine after N interactions once behavioural features exist.

**Rejected.** Waiting for enough behaviour before assigning; or serving a default variant to unassigned sessions.

**Why.** The decision has to be made on the first render — that's when the surface needs a manifest. Waiting means the first pageview, which is the one that matters most for a Quick Browser whose whole session is under 45 seconds, gets no treatment at all.

The proxies are chosen because they're available at request time and genuinely predictive in the demo's feature space: device and referral are two of the three features that separate the personas. Refinement then corrects the guess when real evidence arrives — a "Quick Browser" who starts price-sorting is a Comparison Shopper, and [D-18](#d-18-separate-cadences-for-definitions-and-assignment-mvp) handles what that means for analysis.

---

### D-18 Separate cadences for definitions and assignment [MVP]

**Decision.** Cluster **definitions** (centroids, labels) recompute **nightly**. A session's **assignment** re-evaluates **per session** on new evidence. Assignment history is retained, and experiments analyze the cluster a session held **at assignment time**.

**Rejected.** One cadence for both — either continuous recomputation or nightly assignment.

**Why.** Continuously drifting centroids would silently redefine the population being measured mid-experiment: you'd compare a variant against a control drawn from a different distribution and never see it happen. Nightly assignment, conversely, would leave a session in a stale bucket for its entire lifetime, which defeats [D-17](#d-17-cold-start-from-cheap-proxies-mvp).

Retaining assignment history is the part that's easy to skip and expensive to omit. Without it, reassignment leaks into results — a session that converts and *then* gets reclassified would credit the wrong cluster, biasing exactly the cells the ledger learns from.

---

## Safety

### D-19 Registry tiers: FROZEN / PROTECTED / FREE [MVP]

**Decision.** Every semantic node and every region carries a tier, governing **both content and composition**. **`FROZEN`** — never touched; interior cannot change and it cannot be moved, hidden, or relaid out. **`PROTECTED`** — changeable, human approval always required, autonomy cannot bypass. **`FREE`** — eligible for autonomous iteration at the contract's autonomy level. Defaults are inferred (payment, auth, legal → `FROZEN`) then overridden explicitly via `registry_overrides`. Plus **composition constraints** — `pinned`, `precedes`, `not_hideable`, `same_viewport` — for relationships between regions.

**Rejected.** A single allow/deny flag. Also rejected: trusting the model's judgment about what's sensitive. Also rejected: tiers governing content only.

**Why tiers govern composition too.** A `FROZEN` content tier does not stop a manifest from burying that node at the bottom of the page. Freezing an element's interior and freezing its position are different guarantees, and a safety model that only expresses the first one has a hole exactly the size of the capability that makes Gradient useful.

**Why constraints as well as tiers.** Tiers are per-entry; the dangerous composition failures are relational. "The purchase button must not appear above the order total" is not expressible as a tier on either region. So `precedes` and friends exist, inferred for known surface types and overridable in the contract.

**Why.** Two tiers can't express the common case: "you may propose changes to my checkout copy, but a human signs off every time." Collapsing that into "deny" loses real value; collapsing it into "allow" is how you end up with an autonomous system editing a payment flow.

Inferring defaults matters as much as the tiers. A registry that starts empty is a registry that starts permissive, and the failure mode of a permissive default is discovered in production. Payment and auth surfaces are `FROZEN` until someone deliberately says otherwise.

In the demo `checkout.cta.complete_purchase` is `FROZEN` and `pdp.cta.add_to_cart` is `FREE`, and the generator is shown attempting the former and being refused.

---

### D-20 Validation chain on model output [MVP]

**Decision.** Every candidate, fail-fast, in order: **schema conformance** → **completeness check** (composition: `order ∪ hidden` equals declared regions exactly) → **registry tier check** → **constraint check** (composition constraints hold) → **design lint** (accessibility including DOM-order/visual-order agreement, hierarchy, brand tokens, and for composition a layout render at 3 viewports) → **retry once with the violation fed back, then reject.**

**Rejected.** Trusting structured-output mode. Also rejected: unlimited retries.

**Why.** Malformed and unsafe model output is the expected case, not the exceptional one, and the ordering is deliberate — cheap checks first, so a candidate that doesn't parse never reaches the linter. The registry check sits *before* the design lint because a `FROZEN` violation is a hard stop regardless of how good the design is.

Design lint is what stops the failure mode nobody anticipates: a variant that's schema-valid, registry-legal, and has 2:1 contrast with a 20px tap target. Accessibility can't be a post-hoc audit when a machine is generating the markup — it has to be a gate.

**The layout lint is new work composition control forces, and it has a real limit.** Document order carries meaning that reordering breaks silently: CSS sibling selectors, grid placement, margin collapse, and keyboard tab order. So a composition candidate is rendered server-side at all three viewports and checked for overflow, overlap, clipping, orphaned sticky elements, and focus-order divergence from visual order.

What it cannot check is whether the new order *looks right*. A manifest can be geometrically valid and aesthetically wrong. We say so rather than implying the lint is a taste filter — and that limitation is the honest reason composition changes on `PROTECTED` regions stay human-approved regardless of autonomy level. The completeness check exists for a related reason: a manifest that silently omits a region would delete content, so the region set is verified bidirectionally rather than trusted.

One retry, not unlimited: a model that can't fix a named violation in one pass is unlikely to fix it in five, and retry loops turn a bounded cost into an unbounded one. Rejections are recorded with reasons and shown in the UI. The rejection count is a feature.

---

### D-21 Approval gate as an explicit state machine [MVP]

**Decision.** `PROPOSED → APPROVED → LIVE → PROMOTED | REVERTED`, persisted as `gate_transitions` rows with actor and timestamp. **Unskippable by omission.** Autonomy is opt-in and earned per surface.

**Rejected.** An `is_approved` boolean on the experiment. Also rejected: a global autonomy setting.

**Why.** A boolean has no history, no actor, and no way to distinguish "a human approved this" from "a migration defaulted it to true." Transitions give you an audit trail that answers "who let this happen" without archaeology.

**Unskippable by omission** is the specific property worth engineering for. There is no code path from generation to `LIVE`; a candidate with no gate record is `PROPOSED` *by definition*, and the tree resolver refuses to serve a tree whose arm isn't `LIVE`. So misconfiguration, a forgotten setting, or a partial deploy all fail **closed**. Most safety systems fail open when someone forgets to turn them on, and forgetting is the most common failure there is.

**Per-surface autonomy**, only for `FREE` nodes, never global, never a default. `AUTO_LIVE` is granted after a surface has produced correct decisions under supervision. A global autonomy switch would make the riskiest possible setting one click away, and it would be clicked.

`REVERTED` is reachable automatically by the guardrail watcher, without a human.

---

### D-22 Bounded experiments, minimum cell sample, mandatory counter-metric [MVP]

**Decision.** **Minimum sample per cluster-arm cell** before a decision is offered. **Fixed horizon or bandit — never indefinite.** **At least one counter-metric with auto-rollback**, enforced by `min(1)` on `guardrail_metrics`.

**Rejected.** Peeking at significance whenever the operator asks. Also rejected: optional guardrails.

**Why.** Unbounded experiments with continuous peeking are how you manufacture significance from noise — check often enough and every A/A test wins eventually. A cell below minimum reports "not yet decidable" rather than a p-value, which removes the temptation entirely rather than documenting it.

`horizon_days` caps at 60 because an experiment without an end is a decision that never gets made, and a permanently-running experiment is indistinguishable from a permanently-shipped change nobody evaluated.

Guardrails are mandatory in the **schema**, not in the docs, because an optional safety feature is a safety feature that's off in the cases that matter. If a user names no counter-metric, we propose one and they must accept or replace it. Goal metrics can almost always be moved by damaging something adjacent — add-to-cart rate goes up nicely if you make the checkout confusing — and a counter-metric is the only thing that notices.

**Amended.** "Counter-metric against `rollback_threshold`" was too literal: a threshold comparison alone fired on noise and reverted healthy arms. Rollback now also requires statistical significance — see [D-35](#d-35-a-guardrail-breach-requires-significance-not-just-a-threshold-mvp) — and the control arm is protected from the bandit so the comparison has a denominator at all, see [D-36](#d-36-the-control-arm-gets-a-protected-allocation-floor-mvp).

---

## Honesty

### D-23 Publish the sample-size arithmetic [MVP]

**Decision.** State it in the docs and show it in the product: 3 clusters × 2 arms = **6 cells**; a **10% relative lift on a 5% baseline needs ~31k sessions per cell**. Three mitigations, all designed in: **target higher-baseline metrics first**, **prior-seeded bandits**, **cluster-agnostic until volume justifies splitting**.

**Rejected.** Quietly reporting per-cluster results at demo volume and hoping nobody checks the power calculation.

**Why.** A judge or a technical buyer who finds this themselves discounts everything else we said, including the parts that are strong. Volunteering it costs one paragraph and converts our biggest vulnerability into evidence of rigor — and the mitigations are genuinely good, which only reads as credible next to an honest statement of the problem.

The mitigations aren't rhetoric. Required n scales roughly with `(1-p)/p`, so a 29%-baseline metric is dramatically cheaper to move than a 1.5% one — which is why diagnosis ranks by **detectability × impact**, not impact alone. Prior-seeded bandits change the question from "estimate this effect" to "update this prior," so traffic buys a *decision* sooner while the effect-size interval stays honestly wide. And pooling to 2 cells keeps clusters useful for diagnosis and targeting even when the decision can't be split.

In the demo, under-powered cells are displayed **with required n visible**, and the pooled decision is the one we act on.

---

### D-24 Scope CUPED to returning users [MVP]

**Decision.** Apply CUPED to the returning-user stratum and say so. Do not quote a blanket variance reduction.

**Rejected.** Presenting CUPED as a general-purpose fix for the sample-size problem.

**Why.** CUPED needs pre-period observations **for the same unit**. We have those only for returning, identified users. On a first-touch anonymous traffic mix — which describes most of our target customers and all of Path A — it does nothing. Claiming otherwise would be a technically-worded overstatement that anyone who has implemented CUPED would catch immediately.

Being precise about where a technique applies is more persuasive than claiming it broadly, because it signals we've actually run it.

---

### D-25 Enforce the three ingestion bounds [MVP]

**Decision.** Enforce **publishable key + origin allowlist + per-key rate limiting** on every SDK-facing endpoint, and state the one limitation that remains.

**Rejected.** Shipping unauthenticated ingestion and documenting it as a known gap. Also rejected: omitting the topic on the grounds that it's a local demo.

**Why all three, not one.** Publishable keys are public by construction — they ship in a script tag — so the key authenticates nothing by itself. The allowlist makes a stolen key unusable from a foreign origin, and it works twice over: the server refuses independently, and CORS never grants the origin, so a browser can't read the response either. The rate limit makes a leaked key a bounded nuisance instead of an open firehose. None of the three substitutes for another.

**Why it moved from documented-gap to built.** This was originally scoped as a v1 requirement to be specified rather than implemented. That was the wrong call: it was about forty lines against a seam that already existed (`tenants` already carried `publishable_key` and `origin_allowlist`), and it is the first thing a security-minded reviewer probes. Leaving the most obvious question open would have cost more in a review than closing it cost to write.

**The limitation we still state.** The rate-limit counter lives in process memory, which bounds a leaked key on one instance. A multi-instance deployment needs a shared counter. Saying so is the point — a limitation named is a limitation we've measured, and it's a narrower admission than "ingestion is open."

**Amended.** Originally titled "State the unauthenticated ingestion gap." Superseded by building it.

---

## Demo

### D-26 Two paths converging on the semantic product graph [MVP]

**Decision.** **Path A cold URL** — Playwright crawl, screenshots at 3 viewports, DOM-to-tree, LLM inference of business model / funnel / ICPs / leaks, opportunity from structural heuristics × ledger priors with uncertainty shown honestly, authenticated screens noted as a gap. **Path B instrumented** — Lumen with the SDK, real seeded events, clusters, diagnosis, generation, ranking, gate, live experiment. Both produce the same artifact.

**Rejected.** One path only.

**Why.** They answer different objections and neither substitutes for the other. Path A answers "how hard is this to start?" — nothing installed, forty seconds, a real diagnosis of a company we've never seen. Path B answers "does it actually work?" — real events through the real ingestion path, a real experiment, a real rollback guardrail.

The convergence is the substantive point rather than a demo trick: because of [D-03](#d-03-dual-provenance-trees-one-schema-mvp), both paths produce the same `ComponentTree` artifact against the same `semantic_id` space, so Path A's diagnosis is the real pipeline running on inferred edge weights rather than a separate marketing feature. Path A's estimates are labelled as inferred throughout.

---

### D-27 Seed Lumen through the real ingestion path [MVP]

**Decision.** The seed generator POSTs over HTTP to the real `/ingest` endpoint, through the real Zod validator and the real CORS layer, batched **500–1000 rows** per request, pre-seeded before the demo. Traffic is engineered so k-means genuinely separates three personas, with a planted leak: **71% of mobile PDP sessions never scroll to the CTA at 1,240px on an 844px viewport.**

**Rejected.** Bulk-inserting rows directly into Postgres. Also rejected: random traffic and hoping clusters emerge.

**Why.** Direct insertion would make seeding pass while the ingestion path is broken — and ingestion is a live demo beat ([PITCH § Beat 3](PITCH.md#beat-3--events-flowing-the-pii-refusal)). Going through HTTP means the seed script is also an integration test: if `/ingest` is broken, seeding fails loudly, hours before we're on stage. That's the alarm we want.

Engineering the personas is necessary because the clustering has to be a **finding**, not a tautology. The personas are separable in feature space but overlapping in outcome, so k-means has real work to do. And the leak is planted in a specific cluster so the cluster view reveals what the pooled view partly masks — which is the argument for segmentation, demonstrated rather than asserted.

`:3001` for Lumen and `:3000` for Gradient is deliberate: genuinely cross-origin, so CORS proves the third-party install actually works.

---

### D-28 Pre-seed the ledger and label it seeded [MVP]

**Decision.** A simulated experiment corpus pre-populates the Pattern Ledger so priors are non-trivial on stage. It is labelled `source = 'simulated'` in the schema and in the UI, and said out loud during the demo.

**Rejected.** An empty ledger. Also rejected: seeding without labelling.

**Why.** An empty ledger makes the moat invisible — prior-seeded ranking and the calibration curve are the closing argument, and neither renders without data. So seeding is necessary.

Labelling is non-negotiable for a blunter reason: getting caught presenting simulated learning as real is the single failure that would retroactively discredit every other claim in the pitch, including the true ones. Saying "seeded" costs four seconds and buys the credibility of the whole document. `source` is a schema column rather than a UI note so the distinction survives contact with future code.

---

## Business

### D-29 Traffic-tiered platform fee plus capped performance [MVP]

**Decision.** Traffic-tiered platform fee with **unlimited surfaces and regions**, plus a **capped** performance component on **measured incremental uplift** against a **permanent holdback**. Anchored against a **$300–500K/yr growth pod**.

**Rejected.** Pure performance pricing. Also rejected: per-region, per-surface, or per-experiment metering.

**Why unlimited.** Never charge for the thing you want more of. Metering regions makes the customer ration the exact surface area the loop needs to learn — every region they decline to declare is a ledger cell that never fills, so the meter would directly suppress the asset that compounds. It would also bias them toward content-only adoption, since declaring a whole surface costs more regions than handing over one block — and composition is where the larger wins are. Traffic is the honest meter: it tracks value delivered, tracks cost incurred, and grows when the customer grows.

**Why the holdback is permanent.** A baseline measured once drifts, and then every invoice afterward is an argument.

**Why not pure performance**, stated openly in [PITCH](PITCH.md#pricing-mvp): attribution fights make every invoice a debate that costs more than the disputed amount; revenue lumpiness means inheriting the customer's variance plus experiment variance, which is unfundable and incentivizes big swings over reliable compounding; and pure performance deals route to finance and legal instead of to the growth lead who actually has the problem. The platform fee buys a predictable revenue line and a fast close. The performance component keeps incentives visible. The cap stops the customer resenting success.

---

### D-30 Sell labor, not tooling [MVP]

**Decision.** Position against headcount, not against experimentation tools. **"Optimizely sells software into a ~$2B tool budget. Gradient sells outcomes into a $100B+ labor budget."** Never answer "what are you building?" with **"CRO."**

**Rejected.** Positioning as a better, cheaper, AI-powered experimentation platform.

**Why.** Experimentation tooling is mature, consolidating, and price-compressed — entering it means feature-checklist comparisons against companies with a decade of head start, for a fraction of the budget. The *work* the tooling enables is an order of magnitude larger and isn't compressing at all.

The word "CRO" is specifically banned because it's a frame, not a description. Say it and the buyer mentally files us in the $2B category and starts comparing features. The answer is "an autonomous growth engineer," followed by the loop. CRO is something it happens to do.

Given [D-02](#d-02-three-tier-install-ladder-no-pr-rail-in-v1-mvp), the differentiation claim is disciplined: **automatic segmentation + automatic generation + the evaluator.** Not "we ship real code." [PITCH § Claims audit](PITCH.md#claims-audit-mvp) marks that claim as not made, so the deck can't drift into it.

---

## Stack

### D-31 Local only, Supabase pooler, drizzle-kit push, shared Zod [MVP]

**Decision.** Nothing deployed. Next.js dashboard + API on **:3000**, Lumen on **:3001**. Supabase cloud Postgres via the **session pooler** (`aws-0-<region>.pooler.supabase.com:5432`). **Drizzle with `drizzle-kit push`**, not generate + migrate. `create extension vector` day one. **Zod schemas shared** across SDK / ingestion / LLM output validator / dashboard types. Playwright driving system Chrome, tsup, Tailwind + shadcn/ui + Recharts. RLS written and shown with the service-role caveat. `DATABASE_URL` in `.env.local`, gitignored.

**Rejected.** Deploying anything. Local Postgres. Generated migrations. Per-layer type definitions.

**Why local only.** Deployment is hours of work that adds nothing a judge can see, and it adds a failure mode on stage. Cross-origin between `:3000` and `:3001` gives us the one thing deployment would have proven — that the third-party install actually works through CORS.

**Why Supabase cloud, not local Postgres.** Managed pgvector, and a real network hop, so latency and connection handling are honest rather than artificially local.

**Why `push`, not migrations.** Schema churns hourly in a hackathon. Generated migration files would be a stack of throwaway artifacts and merge conflicts for a database with no production data to protect.

**Why one Zod package.** It's the mechanism, not a convenience: a single `ComponentTree` schema validates the SDK's render input, the ingestion payload, the LLM's output, and the dashboard's types. Drift between those four is the class of bug that eats a hackathon, and sharing the schema makes it a compile error instead.

**Why system Chrome instead of Playwright's bundled Chromium.** `playwright install chromium` stalls partway through on some networks, and an interrupted download leaves a lock file that makes every retry hang silently. `channel: 'chrome'` drives an already-installed Chrome, which removes a large download from setup and one more failure mode from demo morning. Cost: we depend on whatever Chrome version the machine has, so a rendering difference is possible. For screenshots and geometry measurement that is an acceptable trade; for a browser-compatibility matrix it would not be.

**Why workspace packages are built rather than consumed as source.** Every internal package is compiled by tsup with a real `exports` map, and the apps declare no `transpilePackages`. Two reasons: bundlers cannot resolve the `./foo.js` specifiers that TypeScript ESM source uses, and — more usefully — it means the apps consume `@gradient/sdk` and `@gradient/react` through exactly the same resolution path a customer would. A packaging mistake surfaces in our own dashboard before it reaches anyone else.

**Connection gotchas, worth writing down.** The Supabase **direct** connection is **IPv6-only on the free tier** and fails on many ISPs — hence the pooler. If prepared-statement errors appear, switch to the **transaction pooler on :6543 with `prepare: false`**. And **verify the pooler string connects from the machine before writing the Drizzle schema** — discovering a connectivity problem after the schema exists is strictly more expensive than discovering it before.

**RLS caveat, stated rather than glossed.** *Superseded by [D-40](#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp) and kept here as the record of what was believed:* policies were written and shown, with the server using the service role and bypassing them, and isolation actually resting on application-layer scoping plus the ledger being aggregates-only ([D-12](#d-12-generatorevaluator-separation-mvp)). **v1 has no row-level security at all**, because SQLite has none — see D-40 for why that is both a real downgrade and a more checkable position.

**Amended.** The database half of this decision was reversed: **v1 runs on local SQLite**, not Supabase Postgres. Both original arguments — managed pgvector, and a real network hop for latency realism — turned out weaker than the failure surface they bought, and the "connection gotchas" paragraph above is the evidence. The RLS caveat above is now *too generous*: with SQLite there is no RLS at all, not policies that are bypassed. The Postgres schema, the pooler notes and the pgvector plan all remain valid for the multi-tenant target. See [D-40](#d-40-sqlite-is-the-v1-store-postgres-is-the-multi-tenant-target-mvp). Everything else in this record — local only, `push` over generate+migrate, shared Zod, system Chrome, tsup, Tailwind — is unchanged.

---

### D-32 Provider adapter with disk cache and fixture fallback [MVP]

**Decision.** Every model call goes through one `LLMProvider` interface, with **responses disk-cached by prompt hash from the very first call**. A **fixture-fallback flag** (`GRADIENT_FIXTURES=1`) serves every LLM call and every crawl from disk.

**Rejected.** Calling a vendor SDK directly. Also rejected: adding caching later, once cost becomes annoying.

**Why the adapter.** It's the mechanical expression of [D-12](#d-12-generatorevaluator-separation-mvp) — "the base model is a commodity" is a slogan unless swapping it is a one-file change. It also makes the claim testable: we can run the same diagnosis through two providers and compare.

**Why cache from the first call, not later.** Retrofitting a cache means the prompt-hash key has to be reverse-engineered onto call sites that have already diverged, and by then the development loop has spent real money re-answering identical prompts. Caching from call one makes rehearsal free and makes the demo's generation step **deterministic** — [PITCH § Beat 5](PITCH.md#beat-5--registry-generation-and-two-rejections) depends on two specific rejections happening, which is only reproducible against a warm cache.

**Why the fixture flag.** Venue wifi fails. A single env switch that degrades the demo to disk fixtures instead of ending it is a few hours of work against a non-trivial probability of losing the whole pitch. The expected value is not close.

---

### D-35 A guardrail breach requires significance, not just a threshold [MVP]

**Decision.** An automatic rollback fires only when the counter-metric is **both material and significant** — past `rollback_threshold` *and* past a one-sided two-proportion z of 1.645. A change past the threshold but inside the noise is reported as `material_but_not_significant` and explicitly not acted on. The rollback reason records `z` and both denominators.

**Rejected.** Threshold-only comparison, which is what [D-22](#d-22-bounded-experiments-minimum-cell-sample-mandatory-counter-metric-mvp) originally implied.

**Why.** The threshold-only version was measured reverting winning arms. On traffic where both arms had a true checkout-completion rate of 58%, control read 65.2% on n=23 and the variant read 56.1% on n=57 — a −13.9% "breach" of a 3% threshold, and two healthy arms were automatically reverted. Sampling error on a 58% rate at n=23 is around 10pp, so the check was reading noise.

The failure mode matters more than the mechanism: **an auto-rollback that fires on noise does not make the system safer, it makes the system unable to keep a win.** It presents as caution while destroying the thing the product is for. Under the significance requirement, the same code left healthy traffic alone at z = −0.22 and reverted a genuine 28-point degradation at z = −2.86 on the first tick after it appeared.

**Cost.** A real degradation on thin traffic goes undetected for longer. That is the correct side to err on, given the alternative is reverting winners at random.

---

### D-36 The control arm gets a protected allocation floor [MVP]

**Decision.** Thompson sampling floors treatment arms at 5% and the **control arm at 15%**. Control is the measurement baseline, not one more arm to optimise away.

**Rejected.** A uniform floor for every arm. Also rejected for v1: evaluating guardrails against the permanent holdback, which is the better answer and is [ROADMAP](ROADMAP.md) work.

**Why.** With a uniform 5% floor the bandit starved control to 78 sessions out of 1,800 — correct bandit behaviour, and it broke the guardrail. The counter-metric sits downstream of the goal metric, so on the arm that *fails* the goal metric its denominator shrinks twice over: control ended with 38 checkout sessions, against which a true 28-point degradation could not reach significance.

So the two safety mechanisms were in direct conflict, and the more effective the bandit was, the blinder the guardrail became. Protecting control at 15% costs measurable conversions during every experiment. It buys the ability to detect harm, which is not optional.

**Related.** [D-35](#d-35-a-guardrail-breach-requires-significance-not-just-a-threshold-mvp) — significance testing is what made the starvation visible, because a starved control produces exactly the wide-interval noise that trips a threshold.

---

### D-37 One experiment per surface, and resolving stops it [MVP]

**Decision.** Launching an experiment on a surface that already has a live one is **refused** unless `replace_live` is passed. Resolving an experiment stamps `stopped_at`.

**Rejected.** Allowing concurrent experiments on one surface.

**Why.** Two experiments reordering the same regions confound each other and neither result is attributable to either change — the ledger would then absorb an effect estimate that is not an estimate of anything. Refusing at launch is cheaper than detecting the interaction afterwards.

The `stopped_at` half was found by a failing test rather than by reasoning: a resolved experiment kept serving its arms indefinitely, because "live" was defined as having no `stopped_at`. A newly launched experiment on the same surface silently received zero traffic and reported an empty guardrail. Resolution and termination have to be the same operation.

---

### D-38 The store is a process singleton on `globalThis` [MVP]

**Decision.** `getStore()` holds the store on `globalThis` under `Symbol.for('gradient.store')`.

**Rejected.** Module-scope memoisation. Also rejected: shortening the persistence debounce, which narrows the race without closing it.

**Why.** Next.js compiles each route handler into its own module graph, so `@gradient/db` was instantiated more than once per process and **every route had its own `MemoryStore`**, coordinating only through a debounced file write. The symptom: `/api/admin/generate` wrote 12 candidates to its instance, and `/api/admin/rank` — compiled later, therefore constructed later — read the file before that write had flushed and reported "no candidates."

Worth recording because of the shape of the bug rather than the fix. It was a 750ms race that produced a plausible-looking empty result, would have appeared once during a demo, and would have been unreproducible immediately afterwards. A global also survives dev hot-reload, which module scope does not.

---

### D-39 A seeded ledger cell updated by a real outcome is `mixed` [MVP]

**Decision.** `LedgerSource` is `observed | simulated | mixed`. A cell seeded with simulated priors that then absorbs a real experiment outcome becomes `mixed`, permanently.

**Rejected.** Relabelling it `observed` — that lets simulated evidence launder itself into a claim about reality. Also rejected: leaving it `simulated`, which understates a genuine result.

**Why.** The demo ships a seeded ledger, so nearly every cell starts simulated. The moment the loop closes for real, that cell contains both kinds of evidence and no two-valued label describes it honestly. Since the dashboard renders `source` directly, a third value is the difference between a chart that is accurate and one that quietly overstates the corpus. The distinction lives in the schema rather than in a rendering convention, so it cannot be lost on the way to a screen.

---

### D-40 SQLite is the v1 store; Postgres is the multi-tenant target [MVP]

**Amends** [D-31](#d-31-local-only-supabase-pooler-drizzle-kit-push-shared-zod-mvp).

**Decision.** v1 persists to a local SQLite file through `node:sqlite`, the driver built into Node 24. No credentials, no network, no native build. The Drizzle Postgres schema stays in `packages/db/src/schema.ts` as the multi-tenant target and is not what v1 runs on. `pnpm db:check` and `pnpm db:push` operate on SQLite; `check:pg` and `push:pg` remain for Postgres.

**Rejected.** Supabase cloud Postgres for v1, which [D-31](#d-31-local-only-supabase-pooler-drizzle-kit-push-shared-zod-mvp) chose. Also rejected: `better-sqlite3`, which needs a native compile — the exact class of dependency that already cost hours when Playwright's bundled Chromium stalled mid-download and left a lock that made every retry hang silently.

**Why the reversal.** D-31 argued for cloud Postgres on two grounds, and both turned out weaker than they read.

The first was *managed pgvector*. But ledger embeddings are **[VISION]**, gated on roughly a thousand real experiments, and v1 has four cells with real evidence. Provisioning a vector extension for a feature that cannot run yet is buying infrastructure for a milestone that is two orders of magnitude away.

The second was *"a real network hop, so latency and connection handling are honest rather than artificially local."* That is true and it was the wrong trade. Nothing is deployed, nothing is multi-tenant, and no claim in the pitch depends on connection-pool behaviour. What the hop actually bought was a failure surface: IPv6-only direct connections on the free tier, pooler hostnames, prepared-statement incompatibilities on the transaction pooler, and a live credential sitting in a dotfile. D-31's own text lists three connection gotchas "learned the hard way" — that list is the argument against itself.

**What this costs, stated plainly.**

- **No RLS in v1.** Not policies that the service role bypasses, which is what the docs previously claimed — *none*, because SQLite has no row-level security. Tenant isolation now rests entirely on application-layer scoping plus the ledger holding aggregates only. The old wording was the more flattering description of a weaker position and it has been corrected wherever it appeared.
- **No pgvector.** `pattern_embeddings` moves entirely to the Postgres target.
- **Two schema definitions.** The SQLite DDL and the Drizzle Postgres schema can drift. Mitigated by the `Store` interface being the only thing any caller touches, so drift shows up as a compile error rather than as wrong data.

**What it gains beyond removing failure modes.**

- **Real durability.** The previous file-backed store re-serialised the whole dataset on a 750ms debounce, so a process killed at the wrong moment lost work — and that race had already produced one silent bug (see [D-38](#d-38-the-store-is-a-process-singleton-on-globalthis-mvp)). Every write is now a committed transaction, and a second process can read live data: `pnpm db:check` reports 194,696 rows from outside the dashboard.
- **The tenant boundary became checkable.** `pattern_ledger` has no `tenant_id` and no content-shaped column, and `db:check` now reads `PRAGMA table_info` and **exits non-zero** if one appears. The strongest claim in the pitch is enforced by a build step instead of by discipline. That is a genuinely better position than "RLS policies exist but are bypassed."

**Measured.** Full pipeline re-run on SQLite: seeding 8,570 sessions and 113,534 events in **7.7s**, generation 11 valid / 1 rejected with layout measured in a real browser, checkout 0 valid / 9 rejected on FROZEN, predictor `gbm` at 0.76pp, the `urgency_copy` veto firing, resolution refusing at 3,491 required per cell, and a forced resolve writing a `mixed` ledger cell. All six dashboard pages render after a full restart with the allocation history intact.

**One tuning note that is a real tradeoff.** `journal_mode = WAL` with `synchronous = NORMAL`, not `FULL`. WAL plus NORMAL is crash-safe but gives up durability against sudden power loss. Seeding makes ~17,000 separate commits and at `FULL` each waits on an fsync — 51.6s against 7.7s. Every row here is regenerable by re-running the seeder, so 44 seconds per reset to survive a power cut during a local demo is the wrong way round.

---

### D-41 The scan model is asked for judgement, never for numbers [MVP]

**Decision.** In a cold-URL scan the model returns business model, value proposition, funnel step names, ICP hypotheses, and which structural facts amount to a problem. Every **quantity** — opportunity point, interval, and rank — is computed in `scanOpportunity()` and `scanPriority()` from measured page geometry blended with ledger priors.

**Rejected.** Asking the model for an estimated lift and rendering it. Also rejected: asking for a lift and then "sanity-checking" it in code, which is the same thing with a longer path.

**Why.** A model asked "how much would fixing this lift conversion?" always answers, fluently, with a number it has no way to know — there is no training signal that maps *this button is 1,261px down* to *this many more purchases on this site*. That figure would then propagate into a ranking, onto a public page, and into a pitch. Splitting the work along the line of *what needs reading a page like a person* versus *what needs arithmetic over measurements* means the model is only ever asked for things it can actually be good at.

Two further asymmetries follow from the same instinct, both deliberately harsher than the instrumented path. The prior blend is capped at 0.4 against Path B's 0.6, because cold-scan priors are pooled across archetypes *and* across other sites. The interval floor is 0.6 × |point| against Path B's 0.35, so cold intervals come out visibly wider — a cold estimate should not be able to look as confident as a measured one. And an unrecognised `basis` value degrades to `model_inference`, the weakest, because guessing upward inflates both the estimate and its rank.

One bug is worth recording because it made the whole split unverifiable: the LLM cache key covered task, messages and temperature but **not the model**, so a fixtures run and a live run of the same prompt shared an entry — the live run returned byte-identical fixture output while reporting `provider: 'gateway'`. A provider fingerprint (`gateway:<model>`) is now part of the hash.

---

### D-42 `/api/scan` is public and bounded, not gated [MVP]

**Decision.** `POST /api/scan` takes no key and no account. It is bounded by two rate limits instead — per caller (default 4/min) and global (default 20/min) — with URL vetting ahead of the limiter and stored reports served before it. `fresh: true` is admin-only.

**Rejected.** Requiring a publishable key or an email. Also rejected: a per-caller limit alone.

**Why.** The entire value of Path A is that it asks for nothing; a gate reinstates exactly the friction it exists to remove. But a crawl spends a browser launch and three page loads **on somebody else's server**, so an unbounded version is an amplification tool aimed at third parties, and that is a worse problem than abuse of our own compute. A per-caller cap alone is close to useless, because the caller key comes from `x-forwarded-for` — a header the caller sets — so the global cap is the one that actually holds.

The ordering carries most of the safety. Vetting first means a refused URL cannot burn quota, so an attacker cannot exhaust a victim's budget with malformed input. Serving a stored report before the limiter means a refresh is free, because charging someone to re-read their own result punishes the wrong behaviour. `fresh` is admin-only because an anonymous caller who can force a re-crawl turns the cache from a protection into a suggestion.

**Stated limits:** the counters are per-process and the caller key is caller-controlled. Both are adequate for one local server and neither is adequate for a deployment.

**The asymmetry with `/api/onboard` is deliberate.** A scan reads a public page and changes nothing. Onboarding writes the contract governing which elements may be changed and whether a human is required. The first is public; the second is admin-guarded.

---

### D-43 The onboarding UI reaches the engine through server actions [MVP]

**Decision.** `/onboarding` calls server actions that invoke `onboard()` and `commitContract()` in-process. The admin-guarded `/api/onboard` route remains for scripted and headless use.

**Rejected.** Having the browser `fetch('/api/onboard')` with the operator token.

**Why.** That token would have to be present in client JavaScript, where devtools, a browser extension, or any third-party script on the page can read it. A server action keeps it on the server, and the alternative of building a second cookie-session auth path for one page is more surface than the page is worth.

Two consequences the code makes explicit. `commitAction` **re-validates the draft** with `ContractDraft.safeParse` even though the server produced it a moment earlier, because a value that has been through a client is a value from an untrusted source. And commit **requires the draft in the request** rather than re-deriving it server-side: re-deriving could produce a contract that differs from the one on screen, which would mean the operator approved one thing and got another.

The turn action also **catches instead of throwing**. A thrown server action surfaces as an opaque digest and takes the transcript with it; returning the last good draft plus an error string means one bad turn does not cost the conversation.

---

### D-44 Public and panel are separate route groups [MVP]

**Decision.** `app/(public)/` and `app/(panel)/` each own their shell. The root layout carries no navigation at all. The panel overview lives at `/panel`; `/` is the landing page.

**Rejected.** One shared nav with conditional links.

**Why.** The two audiences need different things and the failure modes point in opposite directions: a stranger evaluating the product should not be handed operator controls over someone else's traffic, and a customer mid-experiment should not be reading positioning copy. A conditional nav makes that a runtime question in every component, and the answer is wrong the first time someone forgets the condition. Route groups make it structural, and cost only that the dashboard's old root moved to `/panel`.

Related, and the reason this record exists at all: the landing page reads its ledger counts and required-sample figure **from the live store**. A page whose entire argument is that the product measures things, printing numbers typed in by hand, is the first page to go stale and the easiest thing for a judge to catch.

---

### D-45 The crawl reads the whole page, and reports how much of it it read [MVP]

**Decision.** Before walking a page: scroll it a viewport at a time, then poll until it has stopped moving. Caps raised to 2,400 nodes and depth 20. Every capture records `nodes`, `truncated`, `deepest_node_px`, `document_px`, `images_loaded` and `scroll_settled`, and the fold screenshot is clipped from the document rather than photographed at the current scroll offset.

**Rejected.** A single `scrollTo(bottom)` followed by a fixed wait. Also rejected: raising the caps without reporting whether they were hit.

**Why.** Three separate mechanisms were quietly describing the top of a page as though it were the page, and none of them announced itself.

Scroll-revealed content is invisible to a walk that never scrolls, and lazy images with no intrinsic height make `document_height` short — which every fold claim is measured against. A single jump to the bottom does not fix it, because it skips past every `IntersectionObserver` in between without triggering one.

Depth-first truncation drops the **bottom** of the document, which is exactly where a below-fold finding lives, and a truncated tree is indistinguishable from a shorter page. That is why `truncated` and `deepest_node_px` are both recorded: vercel.com came back truncated with 100% height coverage — a deep branch cut, the full extent still measured. One field could not express that.

And a page can still be animating when measured. A fixed wait after returning to the top caught a smooth-scrolling site mid-lerp: its header measured at **5,879px** on a page where it sits at 0, and the mobile fold screenshot came out blank white. Both symptoms are silently wrong numbers rather than errors, which is the failure mode worth engineering against.

**Related change, same class of bug.** The primary CTA was chosen as the *last* intent-matching element, to avoid header links. On a waitlist page that selected the footer's "Request access" at 12,664px over the hero's at 457px and turned an above-fold CTA into a false below-fold finding. Now: the first match not inside `header`/`nav`/`footer` or their ARIA equivalents.

---

### D-46 A redesign proposal is illustrated by our own renderer, and can never claim to be applied [MVP]

**Decision.** For a crawled site, generate a restructured page: model proposes ordering and copy, code computes every number, the real validation chain vets it, and before/after images are rendered by a **content-aware harness of ours** — not the site's CSS. `applicability.applicable` is `z.literal(false)`.

**Rejected.** Rendering the customer's own stylesheet to produce a realistic mock. Also rejected: reusing the layout lint's grey-box harness. Also rejected: letting the model estimate the effect of its own proposal.

**Why.** A picture of a changed page is the most over-readable artifact this product can produce, so each choice removes a way for it to mislead.

Rendering their CSS would produce something that *looks* like their site and is a guess — a screenshot of an inference, presented with the authority of a screenshot. Using our renderer on **both** sides is what makes the pair a fair comparison: the only difference between the two images is the change being proposed. It looks less impressive and is the only version that is true.

The lint's harness was the tempting reuse and is wrong here for the opposite reason: identical grey boxes are precisely right for measuring geometry without executing customer JavaScript, and useless for asking a human "is this better?".

`applicable` is a literal `false` rather than a computed boolean because there is no code path that could make it true — no render path on someone else's site, no permission to use one — and a field that *could* be true invites a future change that sets it.

The effect is the leak's own interval, carried across untouched. Asking the model how much its proposal is worth would produce a fluent number with nothing behind it, and a proposal must not sound more certain than the finding that motivated it.

**One fixture detail that is a real decision.** The offline generator proposes **no copy rewrites at all**. Its first version echoed an existing heading back as a "rewrite", so the render marked a change over identical text — a change claimed where none existed. A deterministic fixture cannot honestly write new marketing copy, and inventing some would put words in a stranger's mouth on a screen labelled as a proposal for their site.

---

### D-47 The panel is per-site, and install state is a union rather than a flag [MVP]

**Decision.** `/panel` is a site index; everything else hangs off `/panel/[site]`. A site is either `instrumented` (SDK installed) or `observed` (crawled only), modelled as a discriminated union. The loop pages `404` for an observed site. `/ledger` stays outside the per-site tree.

**Rejected.** One panel for one tenant, which is what existed. Also rejected: rendering the loop pages with empty states for observed sites. Also rejected: a boolean `has_sdk` on a single site type.

**Why.** The moment a stranger can scan their own URL, "the panel" has to answer *which site* — and the two kinds of site are not comparable, so a single view would have to keep suppressing half of itself.

The empty-state option is the one that sounds friendlier and is actually dishonest. A clusters page reading "0 clusters" for a site we have never seen a visitor on is a claim about **their traffic**; the truth is a statement about **our access**. An empty chart says "we looked and found nothing"; a 404 with an explanation says "we cannot look". Same for diagnoses, experiments and the gate.

A union rather than a flag is what makes that structural: a component rendering cluster data must narrow to `instrumented` first, so it *cannot* accidentally render the empty version. With a boolean, the empty version compiles.

`/ledger` is excluded from the per-site tree for the reason the ledger exists: it holds aggregates with no `tenant_id`, and filing it under one site would imply it belonged to that site.

**A follow-on bug worth recording**, because it made a real change look like nothing: the "live on the site" card diffed region **order** only, and the pattern this demo actually ships (`sticky_mobile_cta`) changes `layout` and leaves order untouched — so it rendered as identical to control. A manifest can change a page without reordering it.

**And a feature deliberately not built.** No "preview this arm" link. Assignment is deterministic per session, and a URL that pins an arm is an experiment-integrity hole the moment it leaks. The card says which arm a visitor gets is not knowable from the panel, which is less satisfying and true.
