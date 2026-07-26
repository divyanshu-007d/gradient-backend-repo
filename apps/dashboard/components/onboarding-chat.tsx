'use client';

import type { ContractDraft, OnboardingTurn } from '@gradient/schema';
import { useState } from 'react';
import {
  type CommitState,
  type TurnState,
  commitAction,
  onboardAction,
} from '@/app/(panel)/panel/[site]/contract/actions';

/**
 * The onboarding chat.
 *
 * Two panes side by side, and the split is the point: the conversation on the left,
 * the contract on the right, updating as the conversation goes. Everything
 * downstream reads the contract and never the transcript, so showing them together
 * makes that visible — the operator can watch the artifact they are actually
 * approving take shape, rather than trusting that the chat produced something
 * sensible.
 */

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;

/** Which fields were inferred, confirmed, or asked about. */
function Provenance({ draft, field }: { draft: ContractDraft; field: string }) {
  if (draft.confirmed_fields.includes(field)) {
    return <span className="pill border-tier-free/50 text-tier-free">you confirmed</span>;
  }
  if (draft.inferred_fields.includes(field)) {
    return <span className="pill border-sky-500/50 text-sky-400">inferred</span>;
  }
  return <span className="pill border-ink-600 text-ink-600">default</span>;
}

export function OnboardingChat({
  initial,
  scanId,
  scanOptions,
  tenantId,
}: {
  initial: TurnState;
  scanId: string | null;
  scanOptions: Array<{ scan_id: string; origin: string }>;
  /**
   * Which site's contract this is.
   *
   * Passed explicitly because a server action has no access to route params, and a
   * contract committed against the wrong tenant would govern the wrong site's
   * traffic — the most consequential mix-up available on this page.
   */
  tenantId: string;
}) {
  const [turns, setTurns] = useState<OnboardingTurn[]>([{ role: 'gradient', content: initial.reply }]);
  const [state, setState] = useState<TurnState>(initial);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [commit, setCommit] = useState<CommitState | null>(null);
  const [seed, setSeed] = useState<string | null>(scanId);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    const next: OnboardingTurn[] = [...turns, { role: 'operator', content: text }];
    setTurns(next);
    setInput('');
    setBusy(true);
    setCommit(null);

    // Only operator turns are sent. The engine re-derives its own side each time
    // from the draft, so replaying our own prose back at it would just be noise.
    const operatorTurns = next.filter((turn) => turn.role === 'operator');
    const result = await onboardAction({ turns: operatorTurns, scanId: seed, tenantId });

    setState(result);
    setTurns([...next, { role: 'gradient', content: result.reply }]);
    setBusy(false);
  }

  async function doCommit() {
    setBusy(true);
    const result = await commitAction(state.draft, tenantId);
    setCommit(result);
    setBusy(false);
  }

  const draft = state.draft;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      {/* ── conversation ─────────────────────────────────────────────────── */}
      <section className="space-y-4">
        {scanOptions.length > 0 && (
          <div className="card">
            <div className="label mb-2">Seed from a scan</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSeed(null)}
                className={`rounded border px-2 py-0.5 text-xs transition-colors ${
                  seed === null ? 'border-sky-500/60 text-sky-400' : 'border-ink-600 text-ink-400 hover:text-ink-200'
                }`}
              >
                none
              </button>
              {scanOptions.map((option) => (
                <button
                  key={option.scan_id}
                  type="button"
                  onClick={() => setSeed(option.scan_id)}
                  className={`rounded border px-2 py-0.5 mono text-xs transition-colors ${
                    seed === option.scan_id
                      ? 'border-sky-500/60 text-sky-400'
                      : 'border-ink-600 text-ink-400 hover:text-ink-200'
                  }`}
                >
                  {option.origin}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-ink-400">
              A cold scan gives onboarding a head start: the business model and brand voice come from the crawl
              rather than from a question.
            </p>
          </div>
        )}

        <div className="card space-y-4" aria-live="polite">
          {turns.map((turn, index) => (
            <div key={index} className={turn.role === 'operator' ? 'text-right' : ''}>
              <div className="label mb-1">{turn.role === 'operator' ? 'You' : 'Gradient'}</div>
              <p
                className={`inline-block max-w-prose rounded-lg px-3 py-2 text-sm leading-relaxed ${
                  turn.role === 'operator'
                    ? 'bg-ink-800 text-ink-200'
                    : 'border border-ink-700 bg-ink-950 text-ink-200'
                }`}
              >
                {turn.content}
              </p>
            </div>
          ))}
          {busy && <p className="text-sm text-ink-400">Thinking…</p>}
        </div>

        {draft.open_questions.length > 0 && (
          <div className="rounded border border-tier-protected/30 bg-tier-protected/5 px-4 py-3">
            <div className="label mb-2 text-tier-protected">Still needs you</div>
            <ul className="space-y-1">
              {draft.open_questions.map((question) => (
                <li key={question} className="text-sm text-tier-protected">
                  · {question}
                </li>
              ))}
            </ul>
          </div>
        )}

        <form onSubmit={send} className="card">
          <label htmlFor="onboard-input" className="label">
            Tell it what to change
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <input
              id="onboard-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Optimise add to cart, 10 day horizon, roll back if checkout drops 2%"
              className="min-w-0 flex-1 rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-200 placeholder:text-ink-600"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-ink-950 transition-colors hover:bg-sky-400 disabled:opacity-50"
            >
              Send
            </button>
          </div>
          <p className="mt-2 text-xs text-ink-400">
            Nothing here is required. The contract on the right is already valid — the conversation only revises
            it.
          </p>
        </form>

        {state.error && (
          <p className="rounded border border-tier-frozen/40 bg-tier-frozen/5 px-3 py-2 text-xs text-tier-frozen">
            That turn failed ({state.error}). The contract shown is the last good one.
          </p>
        )}
      </section>

      {/* ── the contract, materialising ──────────────────────────────────── */}
      <aside className="space-y-4">
        <div className="card">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-ink-200">Growth Contract</h2>
            <span className="mono text-xs text-ink-600">{state.provider}</span>
          </div>
          <p className="mt-1 text-xs text-ink-400">
            The typed artifact every downstream job reads. The transcript is never read again.
          </p>

          <dl className="mt-4 space-y-4">
            <div>
              <dt className="label flex items-center gap-2">
                goal metric <Provenance draft={draft} field="goal_metric" />
              </dt>
              <dd className="mono mt-1 text-sm text-ink-200">
                {draft.goal_metric.name}
                <span className="text-ink-400">
                  {' '}
                  · {draft.goal_metric.direction}
                  {draft.goal_metric.surface_id ? ` · ${draft.goal_metric.surface_id}` : ''}
                </span>
              </dd>
            </div>

            <div>
              <dt className="label flex items-center gap-2">
                guardrails <Provenance draft={draft} field="guardrail_metrics" />
              </dt>
              <dd className="mt-1 space-y-1">
                {draft.guardrail_metrics.map((guardrail) => (
                  <div key={guardrail.name} className="mono text-sm text-ink-200">
                    {guardrail.name}
                    <span className="text-tier-protected"> ±{pct(guardrail.rollback_threshold)}</span>
                  </div>
                ))}
              </dd>
            </div>

            <div>
              <dt className="label flex items-center gap-2">
                registry overrides <Provenance draft={draft} field="registry_overrides" />
              </dt>
              <dd className="mt-1 space-y-1">
                {draft.registry_overrides.length === 0 ? (
                  <span className="text-sm text-ink-400">none</span>
                ) : (
                  draft.registry_overrides.map((override) => (
                    <div key={override.semantic_id} className="flex items-center gap-2">
                      <span
                        className={`pill ${
                          override.tier === 'FROZEN'
                            ? 'border-tier-frozen/50 text-tier-frozen'
                            : override.tier === 'PROTECTED'
                              ? 'border-tier-protected/50 text-tier-protected'
                              : 'border-tier-free/50 text-tier-free'
                        }`}
                      >
                        {override.tier}
                      </span>
                      <code className="mono text-xs text-ink-200">{override.semantic_id}</code>
                    </div>
                  ))
                )}
              </dd>
            </div>

            <div>
              <dt className="label flex items-center gap-2">
                autonomy <Provenance draft={draft} field="autonomy_level" />
              </dt>
              <dd className="mt-1">
                <span
                  className={`pill ${
                    draft.autonomy_level === 'AUTO_LIVE'
                      ? 'border-tier-protected/50 text-tier-protected'
                      : 'border-ink-600 text-ink-400'
                  }`}
                >
                  {draft.autonomy_level}
                </span>
                {draft.autonomy_grants.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {draft.autonomy_grants.map((grant) => (
                      <li key={`${grant.target}-${grant.capability}`} className="mono text-xs text-ink-400">
                        {grant.level} · {grant.capability} on {grant.target}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>

            <div>
              <dt className="label flex items-center gap-2">
                horizon <Provenance draft={draft} field="horizon_days" />
              </dt>
              <dd className="mono mt-1 text-sm text-ink-200">{draft.horizon_days} days</dd>
            </div>

            <div>
              <dt className="label flex items-center gap-2">
                brand <Provenance draft={draft} field="brand_constraints" />
              </dt>
              <dd className="mt-1 text-sm leading-relaxed text-ink-200">
                {draft.brand_constraints.tone ?? <span className="text-ink-400">no tone set</span>}
                <div className="mt-1 mono text-xs text-ink-400">
                  {draft.brand_constraints.forbidden_claims.length} forbidden claims
                </div>
              </dd>
            </div>
          </dl>
        </div>

        <div className="card">
          <button
            type="button"
            onClick={doCommit}
            disabled={busy || commit?.committed === true}
            className="w-full rounded-md bg-tier-free px-4 py-2 text-sm font-medium text-ink-950 transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {commit?.committed ? 'Committed' : 'Commit this contract'}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-ink-400">
            Commits exactly what is shown here. Registry tiers are applied at the same moment — a contract that
            said an element was frozen while the registry still said otherwise would be a contract nobody
            enforces.
          </p>

          {commit?.error && (
            <p className="mt-3 rounded border border-tier-frozen/40 bg-tier-frozen/5 px-3 py-2 text-xs text-tier-frozen">
              {commit.error}
            </p>
          )}

          {commit?.committed && (
            <div className="mt-3 space-y-2">
              <p className="mono text-xs text-tier-free">contract {commit.contractId?.slice(0, 8)} is now active</p>
              {commit.registryApplied.map((entry) => (
                <div key={entry.semantic_id} className="mono text-xs text-ink-400">
                  {entry.semantic_id}: requested {entry.requested} → registry now{' '}
                  <span className={entry.actual === entry.requested ? 'text-tier-free' : 'text-tier-frozen'}>
                    {entry.actual}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
