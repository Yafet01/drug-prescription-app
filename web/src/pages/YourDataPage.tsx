import { useEffect, useMemo, useState } from "react";
import { downloadCsv, fmt, monthLabel, MONTHS } from "../api";
import type { OwnFile } from "../source";
import { csvInside, readXlsx } from "../xlsx";
import { COUNT_ROWS, dateOrders, decode, facilities, guessColumns, MIN_MONTHS, monthly, parseCsv, parseDate, renamed, tidy, type Columns, type DateOrder, type Result } from "../yourData";

const MAX_BYTES = 100 * 1024 * 1024; // a national export of 460,000 rows is 60 MB
const ORDER_LABEL: Record<DateOrder, string> = { ymd: "Year-month-day", dmy: "Day/month/year", mdy: "Month/day/year" };

type Props = { own: OwnFile | null; result: Result | null; onLoad: (own: OwnFile | null) => void };

export function YourDataPage({ own, result, onLoad }: Props) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [cols, setCols] = useState<Columns>({ date: -1, medicine: -1, quantity: -1, wide: [] });
  const [chosenOrder, setOrder] = useState<DateOrder | "">("");
  const [dropPartial, setDropPartial] = useState(true);
  const [wide, setWide] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [facility, setFacility] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [fill, setFill] = useState(true);
  const [busy, setBusy] = useState(false);

  const read = (parsed: string[][], name: string) => {
    if (parsed.length < 2) return setError("No rows found. The file needs a header line and at least one record.");
    const guess = guessColumns(parsed);
    setRows(parsed);
    setFileName(name);
    setCols(guess);
    setWide(guess.wide.length > 0);
    setOrder("");
    setFacility("");
    setAnyway(false);
  };

  // An extract of Sierra Leone's public DHIS2 stock reports (CC0): Bo district, six medicines, monthly, 2019 to 2023
  const realExample = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await fetch("/example-sierra-leone.csv");
      if (!r.ok) throw new Error();
      read(parseCsv(await r.text()), "Sierra Leone, Bo district, 10 clinics (DHIS2)");
    } catch {
      setError("The example could not be loaded. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const open = async (file: File | undefined) => {
    if (!file) return;
    setRows(null);
    setError("");
    if (file.size > MAX_BYTES) return setError("That file is over 100 MB. Export a shorter date range.");
    setBusy(true);
    await new Promise((done) => setTimeout(done, 30)); // let the message appear before the page is busy
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b; // a workbook, or a CSV sent as .zip
      const text = zipped ? await csvInside(bytes) : decode(bytes);
      read(text === null ? tidy(await readXlsx(bytes)) : parseCsv(text), file.name);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ready = !!rows && cols.date >= 0 && (wide ? cols.wide.length > 0 : cols.medicine >= 0 && cols.quantity !== -1);
  const orders = useMemo(() => (rows && cols.date >= 0 ? dateOrders(rows.slice(1).map((r) => r[cols.date] ?? "")) : []), [rows, cols.date]);
  // never guess between day/month and month/day: that would silently move sales to other months
  const order: DateOrder | "" = chosenOrder || (orders.length === 1 ? orders[0] : "");
  const sites = useMemo(() => (rows ? facilities(rows, cols) : null), [rows, cols]);
  const chosen = useMemo(() => (rows && sites && facility ? rows.filter((r, i) => !i || (r[sites.column] ?? "").trim() === facility) : rows), [rows, sites, facility]);
  const data = useMemo(() => (ready && order ? monthly(chosen!, { ...(wide ? cols : { ...cols, wide: [] }), facility: facility ? undefined : sites?.column }, order, dropPartial, fill) : null), [ready, chosen, cols, wide, order, dropPartial, fill]);
  // many unreadable rows would show up as quiet months, so the forecast waits until the visitor says so
  const holes = !!data && data.skipped.length > 0.05 * (chosen!.length - 1);
  const usable = !!data && data.months.length >= MIN_MONTHS && Object.keys(data.series).length > 0 && (!holes || anyway);

  useEffect(() => {
    if (usable) onLoad({ file: facility ? `${fileName} · ${facility}` : fileName, months: data!.months, series: data!.series, diseases: data!.diseases, filled: data!.filled });
  }, [data, usable]);

  const shown = own && result && (!rows || usable);
  const names = shown ? Object.keys(own.series) : [];
  const total = (name: string) => result!.medicines[name].forecast.reduce((a, b) => a + b, 0);
  const sorted = [...names].sort((a, b) => total(b) - total(a));

  const swap = shown ? renamed(own.months, own.series) : null;
  const sample = rows && cols.date >= 0 ? rows[1]?.[cols.date] ?? "" : "";
  const parsedSample = order ? parseDate(sample, order) : null;

  const download = () =>
    downloadCsv("forecast.csv", [["medicine", "month", "forecast_quantity"],
      ...sorted.flatMap((n) => result!.months.map((m, i) => [n, m, result!.medicines[n].forecast[i]]))]);

  const columnSelect = (key: "date" | "medicine" | "quantity", label: string) => (
    <label>
      {label}
      <select value={cols[key]} onChange={(e) => { setCols({ ...cols, [key]: Number(e.target.value) }); if (key === "date") setOrder(""); }}>
        <option value={-1}>Choose a column</option>
        {key === "quantity" && <option value={COUNT_ROWS}>None: count each row as one</option>}
        {rows![0].map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
      </select>
    </label>
  );

  return (
    <section className="main your-data">
      <header className="page-head">
        <div>
          <h1>Your data</h1>
          <p className="sub">Forecast your own medicines, from any country. Your file never leaves this computer.</p>
        </div>
      </header>

      <label
        className={`drop${dragging ? " over" : ""}${shown ? " compact" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); open(e.dataTransfer.files[0]); }}
      >
        <input className="sr-only" type="file" accept=".csv,.tsv,.txt,.xlsx,.zip,text/csv" onChange={(e) => { open(e.target.files?.[0]); e.target.value = ""; }} />
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V4m0 0L8 8m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>
        <span className="drop-title">{shown ? "Drop another file, or click to choose" : "Drop a CSV or Excel file here, or click to choose"}</span>
        {!shown && <span className="muted">It needs dates, medicine names and quantities, in any column order</span>}
      </label>

      {!shown && !rows && (
        <p className="muted">
          No file to hand? <button className="link" onClick={() => { setError(""); read(parseCsv(exampleCsv()), "Made-up example"); }}>Try a made-up example</button> or <button className="link" onClick={realExample}>real records from 10 clinics in Sierra Leone</button>
        </p>
      )}
      {busy && <p className="muted" role="status">Reading the file…</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {rows && (
        <div className="panel notes">
          {ready && orders.length === 0 && (
            <p className="error">
              {/Q[1-4]|^\s*\d{4}\s*$/i.test(sample)
                ? `These look like quarterly or yearly figures (${sample}). A forecast needs monthly, weekly or daily records.`
                : "No dates could be read in that column. Choose another date column below."}
            </p>
          )}
          {ready && !order && orders.length > 1 && <p className="error">The dates could be day/month or month/day (for example {sample}). Choose the date order below.</p>}
          {!ready && <p className="error">Tell us which columns to read.</p>}
          {data && data.months.length < MIN_MONTHS && <p className="error">A forecast needs at least {MIN_MONTHS} months of records. This file has {data.months.length}.</p>}
          {data && data.skipped.length > 0 && (
            <p className="error">
              {fmt(data.skipped.length)} of {fmt(chosen!.length - 1)} rows could not be read and are left out (rows {data.skipped.slice(0, 5).join(", ")}{data.skipped.length > 5 ? ", …" : ""}).
            </p>
          )}
          {holes && (
            <label className="check">
              <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} />
              That is a lot of the file, so months would look quieter than they were. Forecast from the rest anyway
            </label>
          )}
          {ready && !wide && cols.quantity === COUNT_ROWS && <p className="muted">There is no quantity column, so each row counts as one.</p>}
          {sites && (
            <label>
              Facility
              <select value={facility} onChange={(e) => setFacility(e.target.value)}>
                <option value="">All {sites.names.length}, added together</option>
                {sites.names.map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
          )}
          {data && data.stray.rows > 0 && (
            <p className="error">
              {fmt(data.stray.rows)} {data.stray.rows === 1 ? "entry is" : "entries are"} dated more than a year away from the rest ({data.stray.months.slice(0, 3).map(monthLabel).join(", ")}) and left out. Check for mistyped dates.
            </p>
          )}
          {!!data?.gaps && (
            <label className="check">
              <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} />
              {fmt(data.gaps)} monthly {data.gaps === 1 ? "figure was" : "figures were"} not reported. Fill with the usual amount instead of counting as 0 (charts show the filled amounts too)
            </label>
          )}
          {data?.partial && (
            <label className="check">
              <input type="checkbox" checked={dropPartial} onChange={(e) => setDropPartial(e.target.checked)} />
              Leave out {monthLabel(data.partial)}, which looks unfinished
            </label>
          )}
          <details key={fileName} open={!usable || undefined}>
            <summary>How the file was read{parsedSample && <span className="muted"> · {sample} means {parsedSample[2]} {MONTHS[parsedSample[1] - 1]} {parsedSample[0]}</span>}</summary>
            <div className="form-row">
              <label>
                Layout
                <select value={wide ? "wide" : "long"} onChange={(e) => setWide(e.target.value === "wide")}>
                  <option value="long">One row per medicine</option>
                  <option value="wide">One column per medicine</option>
                </select>
              </label>
              {columnSelect("date", "Date column")}
              {!wide && columnSelect("medicine", "Medicine column")}
              {!wide && columnSelect("quantity", "Quantity column")}
              {cols.date >= 0 && (
                <label>
                  Date order
                  <select value={order} onChange={(e) => setOrder(e.target.value as DateOrder)}>
                    {!order && <option value="">Choose</option>}
                    {(["ymd", "dmy", "mdy"] as const).map((o) => <option key={o} value={o}>{ORDER_LABEL[o]}</option>)}
                  </select>
                </label>
              )}
            </div>
            {wide && (
              <fieldset className="columns">
                <legend>Medicine columns</legend>
                {rows[0].map((h, i) => i !== cols.date && (
                  <label key={i} className="check">
                    <input type="checkbox" checked={cols.wide.includes(i)}
                      onChange={(e) => setCols({ ...cols, wide: e.target.checked ? [...cols.wide, i].sort((a, b) => a - b) : cols.wide.filter((c) => c !== i) })} />
                    {h || `Column ${i + 1}`}
                  </label>
                ))}
              </fieldset>
            )}
          </details>
        </div>
      )}

      {shown && (
        <div className="panel table-wrap">
          <div className="file-head">
            <div>
              <div className="panel-title">{own.file}</div>
              <p className="muted">
                {fmt(names.length)} {names.length === 1 ? "medicine" : "medicines"} · {monthLabel(own.months[0])} to {monthLabel(own.months[own.months.length - 1])}
              </p>
            </div>
            <div className="actions">
              <a className="btn primary" href="#/forecast">Open forecast</a>
              <a className="btn" href="#/order">Plan an order</a>
              <a className="btn" href="#/explore">Compare medicines</a>
              <button className="btn" onClick={download}>Download</button>
              <button className="link danger" onClick={() => { setRows(null); onLoad(null); }}>Remove</button>
            </div>
          </div>
          {swap && (
            <p className="error" role="alert">
              In {monthLabel(swap.month)}, {fmt(swap.stopped)} medicine names stop and {fmt(swap.started)} new ones start. If the way names are written changed then, make them match and load the file again, or each medicine is forecast from only part of its history.
            </p>
          )}
          <div className="scroll">
            <table className="table">
              <thead>
                <tr><th>Medicine</th><th className="num">{monthLabel(result.months[0])}</th><th className="num">Next 6 months</th><th className="num">Typical miss</th></tr>
              </thead>
              <tbody>
                {sorted.map((n) => {
                  const c = result.medicines[n];
                  const miss = c.typical > 0 ? Math.round((100 * c.scores[0].error) / c.typical) : null;
                  return (
                    <tr key={n}>
                      <td><a href={`#/forecast?medicine=${encodeURIComponent(n)}`}>{n}</a></td>
                      <td className="num">{fmt(Math.round(c.forecast[0]))}</td>
                      <td className="num">{fmt(Math.round(total(n)))}</td>
                      <td className={`num${miss !== null && miss > 30 ? " rough" : ""}`}>{miss === null ? "–" : `${miss}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/** Three made-up medicines over three years, with different busy months. */
function exampleCsv() {
  const meds: [string, number, number[]][] = [["Amoxicillin (made up)", 120, [12, 1, 2]], ["Cetirizine (made up)", 80, [5, 6, 7]], ["Metformin (made up)", 200, []]];
  const lines = ["Date,Medicine,Quantity"];
  for (let i = 0; i < 36; i++) {
    const month = (i % 12) + 1;
    meds.forEach(([name, base, busy], m) => {
      const wobble = ((i * 7 + m * 11) % 13) - 6;
      lines.push(`${2022 + Math.floor(i / 12)}-${month}-28,${name},${Math.round(base * (busy.includes(month) ? 1.6 : 1)) + wobble}`);
    });
  }
  return lines.join("\n");
}
