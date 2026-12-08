// Forecasts from a visitor's own CSV. Everything runs in the browser, so no rows leave the device.
// No country or season is assumed: busy months are learned from the file itself.
// No imports, so test/yourData.test.mjs can load it straight into Node.

export type DateOrder = "ymd" | "dmy" | "mdy";
/** `wide` lists the medicine columns of a file laid out one column per medicine; empty for one row per medicine and date. */
export type Columns = { date: number; medicine: number; quantity: number; wide: number[]; disease?: number; facility?: number };

/** Text of a CSV as saved by Excel and others: UTF-8, UTF-16 ("Unicode text") or the older Windows encoding. */
export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("That is an old-style Excel file (.xls). In Excel, use Save As and pick .xlsx or CSV.");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Comma, semicolon, tab or | separated, with quoted fields. A BOM, blank lines and title lines above the headings are dropped. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const head = s.split("\n", 10).join("\n");
  const sep = [",", ";", "\t", "|"].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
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
  return tidy(rows, sep !== ",");
}

/** Rows of cells, from a CSV or a workbook, made into the shape the rest of this file reads. */
export function tidy(rows: string[][], dotted = false): string[][] {
  const filled = rows.filter((r) => r.some((f) => f.trim()));
  const header = filled.findIndex((r) => r.filter((f) => f.trim()).length >= 2);
  const table = filled.slice(Math.max(0, header));
  return unpivot(withDate(plainDates(dotted ? dotThousands(table) : table)));
}

/** Lower case without accents, to compare headings and month names in any of the languages read. */
const bare = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

const DATE_HEADING = /date|period|month|week|day|time|fecha|mois|mes|semaine|semana|tarehe|mwezi/;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** 202401, 20240105 and Excel's day numbers, as a date. */
function compact(v: string): string | null {
  const t = v.trim();
  const m = /^((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])?$/.exec(t);
  if (m) return m[3] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}`;
  const days = /^\d{5}(\.\d+)?$/.test(t) ? Math.floor(Number(t)) : 0;
  return days >= 32874 && days <= 73415 ? isoDay(Date.UTC(1899, 11, 30) + days * 864e5) : null; // 1990 to 2100
}

/** Only under a heading that says it holds dates, so quantities are never mistaken for them. */
function plainDates(rows: string[][]): string[][] {
  const columns = (rows[0] ?? []).map((h, i) => {
    const head = bare(h);
    // "monthly consumption" holds quantities, however its heading starts
    if (!DATE_HEADING.test(head) || (QUANTITY.some((re) => re.test(head)) && !/date|period|fecha|tarehe/.test(head))) return false;
    const v = rows.slice(1, 201).map((r) => (r[i] ?? "").trim()).filter(Boolean);
    return v.length > 0 && v.filter((x) => compact(x)).length >= 0.8 * v.length;
  });
  return columns.some(Boolean) ? rows.map((r, n) => r.map((v, i) => (n && columns[i] ? compact(v) ?? v : v))) : rows;
}

/** A table with the months across the top becomes one row per medicine and month. */
function unpivot(rows: string[][]): string[][] {
  if (rows.length < 2) return rows;
  const heads = rows[0].map((h) => compact(h) ?? h.trim());
  const dated = heads.map((_, i) => i).filter((i) => parseDate(heads[i], "dmy") || parseDate(heads[i], "mdy"));
  if (dated.length < 3 || dated.length < heads.length / 2) return rows;
  // 01/02/2024 could be read either way: the reading that gives more different months is the right one
  const monthsIn = (o: DateOrder) => new Set(dated.map((i) => parseDate(heads[i], o)?.slice(0, 2).join("-"))).size;
  const order: DateOrder = monthsIn("mdy") > monthsIn("dmy") ? "mdy" : "dmy";
  const others = heads.map((_, i) => i).filter((i) => !dated.includes(i));
  const words = others.filter((i) => rows.slice(1, 51).some((r) => (r[i] ?? "").trim() && !Number.isFinite(Number(cleanNumber(r[i])))));
  const named = (i: number) => !FACILITY.test(bare(heads[i])) && !IDENTIFIER.test(bare(heads[i]));
  const name = words.find((i) => named(i) && MEDICINE.some((re) => re.test(bare(heads[i])))) ?? words.find(named);
  if (name === undefined) return rows;
  const kept = words.filter((i) => i !== name);
  // weeks across the top must still be shared between months: week codes are kept as written
  const first = dated.map((i) => parseDate(heads[i], order)!).map(([y, m, d]) => Date.UTC(y, m - 1, d));
  const weekly = first.slice(1).every((t, k) => t - first[k] === 7 * 864e5);
  const long = [[weekly ? "Week commencing" : "Date", "Medicine", ...kept.map((i) => rows[0][i]), "Quantity"]];
  for (const r of rows.slice(1)) {
    if (/^(grand |sub ?)?total/i.test((r[name] ?? "").trim())) continue;
    for (const i of dated) {
      const date = parseDate(heads[i], order);
      const written = date && (weekCode(heads[i]) === null ? isoDay(Date.UTC(date[0], date[1] - 1, date[2])) : heads[i]);
      if (written && (r[i] ?? "").trim()) long.push([written, r[name] ?? "", ...kept.map((k) => r[k] ?? ""), r[i]]);
    }
  }
  return long;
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
  const year = find(/^(year|annee|ano|mwaka)$/i), month = find(/^(month|mois|mes|mwezi)$/i);
  const dated = (rows[1] ?? []).some((v) => parseDate(v, "dmy") || parseDate(v, "mdy"));
  if (year < 0 || month < 0 || dated) return rows;
  return rows.map((r, i) => {
    const m = (r[month] ?? "").trim();
    const named = monthNamed(m);
    return [...r, i ? `${(r[year] ?? "").trim()}-${named || m}` : "Year-month"];
  });
}

// headings in English, French, Spanish, Portuguese and Swahili, accents removed
const MEDICINE = [/^(medicine|drug|medication)( name)?$/, /medicine|drug|medication|product|item|data ?element|medicament|medicamento|produit|producto|dawa/, /^data( name)?$/, /^name[ _]?\d*$/];
const FACILITY = /^hf([ _]|$)|facility|health unit|org(anisation|anization)? ?unit|orgunit|clinic|\bsite\b|hospital|branch|practice|district|etablissement|establecimiento|kituo/;
const IDENTIFIER = /(id|uid|code)$/; // "dataelementid" beside "dataelementname"
// columns that are never a medicine in a one-column-per-medicine file ("folic acid" must stay)
const NOT_A_COLUMN = /(^|[ _-])(id|uid|pk|code|lat|lon|long|latitude|longitude)$|[a-z](ID|Id)$/;
const ONLY_QUANTITY = /^(quantity|qty|consumption|consumed|issued|dispensed|sold|value|(quantity|qty)[ _](issued|dispensed|consumed|sold|used))$/;
const DATE = [/^date$/, /date|dispensed on|month|period|week|fecha|periodo|mois|semaine|semana|tarehe|mwezi|^data$/];
// what went out to patients comes first; "quantity received" or a balance must never be read as demand
const QUANTITY = [/issued|consum|dispensed|sold|dispense|vendu|distribue|entregado|zilizotolewa/, /quantity|qty|quantite|cantidad|quantidade|idadi|kiasi/, /packets|packs|units|boxes|count|\bitems\b|^value$|^total$|valeur|valor/, /amount|used/];
const NOT_DEMAND = /receiv|balance|on hand|opening|closing|stock|order|price|cost|strength|\bage\b|day|recu|solde|recib|average|\bavg\b|\bamc\b|loss|adjust|expir/;

function byName(header: string[], isNumber: (i: number) => boolean, isDate: (i: number) => boolean) {
  const taken: number[] = []; // "Dispensed Date" must not also be read as the quantity dispensed
  const heads = header.map(bare);
  const find = (names: RegExp[], ok: (h: string, i: number) => boolean = () => true) => {
    for (const n of names) {
      const i = heads.findIndex((h, at) => !taken.includes(at) && n.test(h) && ok(h, at));
      if (i >= 0) return taken.push(i), i;
    }
    return -1;
  };
  return {
    date: find(DATE, (_, i) => isDate(i)), // DHIS2 calls its item column "Data", Portuguese for date
    medicine: find(MEDICINE, (h, i) => !isNumber(i) && !IDENTIFIER.test(h)), // "gi_drugs" holding counts is not a name column
    quantity: find(QUANTITY, (h, i) => !NOT_DEMAND.test(h) && isNumber(i)),
    disease: find([/^(disease|diagnosis|condition|indication)$/]),
  };
}

// "2,5" is two and a half (European); "1,200" is twelve hundred
const cleanNumber = (v: string) => v.trim().replace(/^(-?\d+),(\d{1,2})$/, "$1.$2").replace(/[, ](?=\d{3}\b)/g, "");
const NOT_A_MEDICINE = /^(year|month|day|week|hour|id|no\.?|total|age|.*\b(code|id|number|no\.?|phone))$/i;
/** As the quantity column: the file has none, and every row is one unit given out. */
export const COUNT_ROWS = -2;

/** Which column is which, from the header names checked against what the columns hold. -1 where nothing fits. */
export function guessColumns(rows: string[][]): Columns {
  const header = rows[0];
  const share = (i: number, ok: (v: string) => boolean) => {
    const v = rows.slice(1, 201).map((r) => (r[i] ?? "").trim()).filter(Boolean);
    return v.length ? v.filter(ok).length / v.length : 0;
  };
  const isDate = (i: number) => share(i, (v) => !!(parseDate(v, "dmy") || parseDate(v, "mdy"))) >= 0.8;
  const isNumber = (i: number) => share(i, (v) => Number.isFinite(Number(cleanNumber(v)))) >= 0.8;
  let { date, medicine, quantity, disease } = byName(header, isNumber, isDate);
  if (date < 0) date = header.findIndex((_, i) => isDate(i));
  // no column holds readable dates: keep the likely one, so the page can say what is wrong with it
  if (date < 0) date = header.findIndex((h, i) => i !== medicine && i !== quantity && DATE.some((re) => re.test(bare(h))));
  const numbers = header.map((_, i) => i).filter((i) => i !== date && isNumber(i) && !NOT_A_MEDICINE.test(header[i].trim()) && !NOT_A_COLUMN.test(header[i].trim()));
  // a plain "consumption" or "quantity" column means one row per medicine: ask which column names them
  const long = quantity >= 0 && ONLY_QUANTITY.test(bare(header[quantity]));
  if (medicine < 0 && !long && numbers.length >= 2) return { date, medicine: -1, quantity: -1, wide: numbers };
  if (quantity < 0 && numbers.length === 1 && !NOT_DEMAND.test(bare(header[numbers[0]]))) quantity = numbers[0];
  // a log with one line each time something was given out, and no numbers at all
  if (quantity < 0 && !numbers.length && date >= 0 && medicine >= 0) quantity = COUNT_ROWS;
  return { date, medicine, quantity, wide: [], ...(disease >= 0 && { disease }) };
}

/** Month names, long and short, in the languages read. A word meaning two different months is not used. */
const MONTH_WORDS = (() => {
  const found = new Map<string, number>(), unclear = new Set<string>();
  const add = (word: string, m: number) => {
    const w = bare(word).replace(/\.$/, "");
    if ((found.get(w) ?? m) !== m) unclear.add(w);
    found.set(w, m);
  };
  for (const locale of ["en", "en-GB", "fr", "es", "pt", "de", "it", "sw"])
    for (const month of ["long", "short"] as const) {
      const format = new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" });
      for (let m = 0; m < 12; m++) add(format.format(Date.UTC(2024, m, 15)), m + 1);
    }
  add("sept", 9);
  for (const w of unclear) found.delete(w);
  return found;
})();
const monthNamed = (text: string) => MONTH_WORDS.get(bare(text).replace(/\.$/, "")) ?? 0;

/** The Monday of a week written 2024W5, 2024-W05 or W5 2024, as a time. */
function weekCode(text: string): number | null {
  const a = /^(\d{4})[- ]?W(\d{1,2})$/i.exec(text.trim()), b = /^W(?:eek)? ?(\d{1,2})[- ](\d{4})$/i.exec(text.trim());
  const year = Number(a?.[1] ?? b?.[2]), week = Number(a?.[2] ?? b?.[1]);
  if (!(year >= 1990 && year <= 2100 && week >= 1 && week <= 53)) return null;
  const fourth = new Date(Date.UTC(year, 0, 4)); // always in week 1
  return fourth.getTime() + ((week - 1) * 7 - ((fourth.getUTCDay() + 6) % 7)) * 864e5;
}

/** [year, month 1-12, day], or null when the text is not a date in that order. */
export function parseDate(text: string, order: DateOrder): [number, number, number] | null {
  const week = weekCode(text);
  if (week !== null) {
    const d = new Date(week);
    return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  }
  // "5 de enero de 2024" and "1er mars 2024" are dates too
  const p = text.trim().split(/[ T](?=\d{1,2}:)/)[0].replace(/\bde[l]? /g, "").replace(/\b1er\b/g, "1").split(/[-/. ]+/);
  const named = monthNamed;
  // a month on its own: 2024-03, 03/2024, Mar 2024, Mar-24. Not 03/24, which could be a day and a month
  if (p.length === 2) {
    if (/^\d{4}$/.test(p[0])) p.push("1");
    else if (named(p[0]) || /^\d{4}$/.test(p[1])) p.splice(0, 2, "1", String(named(p[0]) || Number(p[0])), p[1]);
  }
  if (p.length !== 3) return null;
  let y: string, m: number, d: number;
  if (p[0].length === 4) [y, m, d] = [p[0], Number(p[1]) || named(p[1]), Number(p[2])]; // unambiguous in any order
  else if (order === "ymd") return null;
  else if (named(p[1])) [d, m, y] = [Number(p[0]), named(p[1]), p[2]]; // 8-Jan-2024
  else if (named(p[0])) [m, d, y] = [named(p[0]), Number(p[1].replace(",", "")), p[2]]; // Jan 8, 2024
  else if (p.length === 3 && p[0] === "1" && !Number.isNaN(Number(p[1])) && text.trim().split(/[-/. ]+/).length === 2) [d, m, y] = [1, Number(p[1]), p[2]];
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
  const times = new Map<string, number>(); // a large export repeats the same few dates many thousand times
  for (const v of values) times.set(v, (times.get(v) ?? 0) + 1);
  const distinct = [...times.keys()];
  const read = (o: DateOrder) => distinct.reduce((n, v) => n + (parseDate(v, o) ? times.get(v)! : 0), 0);
  const scores = (["ymd", "dmy", "mdy"] as const).map((o) => [o, read(o)] as const);
  const best = Math.max(...scores.map(([, n]) => n));
  if (!best) return [];
  const top = scores.filter(([, n]) => n === best).map(([o]) => o);
  if (top.includes("ymd")) return ["ymd"]; // all-ISO files read the same in every order
  // nothing to ask when both orders give the same dates, as with 8-Jan-2024
  if (top.length === 2 && distinct.every((v) => String(parseDate(v, "dmy")) === String(parseDate(v, "mdy")))) return ["dmy"];
  // monthly totals dated the 1st: only one order gives that, the other would cram years into Januaries
  const firsts = top.filter((o) => distinct.every((v) => (parseDate(v, o)?.[2] ?? 1) === 1));
  return firsts.length === 1 && distinct.length >= 3 ? firsts : top;
}

export type Monthly = {
  months: string[]; // YYYY-MM, no gaps
  series: Record<string, number[]>; // medicine -> quantity per month
  skipped: number[]; // file row numbers that could not be read
  partial: string | null; // last month, when its records stop well before it ends
  stray: { rows: number; months: string[] }; // dates more than a year away from the rest, almost always typos
  diseases: Record<string, Record<string, number>>; // medicine -> disease -> total quantity, when the file names diseases
  gaps: number; // monthly figures never reported, in a file that writes 0 when nothing was given out
  filled: Record<string, number[]>; // medicine -> the months (by position) filled in for those
};

const ym = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;

/**
 * Totals per medicine per calendar month. A month with no rows counts as 0, except in a file of monthly
 * totals that writes its zeros: there a missing figure was not reported, and `fill` uses the usual amount.
 */
export function monthly(rows: string[][], cols: Columns, order: DateOrder, dropPartial: boolean, fill = true): Monthly {
  // where several facilities are added together, a month one of them sent nothing is filled before adding
  const active = new Map<string, Set<number>>(); // facility -> months it sent anything
  const sites = new Map<string, Map<string, Map<number, number>>>(); // medicine -> facility -> month -> quantity
  let figures = 0, zeros = 0;
  const dates = new Map<string, [number, number, number] | null>();
  const dated = (text: string) => {
    if (!dates.has(text)) dates.set(text, parseDate(text, order));
    return dates.get(text)!;
  };
  const names = new Map<string, string>(); // lower case -> first spelling seen
  const skipped: number[] = [];
  const days = new Set<number>();
  const ill: { key: string; disease: string; at: number; qty: number }[] = [];
  const found = new Map<number, { rows: number; lastDay: number }>(); // per month in the file
  const heading = bare(rows[0][cols.date] ?? "");
  const weekly = /week|semaine|semana|\bwk\b/.test(heading), ending = /end/.test(heading);
  /** The months a row's quantity belongs to. A week is shared by its days, or 5-week months would look busy. */
  const spread = (text: string, date: [number, number, number]) => {
    if (!weekly && weekCode(text) === null) return [{ at: date[0] * 12 + date[1] - 1, day: date[2], share: 1 }];
    const start = Date.UTC(date[0], date[1] - 1, date[2]) - (ending && weekCode(text) === null ? 6 * 864e5 : 0);
    const parts: { at: number; day: number; share: number }[] = [];
    for (let k = 0; k < 7; k++) {
      const d = new Date(start + k * 864e5), at = d.getUTCFullYear() * 12 + d.getUTCMonth();
      let part = parts.find((p) => p.at === at);
      if (!part) parts.push((part = { at, day: 0, share: 0 }));
      part.day = d.getUTCDate();
      part.share += 1 / 7;
    }
    return parts;
  };
  rows.slice(1).forEach((r, i) => {
    const date = dated(r[cols.date] ?? "");
    // [medicine, quantity] pairs on this row; in a one-column-per-medicine file a blank cell means none
    const pairs = cols.wide.length
      ? cols.wide.map((c) => [rows[0][c], r[c] ?? ""]).filter(([, v]) => v.trim())
      : [[r[cols.medicine] ?? "", cols.quantity === COUNT_ROWS ? "1" : r[cols.quantity] ?? ""]];
    let bad = !date;
    for (const [medicine, value] of date ? pairs : []) {
      const name = medicine.trim();
      const raw = cleanNumber(value);
      const qty = raw ? Number(raw) : NaN;
      if (!name || !(qty >= 0 && qty <= 1e9)) { bad = true; continue; }
      figures++;
      if (!qty) zeros++;
      const key = name.toLowerCase();
      if (!names.has(key)) names.set(key, name);
      const site = (r[cols.facility ?? -1] ?? "").trim();
      const mine = sites.get(key) ?? new Map<string, Map<number, number>>();
      sites.set(key, mine);
      const per = mine.get(site) ?? new Map<number, number>();
      mine.set(site, per);
      const disease = cols.wide.length ? "" : (r[cols.disease ?? -1] ?? "").trim();
      for (const { at, day, share } of spread(r[cols.date], date!)) {
        per.set(at, (per.get(at) ?? 0) + qty * share);
        if (cols.facility !== undefined) active.set(site, (active.get(site) ?? new Set()).add(at));
        days.add(day);
        if (disease) ill.push({ key, disease, at, qty: qty * share });
        const seen = found.get(at) ?? { rows: 0, lastDay: 0 };
        found.set(at, { rows: seen.rows + 1, lastDay: Math.max(seen.lastDay, day) });
      }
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
  // monthly totals with zeros written out (1 figure in 100 or more): a stock report rather than a log
  const report = !cols.wide.length && days.size <= 3 && zeros >= Math.max(1, 0.01 * figures);
  const several = cols.facility !== undefined;
  let gaps = 0;
  const filled: Record<string, number[]> = {};
  for (const [key, mine] of [...sites].sort(([a], [b]) => a.localeCompare(b))) {
    const q = Array<number>(length).fill(0), made = Array<number>(length).fill(0), blank = new Set<number>(), seen = new Set<number>();
    let inRange = false;
    for (const [site, per] of mine) {
      const reported = [...per.keys()];
      if (reported.some((at) => at >= first && at <= last)) inRange = true;
      const newest = Math.max(...reported), known: number[] = [];
      let quiet = 0;
      for (let i = 0; i < length; i++) {
        const value = per.get(first + i);
        if (value !== undefined) {
          q[i] += value;
          seen.add(i);
          known.push(value);
          quiet = 0;
          continue;
        }
        // among several facilities, one that reported other things that month simply gave out none of this
        if (several && active.get(site)!.has(first + i)) {
          if (known.length) known.push(0);
          quiet = 0;
          continue;
        }
        // not before its first report, and not for ever after: it may have stopped, or been withdrawn
        if (!report || !known.length || (++quiet > 6 && (several || first + i > newest))) continue;
        gaps++;
        blank.add(i);
        if (!fill) continue;
        const usual = known.slice(-6).sort((a, b) => a - b);
        // added up over many facilities, the average is what keeps the total right
        const amount = several ? mean(usual) : (usual[(usual.length - 1) >> 1] + usual[usual.length >> 1]) / 2;
        q[i] += amount;
        made[i] += amount;
      }
    }
    if (!inRange) continue; // only in stray rows
    const name = names.get(key)!;
    series[name] = q;
    // a month is an estimate when nobody reported it, or more than a tenth of it was filled in
    const estimates = [...blank].filter((i) => !seen.has(i) || made[i] > 0.1 * q[i]).sort((a, b) => a - b);
    if (fill && estimates.length) filled[name] = estimates;
  }
  const diseases: Monthly["diseases"] = {};
  for (const { key, disease, at, qty } of ill) {
    const name = names.get(key)!;
    if (at < first || at > end || !series[name]) continue;
    const per = (diseases[name] ??= {});
    per[disease] = (per[disease] ?? 0) + qty;
  }
  return { months: Array.from({ length }, (_, i) => ym(first + i)), series, skipped, partial, stray: { rows: size(strays), months: strays.map(ym) }, diseases, gaps, filled };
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

const middle = (n: number): Rule => (h) => {
  const v = h.slice(-n).sort((a, b) => a - b);
  return (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2;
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
  // a one-off spike does not move a middle value
  { name: "Middle value of the last 6 months", need: 6, reads: back(6), rule: middle(6) },
  { name: "Middle value of the last 12 months", need: 12, reads: back(12), rule: middle(12) },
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

/** Which days of the week (Sunday first) count when a month's total follows the days it is open. */
export type Calendar = { name: string; week: number[] };
const CALENDARS: Calendar[] = [
  { name: "Monday to Friday", week: [0, 1, 1, 1, 1, 1, 0] },
  { name: "Monday to Friday and half of Saturday", week: [0, 1, 1, 1, 1, 1, 0.5] },
  { name: "Monday to Saturday", week: [0, 1, 1, 1, 1, 1, 1] },
  { name: "every day of the week", week: [1, 1, 1, 1, 1, 1, 1] },
];

/** A month's open days against those of an average month: about 1, or exactly 1 with no calendar. */
function openDays(month: string, week: number[] | null): number {
  if (!week) return 1;
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1;
  let open = 0;
  for (let d = new Date(Date.UTC(y, m, 1)); d.getUTCMonth() === m; d.setUTCDate(d.getUTCDate() + 1)) open += week[d.getUTCDay()];
  return open / ((sum(week) * 30.4375) / 7);
}

/**
 * The calendar the file as a whole follows: the one that makes its monthly total jump clearly less
 * (10% less) once divided out. Needs a year and a half; the biggest jumps are left out of the count.
 */
export function findCalendar(months: string[], series: Record<string, number[]>): Calendar | null {
  if (months.length < 18) return null;
  const total = months.map((_, t) => Object.values(series).reduce((a, q) => a + q[t], 0));
  const rough = (week: number[] | null) => {
    const level = total.map((v, t) => Math.log1p(v / openDays(months[t], week)));
    const jumps = level.slice(1).map((v, i) => Math.abs(v - level[i])).sort((a, b) => a - b);
    return sum(jumps.slice(0, Math.ceil(jumps.length * 0.9)));
  };
  let best: Calendar | null = null, least = 0.9 * rough(null);
  for (const c of CALENDARS) {
    const r = rough(c.week);
    if (r < least) [best, least] = [c, r];
  }
  return best;
}

export type Input = { lag: number; month: string; quantity: number; forecast: boolean };

/**
 * One medicine's quantity `ahead` months past the first forecast month, by the methods chosen for it
 * (`parts`), with some of the months they read replaced (`edits`, by months back). No edits = the forecast.
 */
export function whatIf(parts: string[], months: string[], series: number[], ahead: number, edits: Record<number, number> = {}, calendar: Calendar | null = null) {
  const methods = parts.map(method);
  const start = startOf(series);
  const dates = months.slice(start);
  const q = series.slice(start).map((v, i) => v / openDays(dates[i], calendar?.week ?? null));
  const factors = monthFactors(q, dates, q.length);
  const histories = methods.map((m) => [...q, ...run(m.rule, q, dates[0], factors, ahead)]);
  const length = q.length + ahead;
  const first = Number(dates[0].slice(0, 4)) * 12 + Number(dates[0].slice(5, 7)) - 1;
  const inputs: Input[] = [...new Set(methods.flatMap((m) => m.reads))]
    .sort((a, b) => a - b)
    .filter((lag) => lag <= length)
    .map((lag) => {
      const month = ym(first + length - lag);
      const quantity = mean(histories.map((h) => h[length - lag])) * openDays(month, calendar?.week ?? null);
      return { lag, month, quantity: Math.round(quantity * 10) / 10, forecast: length - lag >= q.length };
    });
  const values = methods.map((m, i) => {
    const h = histories[i];
    for (const { lag, month } of inputs) if (lag in edits) h[length - lag] = edits[lag] / openDays(month, calendar?.week ?? null);
    return Math.max(0, m.rule(h, dates[0], factors));
  });
  return { value: Math.round(mean(values) * openDays(ym(first + length), calendar?.week ?? null) * 10) / 10, inputs };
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
  calendar: Calendar | null; // when the file's totals follow the number of open days in a month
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
function fit(q: number[], dates: string[], end: number, tests: Tests, filled: Set<number>): Omit<Choice, "changed" | "between" | "later"> {
  const first = Math.max(3, end - 12); // first cutoff; every method is scored on the same ones
  const usable = METHODS.map((_, i) => i).filter((i) => METHODS[i].need <= first);
  const error = METHODS.map(() => 0);
  // months filled in for missing reports are not evidence, so no method is judged on them
  const judged = Array.from({ length: end }, (_, t) => !filled.has(t));
  if (!judged.slice(first).some(Boolean)) judged.fill(true);
  let count = 0;
  for (let cut = first; cut < end; cut++) {
    const made = tested(tests, q, dates, cut), steps = Math.min(HORIZON, end - cut);
    for (let k = 0; k < steps; k++) {
      if (!judged[cut + k]) continue;
      count++;
      for (const i of usable) error[i] += Math.abs(made[i][k] - q[cut + k]);
    }
  }
  const ranked = [...usable].sort((a, b) => error[a] - error[b]);
  const scores = ranked.map((i) => ({ name: METHODS[i].name, error: error[i] / count }));
  const typical = mean(q.slice(first, end).filter((_, i) => judged[first + i]));
  const noisy = end >= 24 && scores[0].error > NOISY * typical; // under two years, the tests are too few to say
  const used = ranked.slice(0, noisy ? BLEND : 1);
  const parts = used.map((i) => METHODS[i].name);
  // test the forecast that will actually be shown, for its typical miss and its margin
  const short: number[][] = Array.from({ length: HORIZON }, () => []);
  let missed = 0;
  for (let cut = first; cut < end; cut++) {
    const made = tested(tests, q, dates, cut);
    let over = 0, whole = true;
    together(used.map((i) => made[i])).slice(0, end - cut).forEach((p, k) => {
      if (!judged[cut + k]) return void (whole = false); // a total over a missing month is unknown
      missed += Math.abs(p - q[cut + k]);
      over += q[cut + k] - p;
      if (whole) short[k].push(over);
    });
  }
  if (noisy) scores.unshift({ name: COMBINED, error: missed / count });
  const factors = monthFactors(q, dates, end);
  return {
    // with gaps, a period may never have been reported in full: it still gets the least margin
    buffer: safety(filled.size ? short.map((v) => (v.length ? v : [0])) : short, missed / count),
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
function changed(q: number[], dates: string[], tests: Tests, filled: Set<number>): Change {
  for (let end = q.length; end > q.length - 3 && end - 2 >= MIN_MONTHS; end--) {
    if (filled.has(end - 1) || filled.has(end - 2)) continue;
    const then = fit(q, dates, end - 2, tests, filled);
    const side = far(q.slice(end - 2, end), then.forecast, then.buffer[0]);
    if (side) return side;
  }
  return "";
}

/**
 * Each medicine is fitted on its own; only the calendar is chosen from the file as a whole. `from` (YYYY-MM, the current month) is where the forecast starts when the
 * records stop before it: the same method is run forward across the months between.
 */
export function analyse(data: Pick<Monthly, "months" | "series"> & Partial<Pick<Monthly, "filled">>, from?: string): Result | null {
  const { months, series } = data;
  const n = months.length;
  if (n < MIN_MONTHS || !Object.keys(series).length) return null;
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const last = index(months[n - 1]);
  const gap = from ? Math.max(0, index(from) - last - 1) : 0;
  const calendar = findCalendar(months, series);
  const open = Array.from({ length: n + gap + REACH }, (_, i) => openDays(ym(index(months[0]) + i), calendar?.week ?? null));
  const medicines: Record<string, Choice> = {};
  for (const [name, whole] of Object.entries(series)) {
    const start = startOf(whole);
    const dates = months.slice(start);
    // everything is judged per open day, and turned back into month totals at the end
    const q = whole.slice(start).map((v, i) => v / open[start + i]);
    const tests: Tests = new Map();
    const filled = new Set((data.filled?.[name] ?? []).map((t) => t - start));
    const best = fit(q, dates, q.length, tests, filled);
    const all = forecastOf(best.parts, q, dates[0], monthFactors(q, dates, q.length), gap + REACH).map((p, k) => Math.round(p * open[n + k] * 10) / 10);
    medicines[name] = {
      ...best,
      factors: best.factors && monthFactors(whole.slice(start), dates, dates.length), // busy months as recorded
      between: all.slice(0, gap),
      forecast: all.slice(gap, gap + HORIZON),
      later: all.slice(gap),
      buffer: widen(best.buffer, all.slice(gap), gap),
      changed: gap <= 3 ? changed(q, dates, tests, filled) : "", // older than that and it is no longer "lately"
    };
  }
  const named = (start: number, length: number) => Array.from({ length }, (_, k) => ym(start + k));
  return { cutoffs: Math.min(12, n - 3), calendar, medicines, gap, between: named(last + 1, gap), months: named(last + 1 + gap, HORIZON) };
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

/** A column naming several facilities, when the file has one, so one can be forecast on its own. */
export function facilities(rows: string[][], cols: Columns): { column: number; names: string[] } | null {
  const column = rows[0].findIndex((h, i) => i !== cols.date && i !== cols.medicine && i !== cols.quantity && !cols.wide.includes(i)
    && FACILITY.test(bare(h)) && !IDENTIFIER.test(bare(h)) && !/type|level|category|owner/.test(bare(h)));
  if (column < 0) return null;
  const names = [...new Set(rows.slice(1).map((r) => (r[column] ?? "").trim()).filter(Boolean))].sort();
  return names.length > 1 && names.length <= 5000 ? { column, names } : null;
}
