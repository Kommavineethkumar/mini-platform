// A zip writer and reader of the tests' own (node's zlib, none of the app's code), and the smallest workbook around a sheet.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";

export type Parts = Record<string, string>;
const utf8 = new TextEncoder(), text = new TextDecoder();
const join = (list: Uint8Array[]): Uint8Array => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of list) { out.set(b, at); at += b.length; } return out; };
export const bytesOf = (s: string): Uint8Array => utf8.encode(s);
export const textOf = (b: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);
export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

/** Archives as Python and Excel write them; `after` puts the sizes behind the data, as programs that write in one go do. */
export function zip(parts: Parts, after = false, says?: number): Uint8Array {
  const files: Uint8Array[] = [], list: Uint8Array[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(parts)) {
    const raw = utf8.encode(content), data = new Uint8Array(deflateRawSync(raw)), crc = crc32(raw), n = utf8.encode(name), size = says ?? raw.length;
    const head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true); head.setUint16(6, after ? 8 : 0, true); head.setUint16(8, 8, true); head.setUint16(26, n.length, true);
    if (!after) { head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, size, true); }
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(8, after ? 8 : 0, true); entry.setUint16(10, 8, true); entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true); entry.setUint32(24, size, true); entry.setUint16(28, n.length, true); entry.setUint32(42, at, true);
    const tail = new DataView(new ArrayBuffer(after ? 16 : 0));
    if (after) { tail.setUint32(0, 0x08074b50, true); tail.setUint32(4, crc, true); tail.setUint32(8, data.length, true); tail.setUint32(12, size, true); }
    const file = join([new Uint8Array(head.buffer), n, data, new Uint8Array(tail.buffer)]);
    files.push(file); list.push(new Uint8Array(entry.buffer), n);
    at += file.length;
  }
  const all = join(list), end = new DataView(new ArrayBuffer(22)), count = Object.keys(parts).length;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, all.length, true); end.setUint32(16, at, true);
  return join([...files, all, new Uint8Array(end.buffer)]);
}

/** Every part with its packed bytes, in order, checked against its own sum. */
export function unzip(bytes: Uint8Array): Map<string, { packed: Uint8Array; text: string }> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map<string, { packed: Uint8Array; text: string }>();
  const end = bytes.length - 22;
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const n = v.getUint16(p + 28, true), name = text.decode(bytes.subarray(p + 46, p + 46 + n)), local = v.getUint32(p + 42, true), start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const packed = bytes.slice(start, start + v.getUint32(p + 20, true)), raw = v.getUint16(p + 10, true) ? new Uint8Array(inflateRawSync(packed)) : packed;
    if (v.getUint32(local, true) !== 0x04034b50 || crc32(raw) !== v.getUint32(p + 16, true) || raw.length !== v.getUint32(p + 24, true)) throw new Error(`${name} does not hold together`);
    out.set(name, { packed, text: text.decode(raw) });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** A workbook with one sheet, whose rows are given as XML. */
export function book(rows: string, more: { formats?: string[]; shared?: string[]; tail?: string; workbook?: string; parts?: Parts; head?: string } = {}): Parts {
  const formats = more.formats ?? [];
  return {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": more.workbook ?? `<workbook xmlns:r="${REL}"><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${REL}/sharedStrings" Target="/xl/sharedStrings.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet><numFmts>${formats.map((f, i) => `<numFmt numFmtId="${200 + i}" formatCode="${f.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"/>`).join("")}</numFmts><cellXfs><xf numFmtId="0"/>${formats.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join("")}</cellXfs></styleSheet>`,
    "xl/sharedStrings.xml": `<sst>${(more.shared ?? []).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet>${more.head ?? ""}<sheetData>${rows}</sheetData>${more.tail ?? ""}</worksheet>`,
    ...more.parts,
  };
}
/** Rows of words and numbers as XML. */
export const rowsXml = (rows: (string | number | null)[][], from = 1): string => rows.map((row, r) => `<row r="${r + from}">${row.map((v, c) => (v === null ? "" : typeof v === "number" ? `<c r="${"ABCDEFGH"[c]}${r + from}"><v>${v}</v></c>` : `<c r="${"ABCDEFGH"[c]}${r + from}" t="inlineStr"><is><t>${v}</t></is></c>`)).join("")}</row>`).join("");
