import type { ReactNode } from 'react';

/**
 * Small presentational primitives, hand-rolled in the shadcn/ui spirit — composable
 * class-driven components rather than a runtime component library.
 *
 * Two of these carry meaning rather than styling, and that is deliberate:
 * `TierBadge` and `SourceBadge` render safety and provenance facts. If a ledger cell
 * is partly simulated the UI has to say so, so the badge reads its value straight
 * from the schema field rather than from a caller's choice of colour.
 */

export function Card({
  title,
  subtitle,
  right,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="mb-3 flex items-baseline justify-between gap-3">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink-200">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad';
}) {
  const toneClass =
    tone === 'good'
      ? 'text-tier-free'
      : tone === 'warn'
        ? 'text-tier-protected'
        : tone === 'bad'
          ? 'text-tier-frozen'
          : 'text-ink-200';
  return (
    <div>
      <div className="label">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${toneClass}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-ink-400">{hint}</div>}
    </div>
  );
}

export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info';
}) {
  const map = {
    neutral: 'border-ink-600 text-ink-400',
    good: 'border-tier-free/50 text-tier-free',
    warn: 'border-tier-protected/50 text-tier-protected',
    bad: 'border-tier-frozen/50 text-tier-frozen',
    info: 'border-sky-500/50 text-sky-400',
  } as const;
  return <span className={`pill ${map[tone]}`}>{children}</span>;
}

/** FROZEN / PROTECTED / FREE. The colour is the point. */
export function TierBadge({ tier }: { tier: string }) {
  const tone = tier === 'FROZEN' ? 'bad' : tier === 'PROTECTED' ? 'warn' : 'good';
  return <Pill tone={tone}>{tier}</Pill>;
}

/** Gate state. `PROPOSED` must never look like a pass. */
export function StateBadge({ state }: { state: string }) {
  const tone =
    state === 'LIVE' || state === 'PROMOTED'
      ? 'good'
      : state === 'REVERTED' || state === 'REJECTED'
        ? 'bad'
        : state === 'APPROVED'
          ? 'info'
          : 'neutral';
  return <Pill tone={tone}>{state}</Pill>;
}

/**
 * Evidence provenance: `observed` / `simulated` / `mixed`.
 *
 * Rendered wherever a number derived from the ledger or the calibration record
 * appears. A seeded corpus that reads as real is the one dishonest thing this UI
 * could plausibly do, so the label travels with the number.
 */
export function SourceBadge({ source }: { source: string }) {
  const tone = source === 'observed' ? 'good' : source === 'mixed' ? 'warn' : 'neutral';
  const label = source === 'mixed' ? 'mixed (seeded + real)' : source;
  return <Pill tone={tone}>{label}</Pill>;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-ink-700">
            {head.map((h) => (
              <th key={h} className="px-2 py-2 text-left text-xs font-medium uppercase tracking-wide text-ink-400">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <tr className="border-b border-ink-800 last:border-0">{children}</tr>;
}

export function Cell({
  children,
  mono = false,
  className = '',
}: {
  children: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return <td className={`px-2 py-2 align-top ${mono ? 'mono' : ''} ${className}`}>{children}</td>;
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded border border-dashed border-ink-700 px-4 py-6 text-center text-sm text-ink-400">
      {children}
    </div>
  );
}

/** A caveat the UI is obliged to show, not a decorative note. */
export function Caveat({ children }: { children: ReactNode }) {
  return (
    <p className="mt-3 rounded border border-tier-protected/30 bg-tier-protected/5 px-3 py-2 text-xs leading-relaxed text-tier-protected">
      {children}
    </p>
  );
}

export const pct = (n: number, digits = 1): string => `${(n * 100).toFixed(digits)}%`;
export const num = (n: number): string => n.toLocaleString();
