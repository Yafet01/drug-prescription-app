import type { ModelInfo } from "../api";

const KIND: Record<string, string> = {
  "Last month": "rule",
  "3-month average": "rule",
  "Two months ago": "rule",
  "Two-month cycle": "rule",
  "Two-month cycle, season-adjusted": "rule, uses season",
  "Random forest": "machine learning, uses season",
  "Gradient boosting": "machine learning, uses season",
};

export function ModelPage({ model }: { model: ModelInfo | null }) {
  if (!model) return <p className="muted">Loading…</p>;
  const rows = Object.entries(model.mae);
  const worst = Math.max(...rows.map(([, v]) => v));
  const chosenErr = model.mae[model.chosen];
  const forest = model.mae["Random forest"];
  const avg3 = model.mae["3-month average"];
  const seasonal = model.mae["Two-month cycle, season-adjusted"];
  const pct = (a: number, b: number) => Math.round((1 - a / b) * 100);
  const byH = model.mae_by_horizon[model.chosen];

  return (
    <div className="narrow">
      <header className="page-head">
        <div>
          <h1>How the forecast works</h1>
          <p className="sub">
            {model.forecasts_scored} forecasts scored across {model.n_cutoffs} cutoff months, {model.cutoffs}
          </p>
        </div>
      </header>

      <div className="stats">
        <div className="stat">
          <div className="stat-label">Method in use</div>
          <div className="stat-value small">{model.chosen}</div>
          <div className="stat-note">picked by lowest error on months it had not seen</div>
        </div>
        <div className="stat">
          <div className="stat-label">Average error</div>
          <div className="stat-value num">±{chosenErr}</div>
          <div className="stat-note">packets per medicine-month; a typical month is {model.mean_monthly_packets}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Against a 3-month average</div>
          <div className="stat-value num">{pct(chosenErr, avg3)}%</div>
          <div className="stat-note">less error ({chosenErr} vs {avg3})</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-title">Average error of every method tried, lower is better</div>
        <ul className="ranked" aria-label="Error by method">
          {rows.map(([name, v]) => (
            <li key={name} className={name === model.chosen ? "chosen" : ""}>
              <span className="r-name">
                {name}
                <span className="r-kind">{KIND[name] ?? "rule"}</span>
              </span>
              <span className="bar" aria-hidden>
                <span style={{ width: `${(v / worst) * 100}%` }} />
              </span>
              <span className="num">{v.toFixed(2)}</span>
            </li>
          ))}
        </ul>
      </div>

      {byH && (
        <div className="panel table-wrap">
          <table className="table">
            <caption className="panel-title">Error by how far ahead, {model.chosen.toLowerCase()}</caption>
            <thead>
              <tr>{byH.map((_, i) => <th key={i} className="num">{i + 1} month{i ? "s" : ""}</th>)}</tr>
            </thead>
            <tbody>
              <tr>{byH.map((v, i) => <td key={i} className="num">{v.toFixed(2)}</td>)}</tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="panel prose">
        <div className="panel-title">What the testing found</div>
        <p>
          The records are rolled up into packets dispensed per medicine per calendar month. Each method is tested the way
          the app uses it. At each of {model.n_cutoffs} cutoff months it sees only earlier months, then forecasts the next{" "}
          {model.horizon}, feeding its own forecasts back in. The scores here are for those {model.horizon} months. Forecasts
          start at the current month, so older records are carried forward to today, less accurately the further they have
          to go.
        </p>
        {!model.uses_season && model.chosen.startsWith("Two") && (
          <p>
          In this data, each medicine alternates between a busy month and a quiet one, so demand two months back is the
          best guide. Season was tested two ways. A season-adjusted version of the rule scored {seasonal}, and a random
          forest that sees the month and season scored {forest}. Both did worse than the plain rule, so season is left
          out until the records show an effect.
          </p>
        )}
        <p>
          The forest was the original model. It scored well on one six-month test window, but not across many. The records
          also come in three batches that don&rsquo;t match: 2021 has 150 records a month for half the medicines, 2022 has
          a fixed 2.5 packets per record, and from 2023 the data is consistent. That leaves too few consistent months for
          a model to learn from.
        </p>
        <p>
          Running <code>training/train.py</code> on new records repeats the whole comparison and ships whichever method
          wins, so a real season effect would be picked up automatically.
        </p>
        <p className="muted">The records are sample data. Treat the forecast as a stocking guide, not a clinical decision.</p>
      </div>
    </div>
  );
}
