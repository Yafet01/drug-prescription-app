import { useState } from "react";
import { MAX_SERIES, SERIES, type Medicine } from "../api";

/** Selected medicines, each holding its colour slot for as long as it stays selected. */
export type Picked = { name: string; slot: number }[];

type Props = { medicines: Medicine[]; picked: Picked; onChange: (p: Picked) => void };

export function MedicinePicker({ medicines, picked, onChange }: Props) {
  const [text, setText] = useState("");
  const toggle = (name: string) => {
    if (picked.some((p) => p.name === name)) return onChange(picked.filter((p) => p.name !== name));
    const used = new Set(picked.map((p) => p.slot));
    const slot = SERIES.findIndex((_, i) => !used.has(i));
    if (slot >= 0) onChange([...picked, { name, slot }]);
  };
  const full = picked.length >= MAX_SERIES;
  // a long list is searched instead of drawn whole, so no medicine is ever out of reach
  const long = medicines.length > 12;
  const shown = long ? medicines.filter((m) => picked.some((p) => p.name === m.name)) : medicines;

  return (
    <div className="picker" role="group" aria-label="Medicines to compare">
      {shown.map((m) => {
        const p = picked.find((x) => x.name === m.name);
        return (
          <button
            key={m.name}
            type="button"
            className="chip"
            aria-pressed={!!p}
            disabled={!p && full}
            onClick={() => toggle(m.name)}
          >
            <i style={{ background: p ? SERIES[p.slot] : undefined }} />
            {m.name}
          </button>
        );
      })}
      {long && !full && (
        <>
          <input className="picker-search" list="picker-names" aria-label="Add a medicine" placeholder={`Search ${medicines.length} medicines`} value={text}
            onChange={(e) => {
              if (!medicines.some((m) => m.name === e.target.value)) return setText(e.target.value);
              toggle(e.target.value);
              setText("");
            }} />
          <datalist id="picker-names">
            {medicines.filter((m) => !picked.some((p) => p.name === m.name)).map((m) => <option key={m.name} value={m.name} />)}
          </datalist>
        </>
      )}
      <span className="hint picker-hint">{full ? `Up to ${MAX_SERIES} at a time` : `${picked.length} of ${MAX_SERIES} selected`}</span>
    </div>
  );
}
