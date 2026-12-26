// Styling what is selected: the choices the style picker (StylePicker.tsx) and Inspect offer for lines and for shapes, what the
// selection has now, and the one edit a pick makes. It also keeps the line style picked last on this device, so the next line
// drawn looks like the one before it. How a style is stored and read is in drawStyle.ts. Pure but for that one kept choice.
import { cardOf } from "./cards";
import { mapOf } from "./codemap/since";
import { keepChoice, readChoice } from "./deviceChoices";
import { isArtKind } from "./art";
import {
  CORNER_CHOICES, DASHES, END_MARKS, ROUTE_CHOICES, WEIGHTS, cornerOf, cornered, edgeDashOf, edgeWeightOf, hasShadow, isSheer, lineDashOf, lineWeightOf, markOf, routeOf,
  type CornerChoice, type Dash, type EndMark, type RouteChoice,
} from "./drawStyle";
import { isLocked } from "./layerFlags";
import { isBox, isConnector, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type Shape, type ShapeId, type Weight } from "./model";
import { pageOf } from "./pages/page";
import { pictureOf } from "./pictures";
import { thingOf } from "./things";

/** Everything a line's style is. */
export interface LineStyle { route: RouteChoice; from: EndMark; to: EndMark; weight: Weight; dash: Dash }
export type EdgeChoice = "none" | Weight;
export type FillWay = "filled" | "sheer" | "none";
/** Everything a shape's style is, but for its colour. */
export interface BoxStyle { fill: FillWay; edge: EdgeChoice; dash: Dash; corners: CornerChoice; shadow: "none" | "soft" }

/** A line nobody styled. */
export const PLAIN_LINE: LineStyle = { route: "elbow", from: "none", to: "arrow", weight: "regular", dash: "solid" };

/** A line whose look is its own: not a cable between cards, nor an arrow of a map of code, nor one that is locked. */
export const stylableLine = (s: Shape | undefined): s is Connector => isConnector(s) && s.cable === undefined && s.via === undefined && !isLocked(s);
/** A shape with an outline of its own: not plain text, a table, a picture, a card or a page, whose look is worked out from what they hold. */
export const stylableBox = (s: Shape | undefined): s is BoxShape =>
  isBox(s) && s.kind !== "text" && s.kind !== "table" && s.kind !== "drawing" && !isArtKind(s.kind) && !isLocked(s) && s.code === undefined && !cardOf(s) && !thingOf(s, false) && !pageOf(s) && !pictureOf(s) && !mapOf(s);

export interface Stylable { lines: ShapeId[]; boxes: ShapeId[] }
/** Which of the selected shapes a style can be picked for. */
export function stylable(doc: Doc, ids: readonly ShapeId[]): Stylable {
  const all = [...new Set(ids)];
  return { lines: all.filter((id) => stylableLine(doc.get(id))), boxes: all.filter((id) => stylableBox(doc.get(id))) };
}

export const lineStyleOf = (c: Connector): LineStyle => ({ route: routeOf(c), from: markOf(c, "from"), to: markOf(c, "to"), weight: lineWeightOf(c), dash: lineDashOf(c) });
export const boxStyleOf = (s: BoxShape): BoxStyle => ({
  fill: s.fill === "none" ? "none" : isSheer(s) ? "sheer" : "filled", edge: s.stroke === "none" ? "none" : edgeWeightOf(s), dash: edgeDashOf(s), corners: cornerOf(s), shadow: hasShadow(s) ? "soft" : "none",
});

/** For each part of a style, what all of these share, or `mixed`. Null for none. */
export function sharedStyle<T extends object>(styles: readonly T[]): { [K in keyof T]: T[K] | "mixed" } | null {
  const first = styles[0];
  if (!first) return null;
  return Object.fromEntries(Object.entries(first).map(([k, v]) => [k, styles.every((s) => (s as Record<string, unknown>)[k] === v) ? v : "mixed"])) as { [K in keyof T]: T[K] | "mixed" };
}

// ------------------------------------------------------------------ what a pick writes

type LineFields = Partial<Pick<Connector, "route" | "curve" | "fromHead" | "toHead" | "fromMark" | "toMark" | "line" | "weight" | "dash">>;

/** The fields that make a line look like this; `undefined` takes one off. A field an older Canvas knows always says the nearest thing. */
export function lineFields(want: Partial<LineStyle>, now: Pick<LineStyle, "weight" | "dash"> = PLAIN_LINE): LineFields {
  const out: LineFields = {};
  if (want.route) { out.route = want.route === "straight" ? "straight" : "elbow"; out.curve = want.route === "curve" ? true : undefined; }
  for (const end of ["from", "to"] as const) {
    const mark = want[end];
    if (!mark) continue;
    out[`${end}Head`] = mark === "none" ? "none" : "arrow";
    out[`${end}Mark`] = mark === "none" || mark === "arrow" ? undefined : mark;
  }
  if (want.weight || want.dash) {
    const weight = want.weight ?? now.weight, dash = want.dash ?? now.dash, wide = weight === "thick" || weight === "heavy";
    out.line = dash !== "solid" ? "dashed" : wide ? "thick" : undefined;
    out.dash = dash === "dotted" ? "dotted" : undefined;
    // "Thick" on a line that is not dashed is all that `line` has to say.
    out.weight = weight === "regular" || (weight === "thick" && dash === "solid") ? undefined : weight;
  }
  return out;
}

type BoxFields = Partial<Pick<BoxShape, "fill" | "stroke" | "weight" | "dash" | "corners" | "sheer" | "shadow">>;

/** The fields that make a shape look like this. A shape is never left with neither fill nor outline, as nobody could see or press it again. */
export function boxFields(s: BoxShape, want: Partial<BoxStyle>): BoxFields {
  const out: BoxFields = {};
  const ink: Fill = s.fill !== "none" ? s.fill : s.stroke !== "none" ? s.stroke : "neutral";
  if (want.fill) {
    if (want.fill !== "none") { if (s.fill === "none") out.fill = ink; out.sheer = want.fill === "sheer" ? true : undefined; }
    else { out.fill = "none"; out.sheer = undefined; if (s.stroke === "none") out.stroke = ink; }
  }
  if (want.edge === "none") { if (s.fill !== "none") out.stroke = "none"; }
  else if (want.edge) { if (s.stroke === "none") out.stroke = ink; out.weight = want.edge === "thin" ? undefined : want.edge; }
  if (want.dash) out.dash = want.dash === "solid" ? undefined : want.dash;
  if (want.corners && cornered(s)) out.corners = want.corners === "square" ? undefined : want.corners;
  if (want.shadow) out.shadow = want.shadow === "soft" ? true : undefined;
  return out;
}

/** Only what is not so already: a field to take off that is not there changes nothing. */
function changes(s: Shape, fields: object): Partial<Shape> | null {
  const now = s as unknown as Record<string, unknown>, out = Object.fromEntries(Object.entries(fields).filter(([k, v]) => now[k] !== v));
  return Object.keys(out).length ? (out as Partial<Shape>) : null;
}

export interface StylePick { line?: Partial<LineStyle>; box?: Partial<BoxStyle> }

/** The updates that give the selected lines, and the selected shapes, the style picked: one edit, for those that can take it and do not have it. */
export function styleOps(doc: Doc, ids: readonly ShapeId[], pick: StylePick): DocOp[] {
  const { lines, boxes } = stylable(doc, ids), ops: DocOp[] = [];
  const add = (id: ShapeId, s: Shape, fields: object) => { const patch = changes(s, fields); if (patch) ops.push({ op: "update", id, patch }); };
  if (pick.line) for (const id of lines) { const s = doc.get(id); if (isConnector(s)) add(id, s, lineFields(pick.line, lineStyleOf(s))); }
  if (pick.box) for (const id of boxes) { const s = doc.get(id); if (isBox(s)) add(id, s, boxFields(s, pick.box)); }
  return ops;
}

// ------------------------------------------------------------------ the style of the next line

export const LINE_STYLE_KEY = "canvas.lineStyle";
const PARTS: { readonly [K in keyof LineStyle]: readonly LineStyle[K][] } = { route: ROUTE_CHOICES, from: END_MARKS, to: END_MARKS, weight: WEIGHTS, dash: DASHES };

/** The line style picked last on this device; a plain line where none was, and for any part that does not read. */
export function lastLine(): LineStyle {
  let kept: unknown;
  try { kept = JSON.parse(readChoice(LINE_STYLE_KEY) ?? "null"); } catch { kept = null; }
  const from = (kept && typeof kept === "object" ? kept : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(PARTS).map(([k, list]) => [k, (list as readonly unknown[]).includes(from[k]) ? from[k] : PLAIN_LINE[k as keyof LineStyle]])) as unknown as LineStyle;
}

/** What was picked for a line is what the next one starts with. */
export function rememberLine(pick: Partial<LineStyle>): void {
  const next = { ...lastLine(), ...pick };
  const plain = Object.entries(PLAIN_LINE).every(([k, v]) => next[k as keyof LineStyle] === v);
  keepChoice(LINE_STYLE_KEY, plain ? null : JSON.stringify(next));
}

/** The last style as the fields a new line is made with: nothing that is plain is stored. */
export function newLineFields(style: LineStyle = lastLine()): LineFields {
  return Object.fromEntries(Object.entries(lineFields(style)).filter(([, v]) => v !== undefined));
}

// ------------------------------------------------------------------ the words of it

export const ROUTE_WORDS: Readonly<Record<RouteChoice, string>> = { elbow: "Elbow", curve: "Curved", straight: "Straight" };
export const MARK_WORDS: Readonly<Record<EndMark, string>> = { none: "Nothing", arrow: "Arrow", open: "Open arrow", hollow: "Hollow triangle", dot: "Dot", diamond: "Diamond", bar: "Bar", cross: "Cross" };
export const WEIGHT_WORDS: Readonly<Record<EdgeChoice, string>> = { none: "None", thin: "Thin", regular: "Medium", thick: "Thick", heavy: "Extra thick" };
export const DASH_WORDS: Readonly<Record<Dash, string>> = { solid: "Solid", dashed: "Dashed", dotted: "Dotted" };
export const FILL_WORDS: Readonly<Record<FillWay, string>> = { filled: "Solid", sheer: "See-through", none: "None" };
export const CORNER_WORDS: Readonly<Record<CornerChoice, string>> = { square: "Square", soft: "Rounded", round: "Very rounded" };

/** What a pick did, for screen readers: "Line is curved now." and "Outline of 3 shapes is dashed now." */
export function pickedWords(pick: StylePick, count: number): string {
  const { line, box } = pick, low = (s: string) => s.toLowerCase();
  const of = (one: string, many: string) => (count === 1 ? one : `${one} of ${count} ${many}`);
  if (line?.route) return `${count === 1 ? "Line is" : `${count} lines are`} ${low(ROUTE_WORDS[line.route])} now.`;
  if (line?.from) return `${of("Start", "lines")}: ${low(MARK_WORDS[line.from])}.`;
  if (line?.to) return `${of("End", "lines")}: ${low(MARK_WORDS[line.to])}.`;
  if (line?.weight) return `${count === 1 ? "Line is" : `${count} lines are`} ${low(WEIGHT_WORDS[line.weight])} now.`;
  if (line?.dash) return `${count === 1 ? "Line is" : `${count} lines are`} ${low(DASH_WORDS[line.dash])} now.`;
  if (box?.fill) return `${of("Fill", "shapes")}: ${low(FILL_WORDS[box.fill])}.`;
  if (box?.edge) return `${of("Outline", "shapes")}: ${low(WEIGHT_WORDS[box.edge])}.`;
  if (box?.dash) return `${of("Outline", "shapes")}: ${low(DASH_WORDS[box.dash])}.`;
  if (box?.corners) return `${of("Corners", "shapes")}: ${low(CORNER_WORDS[box.corners])}.`;
  return `${of("Shadow", "shapes")}: ${box?.shadow === "soft" ? "on" : "off"}.`;
}
/** The corners a picker offers, for the shapes that have any. */
export const cornersIn = (doc: Doc, boxes: readonly ShapeId[]): boolean => boxes.some((id) => { const s = doc.get(id); return isBox(s) && cornered(s); });
export { CORNER_CHOICES };
