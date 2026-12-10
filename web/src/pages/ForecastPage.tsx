import { useEffect, useState } from "react";
import { changeWarning, downloadCsv, fmt, monthLabel, MONTHS, thisMonth, type Forecast, type Medicine, type ModelInfo } from "../api";
import { DemandChart } from "../components/DemandChart";
import type { Source } from "../source";
import type { Choice, Result } from "../yourData";

const HISTORY_SHOWN = 24;

export function ForecastPage({ model, source, result }: { model: ModelInfo | null; source: Source; result: Result | null }) {
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [selected, setSelected] = useState("");
  const [months, setMonths] = useState(6);
  const [data, setData] = useState<Forecast | null>(null);
  const [error, setError] = useState("");
  const [find, setFind] = useState("");

  useEffect(() => {
    source.medicines().then((m) => {
      setMeds(m);
      const asked = new URLSearchParams(location.hash.split("?")[1]).get("medicine");
      setSelected((s) => s || m.find((x) => x.name === asked)?.name || m[0]?.name || "");
    }, (e) => setError(e.message));
  }, [source]);

  useEffect(() => {
    if (!selected) return;
    setError("");
    let stale = false; // a reply for a medicine no longer selected must not be shown
    source.forecast(selected, months).then((d) => !stale && setData(d), (e) => {
      if (stale) return;
      setData(null);
      setError(e.message);
    });
    return () => { stale = true; };
  }, [selected, months, source]);

  const most = Math.max(1, ...meds.map((m) => m.packets));
  const med = meds.find((m) => m.name === selected);
  const recent = data?.history.slice(-12) ?? [];
  const avg12 = recent.length ? recent.reduce((s, p) => s + p.packets, 0) / recent.length : 0;
  const next = data?.forecast[0];
  const horizonTotal = data?.forecast.reduce((s, p) => s + p.packets, 0) ?? 0;

  const unit = source.unit;
  const wetMonths = source.own ? [] : model?.wet_months ?? [];
  const seasons = wetMonths.length > 0;
  const choice = result?.medicines[selected];

  const download = () => {
    if (!data) return;
    downloadCsv(`${data.medicine.toLowerCase().replace(/[^\w-]+/g, "-")}-forecast.csv`, [
      ["month", ...(seasons ? ["season"] : []), `forecast_${unit}`],
      ...data.forecast.map((p) => [p.month, ...(seasons ? [p.wet ? "Wet" : "Dry"] : []), p.packets]),
    ]);
  };

  return (
    <div className="split">
      <aside className="panel med-list" aria-label="Medicines">
        <div className="panel-title">Medicines</div>
        {meds.length > 12 && <input className="med-find" type="search" aria-label="Search medicines" placeholder={`Search ${meds.length} medicines`} value={find} onChange={(e) => setFind(e.target.value)} />}
        <ul>
          {meds.filter((m) => m.name.toLowerCase().includes(find.trim().toLowerCase())).map((m) => (
            <li key={m.name}>
              <button className={m.name === selected ? "med active" : "med"} onClick={() => setSelected(m.name)}>
                <span className="med-name">{m.name}</span>
                {m.diseases.length > 0 && <span className="med-meta">{m.diseases.join(", ")}</span>}
                <span className="bar" aria-hidden>
                  <span style={{ width: `${(m.packets / most) * 100}%` }} />
                </span>
                <span className="med-total num">{fmt(m.packets)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="hint">Bars show {source.own ? "totals in your file" : `packets dispensed since ${model?.data_range.split(" to ")[0] ?? "the first record"}`}</p>
      </aside>

      <section className="main">
        <p className="intro">Monthly demand for each medicine at a pharmacy, from past dispensing records, with a forecast of how many packets to stock</p>
        <header className="page-head">
          <div>
            <h1>{selected || "Forecast"}</h1>
            <p className="sub">
              {med?.diseases.length ? `${med.diseases.join(", ")} · ` : ""}monthly {unit}, recorded and forecast
            </p>
          </div>
          <div className="actions">
            <div className="segmented" role="group" aria-label="Forecast horizon">
              {[3, 6].filter((h) => h <= (model?.horizon ?? 6)).map((h) => (
                <button key={h} aria-pressed={h === months} onClick={() => setMonths(h)}>
                  {h} months
                </button>
              ))}
            </div>
            <button className="btn" onClick={download} disabled={!data}>
              Download CSV
            </button>
          </div>
        </header>

        {error && <p className="error">{error}</p>}

        {data && next && (
          <>
            {data.changed && <p className="error" role="alert">{changeWarning(data.changed)}</p>}
            <div className="stats">
              <Stat label={`${next.month === thisMonth() ? "This month" : "Next month"} · ${monthLabel(next.month)}`} value={fmt(next.packets)} note={vsAverage(next.packets, avg12)} safe={safe(next.packets, data.buffer[0])} />
              <Stat label={`Next ${data.forecast.length} months`} value={fmt(Math.round(horizonTotal))} note={`${unit} expected`} safe={safe(horizonTotal, data.buffer[data.forecast.length - 1])} />
              <Stat label="12-month average" value={fmt(avg12)} note={`${unit} per month, recorded`} />
            </div>

            <p className="hint">
              "To be safe" adds spare stock based on how far off past tests were. It will not cover every jump in demand. <a href="#/order">Plan an order</a>
            </p>

            <div className="panel chart-panel">
              <DemandChart
                points={[...data.history.slice(-HISTORY_SHOWN), ...data.between, ...data.forecast]}
                wetMonths={wetMonths}
                unit={unit}
              />
              <div className="legend">
                <span><i className="key solid" /> Recorded</span>
                <span><i className="key dashed" /> Forecast</span>
                {seasons && <span><i className="key wet" /> Wet season</span>}
              </div>
              {!source.own && <p className="hint">The sample records rise and fall in a two-month cycle, so the forecast does too. <a href="#/model">Why</a></p>}
            </div>

            <div className="panel">
              <table className="table">
                <caption className="panel-title">Forecast by month</caption>
                <thead>
                  <tr>
                    <th>Month</th>
                    {seasons && <th>Season</th>}
                    <th className="num">{unit[0].toUpperCase() + unit.slice(1)}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.forecast.map((p) => (
                    <tr key={p.month}>
                      <td>{monthLabel(p.month)}</td>
                      {seasons && <td className="muted">{p.wet ? "Wet" : "Dry"}</td>}
                      <td className="num">{fmt(p.packets)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {choice && <HowTested name={selected} choice={choice} result={result!} />}
          </>
        )}
      </section>
    </div>
  );
}

/** For a visitor's file: how far off to expect the forecast to be, busy months, and the methods compared. */
function HowTested({ name, choice, result }: { name: string; choice: Choice; result: Result }) {
  const miss = choice.typical > 0 ? Math.round((100 * choice.scores[0].error) / choice.typical) : null;
  const busy = choice.factors?.map((f, i) => (f >= 1.1 ? MONTHS[i] : "")).filter(Boolean);
  return (
    <div className="panel">
      <div className="panel-title">How far to trust it</div>
      {miss !== null && (
        <p className={miss > 30 ? "error" : undefined}>
          When tested just after the records, this forecast was off by about {miss}% of a typical month.{miss > 30 ? " Treat it as a rough guide and keep spare stock." : ""}
        </p>
      )}
      <p className="muted">
        {!busy ? "With a year or more of records, busy months can be picked out too." : busy.length ? `Usually at least 10% busier in ${busy.join(", ")}.` : "No month stands out as clearly busier."}
      </p>
      {result.calendar && <p className="muted">Your file's totals rise and fall with the number of days in a month (counting {result.calendar.name}), so the forecast allows for that.</p>}
      <details>
        <summary>Methods compared for {name}</summary>
        <table className="table">
          <thead><tr><th>Method</th><th className="num">Average miss</th></tr></thead>
          <tbody>
            {choice.scores.map((s) => (
              <tr key={s.name}><td>{s.name}{s.name === choice.method ? " (used)" : ""}</td><td className="num">{fmt(s.error)}</td></tr>
            ))}
          </tbody>
        </table>
        {choice.parts.length > 1 && <p className="hint">Demand here jumps around, so no single method can be trusted. The forecast averages these: {choice.parts.join("; ").toLowerCase()}.</p>}
        <p className="hint">Tested on your last {result.cutoffs} months, each time using only the months before.</p>
      </details>
    </div>
  );
}

const safe = (expected: number, margin: number | undefined) =>
  margin === undefined ? "Too new to suggest spare stock" : `Stock ${fmt(Math.ceil(expected + margin - 1e-9))} to be safe`;

function Stat({ label, value, note, safe }: { label: string; value: string; note: string; safe?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value num">{value}</div>
      <div className="stat-note">{note}</div>
      {safe && <div className="stat-safe num-text">{safe}</div>}
    </div>
  );
}

function vsAverage(v: number, base: number) {
  const pct = base ? Math.round(((v - base) / base) * 100) : 0;
  return pct === 0 ? "level with the 12-month average" : `${pct > 0 ? "+" : ""}${pct}% vs 12-month average`;
}
