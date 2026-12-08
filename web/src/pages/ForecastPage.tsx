import { useEffect, useState } from "react";
import { api, fmt, monthLabel, type Forecast, type Medicine, type ModelInfo } from "../api";
import { DemandChart } from "../components/DemandChart";

const HISTORY_SHOWN = 24;

export function ForecastPage({ model }: { model: ModelInfo | null }) {
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [selected, setSelected] = useState("");
  const [months, setMonths] = useState(6);
  const [data, setData] = useState<Forecast | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.medicines().then((m) => {
      setMeds(m);
      setSelected((s) => s || m[0]?.name || "");
    }, (e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!selected) return;
    setError("");
    api.forecast(selected, months).then(setData, (e) => {
      setData(null);
      setError(e.message);
    });
  }, [selected, months]);

  const most = Math.max(1, ...meds.map((m) => m.packets));
  const med = meds.find((m) => m.name === selected);
  const recent = data?.history.slice(-12) ?? [];
  const avg12 = recent.length ? recent.reduce((s, p) => s + p.packets, 0) / recent.length : 0;
  const next = data?.forecast[0];
  const horizonTotal = data?.forecast.reduce((s, p) => s + p.packets, 0) ?? 0;

  const download = () => {
    if (!data) return;
    const rows = [["month", "season", "forecast_packets"], ...data.forecast.map((p) => [p.month, p.wet ? "Wet" : "Dry", String(p.packets)])];
    const url = URL.createObjectURL(new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${data.medicine.toLowerCase()}-forecast.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); // revoking at once can cancel the download in some browsers
  };

  return (
    <div className="split">
      <aside className="panel med-list" aria-label="Medicines">
        <div className="panel-title">Medicines</div>
        <ul>
          {meds.map((m) => (
            <li key={m.name}>
              <button className={m.name === selected ? "med active" : "med"} onClick={() => setSelected(m.name)}>
                <span className="med-name">{m.name}</span>
                <span className="med-meta">{m.diseases.join(", ")}</span>
                <span className="bar" aria-hidden>
                  <span style={{ width: `${(m.packets / most) * 100}%` }} />
                </span>
                <span className="med-total num">{fmt(m.packets)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="hint">Bars show packets dispensed since {model?.data_range.split(" to ")[0] ?? "the first record"}</p>
      </aside>

      <section className="main">
        <header className="page-head">
          <div>
            <h1>{selected || "Forecast"}</h1>
            <p className="sub">
              {med ? `${med.diseases.join(", ")} · ` : ""}monthly packets, recorded and forecast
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
            <div className="stats">
              <Stat label={`Next month · ${monthLabel(next.month)}`} value={fmt(next.packets)} note={vsAverage(next.packets, avg12)} />
              <Stat label={`Next ${months} months`} value={fmt(Math.round(horizonTotal))} note="packets to stock" />
              <Stat label="12-month average" value={fmt(avg12)} note="packets per month, recorded" />
            </div>

            <div className="panel chart-panel">
              <DemandChart
                points={[...data.history.slice(-HISTORY_SHOWN), ...data.forecast]}
                wetMonths={model?.wet_months ?? []}
              />
              <div className="legend">
                <span><i className="key solid" /> Recorded</span>
                <span><i className="key dashed" /> Forecast</span>
                <span><i className="key wet" /> Wet season</span>
              </div>
            </div>

            <div className="panel">
              <table className="table">
                <caption className="panel-title">Forecast by month</caption>
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Season</th>
                    <th className="num">Packets</th>
                  </tr>
                </thead>
                <tbody>
                  {data.forecast.map((p) => (
                    <tr key={p.month}>
                      <td>{monthLabel(p.month)}</td>
                      <td className="muted">{p.wet ? "Wet" : "Dry"}</td>
                      <td className="num">{fmt(p.packets)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value num">{value}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
}

function vsAverage(v: number, base: number) {
  const pct = base ? Math.round(((v - base) / base) * 100) : 0;
  return pct === 0 ? "level with the 12-month average" : `${pct > 0 ? "+" : ""}${pct}% vs 12-month average`;
}
