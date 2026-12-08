import { useEffect, useRef, useState } from "react";
import { axisLabel, fmt, monthLabel, shortMonth } from "../api";
import { niceMax } from "./DemandChart";

export type Series = { name: string; color: string; points: { month: string; packets: number; forecast?: boolean }[] };

const H = 320;
const PAD = { top: 16, right: 112, bottom: 32, left: 40 };

/** Several medicines on one time axis. Forecast months are dashed; each line is labelled at its end. */
export function LinesChart({ series, label, yearless = false }: { series: Series[]; label: string; yearless?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const months = [...new Set(series.flatMap((s) => s.points.map((p) => p.month)))].sort();
  if (months.length < 2 || !series.length) return <div className="chart" ref={box} />;
  if (!width) return <div className="chart" ref={box} style={{ height: H }} />;

  const innerW = width - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = innerW / (months.length - 1);
  const col = new Map(months.map((m, i) => [m, i]));
  const x = (m: string) => PAD.left + col.get(m)! * step;
  const top = niceMax(Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.packets))));
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const labelEvery = Math.max(1, Math.ceil(months.length / Math.floor(innerW / 52)));

  const path = (ps: Series["points"]) => ps.map((p, i) => `${i ? "L" : "M"}${x(p.month).toFixed(1)},${y(p.packets).toFixed(1)}`).join("");
  const split = (s: Series) => {
    const f = s.points.findIndex((p) => p.forecast);
    return f < 0 ? [s.points, []] : [s.points.slice(0, f), s.points.slice(Math.max(0, f - 1))];
  };

  // end labels: pushed apart so they never overlap
  const ends = series
    .map((s) => ({ s, last: s.points[s.points.length - 1] }))
    .filter((e) => e.last)
    .map((e) => ({ ...e, y: y(e.last.packets) }))
    .sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 16) e.y = ends[i - 1].y + 16; });

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(Math.min(months.length - 1, Math.max(0, Math.round((e.clientX - r.left) / step))));
  };
  const hm = hover === null ? null : months[hover];
  const rows = hm
    ? series
        .map((s) => ({ s, p: s.points.find((p) => p.month === hm) }))
        .filter((r) => r.p)
        .sort((a, b) => b.p!.packets - a.p!.packets)
    : [];

  return (
    <div className="chart" ref={box}>
      <svg width={width} height={H} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={PAD.left + innerW} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{axisLabel(t)}</text>
          </g>
        ))}
        {months.map((m, i) =>
          i % labelEvery === 0 ? (
            <text key={m} className="axis" x={x(m)} y={H - 10} textAnchor="middle">
              {!yearless && (i < labelEvery || Number(m.slice(5, 7)) <= labelEvery) ? `${shortMonth(m)} ${m.slice(2, 4)}` : shortMonth(m)}
            </text>
          ) : null,
        )}
        {series.map((s) => {
          const [past, future] = split(s);
          return (
            <g key={s.name} stroke={s.color}>
              {past.length > 1 && <path className="series" d={path(past)} />}
              {future.length > 1 && <path className="series forecast" d={path(future)} />}
            </g>
          );
        })}
        {ends.map(({ s, last, y: ly }) => (
          <g key={s.name}>
            <circle cx={x(last.month)} cy={y(last.packets)} r={4} fill={s.color} className="series-end" />
            <text className="end-label" x={x(last.month) + 10} y={ly + 4}>{s.name.length > 15 ? `${s.name.slice(0, 14)}…` : s.name}</text>
          </g>
        ))}
        {hm && (
          <g pointerEvents="none">
            <line className="crosshair" x1={x(hm)} x2={x(hm)} y1={PAD.top} y2={PAD.top + innerH} />
            {rows.map(({ s, p }) => <circle key={s.name} cx={x(hm)} cy={y(p!.packets)} r={4} fill={s.color} className="series-end" />)}
          </g>
        )}
        <rect x={PAD.left - step / 2} y={PAD.top} width={innerW + step} height={innerH} fill="transparent"
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hm && hover !== null && (
        <div className="tooltip wide" style={{ left: Math.min(x(hm) + 12, width - 220), top: PAD.top }}>
          <div className="tt-month">{yearless ? shortMonth(hm) : monthLabel(hm)}{rows[0]?.p?.forecast ? " · forecast" : ""}</div>
          {rows.map(({ s, p }) => (
            <div key={s.name} className="tt-row">
              <i style={{ background: s.color }} />
              <span>{s.name}</span>
              <b>{fmt(p!.packets)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
