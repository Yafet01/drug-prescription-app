import { useEffect, useRef, useState } from "react";
import { axisLabel, fmt, monthLabel, shortMonth, type Point } from "../api";

type Props = { points: Point[]; wetMonths: number[]; unit?: string };

const H = 300;
const PAD = { top: 16, right: 16, bottom: 32, left: 40 };

/** Recorded packets as a solid line, the forecast dashed, wet-season months shaded. */
export function DemandChart({ points, wetMonths, unit = "packets" }: Props) {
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

  if (points.length < 2) return null;
  if (!width) return <div className="chart" ref={box} style={{ height: H }} />;
  const innerW = width - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = innerW / (points.length - 1);
  const x = (i: number) => PAD.left + i * step;
  const top = niceMax(Math.max(...points.map((p) => p.packets)));
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);

  const firstForecast = points.findIndex((p) => p.forecast);
  const history = firstForecast < 0 ? points : points.slice(0, firstForecast);
  const path = (ps: Point[], offset: number) =>
    ps.map((p, i) => `${i ? "L" : "M"}${x(i + offset).toFixed(1)},${y(p.packets).toFixed(1)}`).join("");
  // the dashed line starts at the last recorded month so the two read as one series
  const forecastPath =
    firstForecast > 0 ? path(points.slice(firstForecast - 1), firstForecast - 1) : "";

  const wet = (p: Point) => wetMonths.includes(Number(p.month.slice(5, 7)));
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.floor(innerW / 52))); // ~52px per label

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round((e.clientX - r.left) / step);
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };
  const h = hover === null ? null : points[hover];

  return (
    <div className="chart" ref={box}>
      <svg width={width} height={H} role="img" aria-label={`Monthly ${unit}, recorded and forecast`}>
        {points.map((p, i) =>
          wet(p) ? (
            <rect key={p.month} className="wet" x={x(i) - step / 2} y={PAD.top} width={step} height={innerH} />
          ) : null,
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">
              {axisLabel(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 ? (
            <text key={p.month} className="axis" x={x(i)} y={H - 10} textAnchor="middle">
              {i < labelEvery || Number(p.month.slice(5, 7)) <= labelEvery ? `${shortMonth(p.month)} ${p.month.slice(2, 4)}` : shortMonth(p.month)}
            </text>
          ) : null,
        )}
        {firstForecast > 0 && (
          <line className="today" x1={x(firstForecast - 1)} x2={x(firstForecast - 1)} y1={PAD.top} y2={PAD.top + innerH} />
        )}
        <path className="line" d={path(history, 0)} />
        {forecastPath && <path className="line forecast" d={forecastPath} />}
        {points.map((p, i) =>
          p.forecast && !p.between ? <circle key={p.month} className="dot" cx={x(i)} cy={y(p.packets)} r={4} /> : null,
        )}
        {h && hover !== null && (
          <g pointerEvents="none">
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} />
            <circle className="dot hover" cx={x(hover)} cy={y(h.packets)} r={5} />
          </g>
        )}
        <rect
          x={PAD.left - step / 2}
          y={PAD.top}
          width={innerW + step}
          height={innerH}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {h && hover !== null && (
        <div className="tooltip" style={{ left: Math.min(x(hover) + 12, width - 168), top: Math.max(8, y(h.packets) - 56) }}>
          <div className="tt-month">{monthLabel(h.month)}</div>
          <div className="tt-value">
            {fmt(h.packets)} <span>{unit}</span>
          </div>
          <div className="tt-meta">
            {h.between ? "Estimate" : h.forecast ? "Forecast" : "Recorded"}{wetMonths.length > 0 && ` · ${wet(h) ? "wet" : "dry"} season`}
          </div>
        </div>
      )}
    </div>
  );
}

export function niceMax(v: number) {
  if (v <= 0) return 10;
  const mag = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= v * 1.05) ?? 10 * mag;
}
