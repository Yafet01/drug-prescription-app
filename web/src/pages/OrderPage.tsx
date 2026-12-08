import { useEffect, useState } from "react";
import { downloadCsv, fmt, monthLabel, type Forecast } from "../api";
import { MAX_DELIVERY_WEEKS, plan, when } from "../order";
import { orderKey, type Source } from "../source";

type Typed = { weeks: string; cover: number; stock: Record<string, string> };

function load(own: boolean): Typed {
  const fresh: Typed = { weeks: "2", cover: 1, stock: {} };
  try {
    return { ...fresh, ...JSON.parse(localStorage.getItem(orderKey(own)) ?? "{}") };
  } catch {
    return fresh;
  }
}

/** What to order: the forecast and its safety margin, less what is already on the shelf. */
export function OrderPage({ source }: { source: Source }) {
  const [typed, setTyped] = useState(() => load(source.own));
  const [rows, setRows] = useState<Forecast[] | null>(null);
  const [failed, setFailed] = useState(0);
  const [error, setError] = useState("");
  const [find, setFind] = useState("");

  useEffect(() => {
    source.medicines()
      .then((meds) => Promise.allSettled(meds.map((m) => source.forecast(m.name, 6))))
      .then((all) => {
        const ok = all.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        setRows(ok);
        setFailed(all.length - ok.length);
      }, (e) => setError(e.message));
  }, [source]);

  const change = (next: Typed) => {
    setTyped(next);
    try {
      localStorage.setItem(orderKey(source.own), JSON.stringify(next));
    } catch {
      // storage full or blocked: the entries still work until the page is closed
    }
  };

  const weeks = Math.min(MAX_DELIVERY_WEEKS, Math.max(0, Number(typed.weeks) || 0));

  const lines = (rows ?? []).map((f) => {
    const months = f.forecast.map((p) => p.month); // records can stop at different times for different medicines
    const text = typed.stock[f.medicine] ?? "";
    const stock = text === "" ? null : Math.max(0, Number(text) || 0);
    const tooNew = f.buffer.length === 0; // no margin to add yet
    const p = plan(stock ?? 0, f.forecast.map((x) => x.packets), tooNew ? f.forecast.map(() => 0) : f.buffer, weeks, typed.cover);
    let runsOut = "";
    if (stock !== null) {
      if (p.runsOut === null) runsOut = `After ${monthLabel(months[months.length - 1])}`;
      else if (stock === 0) runsOut = "Empty now";
      else {
        const [i, part] = when(p.runsOut, months.length);
        runsOut = `${part[0].toUpperCase()}${part.slice(1)} ${monthLabel(months[i])}`;
      }
    }
    const beforeDelivery = stock !== null && p.runsOut !== null && p.runsOut < weeks / (52 / 12);
    return { name: f.medicine, text, stock, expected: Math.round(p.expected), changed: f.changed, margin: tooNew ? ("too new" as const) : Math.round(p.margin), order: stock === null ? null : p.order, runsOut, beforeDelivery };
  });
  const entered = lines.filter((l) => l.stock !== null);
  // a clinic file can list hundreds of medicines no longer asked for; searching still finds them
  const wanted = find.trim().toLowerCase();
  const shown = lines.filter((l) => (wanted ? l.name.toLowerCase().includes(wanted) : l.expected > 0 || l.margin !== 0 || l.stock !== null));
  const hidden = wanted ? 0 : lines.length - shown.length;

  const download = () =>
    downloadCsv("order.csv", [["medicine", "on_shelf", "expected_demand", "safety_extra", "order", "runs_out"],
      ...entered.map((l) => [l.name, l.stock!, l.expected, l.margin, l.order!, l.runsOut])]);

  return (
    <section className="main order">
      <header className="page-head">
        <div>
          <h1>Order</h1>
          <p className="sub">Type what is on the shelf to see how many {source.unit} to order</p>
        </div>
        <div className="actions">
          <button className="btn" onClick={download} disabled={entered.length === 0}>Download CSV</button>
        </div>
      </header>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="panel order-settings">
        {lines.length > 12 && (
          <label>
            Find a medicine
            <input className="med-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} />
          </label>
        )}
        <label>
          Delivery takes (weeks)
          <input type="number" min={0} max={MAX_DELIVERY_WEEKS} value={typed.weeks} 
            onChange={(e) => {
              const v = e.target.value; // the box must show the number the sums use
              change({ ...typed, weeks: v === "" ? "" : String(Math.min(MAX_DELIVERY_WEEKS, Math.max(0, Number(v) || 0))) });
            }} />
        </label>
        <div className="field">
          <span className="field-label">Order should last</span>
          <div className="segmented" role="group" aria-label="Order should last">
            {[1, 2, 3].map((m) => (
              <button key={m} aria-pressed={m === typed.cover} onClick={() => change({ ...typed, cover: m })}>
                {m} {m === 1 ? "month" : "months"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!rows && !error && <p className="muted">Working out the forecasts…</p>}
      {rows && (
        <div className="panel table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Medicine</th>
                <th className="num">On the shelf</th>
                <th className="num wide-only">Expected demand</th>
                <th className="num wide-only">Safety extra</th>
                <th className="num">Order</th>
                <th>Runs out</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.name}>
                  <td>
                    {l.name}
                    {l.changed && <div className="changed">Demand {l.changed === "up" ? "jumped" : "dropped"} lately: check</div>}
                  </td>
                  <td className="num">
                    <input type="number" min={0} aria-label={`${l.name} on the shelf`} value={l.text}
                      onChange={(e) => change({ ...typed, stock: { ...typed.stock, [l.name]: e.target.value } })} />
                  </td>
                  <td className="num wide-only">{fmt(l.expected)}</td>
                  <td className="num wide-only">{l.margin === "too new" ? <span className="muted">Too new</span> : fmt(l.margin)}</td>
                  <td className="num order-qty">{l.order === null ? "–" : fmt(l.order)}</td>
                  <td className={l.beforeDelivery ? "rough" : undefined}>
                    {l.runsOut || "–"}
                    {l.beforeDelivery && ", before delivery"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hidden > 0 && <p className="muted">{fmt(hidden)} {hidden === 1 ? "medicine" : "medicines"} with no expected demand {hidden === 1 ? "is" : "are"} left out. Search by name to see {hidden === 1 ? "it" : "them"}.</p>}
      {failed > 0 && <p className="muted">{failed} {failed === 1 ? "medicine has" : "medicines have"} too little history to forecast, so {failed === 1 ? "it is" : "they are"} not listed.</p>}
      <p className="hint">
        Order = expected demand over the delivery time and the months it should last, plus safety extra, less what is on the shelf. A very new medicine gets no safety extra yet, so add your own. It is a stocking guide: check each line for expiry dates, orders already on the way and anything unusual.
      </p>
    </section>
  );
}
