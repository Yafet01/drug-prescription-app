import { useEffect, useState } from "react";
import { api, fmt, type Medicine, type ModelInfo } from "../api";

/** How to use the app, which medicine treats what, and what the forecasts are for. */
export function AboutPage({ model }: { model: ModelInfo | null }) {
  const [meds, setMeds] = useState<Medicine[]>([]);
  useEffect(() => { api.medicines().then(setMeds, () => {}); }, []);

  return (
    <div className="narrow about">
      <header className="page-head">
        <div>
          <h1>About and help</h1>
          <p className="sub">What each page does, and how far to trust the numbers</p>
        </div>
      </header>

      <div className="panel prose">
        <div className="panel-title">How to use it</div>
        <dl className="steps">
          <dt><a href="#/forecast">Forecast</a></dt>
          <dd>Pick a medicine to see its monthly packets and the forecast for 3 or 6 months from this month, built from the past records. Each total also says how much to stock to be safe.</dd>
          <dt><a href="#/order">Order</a></dt>
          <dd>Type what is on the shelf and how long delivery takes, to see how much of each medicine to order and when it would run out. Check each line before ordering: it knows nothing about expiry dates, orders already on the way, or sudden outbreaks.</dd>
          <dt><a href="#/predict">Predict</a></dt>
          <dd>Several medicines: choose up to five, a year and a month (up to two years ahead) to get the packets to stock for each, split by disease, download them, and explore their records below. One medicine: choose a month and the recent demand, and test a scenario.</dd>
          <dt><a href="#/explore">Explore</a></dt>
          <dd>Compare up to five medicines over time, by time of year, by total, by how much a month varies, and wet season against dry.</dd>
          <dt><a href="#/yourdata">Your data</a></dt>
          <dd>Drop in your own CSV or Excel file, from any country. Forecast, Order, Predict and Explore then show your medicines. Only totals (per month, and per disease) are kept, in your browser, until you remove them.</dd>
          <dt><a href="#/model">Model</a></dt>
          <dd>How the forecasting method was chosen, and how wrong it was when tested on months it had not seen.</dd>
          <dt><a href="#/records">Records</a></dt>
          <dd>Signed-in staff add, edit and delete dispensing records. New records feed the next forecast, and a new medicine is forecast once its records span three months. An admin also manages user accounts.</dd>
        </dl>
      </div>

      <div className="panel table-wrap">
        <table className="table">
          <caption className="panel-title">Medicines and what they treat</caption>
          <thead>
            <tr><th>Medicine</th><th>Used for</th><th className="num">Packets recorded</th><th className="num">Records</th></tr>
          </thead>
          <tbody>
            {meds.map((m) => (
              <tr key={m.name}>
                <td>{m.name}</td>
                <td>{Object.entries(m.disease_packets).sort((a, b) => b[1] - a[1]).map(([d]) => d).join(", ")}</td>
                <td className="num">{fmt(m.packets)}</td>
                <td className="num">{fmt(m.records)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel prose">
        <div className="panel-title">Good to know</div>
        <p>
          A forecast is a planning number for stock, not medical advice. Prescribing decisions stay with clinicians.
        </p>
        <p>
          Forecasts are typically off by about {model ? `${model.mae[model.chosen]} packets a month per medicine, against a typical month of ${model.mean_monthly_packets}` : "a few packets a month"}.
          The "to be safe" figures add spare stock for that; keep extra for medicines you cannot run out of. A red note appears when demand has lately been far from what was expected.
        </p>
        <p>
          The records cover {model?.data_range ?? "past dispensing"}. Forecasts get better as more months are recorded, so keep records up to date.
        </p>
      </div>
    </div>
  );
}
