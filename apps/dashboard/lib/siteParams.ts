import { notFound } from 'next/navigation';
import { bootstrap } from './bootstrap';
import { type Site, resolveSite } from './sites';

/**
 * Resolve the `[site]` route parameter for a loop page.
 *
 * The loop pages — clusters, diagnoses, candidates, experiments, contract — only
 * mean anything for a site with an install. `notFound()` rather than a friendly
 * empty state is deliberate: rendering "0 clusters" for a site Gradient has only
 * crawled would be a statement about that site's traffic, when the truth is that we
 * have never seen its traffic at all. The site page explains the difference; these
 * pages simply do not exist for an observed site.
 */
export async function requireInstrumented(params: Promise<{ site: string }>): Promise<
  Extract<Site, { kind: 'instrumented' }>
> {
  const { site: slug } = await params;
  await bootstrap();

  const site = await resolveSite(slug);
  if (!site || site.kind !== 'instrumented') notFound();
  return site;
}

/** Resolve any site, instrumented or not. */
export async function requireSite(params: Promise<{ site: string }>): Promise<Site> {
  const { site: slug } = await params;
  await bootstrap();

  const site = await resolveSite(slug);
  if (!site) notFound();
  return site;
}
