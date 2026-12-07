import { useEffect, useState } from "react";
import { api, fmt, monthLabel, SERIES, type Forecast, type Medicine, type ModelInfo } from "../api";
import { LinesChart } from "../components/LinesChart";
import { MedicinePicker, type Picked } from "../components/MedicinePicker";

/** Plan stock for several medicines at once: the forecast for one month, split by disease, and the months around it. */
export function PredictSeveral({ model }: { model: ModelInfo | null }) {
  const horizon = model?.horizon ?? 6;
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [picked, setPicked] = useState<Picked>([]);
  const [forecasts, setForecasts] = useState<Record<string, Forecast>>({});
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.medicines().then((m) => {
      setMeds(m);
      setPicked([...m].sort((a, b) => b.packets - a.packets).slice(0, 3).map((x, slot) => ({ name: x.name, slot })));
    }, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    for (const { name } of picked)
      if (!forecasts[name]) api.forecast(name, horizon).then((f) => setForecasts((h) => ({ ...h, [name]: f })), (e) => setError(e.message));
  }, [picked, horizon]);

  const ready = picked.filter((p) => forecasts[p.name]);
  // months every selected medicine has a forecast for
  const months = ready.length
    ? ready.map((p) => forecasts[p.name].forecast.map((f) => f.month)).reduce((a, b) => a.filter((m) => b.includes(m)))
    : [];
  const chosen = months.includes(month) ? month : months[0] ?? "";

  const rows = ready.flatMap(({ name, slot }) => {
    const packets = forecasts[name].forecast.find((f) => f.month === chosen)?.packets ?? 0;
    const split = meds.find((m) => m.name === name)?.disease_packets ?? {};
    const total = Object.values(split).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(split)
      .sort((a, b) => b[1] - a[1])
      .map(([disease, n], i) => ({ name, slot, disease, packets: (packets * n) / total, first: i === 0, share: n / total }));
  });
  const sum = rows.reduce((a, r) => a + r.packets, 0);

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <MedicinePicker medicines={meds} picked={picked} onChange={setPicked} />

      <div className="several">
        <div className="panel">
          <div className="plan-head">
            <div className="panel-title">Packets to stock</div>
            <label className="inline-label">
              Month
              <select value={chosen} onChange={(e) => setMonth(e.target.value)} disabled={!months.length}>
                {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </label>
          </div>
          {rows.length ? (
            <table className="table">
              <thead>
                <tr><th>Medicine</th><th>Disease</th><th className="num">Packets</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name + r.disease}>
                    <td>{r.first && <span className="dot-label"><i style={{ background: SERIES[r.slot] }} />{r.name}</span>}</td>
                    <td>{r.disease}{r.share < 1 && <span className="muted"> · {Math.round(r.share * 100)}% of its use</span>}</td>
                    <td className="num">{fmt(Math.round(r.packets * 10) / 10)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={2}>Total</td><td className="num">{fmt(Math.round(sum * 10) / 10)}</td></tr>
              </tfoot>
            </table>
          ) : (
            <p className="muted">Choose at least one medicine</p>
          )}
          <p className="hint">
            Forecast by {model?.chosen.toLowerCase() ?? "the chosen method"}, typically within ±{model?.mae[model.chosen] ?? "–"} packets per medicine.
            A medicine used for more than one disease is split by its past share of each.
          </p>
        </div>

        <div className="panel chart-panel">
          <div className="panel-title">The last 12 months and the next {horizon}</div>
          <LinesChart
            label="Recorded and forecast packets for the selected medicines"
            series={ready.map((p) => ({
              name: p.name,
              color: SERIES[p.slot],
              points: [...forecasts[p.name].history.slice(-12), ...forecasts[p.name].forecast],
            }))}
          />
          <div className="legend">
            <span><i className="key solid neutral" /> Recorded</span>
            <span><i className="key dashed neutral" /> Forecast</span>
          </div>
        </div>
      </div>
    </>
  );
}
