// Forecasts from a visitor's own CSV. Everything runs in the browser, so no rows leave the device.
// No country or season is assumed: busy months are learned from the file itself.
// No imports, so test/yourData.test.mjs can load it straight into Node.

export type DateOrder = "ymd" | "dmy" | "mdy";
/** `wide` lists the medicine columns of a file laid out one column per medicine; empty for one row per medicine and date. */
export type Columns = { date: number; medicine: number; quantity: number; wide: number[]; disease?: number };

/** Text of a CSV as saved by Excel and others: UTF-8, UTF-16 ("Unicode text") or the older Windows encoding. */
export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error("That is an Excel workbook. In Excel, use Save As and pick CSV, then choose that file.");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Comma, semicolon or tab separated, with quoted fields. A BOM, blank lines and title lines above the headings are dropped. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const head = s.split("\n", 10).join("\n");
  const sep = [",", ";", "\t"].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (s[i + 1] === '"') field += s[++i];
      else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const filled = rows.filter((r) => r.some((f) => f.trim()));
  const header = filled.findIndex((r) => r.filter((f) => f.trim()).length >= 2);
  const table = filled.slice(Math.max(0, header));
  return withDate(sep === "," ? table : dotThousands(table));
}

/**
 * Where commas are not the separator, a column writing 1.200 means twelve hundred. Only when every
 * dotted figure in the column has that shape, so a column holding 1.5 keeps its decimals.
 */
function dotThousands(rows: string[][]): string[][] {
  const grouped = /^\s*-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?\s*$/;
  const columns = (rows[0] ?? []).map((_, i) => {
    const dotted = rows.slice(1).map((r) => r[i] ?? "").filter((v) => /^\s*-?[\d.,]*\.[\d.,]*\s*$/.test(v));
    return dotted.length > 0 && dotted.every((v) => grouped.test(v));
  });
  return rows.map((r, n) => r.map((v, i) => (n && columns[i] ? v.replace(/\./g, "") : v)));
}

/** A file with separate Year and Month columns and no date gets a "Year-month" column to read. */
function withDate(rows: string[][]): string[][] {
  if (!rows.length) return rows;
  const find = (re: RegExp) => rows[0].findIndex((h) => re.test(h.trim()));
  const year = find(/^year$/i), month = find(/^month$/i);
  const dated = (rows[1] ?? []).some((v) => parseDate(v, "dmy") || parseDate(v, "mdy"));
  if (year < 0 || month < 0 || dated) return rows;
  return rows.map((r, i) => {
    const m = (r[month] ?? "").trim();
    const named = MONTH_NAMES.indexOf(m.slice(0, 3).toLowerCase()) + 1;
    return [...r, i ? `${(r[year] ?? "").trim()}-${named || m}` : "Year-month"];
  });
}

function byName(header: string[]) {
  const taken: number[] = []; // "Dispensed Date" must not also be read as the quantity dispensed
  const find = (...names: RegExp[]) => {
    for (const n of names) {
      const i = header.findIndex((h, at) => !taken.includes(at) && n.test(h.trim()));
      if (i >= 0) return taken.push(i), i;
    }
    return -1;
  };
  return {
    date: find(/^date$/i, /date|dispensed on|month|period/i),
    medicine: find(/^(medicine|drug|medication)( name)?$/i, /medicine|drug|medication|product|item/i),
    quantity: find(/quantity|qty/i, /packets|packs|units|boxes|count|\bitems\b/i, /amount|dispensed|sold/i),
    disease: find(/^(disease|diagnosis|condition|indication)$/i),
  };
}

// "2,5" is two and a half (European); "1,200" is twelve hundred
const cleanNumber = (v: string) => v.trim().replace(/^(-?\d+),(\d{1,2})$/, "$1.$2").replace(/[, ](?=\d{3}\b)/g, "");
const NOT_A_MEDICINE = /^(year|month|day|week|hour|id|no\.?|total|.*\bcode)$/i;

/** Which column is which, from the header names checked against what the columns hold. -1 where nothing fits. */
export function guessColumns(rows: string[][]): Columns {
  const header = rows[0];
  const share = (i: number, ok: (v: string) => boolean) => {
    const v = rows.slice(1, 201).map((r) => (r[i] ?? "").trim()).filter(Boolean);
    return v.length ? v.filter(ok).length / v.length : 0;
  };
  const isDate = (i: number) => share(i, (v) => !!(parseDate(v, "dmy") || parseDate(v, "mdy"))) >= 0.8;
  const isNumber = (i: number) => share(i, (v) => Number.isFinite(Number(cleanNumber(v)))) >= 0.8;
  let { date, medicine, quantity, disease } = byName(header);
  if (date < 0 || !isDate(date)) {
    const found = header.findIndex((_, i) => isDate(i));
    if (found >= 0) date = found;
  }
  if (medicine >= 0 && isNumber(medicine)) medicine = -1; // "gi_drugs" holding counts is not a name column
  if (quantity >= 0 && !isNumber(quantity)) quantity = -1;
  const numbers = header.map((_, i) => i).filter((i) => i !== date && isNumber(i) && !NOT_A_MEDICINE.test(header[i].trim()));
  if (medicine < 0 && numbers.length >= 2) return { date, medicine: -1, quantity: -1, wide: numbers };
  if (quantity < 0 && numbers.length === 1) quantity = numbers[0];
  return { date, medicine, quantity, wide: [], ...(disease >= 0 && { disease }) };
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** [year, month 1-12, day], or null when the text is not a date in that order. */
export function parseDate(text: string, order: DateOrder): [number, number, number] | null {
  const p = text.trim().split(/[ T](?=\d{1,2}:)/)[0].split(/[-/. ]+/);
  const named = (x: string) => MONTH_NAMES.indexOf(x.slice(0, 3).toLowerCase()) + 1;
  // a month on its own: 2024-03, 03/2024, Mar 2024, Mar-24. Not 03/24, which could be a day and a month
  if (p.length === 2) {
    if (/^\d{4}$/.test(p[0])) p.push("1");
    else if (named(p[0]) || /^\d{4}$/.test(p[1])) p.splice(0, 2, "1", MONTH_NAMES[(named(p[0]) || Number(p[0])) - 1] ?? "?", p[1]);
  }
  if (p.length !== 3) return null;
  let y: string, m: number, d: number;
  if (p[0].length === 4) [y, m, d] = [p[0], Number(p[1]) || named(p[1]), Number(p[2])]; // unambiguous in any order
  else if (order === "ymd") return null;
  else if (named(p[1])) [d, m, y] = [Number(p[0]), named(p[1]), p[2]]; // 8-Jan-2024
  else if (named(p[0])) [m, d, y] = [named(p[0]), Number(p[1].replace(",", "")), p[2]]; // Jan 8, 2024
  else [d, m, y] = order === "dmy" ? [Number(p[0]), Number(p[1]), p[2]] : [Number(p[1]), Number(p[0]), p[2]];
  if (!/^(\d{2}|\d{4})$/.test(y)) return null;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const real = new Date(Date.UTC(year, m - 1, d));
  return year >= 1990 && year <= 2100 && real.getUTCMonth() === m - 1 && real.getUTCDate() === d ? [year, m, d] : null;
}

/**
 * The order that reads the most dates. Two answers mean the file cannot tell
 * day/month from month/day (no day above 12), so the visitor has to say.
 */
export function dateOrders(values: string[]): DateOrder[] {
  const read = (o: DateOrder) => values.reduce((n, v) => n + (parseDate(v, o) ? 1 : 0), 0);
  const scores = (["ymd", "dmy", "mdy"] as const).map((o) => [o, read(o)] as const);
  const best = Math.max(...scores.map(([, n]) => n));
  if (!best) return [];
  const top = scores.filter(([, n]) => n === best).map(([o]) => o);
  if (top.includes("ymd")) return ["ymd"]; // all-ISO files read the same in every order
  // nothing to ask when both orders give the same dates, as with 8-Jan-2024
  const same = top.length === 2 && values.every((v) => String(parseDate(v, "dmy")) === String(parseDate(v, "mdy")));
  return same ? ["dmy"] : top;
}

export type Monthly = {
  months: string[]; // YYYY-MM, no gaps
  series: Record<string, number[]>; // medicine -> quantity per month
  skipped: number[]; // file row numbers that could not be read
  partial: string | null; // last month, when its records stop well before it ends
  stray: { rows: number; months: string[] }; // dates more than a year away from the rest, almost always typos
  diseases: Record<string, Record<string, number>>; // medicine -> disease -> total quantity, when the file names diseases
};

const ym = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

/** Totals per medicine per calendar month. Months with no rows count as 0. */
export function monthly(rows: string[][], cols: Columns, order: DateOrder, dropPartial: boolean): Monthly {
  const totals = new Map<string, Map<number, number>>();
  const names = new Map<string, string>(); // lower case -> first spelling seen
  const skipped: number[] = [];
  const days = new Set<number>();
  const ill: { key: string; disease: string; at: number; qty: number }[] = [];
  const found = new Map<number, { rows: number; lastDay: number }>(); // per month in the file
  rows.slice(1).forEach((r, i) => {
    const date = parseDate(r[cols.date] ?? "", order);
    // [medicine, quantity] pairs on this row; in a one-column-per-medicine file a blank cell means none
    const pairs = cols.wide.length
      ? cols.wide.map((c) => [rows[0][c], r[c] ?? ""]).filter(([, v]) => v.trim())
      : [[r[cols.medicine] ?? "", r[cols.quantity] ?? ""]];
    let bad = !date;
    for (const [medicine, value] of date ? pairs : []) {
      const name = medicine.trim();
      const raw = cleanNumber(value);
      const qty = raw ? Number(raw) : NaN;
      if (!name || !(qty >= 0 && qty <= 1e9)) { bad = true; continue; }
      const [y, m, d] = date!;
      const at = y * 12 + m - 1;
      const key = name.toLowerCase();
      if (!names.has(key)) names.set(key, name);
      const per = totals.get(key) ?? new Map<number, number>();
      totals.set(key, per.set(at, (per.get(at) ?? 0) + qty));
      days.add(d);
      const disease = cols.wide.length ? "" : (r[cols.disease ?? -1] ?? "").trim();
      if (disease) ill.push({ key, disease, at, qty });
      const seen = found.get(at) ?? { rows: 0, lastDay: 0 };
      found.set(at, { rows: seen.rows + 1, lastDay: Math.max(seen.lastDay, d) });
    }
    if (bad) skipped.push(i + 2);
  });
  // split where more than a year has no records at all, and keep the stretch holding most of the file
  const stretches: number[][] = [];
  for (const at of [...found.keys()].sort((a, b) => a - b)) {
    const current = stretches[stretches.length - 1];
    if (current && at - current[current.length - 1] <= 13) current.push(at);
    else stretches.push([at]);
  }
  const size = (s: number[]) => s.reduce((n, at) => n + found.get(at)!.rows, 0);
  const main = stretches.reduce((a, b) => (size(b) > size(a) ? b : a), stretches[0] ?? []);
  const strays = stretches.filter((s) => s !== main).flat();
  const first = main[0], last = main[main.length - 1];
  const lastDay = found.get(last)?.lastDay ?? 0;
  // a file of monthly totals has one day (the 1st, or month end), so only daily records can be "partial"
  const partial = days.size > 3 && lastDay < 25 && last > first ? ym(last) : null;
  const end = partial && dropPartial ? last - 1 : last;
  const length = main.length ? end - first + 1 : 0;
  const series: Record<string, number[]> = {};
  for (const [key, per] of [...totals].sort(([a], [b]) => a.localeCompare(b))) {
    if (![...per.keys()].some((at) => at >= first && at <= last)) continue; // only in stray rows
    series[names.get(key)!] = Array.from({ length }, (_, i) => per.get(first + i) ?? 0);
  }
  const diseases: Monthly["diseases"] = {};
  for (const { key, disease, at, qty } of ill) {
    const name = names.get(key)!;
    if (at < first || at > end || !series[name]) continue;
    const per = (diseases[name] ??= {});
    per[disease] = (per[disease] ?? 0) + qty;
  }
  return { months: Array.from({ length }, (_, i) => ym(first + i)), series, skipped, partial, stray: { rows: size(strays), months: strays.map(ym) }, diseases };
}

const SHRINK = 2; // pulls a month's factor toward 1, so one odd year does not decide it
export const HORIZON = 6;
export const REACH = 24; // months ahead a date can be chosen; must match reach in server/handlers.go
export const MIN_MONTHS = 6;

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => sum(v) / v.length;

/** One medicine's demand in each calendar month relative to its average. 1 = typical. */
export function monthFactors(q: number[], months: string[], end: number): number[] {
  const total = Array(12).fill(0), count = Array(12).fill(0);
  // whole years only, so a trend or one busy stretch is not counted for some months and not others
  const from = end % 12;
  const base = mean(q.slice(from, end));
  for (let t = from; base > 0 && t < end; t++) {
    const m = Number(months[t].slice(5, 7)) - 1;
    total[m] += q[t] / base;
    count[m]++;
  }
  return total.map((s, m) => (s + SHRINK) / (count[m] + SHRINK));
}

const month0 = (first: string, t: number) => (Number(first.slice(5, 7)) - 1 + t) % 12;
type Rule = (history: number[], first: string, factors: number[]) => number;

const average = (n: number): Rule => (h) => mean(h.slice(-n));
const forTimeOfYear = (n: number): Rule => (h, first, f) => {
  const past = Array.from({ length: n }, (_, i) => f[month0(first, h.length - 1 - i)]);
  return (mean(h.slice(-n)) * f[month0(first, h.length)]) / mean(past);
};
/** Last year's figure for this month, scaled by how the last 3 months compare with the same 3 a year earlier. */
const lastYearScaled: Rule = (h) => {
  const t = h.length;
  const then = sum(h.slice(t - 15, t - 12));
  return h[t - 12] * (then > 0 ? Math.min(2, Math.max(0.5, sum(h.slice(t - 3)) / then)) : 1);
};

// reads: the months back a scenario on the Predict page lets you change
type Method = { name: string; need: number; rule: Rule; reads: number[] };
const back = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const METHODS: Method[] = [
  { name: "Last month", need: 1, reads: [1], rule: (h) => h[h.length - 1] },
  { name: "Two months ago", need: 2, reads: [2], rule: (h) => h[h.length - 2] },
  { name: "3-month average", need: 3, reads: back(3), rule: average(3) },
  { name: "Weighted average, newest months counting most", need: 3, reads: back(6), rule: (h) => h.reduce((s, v) => s + 0.3 * (v - s), h[0]) },
  { name: "12-month average", need: 12, reads: back(12), rule: average(12) },
  { name: "Same month last year", need: 12, reads: [12], rule: (h) => h[h.length - 12] },
  { name: "3-month average, adjusted for time of year", need: 12, reads: back(3), rule: forTimeOfYear(3) },
  { name: "12-month average, adjusted for time of year", need: 12, reads: back(12), rule: forTimeOfYear(12) },
  { name: "Same month last year, adjusted for recent level", need: 15, reads: [1, 2, 3, 12, 13, 14, 15], rule: lastYearScaled },
];

function run(rule: Rule, q: number[], first: string, factors: number[], steps: number): number[] {
  const h = [...q];
  for (let k = 0; k < steps; k++) h.push(Math.max(0, rule(h, first, factors)));
  return h.slice(q.length);
}

// When even the best method misses by more than this share of a typical month, demand is too noisy to
// trust one winner, and the best few are averaged. Found on single-clinic records; steady files are unaffected.
const NOISY = 0.12;
const BLEND = 5;
export const COMBINED = "Average of the best methods";

const method = (name: string) => METHODS.find((m) => m.name === name)!;
/** Average of several forecasts, each method running on its own. */
const together = (all: number[][]) => all[0].map((_, k) => mean(all.map((f) => f[k])));
const forecastOf = (parts: string[], q: number[], first: string, factors: number[], steps: number) =>
  together(parts.map((p) => run(method(p).rule, q, first, factors, steps)));

/** A medicine introduced part-way through is judged from its first month, not on the empty months before. */
const startOf = (q: number[]) => Math.max(0, Math.min(q.findIndex((v) => v > 0), q.length - MIN_MONTHS));

export type Input = { lag: number; month: string; quantity: number; forecast: boolean };

/**
 * One medicine's quantity `ahead` months past the first forecast month, by the methods chosen for it
 * (`parts`), with some of the months they read replaced (`edits`, by months back). No edits = the forecast.
 */
export function whatIf(parts: string[], months: string[], series: number[], ahead: number, edits: Record<number, number> = {}) {
  const methods = parts.map(method);
  const start = startOf(series);
  const q = series.slice(start), dates = months.slice(start);
  const factors = monthFactors(q, dates, q.length);
  const histories = methods.map((m) => [...q, ...run(m.rule, q, dates[0], factors, ahead)]);
  const length = q.length + ahead;
  const first = Number(dates[0].slice(0, 4)) * 12 + Number(dates[0].slice(5, 7)) - 1;
  const inputs: Input[] = [...new Set(methods.flatMap((m) => m.reads))]
    .sort((a, b) => a - b)
    .filter((lag) => lag <= length)
    .map((lag) => ({ lag, month: ym(first + length - lag), quantity: Math.round(mean(histories.map((h) => h[length - lag])) * 10) / 10, forecast: length - lag >= q.length }));
  const values = methods.map((m, i) => {
    const h = histories[i];
    for (const { lag } of inputs) if (lag in edits) h[length - lag] = edits[lag];
    return Math.max(0, m.rule(h, dates[0], factors));
  });
  return { value: Math.round(mean(values) * 10) / 10, inputs };
}

export type Choice = {
  method: string; // the winning method's name, or COMBINED
  parts: string[]; // the method or methods the forecast comes from
  scores: { name: string; error: number }[]; // mean absolute error, best first
  typical: number; // average monthly quantity over the tested months, to put the error in proportion
  between: number[]; // estimates for the months between the last record and now
  later: number[]; // REACH months from the first forecast month, for choosing a date; starts with `forecast`
  forecast: number[];
  buffer: number[]; // safety margin to add to the forecast total of the first 1 to 6 months
  factors: number[] | null; // per calendar month, when there is at least a year of data
  changed: Change; // demand lately far from what was expected
};

export type Result = {
  gap: number; // months between the last record and the first forecast month
  between: string[]; // those months
  cutoffs: number;
  months: string[]; // the HORIZON months being forecast
  medicines: Record<string, Choice>;
};

/**
 * `short[k]` holds, for each past test, how far total demand over k+1 months ran above the forecast.
 * The margin covers 9 in 10 of those, and is never under twice the typical miss: a dozen tests alone
 * were too few, covering only 3 in 4 hidden periods of real pharmacy sales.
 * Must match Model.Buffer in server/forecast.go.
 */
export function safety(short: number[][], miss: number): number[] {
  let extra = 0;
  return short.map((v, k) => {
    const sorted = [...v].sort((a, b) => a - b);
    // a longer period never needs less than a shorter one
    if (sorted.length) extra = Math.max(extra, 2 * miss * (k + 1) ** 0.75, sorted[Math.ceil(0.9 * sorted.length) - 1]);
    return Math.round(extra * 10) / 10;
  });
}

/**
 * More spare stock when the records stop `gap` months before the first forecast month: 1% of the forecast
 * total for each of those months, up to 3 years. Must match widen() in server/forecast.go.
 */
export function widen(buffer: number[], ahead: number[], gap: number): number[] {
  let total = 0;
  return buffer.map((b, k) => Math.round((b + 0.01 * Math.min(gap, 36) * (total += ahead[k])) * 10) / 10);
}

export type Change = "up" | "down" | "";

/** Did two months running land far from what had been forecast for them, on the same side? */
export function far(actual: number[], expected: number[], margin: number): Change {
  const gap = actual.map((v, k) => v - expected[k]);
  const big = gap.every((g, k) => Math.abs(g) > Math.max(margin, 5) && Math.abs(g) > 0.3 * expected[k]);
  return !big || Math.sign(gap[0]) !== Math.sign(gap[1]) ? "" : gap[0] > 0 ? "up" : "down";
}

/** Every method's forecasts as made at month `cut`, kept because the warning check asks for them again. */
type Tests = Map<number, number[][]>;
function tested(tests: Tests, q: number[], dates: string[], cut: number): number[][] {
  let made = tests.get(cut);
  if (!made) {
    const past = q.slice(0, cut), factors = monthFactors(q, dates, cut);
    made = METHODS.map((m) => (m.need <= cut ? run(m.rule, past, dates[0], factors, HORIZON) : []));
    tests.set(cut, made);
  }
  return made;
}

/**
 * Tests every method on the first `end` months of one medicine the way it is used (earlier months only,
 * up to 6 ahead), then forecasts with the one that missed least, or the best five where demand is noisy.
 */
function fit(q: number[], dates: string[], end: number, tests: Tests): Omit<Choice, "changed" | "between" | "later"> {
  const first = Math.max(3, end - 12); // first cutoff; every method is scored on the same ones
  const usable = METHODS.map((_, i) => i).filter((i) => METHODS[i].need <= first);
  const error = METHODS.map(() => 0);
  let count = 0;
  for (let cut = first; cut < end; cut++) {
    const made = tested(tests, q, dates, cut), steps = Math.min(HORIZON, end - cut);
    count += steps;
    for (const i of usable) for (let k = 0; k < steps; k++) error[i] += Math.abs(made[i][k] - q[cut + k]);
  }
  const ranked = [...usable].sort((a, b) => error[a] - error[b]);
  const scores = ranked.map((i) => ({ name: METHODS[i].name, error: error[i] / count }));
  const typical = mean(q.slice(first, end));
  const noisy = end >= 24 && scores[0].error > NOISY * typical; // under two years, the tests are too few to say
  const used = ranked.slice(0, noisy ? BLEND : 1);
  const parts = used.map((i) => METHODS[i].name);
  // test the forecast that will actually be shown, for its typical miss and its margin
  const short: number[][] = Array.from({ length: HORIZON }, () => []);
  let missed = 0;
  for (let cut = first; cut < end; cut++) {
    const made = tested(tests, q, dates, cut);
    let over = 0;
    together(used.map((i) => made[i])).slice(0, end - cut).forEach((p, k) => {
      missed += Math.abs(p - q[cut + k]);
      short[k].push((over += q[cut + k] - p));
    });
  }
  if (noisy) scores.unshift({ name: COMBINED, error: missed / count });
  const factors = monthFactors(q, dates, end);
  return {
    buffer: safety(short, missed / count),
    method: scores[0].name,
    parts,
    scores,
    typical,
    forecast: forecastOf(parts, q.slice(0, end), dates[0], factors, HORIZON).map((p) => Math.round(p * 10) / 10),
    factors: end >= 12 ? factors : null,
  };
}

/**
 * Looked for at each of the last 3 months, so the warning stays up while the forecast catches up.
 * Must match Model.Changed in server/forecast.go.
 */
function changed(q: number[], dates: string[], tests: Tests): Change {
  for (let end = q.length; end > q.length - 3 && end - 2 >= MIN_MONTHS; end--) {
    const then = fit(q, dates, end - 2, tests);
    const side = far(q.slice(end - 2, end), then.forecast, then.buffer[0]);
    if (side) return side;
  }
  return "";
}

/**
 * Every medicine on its own. `from` (YYYY-MM, the current month) is where the forecast starts when the
 * records stop before it: the same method is run forward across the months between.
 */
export function analyse(data: Pick<Monthly, "months" | "series">, from?: string): Result | null {
  const { months, series } = data;
  const n = months.length;
  if (n < MIN_MONTHS || !Object.keys(series).length) return null;
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const last = index(months[n - 1]);
  const gap = from ? Math.max(0, index(from) - last - 1) : 0;
  const medicines: Record<string, Choice> = {};
  for (const [name, whole] of Object.entries(series)) {
    const start = startOf(whole);
    const q = whole.slice(start), dates = months.slice(start);
    const tests: Tests = new Map();
    const best = fit(q, dates, q.length, tests);
    const all = forecastOf(best.parts, q, dates[0], monthFactors(q, dates, q.length), gap + REACH).map((p) => Math.round(p * 10) / 10);
    medicines[name] = {
      ...best,
      between: all.slice(0, gap),
      forecast: all.slice(gap, gap + HORIZON),
      later: all.slice(gap),
      buffer: widen(best.buffer, all.slice(gap), gap),
      changed: gap <= 3 ? changed(q, dates, tests) : "", // older than that and it is no longer "lately"
    };
  }
  const named = (start: number, length: number) => Array.from({ length }, (_, k) => ym(start + k));
  return { cutoffs: Math.min(12, n - 3), medicines, gap, between: named(last + 1, gap), months: named(last + 1 + gap, HORIZON) };
}

/** The month where many medicine names stop and many new ones start: a sign the file changed how it writes them. */
export function renamed(months: string[], series: Record<string, number[]>) {
  const stop = months.map(() => 0), start = months.map(() => 0);
  const all = Object.values(series);
  for (const q of all) {
    const first = q.findIndex((v) => v > 0);
    if (first < 0) continue;
    start[first]++;
    let last = q.length - 1;
    while (q[last] <= 0) last--;
    if (last + 1 < q.length) stop[last + 1]++;
  }
  let found: { month: string; stopped: number; started: number } | null = null;
  const enough = Math.max(3, 0.2 * all.length);
  for (let i = 1; i < months.length; i++)
    if (Math.min(stop[i], start[i]) >= Math.max(enough, found ? Math.min(found.stopped, found.started) : 0))
      found = { month: months[i], stopped: stop[i], started: start[i] };
  return found;
}
