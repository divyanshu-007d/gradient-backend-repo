import { getStore } from '@gradient/db';
import { OnboardingChat } from '@/components/onboarding-chat';
import { Card, Pill } from '@/components/ui';
import { requireInstrumented } from '@/lib/siteParams';
import { onboardAction } from './actions';

export const dynamic = 'force-dynamic';

/**
 * The Growth Contract page.
 *
 * The opening turn is computed ON THE SERVER before the page renders, so the
 * contract is already populated the moment the operator arrives. That ordering is
 * the product's claim — "infer first, ask last" — and rendering an empty chat that
 * then fetches its first message would contradict it visually even though the
 * engine behaves correctly.
 */
export default async function OnboardingPage({
  params: routeParams,
  searchParams,
}: {
  params: Promise<{ site: string }>;
  searchParams: Promise<{ scan_id?: string }>;
}) {
  const site = await requireInstrumented(routeParams);
  const params = await searchParams;
  const store = getStore();

  const [active, scans] = await Promise.all([store.activeContract(site.tenant.tenant_id), store.recentScans(5)]);
  const initial = await onboardAction({
 turns: [],
 scanId: params.scan_id ?? null,
 tenantId: site.tenant.tenant_id,
 });

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Growth Contract</h1>
        <p className="max-w-3xl text-sm leading-relaxed text-ink-400">
          Onboarding is a conversation whose output is a typed contract. Everything downstream — diagnosis,
          generation, the safety gate, the experiment — reads that contract and never this transcript, which is
          what makes &quot;why did it do that?&quot; answerable by reading one row.
        </p>
      </header>

      {active && (
        <Card
          title="Currently active"
          subtitle="What the engine is reading right now. Committing below replaces it."
          right={<Pill tone="good">live</Pill>}
        >
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <div className="label">goal</div>
              <div className="mono mt-1 text-sm text-ink-200">{active.goal_metric.name}</div>
            </div>
            <div>
              <div className="label">guardrails</div>
              <div className="mono mt-1 text-sm text-ink-200">{active.guardrail_metrics.length}</div>
            </div>
            <div>
              <div className="label">autonomy</div>
              <div className="mono mt-1 text-sm text-ink-200">{active.autonomy_level}</div>
            </div>
            <div>
              <div className="label">horizon</div>
              <div className="mono mt-1 text-sm text-ink-200">{active.horizon_days} days</div>
            </div>
          </div>
        </Card>
      )}

      <OnboardingChat
        initial={initial}
        scanId={params.scan_id ?? null}
        scanOptions={scans.map((scan) => ({ scan_id: scan.scan_id, origin: scan.origin }))}
 tenantId={site.tenant.tenant_id}
      />
    </div>
  );
}
