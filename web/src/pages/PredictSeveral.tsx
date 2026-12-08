import { useEffect, useState } from "react";
import { downloadCsv, fmt, monthLabel, SERIES, type Forecast, type Medicine, type ModelInfo } from "../api";
import { LinesChart } from "../components/LinesChart";
import { MedicinePicker, type Picked } from "../components/MedicinePicker";
import type { Source } from "../source";
import type { Result } from "../yourData";
import { ExplorePage } from "./ExplorePage";

/** Plan stock for several medicines at once: the forecast for one month, split by disease, and the months around it. */
export function PredictSeveral({ model, source, result }: { model: ModelInfo | null; source: Source; result: Result | null }) {
  const horizon = model?.horizon ?? 6;
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [picked, setPicked] = useState<Picked>([]);
  const [forecasts, setForecasts] = useState<Record<string, Forecast>>({});
  const [month, setMonth] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    source.medicines().then((m) => {
      setMeds(m);
      setPicked([...m].sort((a, b) => b.packets - a.packets).slice(0, 3).map((x, slot) => ({ name: x.name, slot })));
    }, (e) => setError(e.message));
  }, [source]);
  useEffect(() => {
    for (const { name } of picked)
      if (!forecasts[name]) source.forecast(name, horizon).then((f) => setForecasts((h) => ({ ...h, [name]: f })), (e) => setError(e.message));
  }, [picked, horizon, source]);

  const ready = picked.filter((p) => forecasts[p.name]);
  // months every selected medicine has a forecast for
  const months = ready.length
    ? ready.map((p) => forecasts[p.name].forecast.map((f) => f.month)).reduce((a, b) => a.filter((m) => b.includes(m)))
    : [];
  const chosen = months.includes(month) ? month : months[0] ?? "";

  const rowsFor = (month: string) => ready.flatMap(({ name, slot }) => {
    const packets = forecasts[name].forecast.find((f) => f.month === month)?.packets ?? 0;
    const split = meds.find((m) => m.name === name)?.disease_packets ?? {};
    const total = Object.values(split).reduce((a, b) => a + b, 0) || 1;
    if (!Object.keys(split).length) return [{ name, slot, disease: "", packets, first: true, share: 1 }]; // a file with no diseases
    return Object.entries(split)
      .sort((a, b) => b[1] - a[1])
      .map(([disease, n], i) => ({ name, slot, disease, packets: (packets * n) / total, first: i === 0, share: n / total }));
  });
  const rows = rowsFor(chosen);
  const diseases = rows.some((r) => r.disease);
  const sum = rows.reduce((a, r) => a + r.packets, 0);

  const download = () =>
    downloadCsv("predictions.csv", [["month", "medicine", "disease", source.unit],
      ...months.flatMap((m) => rowsFor(m).map((r) => [m, r.name, r.disease, Math.round(r.packets * 10) / 10]))]);

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <MedicinePicker medicines={meds} picked={picked} onChange={setPicked} />

      <div className="several">
        <div className="panel">
          <div className="plan-head">
            <div className="panel-title">{result ? "Expected demand" : "Packets to stock"}</div>
            <label className="inline-label">
              Month
              <select value={chosen} onChange={(e) => setMonth(e.target.value)} disabled={!months.length}>
                {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </label>
            <button type="button" className="btn" onClick={download} disabled={!rows.length}>Download CSV</button>
          </div>
          {rows.length ? (
            <table className="table">
              <thead>
                <tr><th>Medicine</th>{diseases && <th>Disease</th>}{result && <th>Typical miss</th>}<th className="num">{source.unit[0].toUpperCase() + source.unit.slice(1)}</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.name + r.disease}>
                    <td>{r.first && <span className="dot-label"><i style={{ background: SERIES[r.slot] }} />{r.name}</span>}</td>
                    {diseases && (
                      <td>
                        {r.disease}
                        {r.share < 1 && <span className="muted"> · {Math.round(r.share * 100)}% of its use</span>}
                      </td>
                    )}
                    {result && <td>{r.first && `±${fmt(result.medicines[r.name].scores[0].error)}`}</td>}
                    <td className="num">{fmt(Math.round(r.packets * 10) / 10)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={1 + Number(diseases) + Number(!!result)}>Total</td><td className="num">{fmt(Math.round(sum * 10) / 10)}</td></tr>
              </tfoot>
            </table>
          ) : (
            <p className="muted">Choose at least one medicine</p>
          )}
          <p className="hint">
            {result
              ? `Each medicine uses the method that missed least when tested on your file.${diseases ? " A medicine used for more than one disease is split by its past share of each." : ""}`
              : <>
                  Forecast by {model?.chosen.toLowerCase() ?? "the chosen method"}, which tested within about ±{model?.mae[model.chosen] ?? "–"} packets per medicine just after the records.
                  A medicine used for more than one disease is split by its past share of each.
                </>}
          </p>
        </div>

        <div className="panel chart-panel">
          <div className="panel-title">The last 12 months and the next {horizon}</div>
          <LinesChart
            label={`Recorded and forecast ${source.unit} for the selected medicines`}
            series={ready.map((p) => ({
              name: p.name,
              color: SERIES[p.slot],
              points: [...forecasts[p.name].history.slice(-12), ...forecasts[p.name].between, ...forecasts[p.name].forecast],
            }))}
          />
          <div className="legend">
            <span><i className="key solid neutral" /> Recorded</span>
            <span><i className="key dashed neutral" /> Forecast</span>
          </div>
        </div>
      </div>

      {ready.length > 0 && <ExplorePage model={model} source={source} shared={picked} />}
    </>
  );
}
