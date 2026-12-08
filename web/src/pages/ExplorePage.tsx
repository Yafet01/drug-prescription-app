import { useEffect, useState } from "react";
import { fmt, monthLabel, MONTHS, SERIES, type Medicine, type ModelInfo, type Point } from "../api";
import { LinesChart } from "../components/LinesChart";
import { MedicinePicker, type Picked } from "../components/MedicinePicker";
import type { Source } from "../source";

type View = "time" | "year" | "totals" | "spread" | "season";
const VIEWS: [View, string][] = [["time", "Over time"], ["year", "Time of year"], ["totals", "Totals"], ["spread", "Monthly spread"], ["season", "Wet vs dry"]];
const SPANS: [number, string][] = [[12, "1 year"], [24, "2 years"], [0, "All"]];

type Stats = { name: string; color: string; total: number; records: number; months: number[]; wet: number; dry: number; q: number[] };

/** Compare recorded demand for several medicines: the Streamlit app's Explore page. With `shared`, the charts sit under another page's picker. */
export function ExplorePage({ model, source, shared }: { model: ModelInfo | null; source: Source; shared?: Picked }) {
  const wetMonths = source.own ? [] : model?.wet_months ?? [];
  const seasons = wetMonths.length > 0;
  const unit = source.unit;
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [own, setPicked] = useState<Picked>([]);
  const picked = shared ?? own;
  const [span, setSpan] = useState(0);
  const [history, setHistory] = useState<Record<string, Point[]>>({});
  const [view, setView] = useState<View>("time");
  const [error, setError] = useState("");

  useEffect(() => {
    source.medicines().then((m) => {
      setMeds(m);
      // start with the three most dispensed
      setPicked([...m].sort((a, b) => b.packets - a.packets).slice(0, 3).map((x, slot) => ({ name: x.name, slot })));
    }, (e) => setError(e.message));
  }, [source]);
  useEffect(() => {
    for (const { name } of picked)
      if (!history[name]) source.forecast(name, 1).then((f) => setHistory((h) => ({ ...h, [name]: f.history })), (e) => setError(e.message));
  }, [picked, source]);

  // under a shared picker, figures can arrive before this component's own medicine list
  const ready = picked.filter((p) => history[p.name] && meds.some((m) => m.name === p.name));
  const stats: Stats[] = ready.map(({ name, slot }) => {
    const pts = history[name];
    const m = meds.find((x) => x.name === name)!;
    const isWet = (p: Point) => wetMonths.includes(Number(p.month.slice(5, 7)));
    const months = pts.map((p) => p.packets);
    return {
      name, color: SERIES[slot], total: m.packets, records: m.records, months,
      wet: mean(pts.filter(isWet).map((p) => p.packets)),
      dry: mean(pts.filter((p) => !isWet(p)).map((p) => p.packets)),
      q: quartiles(months),
    };
  });
  // average of each calendar month, drawn on a stand-in year
  const byMonthOfYear = (pts: Point[]) =>
    MONTHS.map((_, i) => ({ i, values: pts.filter((p) => Number(p.month.slice(5, 7)) === i + 1).map((p) => p.packets) }))
      .filter((m) => m.values.length)
      .map((m) => ({ month: `2000-${String(m.i + 1).padStart(2, "0")}`, packets: Math.round(mean(m.values) * 10) / 10 }));
  const range = ready.length ? `${monthLabel(history[ready[0].name][0].month)} to ${monthLabel(history[ready[0].name].at(-1)!.month)}` : "";

  return (
    <div>
      <header className="page-head">
        <div>
          {shared ? <h2>Explore these medicines</h2> : <h1>Explore</h1>}
          <p className="sub">{shared ? "Recorded demand" : "Compare recorded demand for up to five medicines"}{range && `, ${range}`}</p>
        </div>
        <div className="segmented" role="group" aria-label="View">
          {VIEWS.filter(([v]) => seasons || v !== "season").map(([v, label]) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {!shared && <MedicinePicker medicines={meds} picked={picked} onChange={setPicked} />}

      <div className="panel chart-panel explore-chart">
        {!stats.length ? (
          <p className="muted">Choose at least one medicine</p>
        ) : view === "time" ? (
          <>
            <div className="plan-head">
              <div className="panel-title">{unit[0].toUpperCase() + unit.slice(1)} each month</div>
              <div className="segmented" role="group" aria-label="How far back">
                {SPANS.map(([n, label]) => <button key={n} type="button" aria-pressed={span === n} onClick={() => setSpan(n)}>{label}</button>)}
              </div>
            </div>
            <LinesChart label={`Monthly ${unit} for the selected medicines`} series={ready.map((p) => ({ name: p.name, color: SERIES[p.slot], points: history[p.name].slice(-span) }))} />
          </>
        ) : view === "year" ? (
          <>
            <div className="panel-title">Average {unit} in each month of the year</div>
            <LinesChart yearless label={`Average ${unit} by month of the year`} series={ready.map((p) => ({ name: p.name, color: SERIES[p.slot], points: byMonthOfYear(history[p.name]) }))} />
          </>
        ) : view === "totals" ? (
          <>
            <div className="panel-title">Total {unit}</div>
            <Bars rows={[...stats].sort((a, b) => b.total - a.total).map((s) => ({ s, values: [s.total] }))} />
          </>
        ) : view === "spread" ? (
          <>
            <div className="panel-title">In a typical month: the middle half of months is in the box, the line marks the median</div>
            <Boxes stats={stats} />
          </>
        ) : (
          <>
            <div className="panel-title">Average packets per month, wet season against dry</div>
            <div className="legend inline">
              <span><i className="key wet solid-wet" /> Wet season</span>
              <span><i className="key dry" /> Dry season</span>
            </div>
            <Bars rows={stats.map((s) => ({ s, values: [s.wet, s.dry] }))} paired />
          </>
        )}
      </div>

      {!!stats.length && (
        <div className="panel table-wrap">
          <table className="table">
            <caption className="panel-title">The numbers behind the charts</caption>
            <thead>
              <tr>
                <th>Medicine</th>
                <th className="num">Total {unit}</th>
                {!source.own && <th className="num">Records</th>}
                <th className="num">Median a month</th>
                {seasons && <th className="num">Wet season avg</th>}
                {seasons && <th className="num">Dry season avg</th>}
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.name}>
                  <td><span className="dot-label"><i style={{ background: s.color }} />{s.name}</span></td>
                  <td className="num">{fmt(s.total)}</td>
                  {!source.own && <td className="num">{fmt(s.records)}</td>}
                  <td className="num">{fmt(s.q[2])}</td>
                  {seasons && <td className="num">{fmt(Math.round(s.wet * 10) / 10)}</td>}
                  {seasons && <td className="num">{fmt(Math.round(s.dry * 10) / 10)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars, one row per medicine; paired rows show wet then dry. */
function Bars({ rows, paired = false }: { rows: { s: Stats; values: number[] }[]; paired?: boolean }) {
  const peak = Math.max(1, ...rows.flatMap((r) => r.values));
  return (
    <ul className="ranked bars">
      {rows.map(({ s, values }) => (
        <li key={s.name}>
          <span className="r-name dot-label"><i style={{ background: s.color }} />{s.name}</span>
          <span className="bar-stack">
            {values.map((v, i) => (
              <span key={i} className={`bar ${paired ? (i ? "dry" : "wet") : ""}`} title={fmt(Math.round(v * 10) / 10)}>
                <span style={{ width: `${(v / peak) * 100}%` }} />
              </span>
            ))}
          </span>
          <span className="num">{values.map((v) => fmt(Math.round(v * 10) / 10)).join(" / ")}</span>
        </li>
      ))}
    </ul>
  );
}

/** Box plots of monthly packets: whiskers min to max, box first to third quartile, line at the median. */
function Boxes({ stats }: { stats: Stats[] }) {
  const peak = Math.max(1, ...stats.map((s) => s.q[4]));
  const pct = (v: number) => `${(v / peak) * 100}%`;
  return (
    <ul className="ranked boxes">
      {stats.map((s) => {
        const [min, q1, med, q3, max] = s.q;
        return (
          <li key={s.name}>
            <span className="r-name dot-label"><i style={{ background: s.color }} />{s.name}</span>
            <span className="box-track" title={`min ${fmt(min)}, quartiles ${fmt(q1)} to ${fmt(q3)}, median ${fmt(med)}, max ${fmt(max)}`}>
              <span className="whisker" style={{ left: pct(min), width: `calc(${pct(max)} - ${pct(min)})` }} />
              <span className="box" style={{ left: pct(q1), width: `calc(${pct(q3)} - ${pct(q1)})` }} />
              <span className="median" style={{ left: pct(med), background: s.color }} />
            </span>
            <span className="num">{fmt(med)}</span>
          </li>
        );
      })}
    </ul>
  );
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function quartiles(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => {
    const i = (s.length - 1) * q, lo = Math.floor(i);
    return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
  };
  return s.length ? [0, 0.25, 0.5, 0.75, 1].map((q) => Math.round(at(q) * 10) / 10) : [0, 0, 0, 0, 0];
}
