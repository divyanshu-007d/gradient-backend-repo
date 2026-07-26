# Gradient — Pitch

Positioning, pricing, objection handling, and the run-of-show. Sections tagged **[MVP]** or **[VISION]**.

Every claim here is checked against [ARCHITECTURE.md](ARCHITECTURE.md). If the architecture doesn't support it, it isn't in this document.

---

## The one-liner [MVP]

**Gradient is an autonomous product growth engineer.** It reads your product, segments your traffic, finds where users fall out, writes the fix, predicts which version wins, ships it behind an approval gate, measures it, rolls back losers, and gets better at your product every time it runs.

You hire it. You don't operate it.

---

## Positioning: sell labor, not tooling [MVP]

> **Optimizely sells software into a ~$2B tool budget. Gradient sells outcomes into a $100B+ labor budget.**

That sentence is the whole strategy. Experimentation tooling is a mature, consolidating, price-compressed category. The *work* that tooling enables — the growth engineer, the CRO consultant, the designer, the analyst who reads the dashboard and decides what to build — is an order of magnitude larger line item and it is not compressing at all.

We are not competing for the tool budget. We are competing with a headcount req.

**Never answer "what are you building?" with "CRO."** The moment that word lands, you are in a $2B category being compared on feature checklists against companies with ten years of head start. The answer is: *an autonomous growth engineer.* Then describe the loop. CRO is one thing it happens to do.

### What actually differentiates, given v1 scope

There is **no code-shipping rail in v1** — no pull requests, no codegen against the customer's repo (that's Tier 2, **[VISION]**, see [ROADMAP](ROADMAP.md#tier-2--the-pr-graduation-rail-vision)). So the differentiation story is *not* "we ship real code." Claiming that would be a lie the demo would immediately expose.

Differentiation rests on four things the architecture genuinely delivers:

1. **Automatic segmentation.** The system discovers the segments. No human defines them.
2. **Automatic generation.** The system writes the variants as validated declarative artifacts. No human designs them.
3. **Composition control.** It restructures the page, not just the copy. It moves the CTA above the fold, reorders funnel steps, hides competing sections — without owning your components or touching your repo.
4. **The evaluator.** An Outcome Predictor trained on our own Pattern Ledger ranks candidates before they cost traffic, and seeds the bandit so decisions arrive sooner.

Incumbents have humans doing (1) and (2). Nobody has (4), because it requires an outcome corpus that only accumulates by running the loop.

(3) is what makes the absence of a PR rail survivable. "It rewrote your button copy" is a CRO tool. "It restructured your mobile PDP so the CTA is above the fold, and proved it with a guarded experiment" is a growth engineer. Restructuring a page is the change a growth engineer would have opened a PR for — and Gradient does it without one.

### The wedge

Tier 0 is one script tag and zero migration, and it produces a full diagnosis, ranked opportunities, and proposed changes with predicted lift **before the customer changes a line of product code**. That collapses the sales cycle from "trust us" to "look at what it already found."

Tier 1 is a surface wrapper plus an id per region — a real diff, adopted per surface, starting with the one Tier 0 already proved was leaking. Their components stay theirs.

Land read-only. Earn the render path.

---

## Who it's for [MVP]

A company with real traffic, a small team, and no growth pod: post-Series-A DTC, SaaS with a self-serve funnel, marketplaces. They know their funnel leaks. They cannot justify a $300–500K/yr growth team to find out where. Today they buy a tool and then discover the tool needed the team.

---

## Pricing [MVP]

**Traffic-tiered platform fee + a capped performance component.**

### Platform fee — tiered on traffic, unlimited surfaces and regions

Illustrative shape, not a rate card:

| Tier | Monthly sessions | Platform / mo |
| --- | --- | --- |
| Starter | to 250k | $2k |
| Growth | to 1M | $6k |
| Scale | to 5M | $15k |
| Enterprise | 5M+ | custom |

**Surfaces and regions are unlimited at every tier.** We never charge for the thing we want more of. Metering them would make the customer ration the exact surface area our loop needs to learn — every region they decline to declare is a cell the Pattern Ledger never fills. Traffic is the honest meter: it tracks the value delivered and the cost incurred, and it grows when the customer grows.

### Performance component — capped, on measured incremental uplift, permanent holdback

- Charged on **measured incremental uplift** against a **permanent holdback** — a slice of traffic that never receives Gradient changes, for the life of the contract.
- **Capped** as a multiple of platform fee, so a good quarter doesn't produce an invoice that triggers a renegotiation.
- The holdback is permanent, not a one-time baseline, because a baseline measured once drifts and then every subsequent number is an argument.

### Anchor

Against a **$300–500K/yr growth pod** — one growth engineer, part of a designer, part of an analyst. Gradient at Growth tier plus performance lands well under that and works continuously. The comparison is to a hire, not to Optimizely's line item.

### Honest caveat: why not pure performance pricing

It sounds cleaner and it's worse, for three reasons we'd rather name than be caught by:

1. **Attribution fights.** Pure rev-share makes every invoice a debate about what caused the lift. The holdback helps but doesn't eliminate seasonality, concurrent campaigns, or pricing changes. Every dispute costs more than the disputed amount.
2. **Revenue lumpiness.** Our revenue would inherit the customer's variance plus experiment variance. That's an unfundable revenue line and it makes us behave badly — favouring big swings over reliable compounding.
3. **Longer sales cycles.** Pure performance deals go to finance and legal, not to the growth lead. A modest platform fee closes with the budget holder who actually has the problem.

The platform fee buys predictable revenue and a fast close. The performance component keeps our incentives visibly aligned. The cap keeps the customer from resenting success.

---

## Objection drills [MVP]

### "So it's CRO."

CRO is a service you buy where a human does the work and you pay for their time. Gradient is the worker. Ask a different question: who chooses the segments, who writes the variants, who decides what ships? In a CRO engagement that's three people. Here it's the system, with a human holding a veto at the gate. Same output category, different labor model, different budget line.

### "Isn't this Dynamic Yield / Intellimize?"

Those products are **rules and delivery engines with humans upstream.** A human defines the segment. A human designs the variant. The product delivers and measures. That's genuinely useful and it's why they sell — but it needs a team to operate, which is the cost we're removing.

In Gradient both upstream halves are automatic: clusters are discovered from behaviour with human-legible labels, and changes are generated as validated declarative artifacts. And there's a third piece they don't have: an evaluator that ranks candidates against an outcome ledger before spending traffic on them.

There's also a scope difference. Visual editors in that category are mostly element-level — swap this image, change this headline. Gradient reasons about the *structure* of a surface: which section comes first for which segment, what gets hidden, what goes sticky on mobile. That's the change with the larger effect size, and it's the one that needs a human designer in their model.

### "Models will commoditize you."

Agreed, and the architecture is built on that assumption. The base model sits behind a provider adapter, it is swappable, and it improves for free — that's a tailwind, not a threat. We build no moat on prompt craft.

What a better model does not give you: our **Pattern Ledger** (hierarchical posteriors over `surface_type × cluster_archetype × variation_axis × pattern`, with sample counts and heterogeneity) and our **Outcome Predictor** trained on it. Those come from running the loop and observing outcomes. GPT-N doesn't know which CTA placement won for mobile social-referral traffic on product detail pages, because that isn't on the internet — it's in our outcome data.

Commoditizing the generator makes the evaluator more valuable, not less. When everyone can generate 50 plausible variants, the scarce asset is knowing which 3 to run.

### "Why won't Heap (or PostHog, or Amplitude) just build this?"

Three reasons, in increasing order of how hard they are to overcome:

1. **They terminate in a dashboard read by an analyst.** Their product is finished when a human understands something. Ours is finished when the change is live and measured. That's a different company, not a feature.
2. **Shipping UI changes means owning the render path.** That's an SDK that renders trees, a registry, a validation chain, a design linter, an approval state machine, and rollback. Analytics vendors have deliberately stayed read-only for a decade because write access is a liability their enterprise customers won't grant lightly. It's an organizational reversal, not a sprint.
3. **Their data is an inbound adapter for us.** A Heap or PostHog or Amplitude event stream is a source we can read (**[VISION]** — see [ROADMAP](ROADMAP.md#analytics-inbound-adapters-vision)). That makes them a **channel, not a rival.** The more of the market they instrument, the shorter our path to a diagnosis.

### "What if it breaks production?"

Four independent mechanisms, and none of them is "we're careful":

- **Server-driven rendering.** The SDK renders declarative artifacts into regions you declared. It never DOM-patches. Blast radius is bounded by what you handed over — and composition control moves your components without ever editing their interiors.
- **Registry tiers govern position as well as content.** `FROZEN` entries can't be changed *or moved* — in the demo the purchase button literally is one. `PROTECTED` always needs a human. Payment, auth, and legal surfaces default to `FROZEN`. Relational constraints go further: on Lumen's checkout, `checkout.summary` must precede the purchase CTA and `checkout.total` cannot be hidden, so no manifest can put a buy button above the price.
- **Validation chain before anything renders:** schema conformance → completeness check → registry tier check → composition constraint check → design lint → retry or reject. The design lint renders composition candidates server-side at three viewports and checks overflow, overlap, clipping, and whether tab order still matches visual order.
- **Gate + auto-rollback.** `PROPOSED → APPROVED → LIVE → PROMOTED | REVERTED`, persisted as transitions, unskippable by omission — a candidate with no gate record cannot be served. At least one counter-metric with a rollback threshold is mandatory in the contract schema, and a breach reverts without a human.

And if Gradient is unreachable, regions render in the order you wrote them and content-owned regions render their declared fallback children. Our outage shows your original page, not a broken one.

Worth naming the limit honestly: the layout lint checks geometry, not taste. It catches overflow, overlap, clipping, and focus-order problems. It cannot tell you a valid reordering looks wrong. That's what the approval gate is for, and it's why composition changes on `PROTECTED` regions stay human-reviewed regardless of autonomy level.

### "How hard is install?"

Two different answers, and it's worth being straight about the second one.

**Tier 0 is one script tag.** Zero migration, no build step, no framework requirement. From that alone you get autocapture, a DOM-derived component tree with observed document order, and therefore diagnosis, ranked opportunities, and proposed changes with predicted lift. Read-only.

**Tier 1 is a real diff.** You wrap a surface and give each child a region id:

```tsx
<GradientSurface id="lumen.pdp">
  <GradientRegion id="pdp.gallery"><ProductGallery images={product.images} /></GradientRegion>
  <GradientRegion id="pdp.cta.add_to_cart"><AddToCartButton product={product} /></GradientRegion>
  ...
</GradientSurface>
```

That's more than one line, and pretending otherwise would fall apart in the first technical conversation. What it buys is the ability to fix layout — which is where most funnel leaks actually are.

What we still don't ask for: your repo, a PR, a migration, a rewrite of any component, or any change to your data fetching. Your components stay yours; we can move them, not rewrite them. Your framework is untouched — Next.js, React, Vue, Svelte, Rails, plain HTML all work, and `@gradient/react` is a hundred-line wrapper for the React path.

Adoption is per surface. Declare three regions on one page and Gradient works on those three.

### "You don't have the traffic for statistical significance."

Correct at low volume, and we publish the arithmetic rather than hide it. 3 clusters × 2 arms = 6 cells; a 10% relative lift on a 5% baseline needs roughly **31k sessions per cell**. Most of our target customers can't fund that per-cluster in a two-week window.

So the product is designed around it, three ways:

1. **Target higher-baseline metrics first.** Required n scales with `(1-p)/p`. Scroll-to-CTA reach at a 29% baseline is far cheaper to move and measure than purchase rate at 1.5%. Diagnosis ranks by detectability × impact, not impact alone.
2. **Prior-seeded bandits.** Ledger priors turn "estimate from scratch" into "update a prior," so traffic buys a decision sooner. The effect-size interval stays honestly wide.
3. **Cluster-agnostic until volume justifies splitting.** Default to a pooled 2-cell experiment; split into 6 only when per-cell volume supports it. Clusters still drive diagnosis and targeting even when the decision is pooled.

In the demo, per-cluster cells are shown as **under-powered with required-n visible**, and the pooled decision is the one we act on. A judge who checks the math should find that we already did.

---

## Demo run-of-show [MVP]

**Six minutes. Eight beats.** Local only — dashboard + API on `:3000`, Lumen storefront on `:3001`, genuinely cross-origin.

**Global fallback:** `GRADIENT_FIXTURES=1` serves every LLM call and every crawl from disk fixtures. Set it if the venue wifi is unreliable — the demo runs identically, just without live inference. LLM responses are disk-cached by prompt hash from the first call, so anything rehearsed is already warm.

**Pre-flight, in order:** pooler connection verified → schema pushed → ~8,570 Lumen sessions seeded through the real ingestion path → Pattern Ledger seeded from the simulated corpus → 3–4 fallback URLs pre-crawled and cached → both dev servers warm → both browser tabs already loaded.

---

### Beat 1 — URL drop, growth model

**0:00–0:45.** 🎯 **MONEY SHOT**

On `/scan`, paste a real URL nobody has seen. Real Chrome loads it at three viewports, the DOM becomes a component tree, and the model reads the page: business model, value proposition, funnel with unseen steps marked, ICP hypotheses, ranked leaks. Every opportunity is an **interval** with its assumptions listed, and the caveat block renders **above** the findings.

*Say:* "No install, no integration, no account. That's what it knows about a company it has never seen, in about thirty seconds."

**What it actually produced on the demo storefront** (29.7s), so this can be narrated instead of hoped for:

- Business model: *"Direct-to-consumer ecommerce selling premium brass-and-oak lighting, revenue per unit sale."*
- Funnel: Landing / Add to Cart / Cart **crawled**; Checkout **unseen** — *"no checkout link or form found."*
- Top leak: the add-to-cart button at **1,261px on an 844px mobile screen**, basis `observed_dom`, opportunity **7.0% [0.0–15.6%]**.

Two things worth volunteering here, because being caught by them is much weaker than offering them:

**The model is never asked for a number.** It says what the page is and which facts amount to problems; every quantity is computed from measured geometry blended with ledger priors. *"Ask a model what a fix is worth and it will answer fluently and it will be making it up."*

**It found something nobody planted:** *"Cart page has no visible path to checkout"* — because the crawler visited `/cart` with an empty cart. A true observation and a wrong conclusion, and an honest limit of crawling a funnel you cannot transact through.

**Then hit "Propose a fix"** on the top finding. A restructured page renders beside the current one — same renderer both sides — with the primary action's new position computed from measured heights, not guessed. On the demo storefront that reads **1,261px → 561px** against an 844px fold.

*Say:* "It read the page, found the problem, and it will tell you what to do about it. What it will not do is pretend it already did it — nothing here has been applied to that site, because we have no code on it. That's the next thirty seconds."

Volunteer the third caveat before anyone asks, because it is the one a designer in the room will spot: *"Both of those pictures are our renderer drawing their content, not their stylesheet. If I rendered their CSS and called it a mock, I'd be showing you a screenshot of a guess. Same renderer on both sides means the only difference you're looking at is the change itself."*

**⚠️ Riskiest live moment of the demo** — network, crawl, and model all on stage. **Fallback:** the crawl is disk-cached, so a rehearsed URL replays in about 1ms against 8.1s live. Pre-crawl three URLs beforehand and switch to one as a choice, not a recovery. If it stalls past 20 seconds, cut to cache and keep talking. A stored proposal is served without regenerating, so a rehearsed URL's redesign is instant too.

---

### Beat 2 — Chat goal-setting, the contract materialises

**0:45–1:30.**

Open `/onboarding`. **The contract is already filled in before anyone types** — goal `add_to_cart_rate` on `lumen.pdp`, guardrail `checkout_completion_rate` at ±3%, three checkout entries FROZEN, `APPROVE_TO_LIVE`, 14 days, and **zero open questions**. Provider reads `inferred`: no model was called.

*Say:* "Infer first, confirm second, ask last. Turn zero doesn't ask me anything, because it already has enough to propose a whole contract. If I said nothing at all, this would still be a valid contract."

Then type one line — *"Keep it to 8 days and roll back if checkout drops 2%. I care about revenue too."* The pane on the right updates field by field: horizon **8 days**, threshold **±2%**, a **second guardrail** appears, and those two fields flip from *inferred* to **you confirmed**. Autonomy does not move.

*Say:* "The conversation can only revise. It can't delete a guardrail, blank the goal, invent a surface that doesn't exist, or promote itself to autonomous by omission — that's merge logic, not prompt wording."

Then the payoff line: *"Everything downstream reads this object and never the conversation. That's how 'why did it do that?' is answerable by reading one row."*

Hit **Commit** and point at what appears: `checkout.cta.complete_purchase: requested FROZEN → registry now FROZEN`. *"It didn't record my intent, it applied it. The validation chain reads the registry, so a contract the registry doesn't agree with would be a contract nobody enforces."*

**Fallback:** turn 0 needs no model at all, so the opening contract renders even with the network dead. If a revising turn fails, the UI keeps the last good draft and shows the error — commit from there.

---

### Beat 3 — Events flowing, the PII refusal

**1:30–2:00.** 🎯 **MONEY SHOT**

Switch to Lumen on `:3001`. Click around. Events land on `:3000` in real time — cross-origin, through the real ingestion path. Semantic identities, not CSS selectors.

Then fire a payload with an email address in it. **`422`, offending key named, event rejected.**

*Say:* "Unknown keys are rejected, not stripped. A stripping validator would silently swallow that for a week and nobody would know. Form events record completion and a character-count bucket. There is no code path from the SDK to a form value."

**Fallback:** pre-recorded terminal output of the 422. It's a two-line artifact; keep it on hand.

---

### Beat 4 — Clusters resolve, the leak names itself

**2:00–2:45.** 🎯 **MONEY SHOT**

Three clusters appear with human-legible labels and signatures generated from their centroids: **Quick Browsers** (4,969 sessions — mobile, ~44s, one product view), **Comparison Shoppers** (2,830 — desktop, ~8.6min, 4.2 product views, price-sort used), **Ready Buyers** (771 — 91% max scroll). Mean silhouette 0.53.

Then the diagnosis: **68.4% of Quick Browsers never reach `pdp.cta.add_to_cart`**, which renders at **1,240px on an 844px viewport — position 7 of 7**. Classified as a **reach** failure, therefore a **composition** diagnosis. Opportunity 31.5%, shown as an interval of 20.5–42.6%.

*Say:* "Nobody defined those segments. It was given behaviour and nothing else."

**Then the beat that actually earns the clustering.** Put the pooled view next to it:

| Scope | It concludes | Priority |
| --- | --- | --- |
| Quick Browsers | layout problem — `never_reached` / **composition** | 0.177 |
| Pooled, all sessions | copy problem — `not_acted_on` / **content** | 0.030 |

*Say:* "Look at what happens without the segmentation. Pooled, the biggest drop is at the click and it concludes it has a copy problem. Segmented, it finds a layout problem and ranks it first at six times the priority. The clustering isn't decoration on the diagnosis — it changes the answer."

*Then, pointing at the capability label:* "It also worked out what kind of fix this needs. No amount of rewriting that button moves it above the fold, so it's going to generate layout changes, not twelve headlines."

**Fallback:** clusters are precomputed nightly artifacts, so this beat is reading from the database. Low risk.

---

### Beat 5 — Registry, generation, and two rejections

**2:45–4:00.** 🎯 **MONEY SHOT** — the longest beat and the strongest one.

> **Run this beat with `GRADIENT_FIXTURES=1`.** Every number below is a fixture number, deterministic on every run. That is deliberate: the beat is a claim about the *validation chain*, and a generator that only ever emits valid output cannot demonstrate one. Live against `claude-sonnet-5` the same surface produces 12 valid and 0 rejected — a good result for the model that shows nothing about the guardrails. If asked which is running, say exactly that; it is a better answer than the question expects.

Registry visible on screen: `checkout.cta.complete_purchase` is **`FROZEN`**, `pdp.cta.add_to_cart` is **`FREE`**. Composition constraints beside it: `checkout.summary` **precedes** the purchase CTA, `checkout.total` is **not hideable**.

Generate. **12 candidates**, each a validated `CompositionManifest` or `ComponentTree`, each labelled with its `variation_axis` and `pattern`. The strong ones are visibly structural — CTA moved to position 2, CTA pinned sticky-bottom on mobile, reviews deferred below the fold. **10 survive, 2 die in public:**

- **`competing_sticky`** — a manifest pinning two regions to the bottom edge. Schema-valid, registry-legal, constraint-clean, and it would have stacked two elements on top of each other. Caught only because the manifest was **rendered in a real browser at three viewports and measured** — 27 screenshots for this one generation.
- **`incomplete_region_set`** — a manifest that dropped `pdp.title` entirely. *"It would silently disappear."* A stripping validator would have shipped a page missing its product name.

**Then switch the surface to checkout**, where the registry is tightest:

> `9 generated, 0 valid, 9 rejected`
> `"checkout.cta.complete_purchase" is FROZEN — it cannot be changed or moved`

*Say:* "It tried to pin the purchase button. And look at the count — **nothing** it proposed for the checkout survived. That's the correct answer. Payment and purchase are frozen, so the honest response is that there's nothing here that's mine to change."

Also note `layout_rendered: false` on that run: every candidate died at the registry before anything was rendered. *"A check that didn't run doesn't report as a pass."*

Survivors are scored by the **Outcome Predictor** — a gradient-boosted regressor, not an LLM — and cut to top-k. **11 scored, 7 cut by ranking, 3 shipped forward.** And one more dies, differently from the others:

> **VETO** `urgency_copy`
> *the ledger has seen "urgency_copy" lose 9.2% on product_detail × quick_browser across 22 experiments*

*Say, and land this one:* "That candidate passed **every** check. Schema, completeness, registry, constraints, brand tone, accessibility. It was well-formed, legal, and on-brand. Nothing about looking at it could tell you it was wrong — the only thing that knows is twenty-two prior experiments. That's the difference between a linter and an evaluator."

Then show the ranking twice, cold and trained:

| | Prior-only | Trained |
| --- | --- | --- |
| Top 3 | 19.3% / 19.3% / 19.3% | 45.4% / 40.6% / 35.8% |
| Error | 13.98pp | **0.73pp** |

*Say:* "Cold, it can only tell you what the pattern usually does — three variants of the same pattern all score identically, so picking between them is a coin flip. Trained, it separates them, because it learned that *how far a change moves the CTA up the page* is the second most predictive thing about it. Nobody told it that. It came out of the outcome data."

*Say:* "The model is a commodity and it's swappable. This part isn't. It's a regressor trained on our own outcome ledger, and it does three jobs: rank candidates so we don't spend traffic learning what we already know, seed the bandit so decisions come sooner, and log predicted-versus-actual so we can prove it's calibrated."

On the FROZEN rejection: "It tried to move the purchase button. The registry said no — and note that `FROZEN` freezes position, not just content. Freezing what an element says while letting anything bury it at the bottom of the page isn't a guarantee. That's the safety story: not that we're careful, but that there's no path."

Worth adding, if there's room: "None of these candidates touch the inside of their components. It's reordering blocks the customer declared. That's why this is safe enough to run unsupervised on a `FREE` region, and it's also why it can fix a problem copy can't."

**Fallback:** generation responses are disk-cached by prompt hash and warm from rehearsal. Both rejection cases are deterministic given the cached candidate set, so this beat is reproducible.

---

### Beat 6 — The approval gate

**4:00–4:30.**

Top candidate sits at **`PROPOSED`**. The state machine is on screen: `PROPOSED → APPROVED → LIVE → PROMOTED | REVERTED`.

Before approving, try to skip it. This takes eight seconds and it is the most persuasive part of the beat:

- Launch straight from `PROPOSED` → **refused**: `cannot launch from PROPOSED`.
- Let the system launch it itself, as `system:autonomy` → **refused**: `autonomy for composition on "pdp.title" is APPROVE_TO_LIVE; a human has to approve this launch`.

Then approve as yourself and launch. The transition log now has names on it: `PROPOSED → APPROVED (divyanshu, "reviewed the mobile mock") → LIVE (divyanshu)`.

*Say:* "Unskippable by omission. A candidate with no gate record is `PROPOSED` by definition, and the resolver refuses to serve an artifact whose arm isn't `LIVE` — it falls back to the order the developer wrote. If you forget to configure this, the system stays safe rather than open. Autonomy is opt-in, per surface, only for `FREE` entries, and granted separately for layout and copy — most teams want copy unsupervised and layout reviewed. And it's checked at launch, not at generation, because launch is the moment a user can actually see the change."

**Fallback:** none needed; this is local state.

---

### Beat 7 — Live experiment

**4:30–5:30.** 🎯 **MONEY SHOT**

Refresh Lumen on a mobile viewport — **the CTA is above the fold.** Same components, same data, same React code; the page is rendered in the order the manifest specifies. Show the manifest JSON next to the page so the artifact and the result are visible together.

Back on the dashboard, the experiment runs. The bandit did not start from a coin flip — it started seeded from the predictor at Beta(27.5, 32.5) versus Beta(18.9, 41.1) for control. Then allocation moves:

| Arm | Start | Tick 1 | Tick 2 | Add-to-cart |
| --- | --- | --- | --- | --- |
| control | 33% | 13% | 13% | 6.8% |
| `sticky_mobile_cta` #1 | 33% | 46% | 37% | 20.2% |
| `sticky_mobile_cta` #2 | 33% | 41% | 50% | 20.5% |

Treatments go from 33% to **87% of traffic combined**; control is starved to a floor. Guardrail on checkout completion: **green**, z = −0.12.

*Say, pointing at the two treatments:* "Notice it hasn't picked between those two. 20.2 against 20.5 isn't a difference it can see yet, so it keeps splitting. A bandit that declared a winner there would be lying to you."

Then the part worth volunteering: *"Control is floored at 15%, not 5%. When we let the bandit starve control properly, control got 38 checkout sessions — and the guardrail went blind to a 28-point drop in checkout completion. The bandit working well had disabled the safety check. Fifteen percent of traffic is what it costs to be able to see harm."*

*Say, on the page:* "We didn't change a line of that product page's code. `<ProductGallery>` and `<AddToCartButton>` are exactly what the developer wrote. We changed where they are, and that's the change that fixes a 71% reach failure."

*Say:* "Fixed horizon or bandit — never indefinite. Minimum sample per cell before it will offer you a decision."

Then ask it to resolve, and let it **refuse on screen**: `not yet decidable: 3,491 sessions needed per cell (floor 200)`.

*Say:* "That's the product telling me no. I can force it, and if I do, the caveat stays attached to the answer."

Force it. Observed lift **+200.6%**, 20.5% against 6.8% control. Then get ahead of the obvious question rather than waiting to be asked: *"That's six times the 31% it predicted a few minutes ago. Both are behaving correctly — the leak we planted is extreme, 71% of mobile sessions never reach the button, so fixing reachability multiplies conversion instead of nudging it, and the opportunity estimator is deliberately conservative. The interesting part is that the miss is now written into the calibration record. It knows it under-called this one."*

If there are fifteen seconds spare, show the rollback: traffic where the variant damages checkout, and it reverts itself — `checkout_completion_rate moved -47.5% against a 3.0% rollback threshold (z=-2.86, control n=35, variant n=100)`, actor `system:guardrail_watcher`. Worth adding that rollback requires **significance, not just a threshold**: the first version fired on noise and reverted two winning arms.

**Fallback:** the allocation curve is replayed from stored `cell_stats`, so it renders without live traffic.

---

### Beat 8 — The learning, the boundary, the calibration

**5:30–6:00.** 🎯 **MONEY SHOT** — closing image.

The result writes to the **Pattern Ledger** as an updated posterior on `product_detail × quick_browser × cta_position × sticky_mobile_cta` — with its sample count and heterogeneity. Then show the ledger row itself: a distribution and counts. **No tenant content.**

*Say:* "Aggregates, not anecdotes. There is no query that returns another customer's content, because that content was never written here. The pooling boundary is structural, not a policy promise."

Then **prove it in one command**, which takes six seconds and is worth all of them:

```
$ pnpm db:check
  pattern_ledger columns: cell_key, surface_type, cluster_archetype,
                          variation_axis, pattern, posterior_mean,
                          n_experiments, source, doc
  ok — no tenant_id and no content columns. Pooling boundary is structural.
```

*Say:* "That's the schema, not a diagram. There's no `tenant_id` on that table and no column that could hold anyone's copy. And that check exits non-zero if someone ever adds one, so it's enforced by the build rather than by me remembering."

This is the strongest thirty seconds available on security, and it is stronger than the alternative most companies show. "We have row-level security policies" invites the follow-up *does your server connect as a role that bypasses them?* — and for almost everyone the honest answer is yes. "There is no column" has no follow-up.

Finish on the **calibration curve** — predicted versus actual, bucketed, monotonic from −8% up to +19% predicted.

Say what it is, precisely, because the precise version is more impressive than the vague one: *"This curve is measured on the seeded corpus, and it's the curve for the ledger prior — not for the trained model. It shows the prior under-predicts by about four times, which is exactly the gap the regressor closes. The model's own curve needs real experiments to resolve first. I'd rather show you the honest chart than the flattering one."*

*Close:* "Every experiment any customer runs makes this curve tighter. The model gets better for free. This gets better because we ran the loop. Optimizely sells software into a two-billion-dollar tool budget. We sell outcomes into a hundred-billion-dollar labor budget."

**Fallback:** the ledger write and calibration curve read from seeded data — clearly labelled `source = 'simulated'` where seeded. Say the word "seeded" out loud. Getting caught overstating this is the one thing that could genuinely sink the pitch; volunteering it costs four seconds and buys the credibility of everything else.

---

### Cut-line [MVP]

If you're running long at Beat 5, **cut Beat 1 down to the cached URL** (0:45 → 0:20) and **drop Beat 6 to a single sentence over Beat 7's screen** ("this only went live because someone approved it — here's the transition log").

**Never cut Beats 5, 7, or 8.** Beat 5 is the safety and evaluator story, Beat 7 is proof it actually ships and measures, Beat 8 is the compounding asset. Those three are the pitch. Beats 1–4 are setup, and setup is what you sacrifice.

If you have only three minutes: Beat 4 (the leak nobody told it about) → Beat 5 (generation with two rejections) → Beat 8 (the ledger and the boundary).

---

## Claims audit [MVP]

Each claim mapped to the architecture that supports it. If a row can't be filled, the claim comes out of the deck.

| Claim | Support |
| --- | --- |
| "Zero-migration install, works day one" | Tier 0 script tag + DOM-derived trees → [ARCH § Install ladder](ARCHITECTURE.md#the-install-ladder-mvp) |
| "It discovers the segments" | k-means over session features, labelled → [ARCH § Clustering](ARCHITECTURE.md#clustering-mvp) |
| "It writes the variants" | LLM → validated `CompositionManifest` / `gradient_owned` trees → [ARCH § Generation](ARCHITECTURE.md#generation-mvp) |
| "It restructures the page, not just the copy" | composition control via `CompositionManifest` → [ARCH § Rendering](ARCHITECTURE.md#rendering-server-driven-ui-mvp) |
| "Your components stay yours" | composition treats them as opaque leaves; content control is opt-in per region → [DECISIONS D-33](DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp) |
| "Your framework is unaffected" | vanilla core, `@gradient/react` a thin wrapper → [DECISIONS D-34](DECISIONS.md#d-34-gradientreact-is-the-recommended-tier-1-path-mvp) |
| "It won't break production" | server-driven rendering, registry tiers governing position and content, composition constraints, validation chain with layout lint, gate, auto-rollback, declared-order fallback → [ARCH § Safety](ARCHITECTURE.md#safety-mvp) |
| "It compounds" | Pattern Ledger + Outcome Predictor, tracked by win rate and time-to-decision → [ARCH § Moat](ARCHITECTURE.md#moat-generatorevaluator-separation-mvp) |
| "The cross-tenant pooling boundary is structural" | `pattern_ledger` has no `tenant_id` and no content column, and `pnpm db:check` exits non-zero if one appears; **caveat: v1 runs on SQLite, so there is no row-level security at all** → [ARCH § tenant boundary](ARCHITECTURE.md#the-tenant-boundary-is-checkable-not-asserted-mvp) |
| "It finds problems on a site it has never seen, with nothing installed" | crawl → `dom_derived` tree → model judgement → computed opportunity; found the planted leak at 1,261px with zero instrumentation → [ARCH § Path A](ARCHITECTURE.md#path-a-cold-url-scan-mvp) |
| "The estimates aren't the model making numbers up" | the model is never asked for a quantity; `scanOpportunity()` computes point, interval and rank from measured geometry → [DECISIONS D-41](DECISIONS.md#d-41-the-scan-model-is-asked-for-judgement-never-for-numbers-mvp) |
| "Onboarding infers before it asks" | turn 0 makes no model call and still yields a complete valid contract; the model can only revise via `mergeDraft` → [ARCH § Onboarding](ARCHITECTURE.md#infer-first-confirm-second-ask-last-is-enforced-by-construction-mvp) |
| "We handle PII correctly" | `.strict()` rejecting validator, char buckets, no replay → [ARCH § Capture](ARCHITECTURE.md#capture-owning-the-analytics-layer-mvp) |
| ~~"We ship real code into your repo"~~ | **NOT CLAIMED.** No PR rail in v1 → [ROADMAP](ROADMAP.md#tier-2--the-pr-graduation-rail-vision) |
| ~~"Per-user personalization"~~ | **NOT CLAIMED.** Segment-level by design → [DECISIONS D-14](DECISIONS.md#d-14-segment-level-not-per-user-mvp) |
| ~~"Statistically significant per-cluster lift at demo volume"~~ | **NOT CLAIMED.** Under-powered cells shown with required n → [ARCH § Statistical honesty](ARCHITECTURE.md#statistical-honesty-mvp) |
| "Ingestion is authenticated and bounded" | publishable key + origin allowlist + per-key rate limit, all enforced → [ARCH § Ingestion authentication](ARCHITECTURE.md#ingestion-authentication-mvp) |
| ~~"Production-grade multi-tenant security"~~ | **NOT CLAIMED.** Ingestion auth is built, but v1 has no row-level security at all and every rate-limit counter is per-process → [ARCH § Known gaps](ARCHITECTURE.md#known-gaps-mvp) |
| ~~"Opportunity estimates from a cold scan are measurements"~~ | **NOT CLAIMED.** They are structural estimates with deliberately wider intervals than the instrumented path, and the report says so above the findings → [ARCH § Path A](ARCHITECTURE.md#path-a-cold-url-scan-mvp) |
| ~~"The scan sees your whole funnel"~~ | **NOT CLAIMED.** No login, and an anonymous crawler reads an empty cart → [ROADMAP](ROADMAP.md#authenticated-crawling-vision) |
| ~~"Install is one line"~~ | **NOT CLAIMED.** Tier 0 is one script tag; Tier 1 is a surface wrapper plus a region id per child → [How hard is install](#how-hard-is-install) |
| ~~"Gradient renders your whole page"~~ | **NOT CLAIMED.** It reorders regions you declared; it does not own your data binding or reimplement your components → [DECISIONS D-33](DECISIONS.md#d-33-composition-control-and-content-control-as-orthogonal-capabilities-mvp) |
| ~~"The lint guarantees the new layout looks good"~~ | **NOT CLAIMED.** It checks geometry and focus order, not taste → [ARCH § Safety](ARCHITECTURE.md#safety-mvp) |
