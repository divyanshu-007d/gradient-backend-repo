import { getStore } from '@gradient/db';
import type { Tenant } from '@gradient/db';
import type { RedesignProposal, ScanReport } from '@gradient/schema';

/**
 * Which sites Gradient knows about, and what each one is therefore allowed to show.
 *
 * There are two ways a site gets in here and they are not the same thing:
 *
 * - **Instrumented.** The SDK is on the page. Gradient sees real sessions, so it can
 *   segment them, diagnose per segment, run experiments, and measure outcomes. It can
 *   also change the page, because it owns a render path on it.
 * - **Observed.** Somebody pasted the URL. Gradient has one anonymous visit's worth
 *   of structure and nothing else. It can read the page and propose changes; it
 *   cannot segment, cannot measure, and cannot ship.
 *
 * The distinction is modelled as a discriminated union rather than a boolean flag,
 * so a page that renders cluster or experiment data has to narrow to `instrumented`
 * first and cannot accidentally render an empty version of it for a site that has no
 * SDK. An empty clusters table on an observed site would read as "this site has no
 * segments", which is a claim about their traffic rather than a statement about our
 * access.
 */

export type InstallState = 'instrumented' | 'observed';

export interface SiteSummary {
  slug: string;
  name: string;
  /** Hostname, for display. */
  origin: string;
  install: InstallState;
  /** Present when the SDK is installed. */
  tenant_id: string | null;
  /** Present when the site has ever been crawled. */
  scan_id: string | null;
  sessions: number;
  surfaces: number;
  leaks: number;
  proposals: number;
  last_seen: string | null;
}

export type Site =
  | {
      kind: 'instrumented';
      slug: string;
      name: string;
      origin: string;
      tenant: Tenant;
      /** A crawl of the same host, when one exists. Both paths can hold one site. */
      scan: ScanReport | null;
    }
  | {
      kind: 'observed';
      slug: string;
      name: string;
      origin: string;
      scan: ScanReport;
      proposals: RedesignProposal[];
    };

/**
 * A URL-safe slug.
 *
 * Dots become hyphens, so `enfacial.app` reads as `enfacial-app` in a path. Nothing
 * is stripped beyond that: a slug that silently collapsed two different hosts to the
 * same string would show one customer's site under another's name.
 */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** The hostnames a tenant has declared, so a crawl of the same host can be matched. */
function hostsOf(tenant: Tenant): string[] {
  return tenant.origin_allowlist
    .map((entry) => {
      try {
        return new URL(entry).hostname;
      } catch {
        return entry;
      }
    })
    .filter(Boolean);
}

/**
 * Every site, instrumented first.
 *
 * Instrumented sites come first deliberately: they are the ones with real data behind
 * them, and a list that led with scanned strangers would bury the customer.
 */
export async function listSites(): Promise<SiteSummary[]> {
  const store = getStore();
  const [tenants, scans] = await Promise.all([store.tenants(), store.recentScans(50)]);

  /**
   * A scan of a host that is already instrumented belongs to THAT site.
   *
   * Otherwise scanning your own storefront would produce a second entry in the list,
   * and the panel would offer two different answers for one site — one of them
   * missing everything the SDK provides.
   *
   * Claimed by HOST, not by scan id. Claiming the one scan a tenant matched left
   * every OTHER scan of the same host unclaimed, so a host scanned twice appeared
   * both as the instrumented site and again below it as a stranger.
   */
  const instrumentedHosts = new Set(tenants.flatMap((tenant) => hostsOf(tenant)));
  const summaries: SiteSummary[] = [];

  for (const tenant of tenants) {
    const hosts = hostsOf(tenant);
    const scan = scans.find((candidate) => hosts.includes(candidate.origin)) ?? null;

    const [sessions, surfaces] = await Promise.all([
      store.sessionsForTenant(tenant.tenant_id),
      store.surfacesFor(tenant.tenant_id),
    ]);

    summaries.push({
      slug: slugify(tenant.name),
      name: tenant.name,
      origin: hosts[0] ?? tenant.name,
      install: 'instrumented',
      tenant_id: tenant.tenant_id,
      scan_id: scan?.scan_id ?? null,
      sessions: sessions.length,
      surfaces: surfaces.length,
      leaks: scan?.leaks.length ?? 0,
      proposals: 0,
      last_seen: scan?.created_at ?? null,
    });
  }

  // One entry per scanned host, newest scan wins. A site scanned four times is one
  // site, not four.
  const seenHosts = new Set<string>();
  for (const scan of scans) {
    if (instrumentedHosts.has(scan.origin)) continue;
    if (seenHosts.has(scan.origin)) continue;
    seenHosts.add(scan.origin);

    const proposals = await store.redesignsForScan(scan.scan_id);
    summaries.push({
      slug: slugify(scan.origin),
      name: scan.origin,
      origin: scan.origin,
      install: 'observed',
      tenant_id: null,
      scan_id: scan.scan_id,
      sessions: 0,
      surfaces: scan.pages.length,
      leaks: scan.leaks.length,
      proposals: proposals.length,
      last_seen: scan.created_at,
    });
  }

  return summaries;
}

/** Resolve a slug to a site, or null. */
export async function resolveSite(slug: string): Promise<Site | null> {
  const store = getStore();
  const wanted = slugify(slug);

  const tenants = await store.tenants();
  const tenant = tenants.find((candidate) => slugify(candidate.name) === wanted);
  if (tenant) {
    const scans = await store.recentScans(50);
    const hosts = hostsOf(tenant);
    return {
      kind: 'instrumented',
      slug: wanted,
      name: tenant.name,
      origin: hosts[0] ?? tenant.name,
      tenant,
      scan: scans.find((candidate) => hosts.includes(candidate.origin)) ?? null,
    };
  }

  const scans = await store.recentScans(50);
  const scan = scans.find((candidate) => slugify(candidate.origin) === wanted);
  if (!scan) return null;

  /**
   * Never serve the observed view for a host that is instrumented.
   *
   * A slug derived from a crawled hostname (`localhost`) does not match the tenant's
   * own slug (`lumen`), so this path would otherwise render the degraded, scan-only
   * view of a site that has an SDK on it — showing estimates for a site whose real
   * numbers we hold. Resolve to the instrumented site instead.
   */
  const owner = tenants.find((candidate) => hostsOf(candidate).includes(scan.origin));
  if (owner) {
    return {
      kind: 'instrumented',
      slug: slugify(owner.name),
      name: owner.name,
      origin: hostsOf(owner)[0] ?? owner.name,
      tenant: owner,
      scan,
    };
  }

  return {
    kind: 'observed',
    slug: wanted,
    name: scan.origin,
    origin: scan.origin,
    scan,
    proposals: await store.redesignsForScan(scan.scan_id),
  };
}

/**
 * What a site's install state permits.
 *
 * Kept as data next to the union so the nav, the site index and the per-site page all
 * answer the question the same way. Duplicating this logic per component is how one
 * of them ends up linking to a page that will refuse to render.
 */
export const CAPABILITIES: Record<InstallState, { can: string[]; cannot: string[] }> = {
  instrumented: {
    can: [
      'Segment real sessions into behavioural clusters',
      'Diagnose which step leaks, per segment',
      'Generate and validate candidate changes',
      'Ship them behind the approval gate and measure the outcome',
    ],
    cannot: [],
  },
  observed: {
    can: [
      'Read the page structure at three screen sizes',
      'Infer the business model, funnel and likely customers',
      'Rank suspected leaks with an estimated size',
      'Propose a restructured page, validated against the same safety chain',
    ],
    cannot: [
      'Know how many people actually drop, or where',
      'Distinguish one kind of visitor from another',
      'Change anything, or measure whether a change worked',
    ],
  },
};

/** The loop pages, which only mean anything for an instrumented site. */
export const LOOP_PAGES = [
  { segment: '', label: 'Overview' },
  { segment: 'clusters', label: 'Clusters' },
  { segment: 'diagnoses', label: 'Diagnoses' },
  { segment: 'candidates', label: 'Candidates' },
  { segment: 'experiments', label: 'Experiments' },
  { segment: 'contract', label: 'Contract' },
] as const;
