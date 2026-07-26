import { getStore } from '@gradient/db';
import { ScanPanel } from '@/components/scan-panel';
import { bootstrap } from '@/lib/bootstrap';
import { scanLimits } from '@/lib/publicLimit';

export const dynamic = 'force-dynamic';

/**
 * Path A's front door.
 *
 * A stored report can be linked to (`?scan_id=`), which is why it is loaded here on
 * the server and handed to the client component as its initial state — a shared
 * scan link should render the report, not an empty form that makes the visitor
 * re-run someone else's crawl.
 */
export default async function ScanPage({
  searchParams,
}: {
  searchParams: Promise<{ scan_id?: string }>;
}) {
  const params = await searchParams;
  await bootstrap();

  const initial = params.scan_id ? await getStore().scanById(params.scan_id) : null;
  const limits = scanLimits();

  return (
    <div className="mx-auto max-w-4xl px-6 py-12">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-white">Scan a URL</h1>
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-200">
          Gradient loads the page in a real browser at three screen sizes, derives a component tree from the DOM,
          and works out what the site sells and where it is likely losing people.
        </p>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-400">
          Nothing is installed and nothing is changed. Capped at {limits.perCaller} scans a minute per visitor,
          because each one runs a browser against somebody else&apos;s server.
        </p>
      </header>

      <ScanPanel initial={initial} />
    </div>
  );
}
