"use client";
/**
 * Small, fast SVG charts for the trip analysis: grouped bars, stacked bars and a donut. They
 * replaced a chart library that blocked a mid-range phone for over half a second each time the
 * Balances tab opened; these render in a few milliseconds and need no extra download.
 * Tap a bar to see its exact numbers.
 */
import { useState } from "react";

export interface Segment {
  key: string;
  name: string;
  color: string;
  value: number;
}
export interface BarGroup {
  label: string;
  title?: string;
  segments: Segment[];
}

/** 0 → 1000; 4,321 → 5,000; 87,000 → 100,000: a round top for the axis, and 4 steps to it. */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= max) return m * pow;
  return 10 * pow;
}

const H = 180; // plot height
const AXIS = 46; // room for the y-axis labels
const TOP = 10;
const BOTTOM = 22; // room for the x labels

/**
 * Bars per group: side by side (`stacked` false: paid vs share) or on top of each other
 * (`stacked` true: a day split by category). Scrolls sideways when there are many groups.
 */
export function BarChart({
  groups,
  format,
  stacked = false,
  legend,
  ariaLabel,
}: {
  groups: BarGroup[];
  format: (v: number) => string;
  stacked?: boolean;
  legend?: { name: string; color: string }[];
  ariaLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const perGroup = stacked ? 34 : 44;
  const width = Math.max(320, AXIS + groups.length * perGroup + 8);
  const plotW = width - AXIS - 8;
  const slot = plotW / Math.max(1, groups.length);
  const totals = groups.map((g) => (stacked ? g.segments.reduce((a, s) => a + s.value, 0) : Math.max(0, ...g.segments.map((s) => s.value))));
  const top = niceMax(Math.max(0, ...totals));
  const y = (v: number) => TOP + H - (v / top) * H;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const sel = active !== null ? groups[active] : null;

  return (
    <div>
      <div className="no-scrollbar -mx-1 overflow-x-auto px-1">
        <svg
          viewBox={`0 0 ${width} ${TOP + H + BOTTOM}`}
          width={width > 360 ? width : "100%"}
          className="block max-w-none select-none"
          role="img"
          aria-label={ariaLabel}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={AXIS} x2={width - 4} y1={y(v)} y2={y(v)} stroke="#ececf0" strokeWidth={1} />
              <text x={AXIS - 6} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="#71717a">
                {format(v)}
              </text>
            </g>
          ))}
          {groups.map((g, i) => {
            const x0 = AXIS + i * slot;
            const on = active === i;
            let acc = 0;
            const barW = stacked ? Math.min(26, slot * 0.6) : Math.min(16, (slot * 0.7) / Math.max(1, g.segments.length));
            const groupW = stacked ? barW : barW * g.segments.length + 2 * (g.segments.length - 1);
            const start = x0 + (slot - groupW) / 2;
            return (
              <g key={g.label + i} onClick={() => setActive(on ? null : i)} style={{ cursor: "pointer" }}>
                <rect x={x0} y={TOP} width={slot} height={H} fill={on ? "#f4f4f5" : "transparent"} rx={6} />
                {g.segments.map((s, j) => {
                  if (s.value <= 0) return null;
                  if (stacked) {
                    const yTop = y(acc + s.value);
                    const hh = y(acc) - yTop;
                    acc += s.value;
                    return <rect key={s.key} x={start} y={yTop} width={barW} height={Math.max(hh, 0.5)} fill={s.color} />;
                  }
                  const hh = TOP + H - y(s.value);
                  return <rect key={s.key} x={start + j * (barW + 2)} y={y(s.value)} width={barW} height={Math.max(hh, 0.5)} fill={s.color} rx={3} />;
                })}
                <text x={x0 + slot / 2} y={TOP + H + 15} textAnchor="middle" fontSize={11} fill={on ? "#18181b" : "#52525b"} fontWeight={on ? 600 : 400}>
                  {g.label.length > 9 ? g.label.slice(0, 8) + "…" : g.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {legend && (
        <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-zinc-600">
          {legend.map((l) => (
            <span key={l.name} className="inline-flex items-center gap-1">
              <span className="size-2.5 rounded-full" style={{ background: l.color }} />
              {l.name}
            </span>
          ))}
        </div>
      )}
      <p className="mt-1 min-h-4 text-center text-xs text-zinc-600 tabular" aria-live="polite">
        {sel ? (
          <>
            <b className="text-zinc-800">{sel.title ?? sel.label}</b>
            {": "}
            {sel.segments
              .filter((s) => s.value > 0 || !stacked)
              .map((s) => `${s.name} ${format(s.value)}`)
              .join(" · ") || "nothing"}
          </>
        ) : (
          <span className="text-zinc-400">Tap a bar for the exact amounts</span>
        )}
      </p>
    </div>
  );
}

/** Donut of shares (categories). */
export function Donut({ slices, size = 128 }: { slices: { name: string; color: string; value: number }[]; size?: number }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const r = 46;
  const c = 2 * Math.PI * r;
  const gap = slices.filter((s) => s.value > 0).length > 1 ? 2 : 0;
  let offset = 0;
  return (
    <svg viewBox="0 0 128 128" width={size} height={size} role="img" aria-label="Spending by category">
      <circle cx={64} cy={64} r={r} fill="none" stroke="#f4f4f5" strokeWidth={22} />
      {total > 0 &&
        slices.map((s) => {
          if (s.value <= 0) return null;
          const len = (s.value / total) * c;
          const el = (
            <circle
              key={s.name}
              cx={64}
              cy={64}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={22}
              strokeDasharray={`${Math.max(0.5, len - gap)} ${c}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 64 64)"
            />
          );
          offset += len;
          return el;
        })}
    </svg>
  );
}
