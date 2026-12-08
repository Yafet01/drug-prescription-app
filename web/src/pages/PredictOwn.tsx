import { useEffect, useState } from "react";
import { changeWarning, fmt, monthLabel, type Forecast, type Medicine } from "../api";
import type { Source } from "../source";
import { whatIf, type Result } from "../yourData";

/** What-if on a visitor's file: change the months the medicine's method reads and see the figure move. */
export function PredictOwn({ source, result }: { source: Source; result: Result }) {
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [medicine, setMedicine] = useState("");
  const [ahead, setAhead] = useState(0);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [data, setData] = useState<Forecast | null>(null);

  useEffect(() => {
    source.medicines().then((m) => {
      setMeds(m);
      setMedicine(m[0]?.name ?? "");
    });
  }, [source]);
  useEffect(() => {
    if (medicine) source.forecast(medicine, 6).then(setData);
  }, [medicine, source]);

  if (!data || data.medicine !== medicine) return null;
  const choice = result.medicines[medicine];
  const typed = Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== "").map(([lag, v]) => [lag, Math.max(0, Number(v) || 0)]));
  const { value, inputs } = whatIf(choice.parts, data.history.map((p) => p.month), data.history.map((p) => p.packets), result.gap + ahead, typed, result.calendar);
  const usual = choice.forecast[ahead];
  const peak = Math.max(1, ...choice.forecast);

  return (
    <div className="predict">
      <form className="panel form-grid" onSubmit={(e) => e.preventDefault()}>
        <label>
          Medicine
          <select value={medicine} onChange={(e) => { setMedicine(e.target.value); setEdits({}); }}>
            {meds.map((m) => <option key={m.name}>{m.name}</option>)}
          </select>
        </label>
        <label>
          Month
          <select value={ahead} onChange={(e) => { setAhead(Number(e.target.value)); setEdits({}); }}>
            {result.months.map((m, i) => <option key={m} value={i}>{monthLabel(m)}</option>)}
          </select>
        </label>
        <div className="panel-title full sub-title">
          Recent demand
          <span className="muted"> · the recent months this forecast leans on; change them to test a scenario</span>
        </div>
        {inputs.map((i) => (
          <label key={i.lag}>
            {monthLabel(i.month)}{i.forecast ? " (forecast)" : ""}
            <input type="number" min={0} step="any" value={edits[i.lag] ?? i.quantity} onChange={(e) => setEdits({ ...edits, [i.lag]: e.target.value })} />
          </label>
        ))}
        <div className="form-actions full">
          <button type="button" className="btn" disabled={!Object.keys(edits).length} onClick={() => setEdits({})}>Reset to records</button>
        </div>
      </form>

      <div className="result" aria-live="polite">
        {data.changed && <p className="error">{changeWarning(data.changed)}</p>}
        <div className="panel result-main">
          <div className="stat-label">{medicine} · {monthLabel(result.months[ahead])}</div>
          <div className="result-value">{fmt(value)}<span>{source.unit}</span></div>
          <div className="stat-note">
            predicted by {choice.method.toLowerCase()}
            {value !== usual && ` · ${fmt(usual)} without your changes`}
          </div>
        </div>
        <div className="stats">
          <div className="stat">
            <div className="stat-label">Expected accuracy</div>
            <div className="stat-value small num">±{fmt(choice.scores[0].error)}</div>
            <div className="stat-note">average miss when tested just after your records, {source.unit}</div>
          </div>
        </div>
        <div className="panel">
          <div className="panel-title">The next 6 months, from your records</div>
          <ul className="ranked months" aria-label={`${source.unit} by month`}>
            {choice.forecast.map((v, i) => (
              <li key={i} className={i === ahead ? "chosen" : ""}>
                <span className="r-name">{monthLabel(result.months[i])}</span>
                <span className="bar" aria-hidden><span style={{ width: `${(v / peak) * 100}%` }} /></span>
                <span className="num">{fmt(v)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
