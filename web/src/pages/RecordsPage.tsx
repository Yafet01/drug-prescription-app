import { useCallback, useEffect, useState } from "react";
import { api, type Medicine, type Rec } from "../api";

const PAGE = 25;
type Draft = Omit<Rec, "id"> & { id?: number };
const today = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD; toISOString gives the UTC date
const blank = (wet: boolean): Draft => ({ patient: "", medicine: "", disease: "", variety: "", packets: 1, date: today(), season: wet ? "Wet" : "Dry" });

export function RecordsPage({ wetMonths }: { wetMonths: number[] }) {
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Rec[]>([]);
  const [total, setTotal] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    api.records(filter, PAGE, page * PAGE).then((r) => {
      // deleting the last row of the last page leaves it empty: step back a page
      if (!r.records.length && page > 0) return setPage(page - 1);
      setRows(r.records);
      setTotal(r.total);
    }, (e) => setError(e.message));
  }, [filter, page]);

  const loadMeds = useCallback(() => void api.medicines().then(setMeds, () => {}), []);
  useEffect(load, [load]);
  useEffect(loadMeds, [loadMeds]);

  const seasonFor = (date: string): Rec["season"] => (wetMonths.includes(Number(date.slice(5, 7))) ? "Wet" : "Dry");
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) =>
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, [k]: v };
      if (k === "date") next.season = seasonFor(String(v));
      if (k === "medicine") next.disease = meds.find((m) => m.name === v)?.diseases[0] ?? next.disease;
      return next;
    });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setError("");
    try {
      if (draft.id) await api.updateRecord(draft as Rec);
      else await api.addRecord(draft);
      setNotice(draft.id ? "Record updated" : "Record added");
      setDraft(null);
      load();
      loadMeds();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (r: Rec) => {
    if (!confirm(`Delete the ${r.medicine} record for ${r.patient} on ${r.date}?`)) return;
    setError("");
    try {
      await api.deleteRecord(r.id);
      setNotice("Record deleted");
      load();
      loadMeds();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <div>
      <header className="page-head">
        <div>
          <h1>Dispensing records</h1>
          <p className="sub">{total.toLocaleString()} records{filter ? ` for ${filter}` : ""} · new records feed the next forecast (after a break of over a year, once they span six months)</p>
        </div>
        <div className="actions">
          <select
            aria-label="Filter by medicine"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All medicines</option>
            {meds.map((m) => (
              <option key={m.name}>{m.name}</option>
            ))}
          </select>
          <button className="btn primary" onClick={() => { setNotice(""); setDraft(blank(seasonFor(today()) === "Wet")); }}>
            Add record
          </button>
        </div>
      </header>

      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {draft && (
        <form className="panel form-grid" onSubmit={save}>
          <div className="panel-title full">{draft.id ? "Edit record" : "New record"}</div>
          <label>Patient<input required value={draft.patient} onChange={(e) => set("patient", e.target.value)} /></label>
          <label>
            Medicine
            <input required list="medicine-names" value={draft.medicine} onChange={(e) => set("medicine", e.target.value)} />
            <datalist id="medicine-names">{meds.map((m) => <option key={m.name} value={m.name} />)}</datalist>
          </label>
          <label>Disease<input required value={draft.disease} onChange={(e) => set("disease", e.target.value)} /></label>
          <label>Variety<input required value={draft.variety} onChange={(e) => set("variety", e.target.value)} /></label>
          <label>Packets<input required type="number" min={1} max={1000} value={draft.packets} onChange={(e) => set("packets", Number(e.target.value))} /></label>
          <label>Date<input required type="date" min="1990-01-01" max={today()} value={draft.date} onChange={(e) => set("date", e.target.value)} /></label>
          <label>
            Season
            <select value={draft.season} onChange={(e) => set("season", e.target.value as Rec["season"])}>
              <option>Dry</option>
              <option>Wet</option>
            </select>
          </label>
          <div className="form-actions full">
            <button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary">{draft.id ? "Save changes" : "Add record"}</button>
          </div>
        </form>
      )}

      <div className="panel table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Patient</th>
              <th>Medicine</th>
              <th>Disease</th>
              <th>Variety</th>
              <th className="num">Packets</th>
              <th>Season</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="num-text">{r.date}</td>
                <td>{r.patient}</td>
                <td>{r.medicine}</td>
                <td className="muted">{r.disease}</td>
                <td className="muted">{r.variety}</td>
                <td className="num">{r.packets}</td>
                <td className="muted">{r.season}</td>
                <td className="row-actions">
                  <button className="link" onClick={() => { setNotice(""); setDraft({ ...r }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</button>
                  <button className="link danger" onClick={() => remove(r)}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <nav className="pager" aria-label="Pages">
        <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="muted num-text">Page {page + 1} of {pages}</span>
        <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
    </div>
  );
}
