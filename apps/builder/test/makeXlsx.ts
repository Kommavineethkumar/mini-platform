// A tiny .xlsx writer for tests: sheets of cells, packed the way spreadsheet apps pack them.
import { crc32 as crc, deflateRawSync } from "node:zlib";

export interface Cell { v: string | number | boolean; /** A place in `formats`. */ s?: number; /** How it is written; without it a text goes to the shared strings. */ t?: "inline" | "str" | "e" }
type Row = (string | number | boolean | Cell | null)[];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const letters = (n: number): string => (n >= 26 ? letters(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));

/** A zip with every part deflated. `lie`: the size each part claims to unpack to. */
export function zip(files: Record<string, string | Uint8Array>, o: { lie?: number; flags?: number } = {}): Uint8Array {
  const parts: Buffer[] = [];
  const dir: Buffer[] = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const raw = Buffer.from(data as string);
    const packed = deflateRawSync(raw);
    const title = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(o.flags ?? 0, 6); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc(raw), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(o.lie ?? raw.length, 22); head.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(o.flags ?? 0, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc(raw), 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(o.lie ?? raw.length, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(head, title, packed);
    dir.push(entry, title);
    at += 30 + title.length + packed.length;
  }
  const size = dir.reduce((n, d) => n + d.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(dir.length / 2, 8); end.writeUInt16LE(dir.length / 2, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, ...dir, end]));
}

export interface BookSpec { sheets: { name: string; rows: Row[]; state?: string }[]; /** Number formats by place: a built-in id or a code. */ formats?: (number | string)[]; date1904?: boolean; extra?: Record<string, string> }

export function xlsxFiles({ sheets, formats = [0], date1904, extra }: BookSpec): Record<string, string> {
  const words: string[] = [];
  const word = (s: string) => { let i = words.indexOf(s); if (i < 0) i = words.push(s) - 1; return i; };
  const sheetXml = (rows: Row[]) =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows
      .map((row, r) => row.length === 0 ? "" : `<row r="${r + 1}">${row.map((given, c) => {
        if (given === null) return "";
        const cell: Cell = typeof given === "object" ? given : { v: given };
        const at = `r="${letters(c)}${r + 1}"${cell.s === undefined ? "" : ` s="${cell.s}"`}`;
        if (typeof cell.v === "boolean") return `<c ${at} t="b"><v>${cell.v ? 1 : 0}</v></c>`;
        if (typeof cell.v === "number") return `<c ${at}><v>${cell.v}</v></c>`;
        if (cell.t === "inline") return `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
        if (cell.t) return `<c ${at} t="${cell.t}"><f>A1&amp;"x"</f><v>${esc(cell.v)}</v></c>`;
        return `<c ${at} t="s"><v>${word(cell.v)}</v></c>`;
      }).join("")}</row>`)
      .join("")}</sheetData><pageMargins left="0.7"/></worksheet>`;
  const pages = sheets.map((s) => sheetXml(s.rows));
  const codes = formats.map((f, i) => (typeof f === "string" ? { id: 164 + i, code: f } : null));
  return {
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook xmlns:r="r">${date1904 ? '<workbookPr date1904="1"/>' : "<workbookPr/>"}<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="t" Target="${i % 2 ? "/xl/" : ""}worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId90" Type="t" Target="sharedStrings.xml"/><Relationship Id="rId91" Type="t" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet><numFmts>${codes.map((c) => (c ? `<numFmt numFmtId="${c.id}" formatCode="${esc(c.code)}"/>` : "")).join("")}</numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs>${formats.map((f, i) => `<xf numFmtId="${typeof f === "string" ? 164 + i : f}"/>`).join("")}</cellXfs></styleSheet>`,
    "xl/sharedStrings.xml": `<sst>${words.map((w) => (w.startsWith("rich:") ? `<si><r><rPr><b/></rPr><t>${esc(w.slice(5, 9))}</t></r><r><t xml:space="preserve">${esc(w.slice(9))}</t></r><rPh sb="0" eb="1"><t>aside</t></rPh></si>` : `<si><t>${esc(w)}</t></si>`)).join("")}</sst>`,
    ...Object.fromEntries(pages.map((p, i) => [`xl/worksheets/sheet${i + 1}.xml`, p])),
    ...extra,
  };
}

export const makeXlsx = (spec: BookSpec): Uint8Array => zip(xlsxFiles(spec));
