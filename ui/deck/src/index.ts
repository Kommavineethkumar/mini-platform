// A deck of slides as a PowerPoint file (.pptx, ECMA-376), written from a small description: real shapes, text and tables
// that stay editable, not pictures of them. Keynote, Google Slides and LibreOffice open the same file.
//
// Pure: a `Deck` in, bytes out. Nothing is fetched and no library is used. Text comes from people and models and is not
// trusted: everything written goes through `xml`. Positions and sizes are in points on a slide of `deck.size`.
//
// What is written is the smallest package PowerPoint opens without repairing it: one theme, one master, one blank layout,
// the slides, and a notes page (with the master it needs) for a slide that has notes.
import { inkOn, over, solid, type Solid } from "./colour";
import { zip } from "./zip";

export { inkOn, over, solid, type Solid } from "./colour";

export const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** A 16:9 slide, in points: PowerPoint's own default. */
export const WIDE = { w: 960, h: 540 } as const;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

export interface TextRun { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string; size?: number; mono?: boolean; /** The name of the face these words are set in, where it is not the deck's own. */ face?: string; /** Where a link in the words goes (markdown.ts, for a page to read). A slide shows the words. */ href?: string }
export interface Paragraph { runs: TextRun[]; /** Words quoted from someone (markdown.ts, for a page to read). */ quote?: boolean; /** A dot, or the number this item has in its list. */ bullet?: boolean | number; /** How deep in its list, from 0. */ level?: number; align?: "left" | "center" | "right"; /** Room above, in points. */ before?: number }
export interface TextBody {
  /** Plain text is one paragraph a line. */
  paragraphs: string | Paragraph[];
  size: number;
  color?: string;
  bold?: boolean;
  align?: "left" | "center" | "right";
  anchor?: "top" | "middle" | "bottom";
  /** Room between the box and its text at the sides, in points. */
  inset?: number;
}

export type BoxShape = "rect" | "ellipse" | "diamond" | "pill" | "round" | "hexagon" | "cylinder";
export type PathStep = readonly ["M" | "L", number, number] | readonly ["C", number, number, number, number, number, number] | readonly ["Z"];
/** Dashes, or round dots. */
export type Dash = "dashed" | "dotted";
/** The ends PowerPoint can put on a line: a filled arrow, an open one, a dot, a diamond. */
export type LineEnd = "triangle" | "arrow" | "oval" | "diamond";
export type Item =
  | (Rect & { kind: "box"; shape: BoxShape; /** Degrees, clockwise, about its middle. */ turn?: number; fill?: string; line?: string; lineWidth?: number; dash?: Dash; /** How far the corners of a `rect` are rounded, in points. */ round?: number; /** A soft shadow under it. */ shadow?: boolean; text?: TextBody; name?: string; /** An outline of its own in place of `shape`, in points from its corner: moves, lines, curves and closes. */ path?: readonly PathStep[]; /** The part of it that holds its text; all of it without one. */ within?: Rect })
  | { kind: "line"; points: Pt[]; color: string; width: number; dashed?: boolean | Dash; /** What stands at its ends: `true` is a plain arrow. */ start?: boolean | LineEnd; end?: boolean | LineEnd; name?: string }
  | (Rect & { kind: "picture"; png: Uint8Array; alt: string })
  | (Rect & { kind: "table"; head: string[]; rows: string[][]; align?: ("left" | "center" | "right" | undefined)[]; size: number; accent?: string; ink?: string });

export interface Slide {
  /** What the slide is called: its title for screen readers and the outline. Drawn only when `showTitle` gives it a place. */
  title: string;
  showTitle?: Rect & { size: number; color?: string };
  background?: string;
  items: Item[];
  notes?: string;
}

export interface Look {
  /** The team's colour: the deck's first accent, which PowerPoint gives to whatever is added later. */
  accent?: string;
  /** The team's logo, small in the bottom right corner of every slide. It sits on the master, so one change moves or removes it. */
  logo?: { png: Uint8Array; w: number; h: number; name: string };
}

export interface Deck { title: string; size?: { w: number; h: number }; slides: Slide[]; look?: Look; font?: string }

/** PowerPoint measures in English Metric Units: 12,700 to a point. */
const emu = (pt: number): number => Math.round((Number.isFinite(pt) ? pt : 0) * 12700);
/** PowerPoint opens slides from 1 to 56 inches on a side. */
const SIDE = { min: 72, max: 4032 } as const;

const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const xml = (s: string): string => s.replace(NOT_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PART = "application/vnd.openxmlformats-officedocument.presentationml";

const fillOf = (c: Solid | undefined): string => (c ? `<a:solidFill><a:srgbClr val="${c.hex}">${c.alpha < 1 ? `<a:alpha val="${Math.round(c.alpha * 100000)}"/>` : ""}</a:srgbClr></a:solidFill>` : "<a:noFill/>");
const place = (r: Rect, turn = 0): string => `<a:xfrm${turn ? ` rot="${Math.round((((turn % 360) + 360) % 360) * 60000)}"` : ""}><a:off x="${emu(r.x)}" y="${emu(r.y)}"/><a:ext cx="${Math.max(0, emu(r.w))}" cy="${Math.max(0, emu(r.h))}"/></a:xfrm>`;

const PRESET: Record<BoxShape, string> = {
  rect: '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', ellipse: '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>', diamond: '<a:prstGeom prst="diamond"><a:avLst/></a:prstGeom>',
  pill: '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst></a:prstGeom>', round: '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 6000"/></a:avLst></a:prstGeom>',
  hexagon: '<a:prstGeom prst="hexagon"><a:avLst/></a:prstGeom>', cylinder: '<a:prstGeom prst="can"><a:avLst/></a:prstGeom>',
};

/** A shape drawn by its own path. */
function pathGeom(w: number, h: number, path: readonly PathStep[], within?: Rect): string {
  const pt = (x: number, y: number) => `<a:pt x="${emu(x)}" y="${emu(y)}"/>`, r = within;
  const steps = path.map((s) => {
    if (s[0] === "Z") return "<a:close/>";
    if (s[0] === "C") return `<a:cubicBezTo>${pt(s[1], s[2])}${pt(s[3], s[4])}${pt(s[5], s[6])}</a:cubicBezTo>`;
    const at = pt(s[1], s[2]);
    return s[0] === "M" ? `<a:moveTo>${at}</a:moveTo>` : `<a:lnTo>${at}</a:lnTo>`;
  }).join("");
  // As shares of the shape, which every reader of these files takes; plain numbers here lose the text in some.
  const share = (name: string, of: "w" | "h", v: number, all: number) => `<a:gd name="${name}" fmla="*/ ${of} ${Math.round((v / (all || 1)) * 100000)} 100000"/>`;
  const guides = r ? share("inL", "w", r.x, w) + share("inT", "h", r.y, h) + share("inR", "w", r.x + r.w, w) + share("inB", "h", r.y + r.h, h) : "", box = r ? 'l="inL" t="inT" r="inR" b="inB"' : 'l="0" t="0" r="r" b="b"';
  return `<a:custGeom><a:avLst/><a:gdLst>${guides}</a:gdLst><a:ahLst/><a:cxnLst/><a:rect ${box}/><a:pathLst><a:path w="${Math.max(1, emu(w))}" h="${Math.max(1, emu(h))}">${steps}</a:path></a:pathLst></a:custGeom>`;
}

const ALIGN = { left: "l", center: "ctr", right: "r" } as const;
const ANCHOR = { top: "t", middle: "ctr", bottom: "b" } as const;
/** A font size in hundredths of a point, inside what PowerPoint takes. */
const sz = (pt: number): number => Math.round(Math.min(4000, Math.max(1, pt)) * 100);

function runProps(tag: "a:rPr" | "a:endParaRPr", size: number, r: Omit<TextRun, "text">): string {
  const c = solid(r.color);
  return `<${tag} lang="en-US" sz="${sz(r.size ?? size)}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""}${r.underline ? ' u="sng"' : ""}${r.strike ? ' strike="sngStrike"' : ""} dirty="0">${c ? fillOf(c) : '<a:solidFill><a:schemeClr val="tx1"/></a:solidFill>'}${r.mono ? '<a:latin typeface="Courier New"/><a:cs typeface="Courier New"/>' : r.face ? `<a:latin typeface="${xml(r.face)}"/><a:cs typeface="${xml(r.face)}"/>` : ""}</${tag}>`;
}

/** Is this a line of a list? A list numbered from nought has an item 0, so a number counts whatever it is. */
export const isItem = (p: Paragraph): boolean => p.bullet === true || typeof p.bullet === "number";

/** Whether these words run from right to left, by their first letter, as Hebrew and Arabic do: it says where a full stop and a number go among them. */
const runsLeftward = (words: string): boolean => /^[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(/\p{L}/u.exec(words)?.[0] ?? "");

function paragraphs(t: TextBody): string {
  const list: Paragraph[] = typeof t.paragraphs === "string" ? t.paragraphs.split(/\r\n?|\n/).map((text) => ({ runs: text ? [{ text }] : [] })) : t.paragraphs;
  const base = { ...(t.bold ? { bold: true } : {}), ...(t.color ? { color: t.color } : {}) };
  return list.map((p) => {
    const align = p.align ?? t.align, hang = emu(t.size * (typeof p.bullet === "number" ? 1.4 : 1.1)), deep = Math.min(8, Math.max(0, Math.trunc(p.level ?? 0)));
    const mark = typeof p.bullet === "number" ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="${Math.min(32767, Math.max(1, Math.trunc(p.bullet) || 1))}"/>` : p.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : "<a:buNone/>";
    const props = `<a:pPr${isItem(p) ? ` marL="${hang + deep * emu(t.size * 1.4)}" indent="-${hang}"${deep ? ` lvl="${deep}"` : ""}` : ""}${align ? ` algn="${ALIGN[align]}"` : ""}${runsLeftward(p.runs.map((r) => r.text).join("")) ? ' rtl="1"' : ""}>${p.before ? `<a:spcBef><a:spcPts val="${Math.round(p.before * 100)}"/></a:spcBef>` : ""}${mark}</a:pPr>`;
    // A line break inside a run would be dropped, so it is written as one.
    const runs = p.runs.filter((r) => r.text).map((r) => r.text.split(/\r\n?|\n/).map((text) => `<a:r>${runProps("a:rPr", t.size, { ...base, ...r })}<a:t>${xml(text)}</a:t></a:r>`).join("<a:br/>")).join("");
    return `<a:p>${props}${runs || runProps("a:endParaRPr", t.size, base)}</a:p>`;
  }).join("") || "<a:p/>";
}

function textBody(t: TextBody | undefined, tag = "p:txBody"): string {
  if (!t) return `<${tag}><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></${tag}>`;
  const i = emu(t.inset ?? 0);
  return `<${tag}><a:bodyPr wrap="square" lIns="${i}" tIns="0" rIns="${i}" bIns="0" rtlCol="0" anchor="${ANCHOR[t.anchor ?? "top"]}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs(t)}</${tag}>`;
}

/** Collects the pictures of one part (a slide, the master) under the relationship ids it names them by. */
class Pictures {
  readonly rels: string[] = [];
  constructor(private readonly media: Map<Uint8Array, string>, private readonly first: number) {}
  id(png: Uint8Array): string {
    let file = this.media.get(png);
    if (!file) { file = `image${this.media.size + 1}.png`; this.media.set(png, file); }
    const id = `rId${this.first + this.rels.length}`;
    this.rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="../media/${file}"/>`);
    return id;
  }
}

const picture = (id: number, rel: string, r: Rect, alt: string): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id}" descr="${xml(alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${place(r)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

const dashXml = (d: Dash | undefined): string => (d ? `<a:prstDash val="${d === "dotted" ? "sysDot" : "dash"}"/>` : "");

function lineItem(l: Extract<Item, { kind: "line" }>, id: number): string {
  const pts = l.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), color = solid(l.color);
  if (pts.length < 2 || !color) return "";
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  // A drawn path is measured in its own units; a flat line still needs a unit of room on that side.
  const path = pts.map((p, i) => { const at = `<a:pt x="${emu(p.x - x)}" y="${emu(p.y - y)}"/>`; return i ? `<a:lnTo>${at}</a:lnTo>` : `<a:moveTo>${at}</a:moveTo>`; }).join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(l.name || `Line ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place({ x, y, w, h })}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${Math.max(1, emu(w))}" h="${Math.max(1, emu(h))}" fill="none">${path}</a:path></a:pathLst></a:custGeom><a:noFill/><a:ln w="${emu(l.width)}" cap="rnd">${fillOf(color)}${l.dashed ? dashXml(l.dashed === true ? "dashed" : l.dashed) : ""}<a:round/>${l.start ? `<a:headEnd type="${l.start === true ? "triangle" : l.start}"/>` : ""}${l.end ? `<a:tailEnd type="${l.end === true ? "triangle" : l.end}"/>` : ""}</a:ln></p:spPr></p:sp>`;
}

/** The room a table's rows take, in points: what `tableRows` gives them. */
export const tableRowHeight = (size: number): number => size * 2;

function tableItem(t: Extract<Item, { kind: "table" }>, id: number): string {
  const cols = Math.max(1, t.head.length), accent = solid(t.accent) ?? { hex: "44546A", alpha: 1 }, h = emu(tableRowHeight(t.size));
  const rule = (side: string) => `<a:${side} w="6350">${fillOf({ ...accent, alpha: 0.35 })}</a:${side}>`, none = (side: string) => `<a:${side} w="0"><a:noFill/></a:${side}>`;
  const cell = (text: string, col: number, head: boolean) => `<a:tc>${textBody({ paragraphs: text, size: t.size, bold: head, color: head ? inkOn(accent) === "FFFFFF" ? "#FFFFFF" : "#000000" : t.ink, align: t.align?.[col] }, "a:txBody")}<a:tcPr marL="${emu(8)}" marR="${emu(8)}" marT="${emu(4)}" marB="${emu(4)}" anchor="ctr">${none("lnL")}${none("lnR")}${none("lnT")}${rule("lnB")}${head ? fillOf(accent) : "<a:noFill/>"}</a:tcPr></a:tc>`;
  const row = (cells: string[], head: boolean) => `<a:tr h="${h}">${Array.from({ length: cols }, (_, i) => cell(cells[i] ?? "", i, head)).join("")}</a:tr>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(t.x)}" y="${emu(t.y)}"/><a:ext cx="${emu(t.w)}" cy="${h * (t.rows.length + 1)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${Math.floor(emu(t.w) / cols)}"/>`.repeat(cols)}</a:tblGrid>${row(t.head, true)}${t.rows.map((r) => row(r, false)).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

/** A rectangle with its corners rounded by so many points: PowerPoint keeps the share of the shorter side, in 100,000ths. */
const roundOf = (it: Extract<Item, { kind: "box" }>): string | null => {
  const least = Math.min(it.w, it.h);
  return it.shape === "rect" && it.round && it.round > 0 && least > 0
    ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(Math.min(0.5, it.round / least) * 100_000)}"/></a:avLst></a:prstGeom>` : null;
};
const SHADOW = `<a:effectLst><a:outerShdw blurRad="${emu(12)}" dist="${emu(4)}" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="22000"/></a:srgbClr></a:outerShdw></a:effectLst>`;

function itemXml(it: Item, id: number, pics: Pictures): string {
  switch (it.kind) {
    case "line": return lineItem(it, id);
    case "table": return tableItem(it, id);
    case "picture": return picture(id, pics.id(it.png), it, it.alt);
    case "box": {
      const line = solid(it.line), plain = !solid(it.fill) && !line;
      return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xml(it.name || `${plain ? "Text" : "Shape"} ${id}`)}"/><p:cNvSpPr${plain ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr>${place(it, it.turn)}${it.path?.length ? pathGeom(it.w, it.h, it.path, it.within) : roundOf(it) ?? PRESET[it.shape]}${fillOf(solid(it.fill))}<a:ln w="${emu(it.lineWidth ?? 1)}"${it.path ? ' cap="rnd"' : ""}>${fillOf(line)}${line ? dashXml(it.dash) : ""}${it.path ? "<a:round/>" : ""}</a:ln>${it.shadow ? SHADOW : ""}</p:spPr>${textBody(it.text)}</p:sp>`;
    }
  }
}

const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const relsOf = (rows: string[]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.join("")}</Relationships>`;
const rel = (id: string, type: string, target: string): string => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;

/** The slide's title. One with no place of its own sits just above the slide, as PowerPoint puts a hidden title: read out and outlined, not drawn. */
function titleItem(s: Slide, size: { w: number; h: number }): string {
  const at = s.showTitle, r = at ?? { x: 0, y: -40, w: size.w, h: 30 };
  return `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>${place(r)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${textBody({ paragraphs: s.title || "Slide", size: at?.size ?? 18, bold: !!at, ...(at?.color ? { color: at.color } : {}), anchor: "middle" })}</p:sp>`;
}

function slideXml(s: Slide, size: { w: number; h: number }, pics: Pictures): string {
  const bg = solid(s.background), items: string[] = [titleItem(s, size)];
  s.items.forEach((it, i) => { items.push(itemXml(it, i + 3, pics)); });
  return `${HEAD}<p:sld ${NS}><p:cSld name="${xml(s.title || "Slide")}">${bg ? `<p:bg><p:bgPr>${fillOf(bg)}<a:effectLst/></p:bgPr></p:bg>` : ""}<p:spTree>${TREE}${items.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

/** Accents for a deck with no colour of its own: calm, told apart in black and white too. */
const ACCENTS = ["1F4FD1", "2C9F6B", "D9822B", "C2477D", "8A5CD6", "2B8FBD"] as const;

function themeXml(deck: Deck): string {
  const own = solid(deck.look?.accent)?.hex, font = xml(deck.font || "Arial");
  const accents = own ? [own, ...ACCENTS.filter((c) => c !== own)].slice(0, 6) : ACCENTS;
  const c = (tag: string, hex: string) => `<a:${tag}><a:srgbClr val="${hex}"/></a:${tag}>`;
  const flat = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', ln = `<a:ln w="9525">${flat}</a:ln>`, fx = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  const face = `<a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  return `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Mini"><a:themeElements><a:clrScheme name="Mini">${c("dk1", "000000")}${c("lt1", "FFFFFF")}${c("dk2", "1B1F27")}${c("lt2", "F3F5FA")}${accents.map((a, i) => c(`accent${i + 1}`, a)).join("")}${c("hlink", accents[0] as string)}${c("folHlink", "6D7A86")}</a:clrScheme><a:fontScheme name="Mini"><a:majorFont>${face}</a:majorFont><a:minorFont>${face}</a:minorFont></a:fontScheme><a:fmtScheme name="Mini"><a:fillStyleLst>${flat.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${ln.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${fx.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${flat.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const BG = '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>';
const holder = (id: number, name: string, type: string, r: Rect, extra = ""): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${type === "sldImg" ? ' noRot="1" noChangeAspect="1"' : ""}/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${extra}/></p:nvPr></p:nvSpPr><p:spPr>${place(r)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${type === "sldImg" ? "" : "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></p:txBody>"}</p:sp>`;

/** The logo's place: inside the bottom right corner, no taller than a fourteenth of the slide. */
function logoRect(l: { w: number; h: number }, size: { w: number; h: number }): Rect {
  const k = Math.min(size.h / 14 / Math.max(1, l.h), size.w / 6 / Math.max(1, l.w)), w = l.w * k, h = l.h * k, gap = size.h / 30;
  return { x: size.w - gap - w, y: size.h - gap - h, w, h };
}

/** The deck as the bytes of a .pptx. A deck without slides gets one empty slide, because PowerPoint will not open none. */
export function pptx(deck: Deck): Uint8Array<ArrayBuffer> {
  const side = (v: number) => Math.min(SIDE.max, Math.max(SIDE.min, v)), size = { w: side(deck.size?.w ?? WIDE.w), h: side(deck.size?.h ?? WIDE.h) };
  const slides = deck.slides.length ? deck.slides : [{ title: deck.title, items: [] }];
  const media = new Map<Uint8Array, string>(), files: [string, string | Uint8Array][] = [], types: string[] = [];
  const part = (path: string, type: string, body: string, rels?: string[]) => {
    files.push([path, body]);
    types.push(`<Override PartName="/${path}" ContentType="${type}"/>`);
    if (rels) files.push([path.replace(/([^/]+)$/, "_rels/$1.rels"), relsOf(rels)]);
  };
  const noted = slides.some((s) => s.notes?.trim());

  const logo = deck.look?.logo, onMaster = new Pictures(media, 3);
  const masterItems = [holder(2, "Title 1", "title", { x: size.w * 0.06, y: size.h * 0.06, w: size.w * 0.88, h: size.h * 0.14 }), logo ? picture(3, onMaster.id(logo.png), logoRect(logo, size), logo.name) : ""].join("");
  const plain = (n: string) => `<p:${n}><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:${n}>`;
  part("ppt/slideMasters/slideMaster1.xml", `${PART}.slideMaster+xml`,
    `${HEAD}<p:sldMaster ${NS}><p:cSld>${BG}<p:spTree>${TREE}${masterItems}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles>${plain("titleStyle")}${plain("bodyStyle")}${plain("otherStyle")}</p:txStyles></p:sldMaster>`,
    [rel("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), rel("rId2", "theme", "../theme/theme1.xml"), ...onMaster.rels]);
  part("ppt/slideLayouts/slideLayout1.xml", `${PART}.slideLayout+xml`,
    `${HEAD}<p:sldLayout ${NS} type="titleOnly" preserve="1"><p:cSld name="Title only"><p:spTree>${TREE}${holder(2, "Title 1", "title", { x: size.w * 0.06, y: size.h * 0.06, w: size.w * 0.88, h: size.h * 0.14 })}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    [rel("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")]);
  part("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml", themeXml(deck));
  // A notes page is US Letter, upright, whatever the slides are.
  const page = { w: 540, h: 720 }, shownAt = { x: 54, y: 54, w: 432, h: 432 * (size.h / size.w) }, thumb = shownAt.h > 324 ? { x: (page.w - 324 * (size.w / size.h)) / 2, y: 54, w: 324 * (size.w / size.h), h: 324 } : shownAt;
  if (noted) {
    part("ppt/notesMasters/notesMaster1.xml", `${PART}.notesMaster+xml`,
      `${HEAD}<p:notesMaster ${NS}><p:cSld>${BG}<p:spTree>${TREE}${holder(2, "Slide Image 1", "sldImg", thumb, ' idx="2"')}${holder(3, "Notes 2", "body", { x: 54, y: 396, w: 432, h: 288 }, ' sz="quarter" idx="3"')}</p:spTree></p:cSld>${CLR_MAP}</p:notesMaster>`,
      [rel("rId1", "theme", "../theme/theme2.xml")]);
    part("ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml", themeXml(deck));
  }
  slides.forEach((s, i) => {
    const n = i + 1, notes = s.notes?.trim(), pics = new Pictures(media, 3), body = slideXml(s, size, pics);
    part(`ppt/slides/slide${n}.xml`, `${PART}.slide+xml`, body, [rel("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ...(notes ? [rel("rId2", "notesSlide", `../notesSlides/notesSlide${n}.xml`)] : []), ...pics.rels]);
    if (notes) {
      part(`ppt/notesSlides/notesSlide${n}.xml`, `${PART}.notesSlide+xml`,
        `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notes.split(/\r\n?|\n/).map((l) => `<a:p>${l ? `<a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xml(l)}</a:t></a:r>` : ""}</a:p>`).join("")}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
        [rel("rId1", "notesMaster", "../notesMasters/notesMaster1.xml"), rel("rId2", "slide", `../slides/slide${n}.xml`)]);
    }
  });
  const ids = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`).join("");
  part("ppt/presentation.xml", `${PART}.presentation.main+xml`,
    `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>' : ""}<p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="${emu(size.w)}" cy="${emu(size.h)}"/><p:notesSz cx="${emu(page.w)}" cy="${emu(page.h)}"/></p:presentation>`,
    [rel("rId1", "slideMaster", "slideMasters/slideMaster1.xml"), rel("rId2", "theme", "theme/theme1.xml"), ...(noted ? [rel("rId3", "notesMaster", "notesMasters/notesMaster1.xml")] : []), ...slides.map((_, i) => rel(`rId${i + 10}`, "slide", `slides/slide${i + 1}.xml`))]);
  part("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(deck.title)}</dc:title></cp:coreProperties>`);
  for (const [png, file] of media) files.push([`ppt/media/${file}`, png]);
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${types.join("")}</Types>`],
    ["_rels/.rels", relsOf([rel("rId1", "officeDocument", "ppt/presentation.xml"), '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'])],
    ...files,
  ]);
}

/** A CSS colour as it looks laid over `under`, with no transparency left: a slide's background has to be solid. */
export function flat(css: string | undefined, under: string): string | undefined {
  const c = solid(css), u = solid(under);
  return c && u ? `#${over(c, u).hex}` : c ? `#${c.hex}` : undefined;
}
