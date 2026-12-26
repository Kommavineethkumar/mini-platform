// The note as a Word document (.docx): headings, lists, quotes, tables, links and real footnotes, in Word's own styles, so the
// person can change the look of all of them at once. The file is the few parts such a document needs, put together by hand and
// packed by the writer the slides use (@mini/deck/zip): no library, nothing loaded, nothing sent. Pictures are named by their
// words. Pure: words in, bytes out.
import type { TextRun } from "@mini/deck";
import { markdownBlocks } from "@mini/deck/markdown";
import { zip } from "@mini/deck/zip";
import { WIKI_LINK } from "../core";
import { exportFileName } from "../portable";
import { headed } from "../print/paper";
import { columnLines, widthsOf } from "../columns/model";
import { boxName, boxTitle } from "../rich/box";
import { drawDiagram } from "../rich/diagram";
import { CannotDraw } from "../rich/el";
import { ommlOf } from "../rich/omml";
import { FORMULA_AT, partsOf } from "../rich/parts";
import type { Pictures } from "../rich/raster";
import type { BoxLines } from "../rich/read";
import { LIST_HEAD } from "./render";
import type { Turned } from "./turn";

export const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const wordName = (title: string): string => exportFileName(title, "md").replace(/\.md$/, ".docx");

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PART = "application/vnd.openxmlformats-officedocument.wordprocessingml";
/** Text as XML takes it: no control characters, no half of a pair, and never as markup. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being taken out
const xml = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"));
const RTL = /[\u0590-\u08FF\uFB1D-\uFDCF\uFDF0-\uFDFF\uFE70-\uFEFC]/, STRONG = /[A-Za-z\u00C0-\u024F\u0370-\u08FF\uFB1D-\uFDCF\uFDF0-\uFDFF\uFE70-\uFEFC]/;
/** Whether a paragraph reads from the right: by its first letter, as everywhere else. */
const fromRight = (s: string): boolean => RTL.test(STRONG.exec(s)?.[0] ?? "");

type Run = TextRun;
const PLACE = /\uFEFF?\uFDD0(\d+)\uFDD1/;
const ADDRESS = /(https?:\/\/[^\s<>\]\uFEFF]*[^\s<>\]\uFEFF.,;:!?'")])/;

/** One part of the file (the text, or its notes) with the links it points to. */
function part(t: Turned, formulas: readonly string[] = []) {
  const links: string[] = [];
  const formula = (i: number): string => { const tex = formulas[i] ?? ""; try { return ommlOf(tex, false); } catch (e) { if (!(e instanceof CannotDraw)) throw e; return words({ text: `$${tex}$`, mono: true }); } };
  const props = (r: Run, more = ""): string => {
    const p = `${more}${r.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${r.bold ? "<w:b/><w:bCs/>" : ""}${r.italic ? "<w:i/><w:iCs/>" : ""}${RTL.test(r.text) ? "<w:rtl/>" : ""}`;
    return p ? `<w:rPr>${p}</w:rPr>` : "";
  };
  const words = (r: Run, more = ""): string => r.text.split("\n").map((l, i) => `<w:r>${props(r, more)}${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${xml(l.replace(/^☑ /, "☑\uFE0E "))}</w:t></w:r>`).join("");
  const link = (r: Run, to: string): string => { links.push(to); return `<w:hyperlink r:id="rLink${links.length}">${words(r, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`; };
  const run = (r: Run): string => (FORMULA_AT.test(r.text) ? r.text.split(FORMULA_AT).map((s, i) => (i % 2 ? formula(Number(s)) : s ? marked({ ...r, text: s }) : "")).join("") : marked(r));
  const marked = (r: Run): string => r.text.split(PLACE).map((piece, i) => {
    if (i % 2) {
      const m = t.marks[Number(piece)];
      if (!m) return "";
      if ("said" in m) return words({ text: ` ${m.said}` });
      return m.notes.map((n, k) => `${k ? '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">, </w:t></w:r>' : ""}${m.first.includes(n) ? `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${n}"/></w:r>`
        // Word numbers a footnote once. The same source again points back at the number it has.
        : `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:instrText xml:space="preserve"> NOTEREF note${n} \\h </w:instrText></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:t>${n}</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`}`).join("")
        .replace(/<w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference w:id="(\d+)"\/><\/w:r>/g, (all, n: string) => `<w:bookmarkStart w:id="${n}" w:name="note${n}"/>${all}<w:bookmarkEnd w:id="${n}"/>`);
    }
    if (!piece) return "";
    if (r.href) return link({ ...r, text: piece }, r.href);
    return r.mono ? words({ ...r, text: piece }) : piece.split(ADDRESS).map((s, k) => (!s ? "" : k % 2 ? link({ ...r, text: s }, s) : words({ ...r, text: s }))).join("");
  }).join("");
  // The parts of a paragraph's look stand in the order the format asks for: numbering, direction, then room and side.
  const para = (style: string, runs: readonly Run[], more = ""): string => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${more.startsWith("<w:numPr>") ? more : ""}${fromRight(runs.map((r) => r.text).join("")) ? "<w:bidi/>" : ""}${more.startsWith("<w:numPr>") ? "" : more}</w:pPr>${runs.map(run).join("")}</w:p>`;
  return { links, para, run };
}

const line = (md: string): Run[] => markdownBlocks(md, { page: true }).flatMap((b) => (b.kind === "text" ? b.paragraphs.flatMap((p) => p.runs) : b.kind === "heading" ? [{ text: b.text }] : []));
const relations = (rows: readonly string[]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join("")}</Relationships>`;
const linkRows = (links: readonly string[]): string[] => links.map((to, i) => `<Relationship Id="rLink${i + 1}" Type="${REL}/hyperlink" Target="${xml(to)}" TargetMode="External"/>`);

const style = (id: string, name: string, p: string, r: string, based = "Normal"): string => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="${based}"/><w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
const size = (pt: number): string => `<w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/>`;
const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Arial"/>${size(11)}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
${[20, 15, 13, 11, 11, 11].map((pt, i) => style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:spacing w:before="${i ? 280 : 120}" w:after="100"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:bCs/>${size(pt)}`)).join("")}
${style("Quote", "Quote", '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BBBBBB"/></w:pBdr><w:ind w:left="360" w:right="360"/>', '<w:color w:val="333333"/>')}
${style("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/><w:contextualSpacing/>', "")}${style("Code", "Code", '<w:spacing w:after="0"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>')}
${style("Said", "Said", "", `<w:color w:val="666666"/>${size(9.5)}`)}${style("Bibliography", "Bibliography", '<w:ind w:left="480" w:hanging="480"/>', "")}${style("FootnoteText", "footnote text", '<w:spacing w:after="40" w:line="240" w:lineRule="auto"/>', size(10))}
<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0B4FB3"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`).join("")}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

/** A box's line and ground, by its kind. */
const BOXES: Record<string, [ink: string, ground: string]> = { note: ["1D55C4", "EAF1FD"], tip: ["0B6478", "E5F3F6"], important: ["5B3FC4", "EFECFB"], question: ["8D1A99", "F7EAF8"], done: ["126333", "E6F3EA"], warning: ["7F5300", "FBF3E0"], danger: ["A62027", "FBE9E9"] };
/** The width of the text on the page, and Word's own unit for a picture. */
const PAGE_PX = 620, EMU = 9525;
const bytesOf = (data: string): Uint8Array<ArrayBuffer> => { const bin = atob(data.slice(data.indexOf(",") + 1)), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };

/** `pictures`: the note's diagrams (rich/raster.ts). One without a picture is written in words. */
export function wordFile(title: string, t: Turned, pictures?: Pictures): Uint8Array<ArrayBuffer> {
  const formulas: string[] = [], media: Uint8Array<ArrayBuffer>[] = [], text = part(t, formulas), notes = part(t);
  // A link to another note is its words. The deck's reader skips a header between two "---" lines, which a note has none of.
  const md = headed(t.body).replace(new RegExp(WIKI_LINK, "g"), (_, name: string, shown?: string) => (shown ?? name).trim()).replace(/^---(?=\n)/, "***");
  const out: string[] = [], said = (words: string) => text.para("Said", [{ text: words }]);
  // A list that starts over is numbered on its own: one numbering each, beside the bullets (number 1).
  const starts: number[] = [];
  let last: number | null = null, at = 0;
  /** Side by side in a table without lines: the one thing every program that reads the format sets that way. */
  const columns = ({ head, body }: BoxLines) => {
    const cells = columnLines(body), widths = widthsOf(head, cells.length), sum = widths.reduce((a, b) => a + b, 0), wide = widths.map((w) => Math.floor((9000 * w) / sum));
    if (head.title) out.push(text.para("", [{ text: head.title, bold: true }], "<w:keepNext/>"));
    const drawn = cells.map((c, i) => { const from = out.length; last = null; emit(c.join("\n")); const inside = out.splice(from).join(""); return `<w:tc><w:tcPr><w:tcW w:w="${wide[i]}" w:type="dxa"/></w:tcPr>${inside}${!inside || inside.endsWith("</w:tbl>") ? "<w:p/>" : ""}</w:tc>`; });
    last = null;
    out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="240" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${wide.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid><w:tr>${drawn.join("")}</w:tr></w:tbl>`, '<w:p><w:pPr><w:spacing w:after="80" w:line="160" w:lineRule="exact"/></w:pPr></w:p>');
  };
  const box = ({ head, body }: BoxLines) => {
    const plain = head.look === "details", [ink, ground] = BOXES[head.look] ?? ["666666", plain ? "" : "F3F3F3"], from = out.length;
    out.push(text.para("", [{ text: plain || !head.title ? boxTitle(head) : `${boxName(head)}: ${head.title}`, bold: true }], '<w:keepNext/><w:spacing w:after="60"/>').replace(/<w:b\/><w:bCs\/>/g, `<w:b/><w:bCs/>${plain ? "" : `<w:color w:val="${ink}"/>`}`));
    emit(body.join("\n"));
    const inside = out.splice(from).join("");
    // One cell holds anything a page can, lists and tables too, and ends with a paragraph as the format asks.
    out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:left w:val="single" w:sz="${plain ? 8 : 24}" w:space="0" w:color="${plain ? "BBBBBB" : ink}"/></w:tblBorders><w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:left w:w="180" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="180" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="9000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="5000" w:type="pct"/>${ground ? `<w:shd w:val="clear" w:color="auto" w:fill="${ground}"/>` : ""}</w:tcPr>${inside}${inside.endsWith("</w:tbl>") ? "<w:p/>" : ""}</w:tc></w:tr></w:tbl>`, '<w:p><w:pPr><w:spacing w:after="80" w:line="160" w:lineRule="exact"/></w:pPr></w:p>');
  };
  const written = (code: string, what: string, why: string) => { out.push(...code.split("\n").map((l) => text.para("Code", [{ text: l || " ", mono: true }])), said(`This ${what} can’t be drawn. ${why}`)); };
  const diagram = (source: string) => {
    try {
      const d = drawDiagram(source), p = pictures?.get(source);
      if (!p) { out.push(text.para("", [{ text: `${d.kind}. `, bold: true }, { text: d.says.join(" ") }])); return; }
      const small = Math.min(1, PAGE_PX / p.w, 880 / p.h), cx = Math.round(p.w * small * EMU), cy = Math.round(p.h * small * EMU), id = media.push(bytesOf(p.data)), says = xml(`${d.kind}. ${d.says.join(" ")}`);
      out.push(`<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Diagram ${id}" descr="${says}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="diagram${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rPic${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`, ...(d.left ? [said(d.left)] : []));
    } catch (e) { if (!(e instanceof CannotDraw)) throw e; written(source, "diagram", e.message); }
  };
  const formula = (tex: string) => {
    try { out.push(`<w:p>${ommlOf(tex, true)}</w:p>`); } catch (e) { if (!(e instanceof CannotDraw)) throw e; written(tex, "formula", e.message); }
  };
  const emit = (source: string): void => {
    for (const piece of partsOf(source, formulas)) {
      if (piece.k !== "md") last = null;
      if (piece.k === "box") (piece.box.head.look === "columns" ? columns : box)(piece.box);
      else if (piece.k === "diagram") diagram(piece.source);
      else if (piece.k === "formula") formula(piece.tex);
      else ordinary(piece.md);
    }
  };
  const ordinary = (source: string): void => {
    for (const b of markdownBlocks(source, { page: true })) {
      if (b.kind !== "text") last = null;
      if (b.kind === "heading") out.push(text.para(`Heading${Math.min(6, b.level)}`, [{ text: b.text }]));
      else if (b.kind === "rule") out.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr></w:pPr></w:p>');
      else if (b.kind === "table") {
        const cell = (words: string, k: number, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9000 / b.head.length)}" w:type="dxa"/></w:tcPr>${text.para("", [{ text: words, ...(head ? { bold: true } : {}) }], `<w:spacing w:before="40" w:after="40"/>${b.align?.[k] ? `<w:jc w:val="${b.align[k] === "right" ? "right" : b.align[k] === "center" ? "center" : "left"}"/>` : ""}`)}</w:tc>`;
        out.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${b.head.map(() => `<w:gridCol w:w="${Math.floor(9000 / b.head.length)}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${b.head.map((c, k) => cell(c, k, true)).join("")}</w:tr>${b.rows.map((r) => `<w:tr>${b.head.map((_, k) => cell(r[k] ?? "", k, false)).join("")}</w:tr>`).join("")}</w:tbl><w:p/>`);
      } else if (b.kind === "text") for (const p of b.paragraphs) {
        if (p.bullet) {
          const level = p.level ?? 0;
          if (typeof p.bullet === "number" && (last === null || (level === 0 && p.bullet !== at + 1))) { starts.push(p.bullet); last = starts.length + 1; }
          if (typeof p.bullet === "number") { if (!level) at = p.bullet; } else if (!level) last = null;
          // A to-do brings its own box.
          const box = p.bullet === true && /^[☐☑]/.test(p.runs[0]?.text ?? "");
          out.push(text.para("ListParagraph", p.runs, box ? `<w:ind w:left="${360 * (level + 1)}" w:hanging="300"/>` : `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${typeof p.bullet === "number" ? last : 1}"/></w:numPr>`));
        } else {
          last = null;
          out.push(text.para(b.quiet ? "Code" : p.quote ? "Quote" : "", p.runs));
        }
      }
    }
  };
  emit(md);
  if (t.references.length || t.beside) out.push(text.para("Heading2", [{ text: LIST_HEAD }]), ...t.references.map((r) => text.para("Bibliography", line(r))), ...(t.beside ? [text.para("", line(t.beside))] : []));

  const foot = t.notes.map((n, i) => `<w:footnote w:id="${i + 1}">${notes.para("FootnoteText", line(n)).replace("</w:pPr>", '</w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>')}</w:footnote>`).join("");
  const level = (k: number, numbered: boolean) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${numbered ? "decimal" : "bullet"}"/><w:lvlText w:val="${numbered ? `%${k + 1}.` : "•"}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (k + 1)}" w:hanging="300"/></w:pPr></w:lvl>`;
  const kind = (id: number) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3, 4].map((k) => level(k, id === 1)).join("")}</w:abstractNum>`;
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${media.length ? '<Default Extension="png" ContentType="image/png"/>' : ""}<Override PartName="/word/document.xml" ContentType="${PART}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${PART}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${PART}.numbering+xml"/><Override PartName="/word/footnotes.xml" ContentType="${PART}.footnotes+xml"/><Override PartName="/word/settings.xml" ContentType="${PART}.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", relations([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>`, '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'])],
    ["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title></cp:coreProperties>`],
    ["word/document.xml", `${HEAD}<w:document ${W}><w:body>${out.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ["word/_rels/document.xml.rels", relations([...["styles", "numbering", "footnotes", "settings"].map((n, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${n}" Target="${n}.xml"/>`), ...media.map((_, i) => `<Relationship Id="rPic${i + 1}" Type="${REL}/image" Target="media/diagram${i + 1}.png"/>`), ...linkRows(text.links)])],
    ...media.map((m, i): [string, Uint8Array<ArrayBuffer>] => [`word/media/diagram${i + 1}.png`, m]),
    ["word/styles.xml", STYLES],
    ["word/numbering.xml", `${HEAD}<w:numbering ${W}>${kind(0)}${kind(1)}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${starts.map((s, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${s}"/></w:lvlOverride></w:num>`).join("")}</w:numbering>`],
    // The two notes every document has: the line above its notes, and that line where one runs over.
    ["word/footnotes.xml", `${HEAD}<w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${foot}</w:footnotes>`],
    ["word/_rels/footnotes.xml.rels", relations(linkRows(notes.links))],
    ["word/settings.xml", `${HEAD}<w:settings ${W}><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr></w:settings>`],
  ]);
}
