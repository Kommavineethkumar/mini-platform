// Small Word, Excel and PowerPoint files made by hand for the tests: a zip of the parts given.
import { deflateRawSync } from "node:zlib";
import { crc32 } from "../src/zip/format";

export function office(parts: Record<string, string>, { flags = 0x800 } = {}): Uint8Array {
  const out: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const [path, text] of Object.entries(parts)) {
    const name = Buffer.from(path), raw = Buffer.from(text), data = deflateRawSync(raw), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(flags, 6); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc32(raw), 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(flags, 8); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    out.push(l, name, data); central.push(c, name); at += 30 + name.length + data.length;
  }
  const list = Buffer.concat(central), e = Buffer.alloc(22), n = Object.keys(parts).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(list.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...out, list, e]));
}
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** The links of a part: id, kind, target. */
export const rels = (...all: [id: string, type: string, target: string, outside?: boolean][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${outside ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"`;
export const word = (body: string, more: Record<string, string> = {}): Record<string, string> => ({ "[Content_Types].xml": "<Types/>", "word/document.xml": `<?xml version="1.0"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`, ...more });
export const styles = (inner: string): Record<string, string> => ({ "word/styles.xml": `<w:styles ${W}>${inner}</w:styles>` });
export const numbering = (inner: string): Record<string, string> => ({ "word/numbering.xml": `<w:numbering ${W}>${inner}</w:numbering>` });
export const notes = (inner: string): Record<string, string> => ({ "word/footnotes.xml": `<w:footnotes ${W}>${inner}</w:footnotes>` });

const S = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"`;
export interface MadeSheet { name: string; state?: string; rows: string; before?: string; after?: string }
export const book = (sheets: MadeSheet[], { shared = [], styles = "", pr = "" }: { shared?: string[]; styles?: string; pr?: string } = {}): Record<string, string> => ({
  "[Content_Types].xml": "<Types/>",
  "xl/workbook.xml": `<workbook ${S}>${pr}<sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="r${i + 1}"/>`).join("")}</sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": rels(...sheets.map((_, i): [string, string, string] => [`r${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]), ["s", "sharedStrings", "sharedStrings.xml"], ["y", "styles", "styles.xml"]),
  "xl/styles.xml": `<styleSheet ${S}>${styles}</styleSheet>`,
  "xl/sharedStrings.xml": `<sst ${S}>${shared.join("")}</sst>`,
  ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0"?><worksheet ${S}>${s.before ?? ""}<sheetData>${s.rows}</sheetData>${s.after ?? ""}</worksheet>`])),
});

const P = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"`;
export const shape = (type: string | undefined, lines: string[], hidden = false): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"${hidden ? ' hidden="1"' : ""}/><p:cNvSpPr/><p:nvPr>${type === undefined ? "" : `<p:ph${type ? ` type="${type}"` : ""}/>`}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/>${lines.map((l) => { const deep = /^>*/.exec(l)?.[0].length ?? 0; return `<a:p><a:pPr lvl="${deep}"/><a:r><a:t>${l.slice(deep)}</a:t></a:r></a:p>`; }).join("")}</p:txBody></p:sp>`;
export const deck = (slides: { shapes: string; notes?: string[]; hidden?: boolean }[]): Record<string, string> => ({
  "[Content_Types].xml": "<Types/>",
  "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="r${i + 1}"/>`).join("")}</p:sldIdLst></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": rels(...slides.map((_, i): [string, string, string] => [`r${i + 1}`, "slide", `slides/slide${i + 1}.xml`])),
  ...Object.fromEntries(slides.flatMap((s, i) => [
    [`ppt/slides/slide${i + 1}.xml`, `<p:sld ${P}${s.hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${s.shapes}</p:spTree></p:cSld></p:sld>`],
    ...(s.notes ? [[`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(["n", "notesSlide", `../notesSlides/notesSlide${i + 1}.xml`])], [`ppt/notesSlides/notesSlide${i + 1}.xml`, `<p:notes ${P}><p:cSld><p:spTree>${shape("sldNum", ["9"])}${shape("body", s.notes)}</p:spTree></p:cSld></p:notes>`]] : []),
  ])),
});
