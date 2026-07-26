#!/usr/bin/env node
/**
 * Documentation gate: `pnpm docs:check`.
 *
 * These docs make numeric claims that were measured from the running system, and
 * they were revised many times while the code moved. A figure corrected in one file
 * and left stale in another is the first error a reader finds, so this is a build
 * step rather than a habit.
 *
 * Three checks:
 *   1. LINKS      — every relative link and anchor resolves.
 *   2. FIGURES    — superseded numbers appear nowhere; load-bearing facts appear
 *                   where they are claimed.
 *   3. CLAIMS     — every number the pitch quotes also appears in the architecture,
 *                   so the pitch cannot outrun what the system does.
 *   4. TAGGING    — every claim-making section carries [MVP] or [VISION].
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FILES = ['README.md', ...readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => join('docs', f))];
const text = new Map(FILES.map((f) => [f, readFileSync(f, 'utf8')]));

let problems = 0;
const fail = (msg) => {
  problems++;
  console.log(`FAIL ${msg}`);
};
const pass = (msg) => console.log(`ok   ${msg}`);

// ── 1. links ────────────────────────────────────────────────────────────────
function slug(heading) {
  return (
    heading
      .toLowerCase()
      .replace(/`/g, '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      // GitHub maps each remaining space to one hyphen and does NOT collapse runs,
      // so a removed em dash leaves a double hyphen in the real anchor.
      .replace(/\s/g, '-')
  );
}

const anchors = new Map();
for (const [file, body] of text) {
  const set = new Set();
  for (const line of body.split('\n')) {
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m) set.add(slug(m[1]));
  }
  anchors.set(file, set);
}

console.log('── links ──');
let broken = 0;
for (const [file, body] of text) {
  const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g;
  let m;
  while ((m = linkRe.exec(body)) !== null) {
    const href = m[1];
    if (/^https?:/.test(href)) continue;
    const [pathPart, anchor] = href.split('#');

    let target = file;
    if (pathPart) {
      target = pathPart.startsWith('docs/')
        ? pathPart
        : file.startsWith('docs/')
          ? pathPart === '../README.md'
            ? 'README.md'
            : join('docs', pathPart)
          : pathPart;
    }

    if (!anchors.has(target)) {
      fail(`${file} -> ${href} (no such file)`);
      broken++;
    } else if (anchor && !anchors.get(target).has(anchor)) {
      fail(`${file} -> ${href} (no such anchor)`);
      broken++;
    }
  }
}
if (broken === 0) pass('every relative link and anchor resolves');

// ── 2. figures ──────────────────────────────────────────────────────────────
console.log('\n── superseded figures ──');

/**
 * Terms we deliberately name in order to reject them — `session replay`,
 * `html2canvas`, `PostHog` — are NOT listed here. Naming a rejected alternative is
 * the point of a decision record, and a checker that flags them produces noise
 * that trains people to ignore it. Only unambiguous staleness belongs here.
 */
const SUPERSEDED = [
  [/25[–-]30k|25,000[–-]30,000/, 'old sample-size range; the computed figure is 31,234'],
  [/12%\s*to\s*61%/, 'invented allocation movement; measured is 33% → 87% combined'],
  [/1240px(?!`)/, 'the CTA offset is written 1,240px everywhere else'],
  [/`observed`\s*\|\s*`simulated`\)/, 'LedgerSource also includes `mixed`'],
  [/experimental\.serverComponentsExternalPackages/, 'renamed to top-level serverExternalPackages in Next 15'],
  // v1 runs on SQLite, which has no row-level security at all. Claiming policies
  // that are "written and shown" would now be flattering and false — D-40.
  [/RLS policies are written and shown(?!\.")/, 'v1 has no RLS; SQLite has no row-level security'],
  [/Supabase cloud Postgres via the \*\*session pooler\*\*, `aws/, 'v1 persists to SQLite; Postgres is the target'],
  // "A service role bypasses RLS" describes the Postgres target, and it is the
  // FLATTERING version of the v1 position: SQLite has no RLS and no service role,
  // so there is nothing to bypass. It survived D-40 in two places and is exactly
  // the kind of claim that reads as a disclosed caveat while being wrong.
  [
    /service role (still )?bypass/i,
    'v1 has no RLS and no service role — say "no row-level security at all"',
    // A line that names the old wording IN ORDER TO CORRECT IT is the opposite of
    // staleness, and flagging those would push the docs toward deleting their own
    // revision history — the thing that makes a decision record worth reading.
    /no row-level security|previously claimed|there are no policies|Superseded/i,
  ],
];
let stale = 0;
for (const [file, body] of text) {
  for (const [re, why, unless] of SUPERSEDED) {
    // "Adopt Slots" and similar are allowed on an Amended line, which is where the
    // revision history deliberately lives.
    const lines = body
      .split('\n')
      .filter((l) => re.test(l) && !/^\*\*Amended\.\*\*/.test(l.trim()) && !(unless && unless.test(l)));
    for (const line of lines) {
      fail(`${file}: "${re.exec(line)[0]}" — ${why}`);
      stale++;
    }
  }
}
if (stale === 0) pass('no superseded figures');

console.log('\n── load-bearing facts ──');
const REQUIRED = {
  'docs/ARCHITECTURE.md': [
    [/31,234/, 'required sample per cell at a 5% baseline'],
    [/3,491/, "the demo experiment's required n"],
    [/FROZEN/, 'registry tier names'],
    [/checkout\.cta\.complete_purchase/, 'the FROZEN purchase button'],
    [/pdp\.cta\.add_to_cart/, 'the FREE CTA'],
    [/add_to_cart_rate/, 'goal metric name'],
    [/checkout_completion_rate/, 'guardrail metric name'],
    [/1\.645/, 'guardrail significance threshold'],
    [/15%/, 'the protected control floor'],
    [/mixed/, 'the third LedgerSource value'],
    [/allocation_snapshots/, 'the allocation history table'],
    [/0\.73pp/, 'GBM mean absolute error'],
    [/13\.98pp/, 'prior-only mean absolute error'],
    [/urgency_copy/, 'the evaluator veto pattern'],
    [/22 experiments/, 'the veto evidence count'],
    [/1,240px/, 'the planted leak geometry'],
    [/844/, 'the mobile viewport height'],
    [/node:sqlite/, 'the v1 store'],
    [/7\.7s/, 'the measured seed time on SQLite'],
    [/no RLS at all/, 'the honest RLS downgrade'],
    [/PRAGMA table_info/, 'the checkable tenant boundary'],
    [/GRADIENT_LLM_BASE_URL/, 'the gateway configuration'],
    // The live-vs-fixture difference must stay stated. Blurring it would let
    // fixture rejection counts read as something a real model produced.
    [/12 valid \/ 0 rejected/, 'what the live model actually produced'],
    // Path A must keep its own honest edges. Each of these was measured, and each
    // is the kind of detail that gets quietly dropped when a doc is tidied.
    [/1,261px/, "the crawler's own CTA measurement"],
    [/never asked for a number|never asked for a\n?\s*\*\*number\*\*/, 'the scan division of labour'],
    [/authenticated_gap/, 'the required unobserved-funnel field'],
    [/GRADIENT_SCAN_LIMIT_PER_MIN/, 'the public-scan bound'],
    [/GRADIENT_ALLOW_LOCAL_CRAWL/, 'the localhost-crawl escape hatch'],
    [/one recorded run/, 'run-dependent figures must say so'],
    [/pre-normalisation/, 'the control floor is applied before renormalising'],
    [/server actions/, 'why the onboarding UI does not hold the admin token'],
    // The crawl now claims to read whole pages. Each of these is the evidence for
    // that claim, and each was a silent failure before it was measured.
    [/100% coverage/, 'the whole-page capture result'],
    [/5,879px/, 'the mid-animation measurement bug'],
    [/12,664px/, 'the footer-CTA false finding'],
    [/capture\.truncated/, 'truncation is reported, not hidden'],
    [/z\.literal\(false\)/, 'a redesign can never report itself as applicable'],
    [/1,261px → 561px/, 'the measured redesign effect on the CTA'],
    [/gate_state_PROPOSED/, 'the gate refusing an unapproved arm at serve time'],
  ],
  'docs/PITCH.md': [
    [/31,234|31k/, 'the sample-size admission'],
    [/3,491/, 'the on-screen resolution refusal'],
    [/urgency_copy/, 'the evaluator veto beat'],
    [/0\.73pp/, 'predictor error'],
    [/200\.6%/, 'the measured lift'],
    [/15%/, 'the control-floor confession'],
    [/holdback/, 'the permanent holdback'],
    [/GRADIENT_FIXTURES=1/, 'Beat 5 must say which generator it runs on'],
    [/1,261px/, 'Beat 1 must quote what the crawler actually measured'],
    [/nobody planted/, 'Beat 1 must volunteer the empty-cart finding'],
    [/inferred/, 'Beat 2 must say turn 0 calls no model'],
  ],
  'docs/DECISIONS.md': [
    [/D-47/, 'the most recent decision record'],
    // A reversal has to say what it reverses, or the record is just a new opinion.
    [/\*\*Amends\*\* \[D-31\]/, 'D-40 must declare what it amends'],
  ],
  'README.md': [
    [/31,234|31k/, 'the sample-size admission'],
    [/pk_lumen_demo/, 'a copyable publishable key'],
    [/x-gradient-admin-token/, 'the admin boundary'],
    [/mixed/, 'provenance labelling'],
    [/node:sqlite/, 'the v1 store'],
    [/db:check/, 'the store health command'],
    [/\/scan/, 'the public scan entry point'],
    [/\/onboarding/, 'the contract page'],
    [/1,261px/, "Path A's measurement, and why it differs from Path B's"],
  ],
  'docs/ROADMAP.md': [
    [/holdback/, 'the guardrail-against-holdback item'],
    [/there is no row-level security/i, 'the corrected RLS position'],
  ],
};
let missing = 0;
for (const [file, checks] of Object.entries(REQUIRED)) {
  const body = text.get(file);
  if (!body) {
    fail(`${file} is missing entirely`);
    missing++;
    continue;
  }
  for (const [re, what] of checks) {
    if (!re.test(body)) {
      fail(`${file}: missing ${what}`);
      missing++;
    }
  }
}
if (missing === 0) pass('every load-bearing fact present where claimed');

// ── 3. the pitch cannot outrun the architecture ─────────────────────────────
console.log('\n── pitch claims vs architecture ──');
const arch = text.get('docs/ARCHITECTURE.md');
const pitch = text.get('docs/PITCH.md');
const CLAIMS = [
  ['1,261px cold-crawl CTA offset', /1,261px/],
  ['7.0% top cold-scan opportunity', /7\.0% \[0\.0–15\.6%\]/],
  ['+200.6% measured lift', /200\.6/],
  ['3,491 required n per cell', /3,491/],
  ['0.73pp predictor error', /0\.73pp/],
  ['13.98pp prior-only error', /13\.98pp/],
  ['9.2% urgency_copy loss', /9\.2%/],
  ['22 experiments behind the veto', /22 experiments/],
  ['z = −2.86 rollback', /2\.86/],
  ['15% control floor', /15%/],
  ['87% combined treatment share', /87%/],
  ['1,240px CTA offset', /1,240px/],
  ['71% never reach the CTA', /71%/],
];
let unsupported = 0;
for (const [label, re] of CLAIMS) {
  if (!re.test(pitch)) continue;
  if (!re.test(arch)) {
    fail(`pitch claims ${label} but the architecture never states it`);
    unsupported++;
  }
}
if (unsupported === 0) pass(`all ${CLAIMS.filter(([, re]) => re.test(pitch)).length} quoted figures are backed by the architecture`);

// ── 4. tagging ──────────────────────────────────────────────────────────────
console.log('\n── section tagging ──');
/**
 * Containers are exempt and listed by name, so leaving a section untagged has to be
 * deliberate. DECISIONS groups records by topic and ROADMAP groups items by lane;
 * in both, the claim lives on the leaf record, which is where the tag belongs.
 */
const CONTAINER =
  /^##\s+(Contents|Index|Ordering logic|Explicitly not on the roadmap|Not in v1|Lane \d|Rendering|Capture|Onboarding|Moat|Clustering|Safety|Honesty|Demo|Business|Stack)\b/;
let untagged = 0;
for (const [file, body] of text) {
  const lines = body.split('\n');
  for (const line of lines.filter((l) => /^##\s+/.test(l))) {
    if (!/\[(MVP|VISION)\]/.test(line) && !CONTAINER.test(line)) {
      fail(`${file}: untagged claim section — ${line.trim()}`);
      untagged++;
    }
  }
  if (file === 'docs/DECISIONS.md' || file === 'docs/ROADMAP.md') {
    for (const line of lines.filter((l) => /^###\s+/.test(l))) {
      if (!/\[(MVP|VISION)\]/.test(line)) {
        fail(`${file}: untagged record — ${line.trim()}`);
        untagged++;
      }
    }
  }
}
if (untagged === 0) pass('every claim-making section carries [MVP] or [VISION]');

// ── 5. every [MVP] section has code behind it ───────────────────────────────
console.log('\n── [MVP] sections are implemented ──');
/**
 * This check exists because of a real failure, not as a precaution.
 *
 * Two sections — Path A's cold-URL scan and the onboarding chat — carried [MVP]
 * and described behaviour in the present tense for the whole build. Neither had a
 * single line of code. The docs gate passed the entire time, because every check
 * above compares documents to *other documents*: links resolve, figures agree,
 * the pitch does not outrun the architecture. Nothing compared a document to the
 * repository, so "documented" and "built" could drift apart indefinitely, and the
 * tag that was supposed to mean "built for the demo" quietly came to mean
 * "intended".
 *
 * So an [MVP] claim now has to name the artifact that implements it. A section
 * listed here fails if its file is missing, or if a symbol it promises is absent
 * from that file. Adding a new [MVP] section means adding a row — which is the
 * point: the friction lands on the person writing the claim.
 */
const IMPLEMENTED_BY = {
  // heading substring → [ [path, ...required symbols], ... ]
  'Rendering: server-driven UI': [['packages/sdk/src/render.ts', 'renderTree']],
  'The install ladder': [
    ['packages/sdk/src/index.ts', 'observe'],
    ['packages/react/src/surface.tsx', 'GradientSurface'],
  ],
  'Capture: owning the analytics layer': [
    ['packages/sdk/src/autocapture.ts'],
    ['packages/schema/src/events.ts', 'IngestBatch', 'CharBucket'],
    ['apps/dashboard/app/api/ingest/route.ts', 'OPTIONS'],
  ],
  'Onboarding: the Growth Contract': [
    ['packages/engine/src/onboarding.ts', 'inferDefaults', 'mergeDraft', 'commitContract', 'onboard'],
    ['packages/schema/src/contract.ts', 'GrowthContract', 'ContractDraft', 'confirmed_fields'],
    ['apps/dashboard/app/api/onboard/route.ts'],
    ['apps/dashboard/app/(panel)/panel/[site]/contract/page.tsx'],
    ['apps/dashboard/app/(panel)/panel/[site]/contract/actions.ts', 'onboardAction', 'commitAction'],
    ['apps/dashboard/components/onboarding-chat.tsx', 'OnboardingChat'],
  ],
  Clustering: [
    ['packages/engine/src/clustering.ts', 'recomputeClusters'],
    ['packages/engine/src/kmeans.ts', 'silhouette'],
  ],
  Diagnosis: [['packages/engine/src/diagnosis.ts', 'runDiagnosis']],
  Generation: [['packages/engine/src/generation.ts', 'generateCandidates']],
  'Moat: generator/evaluator separation': [
    ['packages/schema/src/ledger.ts', 'shrinkToParent'],
    ['packages/engine/src/predictor.ts', 'trainFromObservations', 'rankCandidates', 'calibrationCurve'],
    ['packages/engine/src/gbm.ts'],
  ],
  Safety: [
    ['packages/engine/src/validation.ts', 'validateCandidate'],
    ['packages/engine/src/lint.ts'],
    ['packages/schema/src/gate.ts', 'GateAction', 'canTransition'],
    ['packages/engine/src/gate.ts', 'applyGateAction'],
  ],
  Experimentation: [['packages/engine/src/experiments.ts', 'reallocate']],
  'Statistical honesty': [['packages/schema/src/experiment.ts', 'requiredSamplePerCell']],
  'Path A: cold-URL scan': [
    ['packages/engine/src/crawl.ts', 'crawlSite', 'vetUrl', 'classifySurface'],
    ['packages/engine/src/scan.ts', 'scanUrl', 'scanOpportunity', 'SCAN_SYSTEM_PROMPT'],
    ['packages/schema/src/scan.ts', 'ScanReport', 'SuspectedLeak', 'authenticated_gap', 'scanPriority'],
    ['apps/dashboard/app/api/scan/route.ts'],
  ],
  'Redesign proposals for a crawled site': [
    ['packages/engine/src/redesign.ts', 'proposeRedesign', 'buildPageHarness', 'coercePlan'],
    ['packages/schema/src/redesign.ts', 'RedesignProposal', 'RegionPlan', 'Applicability'],
    ['apps/dashboard/app/api/redesign/route.ts'],
    ['apps/dashboard/components/redesign-panel.tsx', 'RedesignPanel'],
  ],
  'The public surface': [
    ['apps/dashboard/app/(public)/page.tsx'],
    ['apps/dashboard/app/(public)/scan/page.tsx'],
    ['apps/dashboard/app/(public)/layout.tsx'],
    ['apps/dashboard/components/scan-panel.tsx', 'ScanPanel'],
    ['apps/dashboard/app/api/shot/route.ts', 'SAFE_NAME'],
    ['apps/dashboard/lib/publicLimit.ts', 'checkScanLimit', 'scanLimits'],
    ['apps/dashboard/app/(panel)/panel/page.tsx'],
    ['apps/dashboard/app/(panel)/panel/[site]/page.tsx'],
  ],
  'Path B: instrumented': [
    ['apps/lumen/app/products/[slug]/page.tsx'],
    ['apps/lumen/app/checkout/page.tsx'],
    ['packages/seed/src/events.ts'],
    ['packages/seed/src/personas.ts'],
  ],
  'Data model': [['packages/db/src/sqlite.ts', 'SqliteStore'], ['packages/db/src/schema.ts']],
  Dashboard: [
    ['apps/dashboard/app/(panel)/panel/page.tsx'],
    ['apps/dashboard/components/nav.tsx', 'Nav'],
    // The install-state split is the load-bearing claim of this section, so the
    // union and both views have to exist for it to be true.
    ['apps/dashboard/lib/sites.ts', 'resolveSite', 'CAPABILITIES', 'instrumented', 'observed'],
    ['apps/dashboard/lib/siteParams.ts', 'requireInstrumented'],
    ['apps/dashboard/components/site-instrumented.tsx', 'InstalledSite'],
    ['apps/dashboard/components/site-observed.tsx', 'ObservedSite'],
    ['apps/dashboard/lib/read.ts', 'liveOnSite'],
  ],
};

/**
 * Sections that describe rather than claim, exempted by name so the exemption has
 * to be a decision. `Known gaps` is the load-bearing one: it is a list of things
 * that are *not* built, so demanding an implementation for it would invert the
 * check. The other two describe topology and consequences rather than promising a
 * capability.
 */
const DESCRIPTIVE = new Set(['System shape', 'Stack and local topology', 'Known gaps']);

let unimplemented = 0;
const archHeadings = arch.split('\n').filter((l) => /^##\s+/.test(l) && /\[MVP\]/.test(l));
for (const heading of archHeadings) {
  const title = heading.replace(/^##\s+/, '').replace(/\s*\[MVP\]\s*$/, '').trim();
  if (DESCRIPTIVE.has(title)) continue;
  const entry = IMPLEMENTED_BY[title];
  if (!entry) {
    fail(
      `ARCHITECTURE "${title}" is tagged [MVP] but names no implementation — add it to IMPLEMENTED_BY in scripts/check-docs.mjs, or tag it [VISION]`,
    );
    unimplemented++;
    continue;
  }
  for (const [path, ...symbols] of entry) {
    let source;
    try {
      source = readFileSync(path, 'utf8');
    } catch {
      fail(`"${title}" [MVP] claims ${path}, which does not exist`);
      unimplemented++;
      continue;
    }
    for (const symbol of symbols) {
      if (!source.includes(symbol)) {
        fail(`"${title}" [MVP] claims ${path} defines "${symbol}" — it does not`);
        unimplemented++;
      }
    }
  }
}
if (unimplemented === 0) {
  pass(`all ${archHeadings.length} [MVP] architecture sections name code that exists`);
}

console.log(problems === 0 ? '\nDOCS CONSISTENT' : `\n${problems} PROBLEM(S)`);
process.exit(problems === 0 ? 0 : 1);
