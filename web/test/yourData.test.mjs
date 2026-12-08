// node --test web/test/   (Node 22.18+ reads the .ts file directly). All data here is made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analyse, dateOrders, decode, guessColumns, monthly, parseCsv, parseDate, safety, whatIf, far, widen, COMBINED, renamed, findCalendar } from "../src/yourData.ts";

const load = (text, dropPartial = true) => {
  const rows = parseCsv(text);
  const cols = guessColumns(rows);
  const orders = dateOrders(rows.slice(1).map((r) => r[cols.date]));
  return { rows, cols, orders, data: monthly(rows, cols, orders[0], dropPartial) };
};

/** Three years of monthly figures with a peak in the given months (1-12). */
const seasonal = (peak, line) => {
  const out = [];
  for (let y = 2021; y <= 2023; y++)
    for (let m = 1; m <= 12; m++)
      for (const [name, base] of [["Oseltamivir", 40], ["Coartem", 90], ["ORS", 60]])
        out.push(line(y, m, name, Math.round(base * (peak.includes(m) ? 2 : 1) + ((y + m) % 3))));
  return out.join("\n");
};

test("US file: month/day/year, other column names, no season column", () => {
  const csv = "Drug Name,Qty,Dispense Date\n" + seasonal([12, 1, 2], (y, m, n, q) => `${n},${q},${m}/28/${y}`);
  const { orders, data } = load(csv);
  assert.deepEqual(orders, ["mdy"]);
  assert.equal(data.months.length, 36);
  const r = analyse(data);
  assert.match(r.medicines.Coartem.method, /time of year|last year/);
  assert.deepEqual(r.medicines.Coartem.factors.map((f, i) => (f >= 1.1 ? i + 1 : 0)).filter(Boolean), [1, 2, 12]);
  assert.deepEqual(r.months.slice(0, 2), ["2024-01", "2024-02"]);
  assert.ok(r.medicines.Coartem.forecast[0] > r.medicines.Coartem.forecast[4], "January is forecast busier than May");
});

test("Kenya file: day/month/year, semicolons, long rains", () => {
  const csv = "﻿Date;Medicine;Quantity\r\n" + seasonal([4, 5], (y, m, n, q) => `27/${m}/${y};${n};${q}\r`);
  const { orders, data } = load(csv);
  assert.deepEqual(orders, ["dmy"]);
  assert.equal(data.skipped.length, 0);
  assert.deepEqual(analyse(data).medicines.ORS.factors.map((f, i) => (f >= 1.1 ? i + 1 : 0)).filter(Boolean), [4, 5]);
});

test("dates that could be either way round are left to the visitor", () => {
  assert.deepEqual(dateOrders(["1/8/2021", "2/9/2021"]), ["dmy", "mdy"]);
  assert.deepEqual(parseDate("1/8/2021", "dmy"), [2021, 8, 1]);
  assert.deepEqual(parseDate("1/8/2021", "mdy"), [2021, 1, 8]);
  assert.deepEqual(dateOrders(["2024-03-01", "2024-04"]), ["ymd"]);
  assert.deepEqual(parseDate("8-Jan-24", "dmy"), [2024, 1, 8]);
  assert.deepEqual(parseDate("2024-01-08 14:30", "ymd"), [2024, 1, 8]);
  assert.equal(parseDate("31/2/2024", "dmy"), null);
  for (const v of ["Mar 2024", "March 2024", "Mar-24", "03/2024", "2024-03"]) assert.deepEqual(parseDate(v, "dmy"), [2024, 3, 1], v);
  for (const v of ["03/24", "13/2024", "Total 2024"]) assert.equal(parseDate(v, "dmy"), null, v);
  assert.deepEqual(dateOrders(["8-Jan-2024", "Mar 2024"]), ["dmy"]);
  assert.deepEqual(dateOrders(["Coartem", "ORS"]), []);
});

test("quoted fields, thousands, bad rows, gaps, unfinished month", () => {
  const csv = 'date,medicine,quantity\n2024-01-03,"Amox, 250mg","1,200"\n2024-01-20,"amox, 250mg",5\n2024-03-28,ORS,4\n2024-03-29,ORS,-1\nsoon,ORS,2\n2024-04-02,ORS,9\n';
  const { data } = load(csv);
  assert.deepEqual(data.months, ["2024-01", "2024-02", "2024-03"]);
  assert.deepEqual(data.series["Amox, 250mg"], [1205, 0, 0]);
  assert.deepEqual(data.skipped, [5, 6]);
  assert.equal(data.partial, "2024-04");
  assert.equal(load(csv, false).data.months.length, 4);
  assert.equal(analyse(data), null, "three months are too few");
});

test("columns are matched by name, each one once", () => {
  const guess = (...rows) => guessColumns(rows.map((r) => r.split("|")));
  assert.deepEqual(guess("Product Name|Dispensed Date|Units Dispensed", "ORS|1/28/2024|4"), { date: 1, medicine: 0, quantity: 2, wide: [] });
  assert.deepEqual(guess("Date Dispensed|Item|Amount Dispensed", "2024-01-03|ORS|4"), { date: 0, medicine: 1, quantity: 2, wide: [] });
  assert.deepEqual(guess("month|medicine|items", "2024-01|ORS|4"), { date: 0, medicine: 1, quantity: 2, wide: [] });
});

// header shapes copied from real public exports (a Serbian pharmacy and Connecticut's prescription monitor)
test("one column per medicine, unfamiliar headings", () => {
  const serbia = load("datum,M01AB,N05B,Year,Month,Weekday Name\n1/13/2014,8,16,2014,1,Friday\n2/14/2014,2,,2014,2,Friday\n");
  assert.deepEqual(serbia.cols, { date: 0, medicine: -1, quantity: -1, wide: [1, 2] });
  assert.deepEqual(serbia.data.series, { M01AB: [8, 2], N05B: [16, 0] });
  assert.equal(serbia.data.skipped.length, 0);
  const ct = load('"year","month","amphetamines","gi_drugs"\n"2023","2023-01-01T00:00:00.000","57,313","0"\n');
  assert.deepEqual(ct.cols.wide, [2, 3]);
  assert.deepEqual(ct.data.series.amphetamines, [57313]);
});

test("messy exports", () => {
  const body = (line) => Array.from({ length: 24 }, (_, i) => line(2022 + Math.floor(i / 12), (i % 12) + 1)).join("\n");
  const good = "date,medicine,quantity\n" + body((y, m) => `${y}-${m}-28,ORS,10`);
  const typo = load(good + "\n2033-01-05,ORS,3\n2002-01-05,Zinc,3").data;
  assert.equal(typo.months.length, 24);
  assert.deepEqual(typo.stray, { rows: 2, months: ["2002-01", "2033-01"] });
  assert.deepEqual(Object.keys(typo.series), ["ORS"]);
  assert.deepEqual(load("Datum;Medicine;Quantity\n28.1.2024;ORS;2,5").data.series.ORS, [2.5]);
  assert.equal(load("Kisumu Clinic export\nPrinted 1 Dec\n" + good).data.months.length, 24);
  assert.equal(load("year,month,medicine,quantity\n" + body((y, m) => `${y},${m},ORS,10`)).data.months.length, 24);
  assert.equal(load(good.replaceAll("\n", "\r")).data.months.length, 24);
  assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x41, 0])), "A");
  assert.equal(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), "café");
  assert.throws(() => decode(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /old-style Excel/);
  const added = analyse(load(good + "\n2023-10-28,New,50\n2023-11-28,New,52\n2023-12-28,New,51").data).medicines.New;
  assert.ok(added.forecast[0] > 20, "a medicine added three months ago is not forecast near zero");
});

test("safety margin grows with the period and is zero only when past tests never missed", () => {
  const rows = ["date,medicine,quantity"];
  for (let i = 0; i < 24; i++) rows.push(`${2022 + Math.floor(i / 12)}-${(i % 12) + 1},Flat,50`, `${2022 + Math.floor(i / 12)}-${(i % 12) + 1},Jumpy,${i % 5 === 0 ? 90 : 40}`);
  const { medicines } = analyse(load(rows.join("\n")).data);
  assert.deepEqual(medicines.Flat.buffer, [0, 0, 0, 0, 0, 0]);
  const b = medicines.Jumpy.buffer;
  assert.ok(b[0] > 0 && b.every((v, i) => i === 0 || v >= b[i - 1]), String(b));
});

test("safety margin matches the server's (TestBufferCoversPastShortfalls)", () => {
  const short = [Array(12).fill(2), Array(11).fill(4), Array(10).fill(8)];
  assert.deepEqual(safety(short, 86 / 33), [5.2, 8.8, 11.9]);
  assert.deepEqual(safety([[2], []], 1), [2, 2]);
});

test("a scenario with nothing changed is the forecast, and changing a month it reads moves it", () => {
  const months = Array.from({ length: 36 }, (_, i) => `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const series = {
    Seasonal: months.map((_, i) => 100 + (i % 12 === 0 ? 60 : 0) + ((i * 7) % 13)),
    Growing: months.map((_, i) => 10 + 3 * i),
    Late: months.map((_, i) => (i < 20 ? 0 : 40 + ((i * 11) % 9))),
    Jumpy: months.map((_, i) => (i % 5 === 0 ? 90 : 40)),
  };
  const { medicines } = analyse({ months, series });
  for (const [name, c] of Object.entries(medicines))
    for (let ahead = 0; ahead < 6; ahead++) {
      const { value, inputs } = whatIf(c.parts, months, series[name], ahead);
      assert.equal(value, c.forecast[ahead], `${name}, ${c.method}, ${ahead} ahead`);
      assert.ok(inputs.length > 0);
      const more = Object.fromEntries(inputs.map((i) => [i.lag, i.quantity + 50]));
      assert.ok(whatIf(c.parts, months, series[name], ahead, more).value > value, `${name} ignores its inputs`);
    }
});

test("warns when two months running land far from what was expected", () => {
  const months = Array.from({ length: 26 }, (_, i) => `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const steady = months.slice(0, 24).map((_, i) => 100 + ((i * 7) % 5));
  const run = (...end) => analyse({ months: months.slice(0, 24 + end.length), series: { x: [...steady, ...end] } }).medicines.x.changed;
  assert.equal(run(), "");
  assert.equal(run(30), "");
  assert.equal(run(30, 32), "down");
  assert.equal(run(250, 260), "up");
  assert.deepEqual([far([1, 1], [4, 4], 0), far([50, 150], [100, 100], 10)], ["", ""]);
});

test("the sample records load", () => {
  const { orders, data } = load(readFileSync(new URL("../../data/prescriptions.csv", import.meta.url), "utf8"));
  assert.deepEqual(orders, ["mdy"]);
  assert.equal(data.skipped.length, 0);
  const r = analyse(data);
  assert.equal(Object.keys(r.medicines).length, 10);
});

test("medicines with opposite seasons keep their own", () => {
  const out = ["date,medicine,quantity"];
  for (let y = 2021; y <= 2023; y++)
    for (let m = 1; m <= 12; m++)
      out.push(`${y}-${m},Antihistamine,${[6, 7].includes(m) ? 200 : 100}`, `${y}-${m},Antibiotic,${[12, 1].includes(m) ? 200 : 100}`);
  const { medicines } = analyse(load(out.join("\n")).data);
  const busy = (n) => medicines[n].factors.map((f, i) => (f >= 1.1 ? i + 1 : 0)).filter(Boolean);
  assert.deepEqual(busy("Antihistamine"), [6, 7]);
  assert.deepEqual(busy("Antibiotic"), [1, 12]);
});

test("diseases are totalled per medicine when the file names them", () => {
  const rows = parseCsv("Date,Medicine,Disease,Quantity\n2024-01-01,A,Malaria,5\n2024-02-01,a,Fever,3\n2024-03-01,A,Malaria,2\n2024-03-01,B,,4\n");
  const cols = guessColumns(rows);
  assert.equal(cols.disease, 2);
  assert.deepEqual(monthly(rows, cols, "ymd", true).diseases, { A: { Malaria: 7, Fever: 3 } });
});

test("dots between thousands, as written where commas mark decimals", () => {
  const { data } = load("Date;Medicine;Quantity\n01.01.2024;A;1.200\n01.02.2024;A;12.345,5\n01.03.2024;A;950\n");
  assert.deepEqual(data.series.A, [1200, 12345.5, 950]);
  assert.deepEqual(load("Date;Medicine;Quantity\n2024-01-01;A;1.5\n2024-02-01;A;1.250\n").data.series.A, [1.5, 1.25]);
  assert.deepEqual(load("Date,Medicine,Quantity\n2024-01-01,A,1.200\n2024-02-01,A,3\n").data.series.A, [1.2, 3]);
});

test("old records: the forecast starts at the current month, with more spare stock", () => {
  const months = Array.from({ length: 24 }, (_, i) => `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const data = { months, series: { A: months.map((_, i) => 100 + (i % 5)) } };
  const fresh = analyse(data, "2024-01"), old = analyse(data, "2026-12");
  assert.equal(fresh.gap, 0);
  assert.equal(fresh.months[0], "2024-01");
  assert.equal(old.gap, 35);
  assert.equal(old.months[0], "2026-12");
  assert.equal(old.between.length, 35);
  const a = old.medicines.A;
  assert.equal(a.between.length, 35);
  assert.equal(a.later.length, 24);
  assert.deepEqual(a.later.slice(0, 6), a.forecast);
  assert.equal(whatIf(a.parts, months, data.series.A, old.gap).value, a.forecast[0]);
  assert.ok(a.buffer[0] > fresh.medicines.A.buffer[0]);
  assert.deepEqual(widen([10, 20], [100, 50], 12), [22, 38]); // as TestForecastStartsThisMonth
});

test("noisy demand averages the best methods; steady demand keeps one", () => {
  const months = Array.from({ length: 36 }, (_, i) => `${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const noisy = months.map((_, i) => 50 + ((i * 37) % 41)), steady = months.map(() => 100);
  const r = analyse({ months, series: { noisy, steady } });
  const { medicines } = r;
  assert.equal(medicines.noisy.method, COMBINED);
  assert.ok(medicines.noisy.parts.length > 1);
  assert.equal(medicines.steady.parts.length, 1);
  for (const name of ["noisy", "steady"]) {
    const c = medicines[name], q = name === "noisy" ? noisy : steady;
    c.forecast.forEach((v, k) => assert.equal(whatIf(c.parts, months, q, k, {}, r.calendar).value, v));
  }
});

test("notices when medicine names change partway through a file", () => {
  const months = ["2025-01", "2025-02", "2025-03", "2025-04"];
  const old = [5, 5, 0, 0], fresh = [0, 0, 5, 5];
  assert.deepEqual(renamed(months, { a: old, b: old, c: old, A: fresh, B: fresh, C: fresh }), { month: "2025-03", stopped: 3, started: 3 });
  assert.equal(renamed(months, { a: old, b: [5, 5, 5, 5], c: fresh }), null);
});

test("notices when totals follow the number of working days, and allows for it", () => {
  const months = Array.from({ length: 36 }, (_, i) => `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  const weekdays = (m) => {
    const [y, mo] = m.split("-").map(Number);
    let n = 0;
    for (let d = 1; d <= new Date(Date.UTC(y, mo, 0)).getUTCDate(); d++) n += new Date(Date.UTC(y, mo - 1, d)).getUTCDay() % 6 ? 1 : 0;
    return n;
  };
  const q = months.map((m) => 10 * weekdays(m));
  assert.equal(findCalendar(months, { a: q }).name, "Monday to Friday");
  assert.equal(findCalendar(months, { a: months.map(() => 200) }), null);
  const r = analyse({ months, series: { a: q } });
  const next = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"].map((m) => 10 * weekdays(m));
  r.medicines.a.forecast.forEach((v, k) => assert.ok(Math.abs(v - next[k]) < 0.2, `${v} for ${next[k]}`));
  assert.equal(whatIf(r.medicines.a.parts, months, q, 2, {}, r.calendar).value, r.medicines.a.forecast[2]);
});
