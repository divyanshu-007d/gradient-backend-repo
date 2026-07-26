'use client';

import type { RedesignProposal } from '@gradient/schema';
import { useState } from 'react';

/**
 * The proposed redesign, before and after.
 *
 * A client component because generating a proposal takes a model call plus six
 * renders, so it has to be asked for rather than blocking the page.
 *
 * The honesty burden here is heavier than anywhere else in the product, because a
 * picture of a changed page is the easiest thing to over-read. Three things are
 * therefore always on screen: that this was never applied to the real site, that both
 * images come from Gradient's own renderer rather than the site's CSS, and that the
 * expected effect is the same interval the finding carried — not a new, more
 * confident number produced by the proposal.
 */

const ACTION_TONE: Record<string, string> = {
  moved_up: 'border-sky-500/50 text-sky-400',
  moved_down: 'border-ink-600 text-ink-400',
  hidden: 'border-tier-frozen/50 text-tier-frozen',
  rewritten: 'border-tier-free/50 text-tier-free',
  added: 'border-tier-free/50 text-tier-free',
  unchanged: 'border-ink-700 text-ink-600',
};

const pct = (n: number): string => `${(n * 100).toFixed(1)}%`;

export function RedesignPanel({
  scanId,
  leaks,
  initial,
}: {
  scanId: string;
  leaks: Array<{ leak_id: string; title: string }>;
  initial: RedesignProposal | null;
}) {
  const [proposal, setProposal] = useState<RedesignProposal | null>(initial);
  const [leakId, setLeakId] = useState<string | null>(initial?.leak_id ?? leaks[0]?.leak_id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<'mobile' | 'tablet' | 'desktop'>('mobile');

  async function generate() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/redesign', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scan_id: scanId, ...(leakId ? { leak_id: leakId } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.reason ?? json.message ?? json.error ?? 'the proposal failed');
        return;
      }
      setProposal(json as RedesignProposal);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const moved = proposal?.plan.filter((row) => row.action === 'moved_up' || row.action === 'moved_down') ?? [];
  const changed = proposal?.plan.filter((row) => row.action !== 'unchanged') ?? [];
  const shotBefore = proposal?.screenshots_before?.[viewport];
  const shotAfter = proposal?.screenshots_after?.[viewport];
  const cta = proposal?.cta_position.find((row) => row.viewport === viewport);

  return (
    <div className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-200">Proposed redesign</h2>
          <p className="mt-0.5 text-xs text-ink-400">
            A restructured page, validated against the same safety chain generated changes go through.
          </p>
        </div>
        {proposal && <span className="mono text-xs text-ink-600">{proposal.provider}</span>}
      </div>

      {/* ── which problem to solve ───────────────────────────────────────── */}
      {leaks.length > 0 && (
        <div className="mt-4">
          <div className="label mb-2">address</div>
          <div className="flex flex-wrap gap-1.5">
            {leaks.map((leak) => (
              <button
                key={leak.leak_id}
                type="button"
                onClick={() => setLeakId(leak.leak_id)}
                className={`max-w-full truncate rounded border px-2 py-0.5 text-xs transition-colors ${
                  leakId === leak.leak_id
                    ? 'border-sky-500/60 text-sky-400'
                    : 'border-ink-700 text-ink-400 hover:text-ink-200'
                }`}
              >
                {leak.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={generate}
          disabled={busy}
          className="rounded-md bg-sky-500 px-3.5 py-2 text-sm font-medium text-ink-950 transition-colors hover:bg-sky-400 disabled:opacity-50"
        >
          {busy ? 'Designing…' : proposal ? 'Propose again' : 'Propose a fix'}
        </button>
        {busy && (
          <span className="text-xs text-ink-400">
            One model call, then six renders. Around 20 seconds.
          </span>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded border border-tier-frozen/40 bg-tier-frozen/5 px-3 py-2 text-xs text-tier-frozen">
          {error}
        </p>
      )}

      {proposal && (
        <div className="mt-6 space-y-5">
          {/* The three caveats, above the pictures rather than under them. */}
          <div className="rounded border border-tier-protected/30 bg-tier-protected/5 px-3 py-3">
            <p className="text-xs font-medium uppercase tracking-widest text-tier-protected">
              Not applied, not a mock, not measured
            </p>
            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-tier-protected">
              <li>· Nothing was changed on {proposal.url}. {proposal.applicability.requires}</li>
              <li>
                · Both images are Gradient&apos;s own rendering of the content it extracted, not this
                site&apos;s stylesheet. They come from the same renderer, so the only difference between
                them is the change being proposed.
              </li>
              <li>
                · The expected effect is the finding&apos;s own interval, carried across unchanged. No
                experiment has run.
              </li>
            </ul>
          </div>

          <div>
            <div className="label">what it proposes</div>
            <p className="mt-1 text-sm leading-relaxed text-ink-200">{proposal.summary}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <div className="label">regions changed</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-ink-200">
                {changed.length}
                <span className="text-sm text-ink-600"> / {proposal.order_before.length}</span>
              </div>
              <div className="mono mt-0.5 text-xs text-ink-400">{moved.length} moved</div>
            </div>
            <div>
              <div className="label">primary action, {viewport}</div>
              {cta?.before_px !== null && cta?.after_px !== null && cta !== undefined ? (
                <>
                  <div className="mt-1 text-xl font-semibold tabular-nums text-ink-200">
                    {cta.before_px}px → {cta.after_px}px
                  </div>
                  <div className="mono mt-0.5 text-xs text-ink-400">
                    fold at {cta.viewport_height}px ·{' '}
                    {cta.after_px! <= cta.viewport_height ? (
                      <span className="text-tier-free">now above it</span>
                    ) : (
                      <span className="text-tier-protected">still below it</span>
                    )}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-sm text-ink-400">no primary action found</div>
              )}
            </div>
            <div>
              <div className="label">expected effect</div>
              {proposal.expected_effect ? (
                <>
                  <div className="mt-1 text-xl font-semibold tabular-nums text-ink-200">
                    {pct(proposal.expected_effect.point)}
                  </div>
                  <div className="mono mt-0.5 text-xs text-ink-400">
                    [{pct(proposal.expected_effect.low)} – {pct(proposal.expected_effect.high)}] ·{' '}
                    {proposal.expected_effect.basis}
                  </div>
                </>
              ) : (
                <div className="mt-1 text-sm text-ink-400">no finding attached</div>
              )}
            </div>
          </div>

          {/* ── validation ─────────────────────────────────────────────── */}
          <div className="rounded border border-ink-800 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="label">validation chain</span>
              {proposal.validation.passed ? (
                <span className="pill border-tier-free/50 text-tier-free">passed</span>
              ) : (
                <span className="pill border-tier-frozen/50 text-tier-frozen">refused</span>
              )}
              {proposal.validation.protected_regions.length > 0 && (
                <span className="mono text-xs text-ink-400">
                  {proposal.validation.protected_regions.length} region(s) inferred non-FREE and left alone
                </span>
              )}
            </div>
            {proposal.validation.rejections.length > 0 && (
              <ul className="mt-2 space-y-1">
                {proposal.validation.rejections.map((rejection) => (
                  <li key={`${rejection.stage}-${rejection.code}`} className="mono text-xs text-tier-frozen">
                    {rejection.stage}/{rejection.code}: {rejection.message}
                  </li>
                ))}
              </ul>
            )}
            {!proposal.validation.passed && (
              <p className="mt-2 text-xs leading-relaxed text-ink-400">
                The proposed ordering was refused, so the images below show the page unchanged. A rejected
                arrangement is not shown as a proposal.
              </p>
            )}
          </div>

          {/* ── before / after ─────────────────────────────────────────── */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="label">before and after</div>
              <div className="flex gap-1">
                {(['mobile', 'tablet', 'desktop'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setViewport(option)}
                    className={`rounded border px-2 py-0.5 text-xs transition-colors ${
                      viewport === option
                        ? 'border-sky-500/60 text-sky-400'
                        : 'border-ink-700 text-ink-400 hover:text-ink-200'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            {proposal.rendered ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['now', shotBefore],
                    ['proposed', shotAfter],
                  ] as const
                ).map(([label, name]) => (
                  <figure key={label}>
                    <figcaption className="label mb-1">{label}</figcaption>
                    {name ? (
                      // eslint-disable-next-line @next/next/no-img-element -- generated artifact from .cache
                      <img
                        src={`/api/shot?name=${encodeURIComponent(name)}`}
                        alt={`${label === 'now' ? 'Current' : 'Proposed'} region order at ${viewport} width`}
                        className="w-full rounded border border-ink-700 bg-white"
                        loading="lazy"
                      />
                    ) : (
                      <div className="rounded border border-dashed border-ink-700 px-3 py-6 text-center text-xs text-ink-600">
                        not rendered
                      </div>
                    )}
                  </figure>
                ))}
              </div>
            ) : (
              <p className="text-xs text-tier-protected">
                No browser was available, so the illustration did not render. The plan below is still the
                proposal.
              </p>
            )}
          </div>

          {/* ── the plan, as text ──────────────────────────────────────── */}
          <div>
            <div className="label mb-2">region by region</div>
            <div className="space-y-1.5">
              {proposal.plan
                .filter((row) => row.action !== 'unchanged')
                .map((row) => (
                  <div key={row.region_id} className="flex flex-wrap items-baseline gap-2">
                    <span className={`pill ${ACTION_TONE[row.action] ?? 'border-ink-700 text-ink-400'}`}>
                      {row.action.replace('_', ' ')}
                    </span>
                    <span className="mono text-xs text-ink-600">
                      {row.from_index >= 0 ? row.from_index + 1 : 'new'}
                      {' → '}
                      {row.to_index >= 0 ? row.to_index + 1 : 'hidden'}
                    </span>
                    <span className="text-sm text-ink-200">{row.label}</span>
                    <span className="text-xs text-ink-400">{row.reason}</span>
                    {row.new_copy && (
                      <span className="mono text-xs text-tier-free">new copy: “{row.new_copy}”</span>
                    )}
                  </div>
                ))}
              {changed.length === 0 && (
                <p className="text-sm text-ink-400">
                  Nothing to change — the structure already puts the primary action where it belongs.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
