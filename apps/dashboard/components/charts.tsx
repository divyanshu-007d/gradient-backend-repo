'use client';

import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Bar as RBar,
  BarChart as RBarChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';

/**
 * Charts are client components because Recharts measures the DOM.
 *
 * Every series here is fed pre-computed numbers from the server; nothing is derived
 * in the browser. A chart that recomputes its own numbers is a second
 * implementation of the metric, and the two drift.
 */

const AXIS = { stroke: '#8a8a96', fontSize: 11 };
const GRID = '#26262b';
const SERIES = ['#8a8a96', '#30a46c', '#0091ff', '#f5a524', '#e5484d'];

const tooltipStyle = {
  contentStyle: { background: '#111113', border: '1px solid #26262b', borderRadius: 6, fontSize: 12 },
  labelStyle: { color: '#d4d4dc' },
} as const;

export interface AllocationPoint {
  tick: number;
  [armLabel: string]: number;
}

/**
 * The allocation curve — did the bandit actually move traffic?
 *
 * Plotted from stored snapshots rather than from current arm state, so it renders
 * without live traffic and survives a demo with no network.
 */
export function AllocationChart({ data, arms }: { data: AllocationPoint[]; arms: string[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -18 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="tick" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} label={undefined} />
          <YAxis
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            domain={[0, 1]}
            tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
          />
          <Tooltip {...tooltipStyle} formatter={(v: number) => `${(v * 100).toFixed(1)}%`} />
          <Legend wrapperStyle={{ fontSize: 11, color: '#8a8a96' }} />
          {arms.map((arm, i) => (
            <Line
              key={arm}
              type="monotone"
              dataKey={arm}
              stroke={SERIES[i % SERIES.length]}
              strokeWidth={2}
              dot={{ r: 2 }}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface CalibrationPoint {
  predicted: number;
  observed: number;
  n: number;
}

/**
 * Predicted versus observed, with the diagonal drawn.
 *
 * The diagonal is the honest reference: points above it mean the predictor
 * under-called the outcome, below it means it over-promised. Drawing it is what
 * makes the chart falsifiable rather than decorative.
 */
export function CalibrationChart({ data }: { data: CalibrationPoint[] }) {
  const values = data.flatMap((d) => [d.predicted, d.observed]);
  const min = Math.min(0, ...values);
  const max = Math.max(0.1, ...values);

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 16, bottom: 16, left: -18 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis
            type="number"
            dataKey="predicted"
            name="predicted"
            domain={[min, max]}
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
          />
          <YAxis
            type="number"
            dataKey="observed"
            name="observed"
            domain={[min, max]}
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
          />
          <ZAxis type="number" dataKey="n" range={[40, 220]} />
          <Tooltip
            {...tooltipStyle}
            formatter={(v: number, key: string) => [`${(v * 100).toFixed(1)}%`, key]}
          />
          {/* Perfect calibration. */}
          <ReferenceLine
            segment={[
              { x: min, y: min },
              { x: max, y: max },
            ]}
            stroke="#3a3a42"
            strokeDasharray="4 4"
          />
          <Scatter data={data} fill="#0091ff" isAnimationActive={false} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface BarDatum {
  label: string;
  value: number;
  tone?: 'default' | 'good' | 'warn' | 'bad';
}

/**
 * `format` is a string, not a function.
 *
 * Server components cannot pass functions across the client boundary — React
 * refuses to serialise them — so a formatter callback here fails at render time
 * rather than at compile time. Naming the format keeps the prop serialisable.
 */
export function BarChart({
  data,
  format = 'number',
  horizontal = false,
}: {
  data: BarDatum[];
  format?: 'number' | 'percent';
  horizontal?: boolean;
}) {
  const formatter = (v: number): string =>
    format === 'percent' ? `${(v * 100).toFixed(1)}%` : v.toLocaleString();
  const colour = (tone: BarDatum['tone']): string =>
    tone === 'good' ? '#30a46c' : tone === 'warn' ? '#f5a524' : tone === 'bad' ? '#e5484d' : '#0091ff';

  return (
    <div className="h-56 w-full">
      <ResponsiveContainer>
        <RBarChart
          data={data}
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: 8, right: 12, bottom: 4, left: horizontal ? 40 : -18 }}
        >
          <CartesianGrid stroke={GRID} vertical={horizontal} horizontal={!horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis type="category" dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} width={110} />
            </>
          ) : (
            <>
              <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
            </>
          )}
          <Tooltip {...tooltipStyle} formatter={(v: number) => formatter(v)} />
          <RBar dataKey="value" isAnimationActive={false} radius={2}>
            {data.map((d) => (
              <Cell key={d.label} fill={colour(d.tone)} />
            ))}
          </RBar>
        </RBarChart>
      </ResponsiveContainer>
    </div>
  );
}
