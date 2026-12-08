import { useEffect, useState } from "react";
import { api, fmt, MONTHS, type Medicine, type ModelInfo, type Point } from "../api";
import type { Source } from "../source";
import type { Result as Analysis } from "../yourData";
import { PredictOwn } from "./PredictOwn";
import { PredictSeveral } from "./PredictSeveral";

const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Result = { packets: number; otherSeason: number; byMonth: number[] };

/** What-if: packets for one medicine given a month, a season and the recent demand the method reads. */
export function PredictPage({ model, source, result: analysis }: { model: ModelInfo | null; source: Source; result: Analysis | null }) {
  const wetMonths = model?.wet_months ?? [];
  const inputs = model?.inputs ?? [];
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [medicine, setMedicine] = useState("");
  const [month, setMonth] = useState(5);
  const [wet, setWet] = useState(true);
  const [recent, setRecent] = useState<Record<number, number>>({});
  const [history, setHistory] = useState<Point[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [several, setSeveral] = useState(() => !location.hash.endsWith("?one"));

  useEffect(() => {
    if (source.own) return; // a visitor's file is predicted by PredictOwn, in the browser
    api.medicines().then((m) => {
      setMeds(m);
      setMedicine((s) => s || m[0]?.name || "");
    }, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!medicine) return;
    let stale = false; // never fill the boxes from a medicine no longer selected
    api.forecast(medicine, 1).then((f) => !stale && setHistory(f.history), () => !stale && setHistory([]));
    return () => { stale = true; };
  }, [medicine]);
  // prefill from the latest recorded year of the chosen month
  useEffect(() => {
    setRecent(history.length && inputs.length ? recorded(history, month, inputs) : {}); // never keep another medicine's figures
    setResult(null);
  }, [history, month, inputs.join()]);

  const change = (f: () => void) => {
    f();
    setResult(null);
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const q = { medicine, month, wet, recent };
      const [main, other, ...months] = await Promise.all([
        api.predict(q),
        api.predict({ ...q, wet: !wet }),
        ...MONTHS.map((_, i) => api.predict({ ...q, month: i + 1, wet: wetMonths.includes(i + 1) })),
      ]);
      setResult({ packets: main.packets, otherSeason: other.packets, byMonth: months.map((m) => m.packets) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ago = (n: number) => FULL[(month - 1 - n + 120) % 12];
  const label = (n: number) =>
    n === 1 ? `Last month (${ago(1)})` : n === 12 ? `Same month last year (${FULL[month - 1]})` : `${n} months back (${ago(n)})`;
  const peak = result ? Math.max(1, ...result.byMonth) : 1;
  const seasonDiff = result ? result.packets - result.otherSeason : 0;
  const usesSeason = model?.uses_season ?? false;
  const flat = result ? Math.max(...result.byMonth) - Math.min(...result.byMonth) < 0.05 : false;

  return (
    <div>
      <header className="page-head">
        <div>
          <h1>Predict a month</h1>
          <p className="sub">
            {several
              ? `Choose medicines and a month to see how many ${source.unit} to expect for each`
              : `Choose a medicine, a month and the recent demand, then see how many ${source.unit} to expect`}
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Predict for">
          <button type="button" aria-pressed={several} onClick={() => setSeveral(true)}>Several medicines</button>
          <button type="button" aria-pressed={!several} onClick={() => setSeveral(false)}>One medicine, what if</button>
        </div>
      </header>
      {several ? <PredictSeveral model={model} source={source} result={analysis} /> : analysis ? <PredictOwn source={source} result={analysis} /> : <>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="predict">
      <form className="panel form-grid" onSubmit={run}>
        <label>
          Medicine
          <select value={medicine} onChange={(e) => change(() => setMedicine(e.target.value))}>
            {meds.map((m) => <option key={m.name}>{m.name}</option>)}
          </select>
        </label>
        <label>
          Month
          <select
            value={month}
            onChange={(e) => change(() => {
              const m = Number(e.target.value);
              setMonth(m);
              setWet(wetMonths.includes(m));
            })}
          >
            {FULL.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </label>
        <div className="field">
          <span className="field-label">Season</span>
          <div className="segmented" role="group" aria-label="Season">
            <button type="button" aria-pressed={wet} onClick={() => change(() => setWet(true))}>Wet</button>
            <button type="button" aria-pressed={!wet} onClick={() => change(() => setWet(false))}>Dry</button>
          </div>
        </div>
        <div className="panel-title full sub-title">
          Recent demand, in packets
          <span className="muted"> · the months the forecast reads, filled in from the latest records; change them to test a scenario</span>
        </div>
        {inputs.map((n) => (
          <label key={n}>
            {label(n)}
            <input
              type="number" min={0} max={100000} step="any" required
              value={recent[n] ?? 0}
              onChange={(e) => change(() => setRecent({ ...recent, [n]: Number(e.target.value) }))}
            />
          </label>
        ))}
        <div className="form-actions full">
          <button type="button" className="btn" disabled={!history.length} onClick={() => change(() => setRecent(recorded(history, month, inputs)))}>
            Reset to records
          </button>
          <button className="btn primary" disabled={busy || !medicine}>{busy ? "Predicting…" : "Predict"}</button>
        </div>
      </form>

      <div className="result" aria-live="polite">
        {result ? (
          <>
            <div className="panel result-main">
              <div className="stat-label">{medicine} · {FULL[month - 1]}, {wet ? "wet" : "dry"} season</div>
              <div className="result-value">{fmt(result.packets)}<span>packets</span></div>
              <div className="stat-note">predicted by {model?.chosen.toLowerCase()}</div>
            </div>
            <div className="stats">
              <div className="stat">
                <div className="stat-label">Effect of the season</div>
                <div className="stat-value small num">{signed(seasonDiff)}</div>
                <div className="stat-note">
                  {usesSeason
                    ? `${fmt(result.otherSeason)} packets in the ${wet ? "dry" : "wet"} season`
                    : "season made forecasts less accurate in testing, so it is not used"}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Expected accuracy</div>
                <div className="stat-value small num">±{model?.mae[model.chosen]}</div>
                <div className="stat-note">average error in testing just after the records, packets</div>
              </div>
            </div>
            <div className="panel">
              <div className="panel-title">The same recent demand in each month of the year</div>
              {flat ? (
                <p className="muted">
                  Every month gives {fmt(result.byMonth[0])} packets, because {model?.chosen.toLowerCase()} reads only the recent demand, not the month or season.
                </p>
              ) : (
                <ul className="ranked months" aria-label="Packets by month">
                  {result.byMonth.map((v, i) => (
                    <li key={i} className={i + 1 === month ? "chosen" : ""}>
                      <span className="r-name">
                        {FULL[i]}
                        <span className="r-kind">{wetMonths.includes(i + 1) ? "wet season" : "dry season"}</span>
                      </span>
                      <span className="bar" aria-hidden><span style={{ width: `${(v / peak) * 100}%` }} /></span>
                      <span className="num">{fmt(v)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <div className="panel result-main result-empty">
            <div className="stat-label">{medicine || "Medicine"} · {FULL[month - 1]}</div>
            <div className="result-value">–<span>packets</span></div>
            <div className="stat-note">Check the recent demand, then press Predict</div>
          </div>
        )}
      </div>
      </div>
      </>}
    </div>
  );
}

/** Recorded packets n months before the latest recorded `month`, for each n the method reads. */
function recorded(history: Point[], month: number, inputs: number[]) {
  const byMonth = new Map(history.map((p) => [p.month, p.packets]));
  const latest = [...history].reverse().find((p) => Number(p.month.slice(5, 7)) === month);
  const anchor = latest?.month ?? history[history.length - 1].month;
  const shift = latest ? 0 : -1; // no such month recorded: treat the last recorded month as "last month"
  const out: Record<number, number> = {};
  for (const n of inputs) {
    const d = new Date(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)) - 1 - n - shift, 1);
    out[n] = byMonth.get(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`) ?? 0;
  }
  return out;
}

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(Math.round(n * 10) / 10))}`;
