// A draw.io (diagrams.net) file: XML with a page for each `<diagram>`, plain or packed (deflated, then base64), and in it a flat list of
// `<mxCell>`s that name their parent. The look of a cell is one string, "rounded=1;fillColor=#dae8fc;". Written from memory of draw.io's
// own files and mxGraph's. Nothing is run and nothing is fetched: a label's HTML is read for its words, and a picture at an address is an
// empty box.
import { htmlText } from "@mini/bring/html";
import { FileRefusal } from "@mini/bring/text";
import { inflateRaw } from "@mini/bring/unzip";
import type { BoxKind, End, Fill, Mark, ParentId, ShapeId } from "../model";
import { fillFor, strokeFor } from "./colours";
import { pictureIn } from "./excalidraw";
import { Making, num, plainWords, type ReadBoard, said, sizeFor } from "./making";
import { type Attrs, readTags } from "./tags";

const MB = 1024 * 1024;
/** What one page may unpack to, and most cells and pages read. */
const PAGE_MAX = 30 * MB, CELLS_MAX = 50_000, PAGES_MAX = 50;
/** Between two pages of a file, side by side. */
const PAGE_GAP = 120, PAGE_PAD = 40;
/** draw.io's own usual size of words is 12. */
const SMALL = 14, LARGE = 21;
/** As many shapes one inside the other as are followed. */
const DEEP = 60;
/** What draw.io puts at the end of a line, by its name for it. Any other it draws is an arrow here. */
const MARK_OF: Readonly<Record<string, Mark>> = { open: "open", openThin: "open", openAsync: "open", oval: "dot", diamond: "diamond", diamondThin: "diamond", cross: "cross", dash: "bar", ERone: "bar" };

interface Geo { x: number; y: number; w: number; h: number; relative: boolean; offset: { x: number; y: number }; from?: { x: number; y: number }; to?: { x: number; y: number }; bends: number }
interface Cell { id: string; parent: string; value: string; style: ReadonlyMap<string, string>; vertex: boolean; edge: boolean; source: string; target: string; link: string; hidden: boolean; geo: Geo | null }

export const isDrawio = (text: string): boolean => {
  const head = text.slice(0, 4000);
  return /<(mxfile|mxGraphModel|diagram)[\s>]/.test(head) || (/<svg[\s>]/.test(head) && /\scontent="(&lt;|<)(\?xml|mxfile|mxGraphModel)/.test(text.slice(0, 20_000)));
};

/** "ellipse;fillColor=#fff;" as names and values. A name by itself is there with an empty value. */
export function styleOf(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of raw.slice(0, 20_000).split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) { if (part.trim()) out.set(part.trim(), ""); } else out.set(part.slice(0, eq).trim(), part.slice(eq + 1));
  }
  return out;
}

/** One page's cells, in the order they are drawn. */
function cellsOf(xml: string): { cells: Cell[]; more: boolean } {
  const cells: Cell[] = [];
  // `<object label="…" link="…" id="…"><mxCell …/></object>`: the id and the words stand on the object round the cell.
  let round: Attrs | null = null, cell: Cell | null = null, more = false;
  readTags(xml, {
    open(name, a) {
      if (name === "object" || name === "UserObject") { round = a; return; }
      if (name === "mxCell") {
        cell = null;
        if (cells.length >= CELLS_MAX) { more = true; return; }
        cell = {
          id: round?.get("id") ?? a.get("id") ?? "", parent: a.get("parent") ?? "", value: round?.get("label") ?? a.get("value") ?? "", style: styleOf(a.get("style") ?? ""),
          vertex: a.get("vertex") === "1", edge: a.get("edge") === "1", source: a.get("source") ?? "", target: a.get("target") ?? "", link: round?.get("link") ?? "",
          hidden: a.get("visible") === "0", geo: null,
        };
        cells.push(cell);
        return;
      }
      if (!cell) return;
      const x = num(a.get("x")), y = num(a.get("y"));
      if (name === "mxGeometry") cell.geo = { x, y, w: num(a.get("width")), h: num(a.get("height")), relative: a.get("relative") === "1", offset: { x: 0, y: 0 }, bends: 0 };
      else if (name === "mxPoint" && cell.geo) {
        const as = a.get("as");
        if (as === "sourcePoint") cell.geo.from = { x, y };
        else if (as === "targetPoint") cell.geo.to = { x, y };
        else if (as === "offset") cell.geo.offset = { x, y };
        else if (!as) cell.geo.bends++;
      }
    },
    close(name) { if (name === "object" || name === "UserObject") round = null; else if (name === "mxCell") cell = null; },
  });
  return { cells, more };
}

/** A packed page: base64 of deflated bytes, which are the XML written as an address part is. */
async function unpack(packed: string): Promise<string> {
  const damaged = new FileRefusal("A page of this diagram is damaged, so it could not be opened.", "damaged");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(packed.replace(/\s+/g, "")), (c) => c.charCodeAt(0)); } catch { throw damaged; }
  const text = new TextDecoder().decode(await inflateRaw(bytes, PAGE_MAX));
  try { return decodeURIComponent(text); } catch { return text; }
}

export interface Page { name: string; xml: string }
/** The pages of a file, unpacked. */
export async function pagesOf(text: string): Promise<{ pages: Page[]; more: number }> {
  if (/<svg[\s>]/.test(text.slice(0, 4000))) {
    // A drawing saved as SVG with the diagram kept inside it.
    let held = "";
    readTags(text, { open(name, a) { if (name === "svg" && !held) held = a.get("content") ?? ""; }, close() { /* only the first tag matters */ } });
    if (!held) throw new FileRefusal("This picture has no diagram kept in it. Export the diagram from draw.io as a .drawio file.", "damaged");
    return pagesOf(held);
  }
  const pages: Page[] = [];
  let more = 0;
  for (let i = 0; ; ) {
    const start = text.indexOf("<diagram", i), head = start < 0 ? -1 : text.indexOf(">", start), end = head < 0 ? -1 : text.indexOf("</diagram>", head);
    if (end < 0) break;
    i = end + 10;
    if (pages.length >= PAGES_MAX) { more++; continue; }
    let name = "";
    readTags(text.slice(start, head + 1), { open(_, a) { name = a.get("name") ?? ""; }, close() { /* one tag */ } });
    const body = text.slice(head + 1, end);
    pages.push({ name: plainWords(name), xml: body.includes("<mxGraphModel") ? body : body.trim() ? await unpack(body) : "" });
  }
  return pages.length ? { pages, more } : { pages: [{ name: "", xml: text }], more: 0 };
}

const SPECIAL: readonly (readonly [RegExp, BoxKind])[] = [
  [/rhombus|decision/, "diamond"], [/ellipse|circle|start_1|start_2|on-page_ref/i, "ellipse"], [/hexagon|preparation/, "hexagon"],
  [/cylinder|datastore|database|direct_data/, "cylinder"], [/^(note|note2|postit)$|sticky/, "sticky"], [/terminator|startend|^start$/, "pill"],
];
const PLAIN = new Set(["", "rect", "rectangle", "label", "partialRectangle", "process", "table", "tableRow", "swimlane", "ext", "mxgraph.flowchart.process"]);

/** The kind that draws nearest to this look. `plain` is false for a shape Canvas has nothing like. */
function kindOf(style: ReadonlyMap<string, string>): { kind: BoxKind; plain: boolean } {
  // The first word of a style can name the shape itself: "ellipse;html=1".
  const first = style.keys().next().value ?? "", shape = style.get("shape") ?? (style.get(first) === "" ? first : "");
  if (style.has("text") || shape === "text") return { kind: "text", plain: true };
  for (const [re, kind] of SPECIAL) if (re.test(shape)) return { kind, plain: true };
  if (style.get("rounded") === "1" && num(style.get("arcSize")) >= 40) return { kind: "pill", plain: true };
  return { kind: "rect", plain: PLAIN.has(shape) || shape === "rounded" || !style.has("shape") };
}

export async function readDrawio(text: string): Promise<ReadBoard> {
  const { pages, more } = await pagesOf(text), m = new Making();
  const n = { pictures: 0, special: 0, bends: 0, cells: false, dangling: 0 };
  const filled = pages.map((p) => ({ ...p, ...cellsOf(p.xml) })).filter((p) => p.cells.some((c) => c.vertex || c.edge));
  let right = 0;
  for (const page of filled) {
    if (page.more) n.cells = true;
    right = drawPage(m, page, filled.length > 1 ? right : null, n) + PAGE_GAP;
  }
  return {
    what: "draw.io diagram", title: filled.length === 1 && filled[0] && !/^page-\d+$/i.test(filled[0].name) ? filled[0].name || null : null, doc: m.doc, pictures: m.pictures, left: [],
    notes: [
      ...(filled.length > 1 ? [`Each of its ${filled.length} pages becomes a frame, side by side.`] : []),
      "Colours become the nearest ones Canvas has, which has no yellow or orange. Fonts and shadows stay behind.",
      ...said(n.special, "shape Canvas has nothing like becomes a rectangle.", "shapes Canvas has nothing like become rectangles."),
      ...said(n.pictures, "picture is not in the file. An empty box stands in its place.", "pictures are not in the file. An empty box stands in the place of each."),
      ...said(n.bends, "line loses the bends it was given by hand.", "lines lose the bends they were given by hand."),
      ...said(n.dangling, "line goes nowhere and is left out.", "lines go nowhere and are left out."),
      ...(more ? [`Only the first ${PAGES_MAX} pages were read.`] : []),
      ...(n.cells ? ["The file holds more than Canvas reads, so its end is left out."] : []),
      ...m.lastNotes(),
    ],
  };
}

interface Counts { pictures: number; special: number; bends: number; cells: boolean; dangling: number }
/** Where a cell's own corner is, and the frame it stands in with that frame's corner. */
interface Placed { x: number; y: number; w: number; h: number; frame: ParentId; fx: number; fy: number; hidden: boolean }

/** Draws one page. `at` is where its frame starts when the pages stand side by side. Gives back how far right it reaches. */
function drawPage(m: Making, page: Page & { cells: Cell[] }, at: number | null, n: Counts): number {
  const byId = new Map<string, Cell>(), holds = new Set<string>();
  for (const c of page.cells) if (c.id && !byId.has(c.id)) byId.set(c.id, c);
  for (const c of page.cells) if (c.vertex && c.parent) holds.add(c.parent);
  const made = new Map<string, ShapeId>(), lines = new Map<string, ShapeId>(), placed = new Map<string, Placed>();

  let origin = { x: 0, y: 0 }, outer: ParentId = "root";
  const reach = { x0: Number.POSITIVE_INFINITY, y0: Number.POSITIVE_INFINITY, x1: Number.NEGATIVE_INFINITY, y1: Number.NEGATIVE_INFINITY };
  const top = (c: Cell): boolean => { const p = byId.get(c.parent); return !p?.vertex && !p?.edge; };
  for (const c of page.cells) {
    if (!c.geo || !top(c)) continue;
    const spots = c.vertex ? [{ x: c.geo.x, y: c.geo.y }, { x: c.geo.x + c.geo.w, y: c.geo.y + c.geo.h }] : [c.geo.from, c.geo.to];
    for (const p of spots) if (p) { reach.x0 = Math.min(reach.x0, p.x); reach.y0 = Math.min(reach.y0, p.y); reach.x1 = Math.max(reach.x1, p.x); reach.y1 = Math.max(reach.y1, p.y); }
  }
  if (!(reach.x0 <= reach.x1)) Object.assign(reach, { x0: 0, y0: 0, x1: 400, y1: 300 });
  let right = 0;
  if (at !== null) {
    const w = reach.x1 - reach.x0 + 2 * PAGE_PAD, h = reach.y1 - reach.y0 + 2 * PAGE_PAD;
    const id = m.box("frame", { x: at, y: 0, w, h }, "root", { fill: "neutral", stroke: "neutral", text: page.name });
    if (id) { outer = id; origin = { x: PAGE_PAD - reach.x0, y: PAGE_PAD - reach.y0 }; }
    right = at + w;
  }

  /** The place of a cell, by its parents' places. A parent that is missing, or inside its own child, is the page. */
  const placeOf = (c: Cell | undefined, depth = 0): Placed => {
    if (!c || depth > DEEP) return { x: origin.x, y: origin.y, w: 0, h: 0, frame: outer, fx: 0, fy: 0, hidden: false };
    const known = placed.get(c.id);
    if (known) return known;
    const p = placeOf(byId.get(c.parent), depth + 1), g = c.vertex ? c.geo : null, frame = c.id ? made.get(c.id) : undefined, hidden = p.hidden || c.hidden;
    const x = g ? p.x + (g.relative ? g.x * p.w + g.offset.x : g.x) : p.x, y = g ? p.y + (g.relative ? g.y * p.h + g.offset.y : g.y) : p.y;
    const inFrame = frame !== undefined && m.doc.get(frame)?.kind === "frame";
    const out: Placed = { x, y, w: g?.w ?? p.w, h: g?.h ?? p.h, frame: inFrame ? frame : p.frame, fx: inFrame ? x : p.fx, fy: inFrame ? y : p.fy, hidden };
    if (c.id) placed.set(c.id, out);
    return out;
  };
  const wordsOf = (c: Cell): string => (c.style.get("html") === "1" || /^</.test(c.value) ? htmlText(c.value) : c.value);
  const linkOf = (c: Cell): string | undefined => c.link || /<a\s[^>]*href="(https?:\/\/[^"]+)"/i.exec(c.value)?.[1] || undefined;

  const labels: { line: string; text: string }[] = [], edges: Cell[] = [], late: Cell[] = [];
  // draw.io writes a parent before what is in it; a file that does not is read as if it had, once more round.
  const queue = page.cells.filter((c) => { if (c.edge) edges.push(c); return c.vertex; });
  const drawBox = (c: Cell, again: boolean): void => {
    const p = byId.get(c.parent);
    if (p?.edge) { labels.push({ line: c.parent, text: wordsOf(c) }); return; }
    if (!again && p?.vertex && !placed.has(p.id)) { late.push(c); return; }
    if (c.id && made.has(c.id)) return;
    const { style } = c, inner = placeOf(p), g = c.geo, here = { x: inner.x + (g?.relative ? g.x * inner.w + g.offset.x : g?.x ?? 0), y: inner.y + (g?.relative ? g.y * inner.h + g.offset.y : g?.y ?? 0) };
    const w = g?.w ?? 0, h = g?.h ?? 0, holder = c.id !== "" && holds.has(c.id);
    // A group and a table's row are only there to hold others: they draw nothing.
    const unseen = style.has("group") || style.get("shape") === "tableRow" || (style.get("fillColor") === "none" && style.get("strokeColor") === "none" && holder && !c.value);
    if (unseen) { placeOf(c); return; }
    const frame = holder && (style.has("swimlane") || style.get("shape") === "swimlane" || style.get("shape") === "table" || style.get("container") === "1");
    const address = style.get("image"), shape = style.get("shape") ?? "", pictured = address !== undefined || shape === "image";
    const { kind, plain } = frame ? { kind: "frame" as const, plain: true } : kindOf(style);
    const text = wordsOf(c), size = sizeFor(num(style.get("fontSize"), 12), SMALL, LARGE), hidden = inner.hidden || c.hidden;
    const box = { x: here.x - inner.fx, y: here.y - inner.fy, w, h, rot: frame ? 0 : (num(style.get("rotation")) * Math.PI) / 180 };
    const fill: Fill = kind === "text" ? "none" : fillFor(style.get("fillColor"), "neutral"), stroke: Fill = kind === "text" || kind === "sticky" ? "none" : fillFor(style.get("strokeColor"), fill === "none" ? "neutral" : fill);
    const look = { fill, stroke, text, size, url: linkOf(c), hidden, ...(style.get("rounded") === "1" ? { corners: "soft" as const } : {}), ...(style.get("shadow") === "1" ? { shadow: true } : {}), ...(style.get("dashed") === "1" ? { dash: "dashed" as const } : {}) };
    let id: ShapeId | null;
    if (pictured) {
      // draw.io leaves "base64" out of a picture it keeps in a style, as a semicolon would end it.
      const blob = pictureIn(address?.replace(/^(data:image\/[a-z+]+),/, "$1;base64,"));
      id = m.box("rect", box, inner.frame, { ...look, fill: "neutral", stroke: "none", text: text || (blob ? "" : "Picture") });
      if (blob && id) m.pictures.push({ id, blob }); else n.pictures++;
    } else {
      if (!plain) n.special++;
      id = kind === "text" ? m.textBox(box, inner.frame, look) : m.box(kind, box, inner.frame, look);
    }
    if (id && c.id) made.set(c.id, id);
    placeOf(c);
  };
  for (const c of queue) drawBox(c, false);
  for (const c of late) drawBox(c, true);

  for (const c of edges) {
    const { style } = c, p = placeOf(byId.get(c.parent)), g = c.geo;
    const end = (key: string, spot: { x: number; y: number } | undefined): End | null => {
      const to = made.get(key);
      if (to) return { shape: to, side: "auto" };
      return spot ? { x: p.x + spot.x - p.fx, y: p.y + spot.y - p.fy } : null;
    };
    const from = end(c.source, g?.from), to = end(c.target, g?.to);
    if (!from || !to || ("shape" in from && "shape" in to && from.shape === to.shape)) { n.dangling++; continue; }
    if (g?.bends) n.bends++;
    const elbow = /orthogonal|elbow|entityRelation|segment|isometric/i.test(style.get("edgeStyle") ?? ""), tip = (key: string, usual: string) => ((style.get(key) || usual) === "none" ? "none" as const : "arrow" as const);
    const curved = style.get("curved") === "1", dots = /^[01](\.\d+)?\s/.test(style.get("dashPattern") ?? "");
    const mark = (key: string): Mark | undefined => { const name = style.get(`${key}Arrow`); return name === "block" && style.get(`${key}Fill`) === "0" ? "hollow" : name && Object.hasOwn(MARK_OF, name) ? MARK_OF[name] : undefined; };
    const id = m.line(from, to, p.frame, {
      curve: curved, dotted: dots, fromMark: mark("start"), toMark: mark("end"),
      route: elbow || curved ? "elbow" : "straight", fromHead: tip("startArrow", "none"), toHead: tip("endArrow", "classic"), stroke: strokeFor(style.get("strokeColor")),
      line: style.get("dashed") === "1" ? "dashed" : num(style.get("strokeWidth"), 1) >= 3 ? "thick" : undefined, text: wordsOf(c), hidden: p.hidden || c.hidden,
    });
    if (id && c.id) lines.set(c.id, id);
  }
  for (const l of labels) { const id = lines.get(l.line); if (id) m.addToLine(id, l.text); }
  return right;
}
