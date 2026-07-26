import { getStore } from '@gradient/db';
import { requiredSamplePerCell } from '@gradient/schema';
import { DEMO_KEY, DEMO_TENANT_ID, bootstrap } from '@/lib/bootstrap';

export const dynamic = 'force-dynamic';

const TIER_CLASS: Record<string, string> = {
  FROZEN: 'border-tier-frozen/40 text-tier-frozen bg-tier-frozen/10',
  PROTECTED: 'border-tier-protected/40 text-tier-protected bg-tier-protected/10',
  FREE: 'border-tier-free/40 text-tier-free bg-tier-free/10',
};

export default async function Home() {
  await bootstrap();
  const store = getStore();

  const [tenant, registry, sessions, events, clusters, diagnoses, ledger] = await Promise.all([
    store.tenantByKey(DEMO_KEY),
    store.registryFor(DEMO_TENANT_ID),
    store.sessionsForTenant(DEMO_TENANT_ID),
    store.eventsForTenant(DEMO_TENANT_ID),
    store.clustersFor(DEMO_TENANT_ID),
    store.diagnosesFor(DEMO_TENANT_ID),
    store.ledgerCells(),
  ]);

  const constraints = await store.constraintsFor(DEMO_TENANT_ID, 'lumen.checkout');

  return (
    <main className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">Gradient</h1>
        <p className="text-sm text-ink-400">
          An autonomous product growth engineer. Local build, nothing deployed.
        </p>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: 'store', value: store.kind },
          { label: 'sessions', value: sessions.length.toLocaleString() },
          { label: 'events', value: events.length.toLocaleString() },
          { label: 'clusters', value: clusters.length },
          { label: 'diagnoses', value: diagnoses.length },
          { label: 'ledger cells', value: ledger.length },
          {
            label: 'required n / cell',
            value: requiredSamplePerCell(0.05, 0.1).toLocaleString(),
          },
          { label: 'tenant', value: tenant ? tenant.name : 'missing' },
        ].map((stat) => (
          <div key={stat.label} className="card">
            <div className="label">{stat.label}</div>
            <div className="mt-1 text-lg text-white">{stat.value}</div>
          </div>
        ))}
      </section>

      <section className="card space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-white">Registry</h2>
          <span className="text-xs text-ink-400">
            tiers govern position and content — see DECISIONS D-19
          </span>
        </div>
        <div className="space-y-1">
          {registry.map((entry) => (
            <div key={entry.semantic_id} className="flex items-center gap-3">
              <span className={`pill ${TIER_CLASS[entry.tier] ?? ''}`}>{entry.tier}</span>
              <code className="mono text-ink-200">{entry.semantic_id}</code>
              <span className="mono text-ink-600">{entry.source}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card space-y-2">
        <h2 className="text-sm font-medium text-white">Composition constraints — lumen.checkout</h2>
        <p className="text-xs text-ink-400">
          Relational rules a tier cannot express. No manifest can satisfy its way around these.
        </p>
        <ul className="space-y-1">
          {constraints.map((constraint, index) => (
            <li key={index} className="mono text-ink-200">
              {constraint.kind === 'precedes'
                ? `${constraint.region_id} precedes ${constraint.before}`
                : constraint.kind === 'not_hideable'
                  ? `${constraint.region_id} not_hideable`
                  : JSON.stringify(constraint)}
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-2">
        <h2 className="text-sm font-medium text-white">Install</h2>
        <p className="text-xs text-ink-400">Tier 0 — one script tag, zero migration, read-only.</p>
        <pre className="overflow-x-auto rounded bg-ink-950 p-3 mono text-ink-200">
          {`<script src="http://localhost:3000/sdk/g.js" data-key="${DEMO_KEY}" async></script>`}
        </pre>
        <p className="text-xs text-ink-400">
          Tier 1 — wrap a surface, name its regions. Lumen runs on{' '}
          <a className="underline" href="http://localhost:3001">
            localhost:3001
          </a>{' '}
          and is genuinely cross-origin.
        </p>
      </section>
    </main>
  );
}
