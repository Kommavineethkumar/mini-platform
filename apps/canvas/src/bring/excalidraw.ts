// An Excalidraw drawing (.excalidraw, or what it copies): JSON with a list of `elements` and the pictures in `files`. Field names are from
// Excalidraw's own element types, written from memory. Every field may be missing or anything at all. Pure.
import { FileRefusal } from "@mini/bring/text";
import type { End, Head, Mark, ParentId, ShapeId } from "../model";
import { fillFor, plainColour, strokeFor } from "./colours";
import { amount, Making, num, plainWords, type ReadBoard, said, sizeFor } from "./making";
import { drawingsOf, drawingSvg, POINTS_MAX, type Stroke } from "./strokes";

type El = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is El => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: unknown, key: string): unknown => (isObj(o) && Object.hasOwn(o, key) ? o[key] : undefined);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export const isExcalidraw = (v: unknown): boolean => isObj(v) && Array.isArray(own(v, "elements")) && (/^excalidraw/.test(str(own(v, "type"))) || (own(v, "elements") as unknown[]).some((e) => typeof own(e, "versionNonce") === "number" && typeof own(e, "strokeColor") === "string"));

/** What Excalidraw puts at the end of a line, by its name for it. Any other it draws is an arrow here. */
const MARK_OF: Readonly<Record<string, Mark>> = { arrow: "open", triangle_outline: "hollow", dot: "dot", circle: "dot", circle_outline: "dot", diamond: "diamond", diamond_outline: "diamond", bar: "bar" };
const markIn = (v: unknown): Mark | undefined => (typeof v === "string" && Object.hasOwn(MARK_OF, v) ? MARK_OF[v] : undefined);

/** Most elements looked at, drawn or not. */
const ELEMENTS_MAX = 50_000;
/** What Excalidraw writes for M, its usual size, is 20; S is 16, L is 28. */
const SMALL = 15, LARGE = 26;
const PICTURE = /^data:(image\/(?:png|jpeg|webp|gif|bmp|avif|svg\+xml))(?:;[^,;]*)*;base64,([A-Za-z0-9+/=\s]+)$/;
/** The largest picture in a file that is opened, in characters. */
export const PICTURE_CHARS = 16_000_000;

/** The bytes of a `data:` picture, or null for anything else: an address is never fetched. */
export function pictureIn(address: unknown): Blob | null {
  if (typeof address !== "string" || address.length > PICTURE_CHARS) return null;
  const at = PICTURE.exec(address);
  if (!at?.[1] || !at[2]) return null;
  try { return new Blob([Uint8Array.from(atob(at[2].replace(/\s+/g, "")), (c) => c.charCodeAt(0))], { type: at[1] }); } catch { return null; }
}

const boxOf = (e: El) => {
  // A shape drawn from right to left can have a negative size.
  const x = num(own(e, "x")), y = num(own(e, "y")), w = num(own(e, "width")), h = num(own(e, "height"));
  return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h), rot: num(own(e, "angle")) };
};
const sizeOf = (e: El | undefined) => sizeFor(num(own(e, "fontSize"), 20), SMALL, LARGE);
/** The words as they were typed: `text` has the line breaks Excalidraw put in to fit its box. */
const wordsOf = (e: El | undefined): string => str(own(e, "originalText")) || str(own(e, "text"));

export function readExcalidraw(v: unknown): ReadBoard {
  const all = own(v, "elements"), files = own(v, "files");
  if (!Array.isArray(all)) throw new FileRefusal("This drawing has nothing in it.", "damaged");
  const els = all.slice(0, ELEMENTS_MAX).filter((e): e is El => isObj(e) && own(e, "isDeleted") !== true && typeof own(e, "type") === "string");
  const byId = new Map<string, El>();
  for (const e of els) { const id = str(own(e, "id")); if (id && !byId.has(id)) byId.set(id, e); }

  const m = new Making(), made = new Map<string, ShapeId>(), strokes: Stroke[] = [];
  let bends = 0, kinds = 0, noPicture = 0, groups = 0, points = 0, waiting = 0;

  // Frames first, so that what stands in one has somewhere to go.
  const frames = new Map<string, { id: ShapeId; x: number; y: number }>();
  for (const e of els) {
    const type = own(e, "type"), key = str(own(e, "id"));
    if ((type !== "frame" && type !== "magicframe") || frames.has(key)) continue;
    const at = boxOf(e), id = m.box("frame", { ...at, rot: 0 }, "root", { fill: "neutral", stroke: "neutral", text: str(own(e, "name")) });
    if (id) { frames.set(key, { id, x: at.x, y: at.y }); made.set(key, id); }
  }
  const placeOf = (e: El): { parent: ParentId; x: number; y: number } => { const f = frames.get(str(own(e, "frameId"))); return f ? { parent: f.id, x: f.x, y: f.y } : { parent: "root", x: 0, y: 0 }; };

  // The words inside a shape or on an arrow are an element of their own that names it.
  const inside = new Map<string, El>();
  for (const e of els) {
    const holder = str(own(e, "containerId")), of = byId.get(holder);
    if (own(e, "type") === "text" && of && own(of, "type") !== "text" && !inside.has(holder)) inside.set(holder, e);
  }

  const pointsOf = (e: El): { x: number; y: number }[] => {
    const raw = own(e, "points");
    if (!Array.isArray(raw)) return [];
    const x = num(own(e, "x")), y = num(own(e, "y")), room = Math.max(0, POINTS_MAX - points);
    const pts = raw.slice(0, room).flatMap((p) => (Array.isArray(p) ? [{ x: x + num(p[0]), y: y + num(p[1]) }] : []));
    points += pts.length;
    const turn = num(own(e, "angle"));
    if (!turn || !pts.length) return pts;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), low = (a: number[]) => a.reduce((p, q) => Math.min(p, q)), high = (a: number[]) => a.reduce((p, q) => Math.max(p, q));
    const cx = (low(xs) + high(xs)) / 2, cy = (low(ys) + high(ys)) / 2, c = Math.cos(turn), s = Math.sin(turn);
    return pts.map((p) => ({ x: cx + (p.x - cx) * c - (p.y - cy) * s, y: cy + (p.x - cx) * s + (p.y - cy) * c }));
  };

  const later: El[] = [];
  for (const e of els) {
    const type = str(own(e, "type")), key = str(own(e, "id"));
    if (frames.has(key) || made.has(key)) continue;
    if (Array.isArray(own(e, "groupIds")) && (own(e, "groupIds") as unknown[]).length) groups++;
    if (type === "text" && inside.get(str(own(e, "containerId"))) === e) continue;
    const place = placeOf(e), full = boxOf(e), at = { ...full, x: full.x - place.x, y: full.y - place.y };
    const url = own(e, "link") || undefined, locked = own(e, "locked") === true;
    if (type === "arrow") { later.push(e); continue; }
    if (type === "line" || type === "freedraw") {
      const pts = pointsOf(e);
      if (type === "line" && (pts.length === 2 || inside.has(key))) { points -= pts.length; later.push(e); continue; }
      if (!pts.length) continue;
      const first = pts[0], last = pts.at(-1), closed = !!first && !!last && pts.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) < 1;
      const fill = closed ? plainColour(own(e, "backgroundColor"), "") : "";
      strokes.push({ points: pts.map((p) => ({ x: p.x - place.x, y: p.y - place.y })), colour: plainColour(own(e, "strokeColor"), "#1e1e1e"), width: num(own(e, "strokeWidth"), 1) * (type === "freedraw" ? 2 : 1), parent: place.parent, ...(fill ? { fill } : {}) }); // style-ok: the ink Excalidraw draws in when a file names none
      continue;
    }
    const bound = inside.get(key), fill = fillFor(own(e, "backgroundColor"), "none"), edge = fillFor(own(e, "strokeColor"), "neutral");
    const look = { fill, stroke: edge, text: wordsOf(bound), size: sizeOf(bound), url: url ?? (own(bound, "link") || undefined), locked };
    let id: ShapeId | null = null;
    if (type === "text") id = m.textBox(at, place.parent, { fill: "none", stroke: "none", text: wordsOf(e), size: sizeOf(e), url, locked });
    else if (type === "ellipse" || type === "diamond") id = m.box(type, at, place.parent, look);
    else if (type === "image") {
      const blob = pictureIn(own(own(files, str(own(e, "fileId"))), "dataURL"));
      id = m.box("rect", at, place.parent, { fill: "neutral", stroke: "none", text: blob ? "" : "Picture", url, locked });
      if (blob && id) m.pictures.push({ id, blob }); else noPicture++;
    } else {
      if (type !== "rectangle") kinds++;
      id = m.box("rect", at, place.parent, type === "rectangle" ? look : { ...look, fill: "neutral", stroke: "neutral", text: look.text || str(own(e, "link")) || str(own(e, "name")) });
    }
    if (id && key) made.set(key, id);
  }

  // Lines last, when every shape they join has its place.
  for (const e of later) {
    const place = placeOf(e), pts = pointsOf(e), first = pts[0], last = pts.at(-1), key = str(own(e, "id"));
    if (!first || !last || pts.length < 2) { waiting++; continue; }
    const end = (side: string, p: { x: number; y: number }): End => { const to = made.get(str(own(own(e, side), "elementId"))); return to ? { shape: to, side: "auto" } : { x: p.x - place.x, y: p.y - place.y }; };
    let from = end("startBinding", first), to = end("endBinding", last);
    if ("shape" in from && "shape" in to && from.shape === to.shape) { from = { x: first.x - place.x, y: first.y - place.y }; to = { x: last.x - place.x, y: last.y - place.y }; }
    const elbow = own(e, "elbowed") === true, arrow = own(e, "type") === "arrow", head = (v: unknown): Head => (typeof v === "string" && v !== "none" ? "arrow" : "none");
    if (pts.length > 2 && !elbow) bends++;
    const style = own(e, "strokeStyle");
    m.line(from, to, place.parent, {
      route: elbow ? "elbow" : "straight", fromHead: head(own(e, "startArrowhead")), toHead: arrow && own(e, "endArrowhead") === undefined ? "arrow" : head(own(e, "endArrowhead")),
      stroke: strokeFor(own(e, "strokeColor")), line: style === "dashed" || style === "dotted" ? "dashed" : num(own(e, "strokeWidth"), 1) >= 4 ? "thick" : undefined, text: wordsOf(inside.get(key)),
      dotted: style === "dotted", fromMark: markIn(own(e, "startArrowhead")), toMark: markIn(own(e, "endArrowhead")),
    });
  }

  const { drawings, dropped } = drawingsOf(strokes);
  for (const d of drawings) {
    const id = m.box("rect", d.box, d.parent, { fill: "none", stroke: "none" });
    if (id) m.pictures.push({ id, blob: new Blob([drawingSvg(d)], { type: "image/svg+xml" }), drawn: true });
  }
  const title = plainWords(own(own(v, "appState"), "name")).split("\n")[0] ?? "";
  return {
    what: "Excalidraw drawing", title: title || null, doc: m.doc, pictures: m.pictures, left: [],
    notes: [
      "Colours become the nearest ones Canvas has, which has no yellow or orange. The hand-drawn look and the fonts stay behind.",
      ...(drawings.length ? [`What was drawn by hand comes along as ${drawings.length === 1 ? "a picture" : `${drawings.length.toLocaleString("en")} pictures`}.`] : []),
      ...(dropped ? [`There are more drawings by hand than one board holds. ${amount(dropped, "line is", "lines are")} left out.`] : []),
      ...said(bends, "bent arrow becomes straight.", "bent arrows become straight."),
      ...said(noPicture, "picture is not in the file. An empty box stands in its place.", "pictures are not in the file. An empty box stands in the place of each."),
      ...said(kinds, "web page or other insert becomes a box with its address.", "web pages or other inserts become boxes with their address."),
      ...said(waiting, "arrow goes nowhere and is left out.", "arrows go nowhere and are left out."),
      ...(groups ? ["Shapes that were grouped are no longer held together."] : []),
      ...(all.length > ELEMENTS_MAX ? [`Only the first ${ELEMENTS_MAX.toLocaleString("en")} things in the file were read.`] : []),
      ...m.lastNotes(),
    ],
  };
}
