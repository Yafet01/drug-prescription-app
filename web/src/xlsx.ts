// Reads the first sheet of an .xlsx workbook into rows of text, in the browser, with no library.
// An .xlsx is a zip of XML files; the browser can already unzip each entry (DecompressionStream).

/** name -> a function returning that entry's text. */
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22; // the directory's address is in a record at the very end
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("That workbook is damaged. Save it again in Excel, or save it as CSV.");
  const files = new Map<string, () => Promise<string>>();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    files.set(name, async () => {
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Uint8Array(bytes.subarray(from, from + size));
      if (method === 0) return new TextDecoder().decode(data);
      let inflate: DecompressionStream;
      try {
        inflate = new DecompressionStream("deflate-raw");
      } catch {
        throw new Error("This browser is too old to open Excel files. Save the file as CSV and choose that.");
      }
      return new Response(new Blob([data]).stream().pipeThrough(inflate)).text();
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) =>
  s.replace(/&(#x?)?(\w+);/g, (all, num, v) => (num ? String.fromCodePoint(parseInt(v, num === "#x" ? 16 : 10)) : ENTITIES[v] ?? all));
/** The text of every <t> inside, joined: a cell with mixed formatting is split into several. */
const texts = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\//g)].map((m) => plain(m[1])).join("");
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const elements = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"))].map((m) => ({ tag: m[1] ?? "", body: m[2] ?? "" }));

/** Which cell styles show a number as a date: Excel stores dates as a count of days. */
function dateStyles(styles: string): boolean[] {
  const custom = new Map(elements(styles, "numFmt").map((e) => [attr(e.tag, "numFmtId"), plain(attr(e.tag, "formatCode") ?? "")]));
  const [cells] = elements(styles, "cellXfs");
  return elements(cells?.body ?? "", "xf").map((e) => {
    const id = Number(attr(e.tag, "numFmtId"));
    const code = (custom.get(String(id)) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    return (id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code);
  });
}

/** The text of a CSV sent as a .zip, or null when the zip is something else, such as a workbook. */
export async function csvInside(bytes: Uint8Array): Promise<string | null> {
  const files = unzip(bytes);
  const name = [...files.keys()].find((n) => /\.(csv|tsv|txt)$/i.test(n) && !n.startsWith("__MACOSX"));
  return name ? files.get(name)!() : null;
}

export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const files = unzip(bytes);
  const text = async (name: string) => (await files.get(name)?.()) ?? "";
  const shared = elements(await text("xl/sharedStrings.xml"), "si").map((e) => texts(e.body));
  const isDate = dateStyles(await text("xl/styles.xml"));
  const from1904 = /date1904="(1|true)"/.test(await text("xl/workbook.xml"));
  const targets = new Map(elements(await text("xl/_rels/workbook.xml.rels"), "Relationship").map((e) => [attr(e.tag, "Id"), attr(e.tag, "Target") ?? ""]));
  // sheets in the order Excel shows them; the first with something in it is read
  for (const sheet of elements(await text("xl/workbook.xml"), "sheet")) {
    const target = targets.get(attr(sheet.tag, "r:id")) ?? "";
    const xml = await text(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    const rows = elements(xml, "row").map((row) => {
      const out: string[] = [];
      for (const cell of elements(row.body, "c")) {
        const letters = /^[A-Z]+/.exec(attr(cell.tag, "r") ?? "")?.[0];
        const column = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : out.length;
        const type = attr(cell.tag, "t"), value = plain(elements(cell.body, "v")[0]?.body ?? "");
        let shown = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? texts(cell.body) : value;
        if (!type && value && isDate[Number(attr(cell.tag, "s") ?? 0)]) {
          const day = Math.floor(Number(value)) + (from1904 ? 1462 : 0);
          shown = new Date(Date.UTC(1899, 11, 30) + day * 864e5).toISOString().slice(0, 10);
        }
        out[column] = shown;
      }
      return Array.from(out, (v) => v ?? "");
    });
    if (rows.length > 1) return rows;
  }
  throw new Error("No rows found in that workbook.");
}
