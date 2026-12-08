// The kinds of file a clinic or pharmacy might have. All data here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { csvInside, readXlsx } from "../src/xlsx.ts";
import { analyse, COUNT_ROWS, dateOrders, facilities, guessColumns, monthly, parseCsv, parseDate, tidy } from "../src/yourData.ts";

const months = Array.from({ length: 14 }, (_, i) => [2024 + Math.floor(i / 12), (i % 12) + 1]);
const p = (n) => String(n).padStart(2, "0");
const keys = months.map(([y, m]) => `${y}-${p(m)}`);
const long = (heading, row) => [heading, ...months.flatMap(([y, m], i) => ["Amox", "Zinc"].map((n) => row(y, m, n, n === "Amox" ? 10 + i : 100 + i).join(",")))].join("\n");
const dated = (date, heading = "Date,Medicine,Quantity") => long(heading, (y, m, n, q) => [date(y, m), n, q]);
const read = (rows) => {
  const cols = guessColumns(rows);
  const orders = dateOrders(rows.slice(1).map((r) => r[cols.date]));
  return { cols, data: monthly(rows, cols, orders[0], true) };
};
/** Every month's total for both medicines, nothing skipped. */
const exact = (rows, what) => {
  const { data } = read(rows);
  assert.deepEqual(data.months, keys, what);
  assert.deepEqual(data.series.Amox, months.map((_, i) => 10 + i), what);
  assert.deepEqual(data.series.Zinc, months.map((_, i) => 100 + i), what);
  assert.equal(data.skipped.length, 0, what);
};

test("compact dates, Excel day numbers, | separators", () => {
  exact(parseCsv(dated((y, m) => `${y}${p(m)}`, "Period,Medicine,Quantity")), "202401");
  exact(parseCsv(dated((y, m) => `${y}${p(m)}05`)), "20240105");
  exact(parseCsv(dated((y, m) => (Date.UTC(y, m - 1, 5) - Date.UTC(1899, 11, 30)) / 864e5)), "Excel day number");
  exact(parseCsv(dated((y, m) => `${y}-${p(m)}-05`).replaceAll(",", "|")), "pipe");
});

test("month names and headings in other languages", () => {
  for (const locale of ["en", "fr", "es", "pt", "de", "it", "sw"]) {
    const name = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
    exact(parseCsv(dated((y, m) => `5 ${name.format(Date.UTC(y, m - 1, 5))} ${y}`)), locale);
  }
  exact(parseCsv(dated((y, m) => `${y}-${p(m)}-05`, "Date,Médicament,Quantité")), "French headings");
  exact(parseCsv(dated((y, m) => `${y}-${p(m)}-05`, "Fecha,Medicamento,Cantidad")), "Spanish headings");
  assert.deepEqual(parseDate("5 de enero de 2024", "dmy"), [2024, 1, 5]);
  assert.deepEqual(parseDate("1er mars 2024", "dmy"), [2024, 3, 1]);
  assert.equal(parseDate("5 junk 2024", "dmy"), null);
});

test("months across the top, with a total row and a total column", () => {
  const rows = ["Medicine,Total," + months.map(([y, m]) => `${y}${p(m)}`).join(","),
    "Amox,9," + months.map((_, i) => 10 + i).join(","), "Zinc,9," + months.map((_, i) => 100 + i).join(","),
    "Total,18," + months.map((_, i) => 110 + 2 * i).join(",")].join("\n");
  const table = parseCsv(rows);
  exact(table, "periods across the top");
  assert.deepEqual(Object.keys(read(table).data.series), ["Amox", "Zinc"]);
  const named = ["Drug name," + months.map(([y, m]) => `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]}-${y}`).join(",")];
  exact(parseCsv(named.concat("Amox," + months.map((_, i) => 10 + i).join(","), "Zinc," + months.map((_, i) => 100 + i).join(",")).join("\n")), "Jan-2024");
});

test("weeks are shared between months by days, and nothing is lost", () => {
  // 7 a day: a week crossing a month end must not all land in one month
  const start = Date.UTC(2024, 0, 1);
  const rows = ["Week commencing,Medicine,Quantity", ...Array.from({ length: 52 }, (_, w) => `${new Date(start + w * 7 * 864e5).toISOString().slice(0, 10)},Amox,49`)];
  const { data } = read(parseCsv(rows.join("\n")));
  assert.equal(data.months[0], "2024-01");
  assert.ok(Math.abs(data.series.Amox[0] - 31 * 7) < 1e-6);
  assert.ok(Math.abs(data.series.Amox[1] - 29 * 7) < 1e-6);
  const coded = read(parseCsv(["Period,Medicine,Quantity", ...Array.from({ length: 52 }, (_, w) => `2024W${w + 1},Amox,49`)].join("\n"))).data;
  assert.deepEqual(coded.series.Amox.map(Math.round), data.series.Amox.map(Math.round));
  const ending = read(parseCsv(["Week ending,Medicine,Quantity", ...Array.from({ length: 52 }, (_, w) => `${new Date(start + (w * 7 + 6) * 864e5).toISOString().slice(0, 10)},Amox,49`)].join("\n"))).data;
  assert.deepEqual(ending.series.Amox.map(Math.round), data.series.Amox.map(Math.round));
});

test("a log with no quantity column counts rows, and ID numbers are not quantities", () => {
  const log = ["Date,Patient ID,Medicine", ...months.flatMap(([y, m]) => ["Amox", "Amox", "Zinc"].map((n) => `${y}-${p(m)}-05,9001,${n}`))].join("\n");
  const { cols, data } = read(parseCsv(log));
  assert.equal(cols.quantity, COUNT_ROWS);
  assert.deepEqual(data.series.Amox, months.map(() => 2));
});

test("a stock report reads what was issued, not what was received or left", () => {
  const stock = long("Month,Item name,Opening balance,Quantity received,Quantity issued,Closing balance", (y, m, n, q) => [`${y}-${p(m)}`, n, 500, 900, q, 700]);
  exact(parseCsv(stock), "stock report");
});

test("several facilities can be told apart", () => {
  const rows = parseCsv("Date,Organisation unit,Medicine,Quantity\n2024-01-05,North HC,Amox,1\n2024-01-05,South HC,Amox,2");
  assert.deepEqual(facilities(rows, guessColumns(rows)), { column: 1, names: ["North HC", "South HC"] });
});

/** A zip with each entry compressed, as Excel writes one. */
function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), n = Buffer.from(name);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    directory.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}

test("an Excel workbook: shared text, date cells, gaps", async () => {
  const day = ([y, m]) => (Date.UTC(y, m - 1, 5) - Date.UTC(1899, 11, 30)) / 864e5;
  const rows = months.flatMap((month, i) => [[1, 10 + i], [2, 100 + i]].map(([name, q], j) => {
    const r = 3 + 2 * i + j;
    return `<row r="${r}"><c r="A${r}" s="1"><v>${day(month)}</v></c><c r="B${r}" t="s"><v>${name + 2}</v></c><c r="D${r}"><v>${q}</v></c></row>`;
  }));
  const book = zip({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Notes" sheetId="1" r:id="rId1"/><sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/styles.xml": '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    "xl/sharedStrings.xml": "<sst><si><t>When</t></si><si><t>Medicine</t></si><si><t>Quantity</t></si><si><t>Amox</t></si><si><r><t>Zi</t></r><r><t>nc</t></r></si></sst>",
    "xl/worksheets/sheet1.xml": "<worksheet><sheetData/></worksheet>",
    "xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Clinic &amp; store</t></is></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" s="1"/><c r="D2" t="s"><v>2</v></c></row>${rows.join("")}</sheetData></worksheet>`,
  });
  exact(tidy(await readXlsx(book)), "workbook");
});

test("weeks across the top are shared between months too", () => {
  const codes = Array.from({ length: 52 }, (_, w) => `2024W${w + 1}`);
  const across = read(parseCsv([`Medicine,${codes.join(",")}`, `Amox,${codes.map(() => 49).join(",")}`].join("\n"))).data;
  assert.ok(Math.abs(across.series.Amox[0] - 31 * 7) < 1e-6);
  assert.ok(Math.abs(across.series.Amox[1] - 29 * 7) < 1e-6);
  const days = codes.map((_, w) => new Date(Date.UTC(2024, 0, 1) + w * 7 * 864e5).toISOString().slice(0, 10));
  const byDate = read(parseCsv([`Medicine,${days.join(",")}`, `Amox,${days.map(() => 49).join(",")}`].join("\n"))).data;
  assert.deepEqual(byDate.series.Amox.map(Math.round), across.series.Amox.map(Math.round));
});

test("DHIS2-style exports", () => {
  // raw: one value per data element, period and organisation unit
  exact(parseCsv(long("Data,Period,Organisation unit,Category option combo,Value", (y, m, n, q) => [n, `${y}${p(m)}`, "North HC", "default", q])), "raw");
  const named = long("dataelementid,dataelementname,periodid,periodname,orgunitid,orgunitname,total", (y, m, n, q) => [`uid${n}`, n, `${y}${p(m)}`, "x", "ab12", "North HC", q]);
  exact(parseCsv(named), "with ids and names");
  const pivot = [`Organisation unit,Data,${months.map(([y, m]) => `${y}${p(m)}`).join(",")}`,
    `North HC,Amox,${months.map((_, i) => 10 + i).join(",")}`, `North HC,Zinc,${months.map((_, i) => 100 + i).join(",")}`].join("\n");
  exact(parseCsv(pivot), "pivot");
});

test("averages and monthly figures are not mistaken for dates or demand", () => {
  exact(parseCsv(long("Month,Medicine,Average monthly consumption,Quantity issued", (y, m, n, q) => [`${y}-${p(m)}`, n, 999, q])), "AMC first");
  const rows = parseCsv(long("Date,Medicine,Monthly consumption", (y, m, n, q) => [`${y}-${p(m)}-05`, n, q + 40000]));
  assert.equal(guessColumns(rows).quantity, 2);
  assert.equal(rows[1][2], "40010");
});

test("a facility table with ids, flags, balances and coordinates", () => {
  const head = "hf_pk,name1,date,stockout,received,consumption,openBalance,closeBalance,facility_type,lat,long,district,productID,normAvg";
  const rows = parseCsv(long(head, (y, m, n, q) => [101, n, `${y}-${p(m)}-01`, 0, 900, q, 50, 60, "Clinic", 8.4, -13.2, "Bo", 1, 0.1]));
  exact(rows, "facility table");
  const two = parseCsv(`${head}
101,Zinc,2024-01-01,0,1,2,3,4,Clinic,8,-13,Bo,1,1
102,Zinc,2024-01-01,0,1,2,3,4,Post,8,-13,Bo,1,1`);
  assert.deepEqual(facilities(two, guessColumns(two)).names, ["101", "102"]);
  // with the names under an unknown heading, it asks rather than reading numbers as medicines
  const unknown = parseCsv(`ref,thing,date,received,consumption
1,Zinc,2024-01-01,5,2
2,Zinc,2024-02-01,5,2`);
  const cols = guessColumns(unknown);
  assert.equal(cols.medicine, -1);
  assert.deepEqual(cols.wide, []);
});

test("monthly totals dated the 1st are read month-first or day-first without asking", () => {
  exact(parseCsv(dated((y, m) => `${m}/1/${y % 100}`)), "10/1/19");
  exact(parseCsv(dated((y, m) => `1/${m}/${y}`)), "1/10/2019");
  assert.equal(dateOrders(["03/04/2024", "05/06/2024", "07/08/2024"]).length, 2);
});

test("a report that writes its zeros: a missing month was not reported", () => {
  const rows = ["Date,Medicine,Quantity", ...months.map(([y, m]) => `${y}-${p(m)}-01,Zinc,0`),
    ...months.filter((_, i) => i !== 5).map(([y, m]) => `${y}-${p(m)}-01,Amox,40`)];
  const table = parseCsv(rows.join("\n"));
  const { data, cols } = read(table);
  assert.equal(data.gaps, 1);
  assert.equal(data.series.Amox[5], 40);
  assert.equal(monthly(table, cols, "ymd", true, false).series.Amox[5], 0);
  // with no zeros anywhere it is a log, where nothing recorded means nothing given out
  const log = read(parseCsv(rows.filter((r) => !r.includes("Zinc")).join("\n"))).data;
  assert.equal(log.gaps, 0);
  assert.equal(log.series.Amox[5], 0);
});

test("a CSV sent as a zip", async () => {
  assert.equal(await csvInside(zip({ "__MACOSX/._a.csv": "junk", "a.csv": "x,y" })), "x,y");
  assert.equal(await csvInside(zip({ "xl/workbook.xml": "<workbook/>" })), null);
});

test("filled months are not used to judge the forecast", () => {
  const many = Array.from({ length: 36 }, (_, i) => `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
  // reported every other month, jumping about; the rest filled with a flat 50
  const q = many.map((_, i) => (i % 2 ? 50 : (i * 37) % 101));
  const filled = many.map((_, i) => i).filter((i) => i % 2);
  const judged = analyse({ months: many, series: { a: q }, filled: { a: filled } }).medicines.a;
  const fooled = analyse({ months: many, series: { a: q } }).medicines.a;
  assert.ok(judged.scores[0].error > fooled.scores[0].error, "the filled months made the miss look smaller");
  assert.ok(judged.buffer.every((b) => b > 0));
});

test("facilities added together: one that skipped a month still counts with its usual amount", () => {
  const rows = ["Date,Facility,Medicine,Quantity", ...months.flatMap(([y, m], i) => [`${y}-${p(m)}-01,North,Amox,100`, `${y}-${p(m)}-01,North,Zinc,0`,
    ...(i === 6 ? [] : [`${y}-${p(m)}-01,South,Amox,300`])])];
  const table = parseCsv(rows.join("\n"));
  const cols = guessColumns(table);
  const all = monthly(table, { ...cols, facility: facilities(table, cols).column }, "ymd", true);
  assert.deepEqual(all.series.Amox, months.map(() => 400));
  assert.deepEqual(all.filled.Amox, [6]); // three quarters of that month is an estimate
  assert.equal(all.gaps, 1);
  assert.equal(monthly(table, cols, "ymd", true).series.Amox[6], 100); // added up first, the gap cannot be seen
});
