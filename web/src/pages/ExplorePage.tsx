import { useEffect, useState } from "react";
import { api, fmt, monthLabel, SERIES, type Medicine, type ModelInfo, type Point } from "../api";
import { LinesChart } from "../components/LinesChart";
import { MedicinePicker, type Picked } from "../components/MedicinePicker";

type View = "time" | "totals" | "spread" | "season";
const VIEWS: [View, string][] = [["time", "Over time"], ["totals", "Totals"], ["spread", "Monthly spread"], ["season", "Wet vs dry"]];

type Stats = { name: string; color: string; total: number; records: number; months: number[]; wet: number; dry: number; q: number[] };

/** Compare recorded demand for several medicines: the Streamlit app's Explore page. */
export function ExplorePage({ model }: { model: ModelInfo | null }) {
  const wetMonths = model?.wet_months ?? [];
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [picked, setPicked] = useState<Picked>([]);
  const [history, setHistory] = useState<Record<string, Point[]>>({});
  const [view, setView] = useState<View>("time");
  const [error, setError] = useState("");

  useEffect(() => {
    api.medicines().then((m) => {
      setMeds(m);
      // start with the three most dispensed
      setPicked([...m].sort((a, b) => b.packets - a.packets).slice(0, 3).map((x, slot) => ({ name: x.name, slot })));
    }, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    for (const { name } of picked)
      if (!history[name]) api.forecast(name, 1).then((f) => setHistory((h) => ({ ...h, [name]: f.history })), (e) => setError(e.message));
  }, [picked]);

  const ready = picked.filter((p) => history[p.name]);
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
  const range = ready.length ? `${monthLabel(history[ready[0].name][0].month)} to ${monthLabel(history[ready[0].name].at(-1)!.month)}` : "";

  return (
    <div>
      <header className="page-head">
        <div>
          <h1>Explore</h1>
          <p className="sub">Compare recorded demand for up to five medicines{range && `, ${range}`}</p>
        </div>
        <div className="segmented" role="group" aria-label="View">
          {VIEWS.map(([v, label]) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{label}</button>
          ))}
        </div>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <MedicinePicker medicines={meds} picked={picked} onChange={setPicked} />

      <div className="panel chart-panel explore-chart">
        {!stats.length ? (
          <p className="muted">Choose at least one medicine</p>
        ) : view === "time" ? (
          <>
            <div className="panel-title">Packets dispensed each month</div>
            <LinesChart label="Monthly packets for the selected medicines" series={ready.map((p) => ({ name: p.name, color: SERIES[p.slot], points: history[p.name] }))} />
          </>
        ) : view === "totals" ? (
          <>
            <div className="panel-title">Total packets dispensed</div>
            <Bars rows={[...stats].sort((a, b) => b.total - a.total).map((s) => ({ s, values: [s.total] }))} />
          </>
        ) : view === "spread" ? (
          <>
            <div className="panel-title">Packets in a month: middle half of months in the box, the line marks the median</div>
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
                <th className="num">Total packets</th>
                <th className="num">Records</th>
                <th className="num">Median a month</th>
                <th className="num">Wet season avg</th>
                <th className="num">Dry season avg</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => (
                <tr key={s.name}>
                  <td><span className="dot-label"><i style={{ background: s.color }} />{s.name}</span></td>
                  <td className="num">{fmt(s.total)}</td>
                  <td className="num">{fmt(s.records)}</td>
                  <td className="num">{fmt(s.q[2])}</td>
                  <td className="num">{fmt(Math.round(s.wet * 10) / 10)}</td>
                  <td className="num">{fmt(Math.round(s.dry * 10) / 10)}</td>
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
