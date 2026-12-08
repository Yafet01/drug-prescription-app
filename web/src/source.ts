// Where the Forecast and Explore pages get their figures: the clinic's records on the server,
// or a visitor's own file, which never leaves the browser.
import { addMonths, api, type Forecast, type Medicine } from "./api";
import type { Result } from "./yourData";

export type Source = {
  own: boolean;
  unit: string;
  medicines: () => Promise<Medicine[]>;
  forecast: (medicine: string, months: number) => Promise<Forecast>;
};

export const sampleSource: Source = { own: false, unit: "packets", medicines: api.medicines, forecast: api.forecast };

/** Totals only (per month, and per disease): no rows, patient names or other columns are kept. */
export type OwnFile = { file: string; months: string[]; series: Record<string, number[]>; diseases?: Record<string, Record<string, number>>; filled?: Record<string, number[]> };

const KEY = "medicine-demand:own-file";
/** Where the Order page keeps what was typed: one entry for the sample, one for the visitor's file. */
export const orderKey = (own: boolean) => `medicine-demand:order:${own ? "own" : "sample"}`;

export function loadOwn(): OwnFile | null {
  try {
    const own = JSON.parse(localStorage.getItem(KEY) ?? "null") as OwnFile | null;
    const fits = own && Array.isArray(own.months) && Object.values(own.series).every((q) => q.length === own.months.length);
    return fits ? own : null;
  } catch {
    return null;
  }
}

export function saveOwn(own: OwnFile | null) {
  try {
    if (!own || own.file !== loadOwn()?.file) localStorage.removeItem(orderKey(true)); // stock typed for another file
    if (own) localStorage.setItem(KEY, JSON.stringify(own));
    else localStorage.removeItem(KEY);
  } catch {
    // storage full or blocked: the file still works until the page is closed
  }
}

export function ownSource(own: OwnFile, result: Result): Source {
  const total = (q: number[]) => q.reduce((a, b) => a + b, 0);
  const medicines = Object.entries(own.series)
    .map(([name, q]) => ({ name, diseases: Object.keys(own.diseases?.[name] ?? {}), packets: Math.round(total(q)), records: 0, disease_packets: own.diseases?.[name] ?? {} }))
    .sort((a, b) => b.packets - a.packets);
  return {
    own: true,
    unit: "units",
    medicines: async () => medicines,
    forecast: async (medicine, months) => ({
      medicine,
      buffer: result.medicines[medicine].buffer,
      changed: result.medicines[medicine].changed,
      history: own.months.map((month, i) => ({ month, packets: own.series[medicine][i], forecast: false })),
      between: result.between.map((month, i) => ({ month, packets: result.medicines[medicine].between[i], forecast: true, between: true })),
      forecast: result.medicines[medicine].later.slice(0, months).map((packets, i) => ({ month: addMonths(result.months[0], i), packets, forecast: true })),
    }),
  };
}
