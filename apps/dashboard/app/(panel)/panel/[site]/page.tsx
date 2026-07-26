import { InstalledSite } from '@/components/site-instrumented';
import { ObservedSite } from '@/components/site-observed';
import { requireSite } from '@/lib/siteParams';

export const dynamic = 'force-dynamic';

/**
 * One site, rendered two entirely different ways.
 *
 * The branch is on install state, not on "do we happen to have data". That
 * distinction matters: an instrumented site with no traffic yet should still show the
 * loop and say it is waiting for sessions, while a crawled site should never show the
 * loop at all — not even an empty one — because Gradient has no access to its
 * behaviour and an empty chart would imply it looked and found nothing.
 *
 * The two views live in separate components rather than in one with conditionals, so
 * neither can quietly borrow a claim that only holds for the other.
 */
export default async function SitePage({ params }: { params: Promise<{ site: string }> }) {
  const site = await requireSite(params);

  if (site.kind === 'observed') {
    return <ObservedSite site={site} />;
  }

  return <InstalledSite site={site} />;
}
