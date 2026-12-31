// Canvas 2D drawing of one frame: the dot grid when the live board asks for it, then only the shapes the viewport can see (through the grid index), in paint order, then
// selection, peers' selections, the marquee and the shape being drawn. Colours come from the theme's tokens.
import { partOf } from "./parts";
import { CAPTION_H, CAPTION_SIZE, drawPicture, PICTURE_KIND, pictureOf } from "./pictures";
import { cableOf, cardOf, drawCable, drawCard, drawRing, ringsOf } from "./cards";
import { codeOf, drawCode } from "./codemap/look";
import { hintOf, saidOf } from "./codemap/looked";
import { NO_CLIP, cornersOf, sameClips, type Clip } from "./clip";
import type { ConnectorPath } from "./connector";
import { curveBetweenMarks, type Curve } from "./curve";
import { LINE_PX, SHADOW, dashOf, edgeDash, edgePx, hasShadow, isSheer, lineDashOf, linePx, markOf, radiusOf, sheerAlpha } from "./drawStyle";
import { markInset, markParts, markSize } from "./marks";
import { FLOW_HUSH } from "./flow";
import { isSourceLine } from "./fromLine";
import { glow, type Lantern } from "./lantern";
import { kindName } from "./kinds";
import { isLocked } from "./layerFlags";
import { LOOP_ALPHA, LOOP_MARK, LOOP_ROUND } from "./loops";
import { PORT_DOT, PORT_DOT_ON, type PortMark } from "./ports";
import { TALLY_BAR, TALLY_BAR_GAP, TALLY_GAP, TALLY_SIZE, tallyWidth, type ShownTally } from "./tallies";
import { markFits, nameLimit } from "./frameStands";
import { SPROUT_R, type SproutButton, type SproutGhost } from "./sprout";
import { VOTE_DOTS_SHOWN, type VoteMark } from "./vote";
import type { Dir } from "./connectorOps";
import { THING_ROUND, thingPaint, type ThingsNow } from "./thingDraw";
import { stampFrame, stampThing } from "./thingStamp";
import { thingKey, thingOf } from "./things";
import { pageOf } from "./pages/page";
import { drawPage, type PagesNow } from "./pages/pageDraw";
import { GROUP_PAD, groupOutline } from "./groupResize";
import { FILLS, isBox, isConnector, isOpaque, type BoxKind, type BoxShape, type Connector, type Fill, type Rect, type Shape, type ShapeId } from "./model";
import { dirOfRoot, mindForest, subtreeOf } from "./mindTree";
import { HANDLE_HOVER_SCALE, HANDLE_IDLE_ALPHA, partLine } from "./motion";
import type { Guide } from "./snap";
import { FLAG_CLIPPED, FLAG_FRAME, FLAG_HAS_STROKE, FLAG_PLACED, FLAG_SIMPLE_BOX, HEX_INSET, boxed, handlePoints, handleShown, intersects, ownBox, placedBounds, type Layout, type Placed } from "./spatial";
import { FRAME_NAME_ZOOM } from "./frameLabel";
import { CHECKED_SIZE, type Checked, checkedWidth, checkedWords, checkLeft, checkText } from "./checklist";
import { FRAME_LABEL, LINE, TEXT_SIZE, cutText, labelPad, runsLeftward, textPx, wholeLetters, wrapLines } from "./textLayout";
import { fontCss, laidHere, layWords, type Measure, type Words } from "./wordLayout";
import { readLook, wordLook, type Ink, type WordLook } from "./wordStyle";
import { drawTable, TABLE_ROUND, tableParts } from "./tableDraw";
import { layoutOf, tableOf } from "./table";
import { drawArt, isArtKind } from "./art";
import { innerOf, isMoreKind, MORE_KINDS, outlineOf, wordBox, type MoreKind } from "./moreShapes";
import { traceSegs } from "./segs";
import { drawAim, drawTimeline, type Pen, type TimelineAim } from "./timelineDraw";
import { isStack, stackOf } from "./autoStack";
import type { Rubbed } from "./ink/inkEdits";
import { drawHeld, drawInk, drawParts, GOING_ALPHA, type HeldStroke } from "./ink/paint";
import type { Handle, Viewport } from "./tools";
import { apply, boxBounds, isTranslation, multiply, type Mat, type Pt } from "./transform";

export interface Palette {
  /** The board's ground as a colour that hides what is under it: behind a connector's words, inside a handle, words on a dark pill. */
  ground: string;
  /** What the board itself is painted with when it is not `ground`: nothing at all under Liquid Glass, where the glass shows through. */
  stage?: string;
  ink: string; muted: string; accent: string; sel: string; font: string;
  /** What waits for the person (`--warn-wash`, `--warn`); without it the colour of work in progress. */
  warn?: { fill: string; stroke: string };
  /** The ink words that say something is late are in (`--danger-ink`); without it they are in the plain ink. */
  danger?: string;
  /** The colours words can have (wordStyle.ts), dark enough to read on the board and on every fill; without them words are in the plain ink. */
  inks?: Record<Ink, string>;
  /** The face code is set in (codemap/look.ts). */
  mono?: string;
  /** The faint line colour (`--hair3`) the board's dot grid is drawn in; without it the grid uses `muted`, faded. */
  hair?: string;
  /** The soft shade (`--scrim-picker`) under a sticky and under a shape in hand; without it the board is drawn flat. */
  shadow?: string;
  fills: Record<Fill, { fill: string; stroke: string }>;
  peers: string[];
  /** The dark theme: a card's paper is dark. Everything else reads its colours from the tokens above. */
  dark?: boolean;
}

export const FILL_TOKENS: Record<Fill, [string, string]> = {
  neutral: ["--raised", "--faint"], accent: ["--sel", "--accent"], ok: ["--ok-wash", "--ok"], progress: ["--progress-wash", "--progress"],
  danger: ["--danger-wash", "--danger"], private: ["--private-wash", "--private"], none: ["", ""],
};

/** The theme's colour for each of the inks words can have. */
export const INK_TOKENS: Record<Ink, string> = { muted: "--muted", danger: "--danger-ink", warn: "--warn-ink", ok: "--ok-ink", progress: "--progress-ink", private: "--private" };

export interface PeerMarks { hue: number; name: string; selection: readonly ShapeId[]; /** The cell of a table they are in, by "row.column". */ cell?: { id: ShapeId; cell: string } | null }

/** What an empty stack says in itself. */
const EMPTY_STACK = "Drop items here";

export interface Scene {
  layout: Layout;
  /** Shapes drawn away from where the doc has them: my drag or resize in progress, a peer's live drag, and what they hold. */
  moved: ReadonlyMap<ShapeId, Placed>;
  selection: readonly ShapeId[];
  peers: readonly PeerMarks[];
  marquee: Rect | null;
  draft: { kind: BoxKind; rect: Rect } | null;
  /**
   * A connector being drawn, not in the doc yet: its line so far, and the shape its loose end would attach to. Once let
   * go, the same dashed line fades (`alpha`, 0..1) as the drawn connector grows over it, so the line never pulls back.
   */
  link?: { path: ConnectorPath | null; over: ShapeId | null; alpha?: number; /** How it will be drawn once it is on the board (styling.ts `lastLine`). */ look?: Partial<Connector> } | null;
  /** The text shape under the text field: the field draws its text. */
  editing: ShapeId | null;
  handles: boolean;
  /** Several shapes selected that can be resized together: the box round them has a handle on each corner and side (groupResize.ts). */
  groupHandles?: boolean;
  /** The shape under the pointer, which a press would select: outlined faintly unless it is selected already. */
  under?: ShapeId | null;
  /** The places that wait in a stack for what is in hand (autoStack.ts), each in its frame's own space. Live board only. */
  slots?: readonly { into: ShapeId; box: Rect }[];
  /** Snap guides for the drag or resize in progress (snap.ts), in canvas coordinates. */
  guides?: readonly Guide[];
  /** Paint the dot grid behind the shapes. Only the live board asks for it: pictures and exports are drawn without. */
  grid?: boolean;
  /** Put straight edges on whole screen pixels, so they are sharp at every zoom. Screens only: pictures keep exact places. */
  crisp?: boolean;
  /** Loops (Labs): the connectors that go back to an earlier step, drawn quieter and dashed with a turning-arrow mark. */
  loops?: ReadonlySet<ShapeId>;
  /** Frame tallies (Labs): what each frame holds, drawn after its name (tallies.ts). */
  tallies?: ReadonlyMap<ShapeId, ShownTally>;
  /** How far the checklists in each frame are, said after its name (checklist.ts). */
  checked?: ReadonlyMap<ShapeId, Checked>;
  /** Frames with a mark beside their name (FrameState.tsx): the name ends early enough to leave it room. */
  marked?: ReadonlySet<ShapeId>;
  /** Sprout (Labs): the "+" buttons round the one selected shape, the one under the pointer, and what it would add (sprout.ts). */
  sprout?: { buttons: readonly SproutButton[]; hot: Dir | null; ghost: SproutGhost | null };
  /** Turn (Labs, turn.ts): the corner whose turning zone the pointer is in, and the way out from the shape there. */
  turnHint?: { at: { x: number; y: number }; out: { x: number; y: number } };
  /** Borrow a look (Labs): the bounds of the shape lending its look, ringed with a dashed accent line. */
  lender?: Rect;
  /** Measure spacing (Labs, measure.ts): the spaces round the selection while Alt is held, each with its size. */
  measure?: readonly Guide[];
  /** Things of other apps (things.ts): how each card's thing is now. Left out, a card shows only what the board holds: a picture for the Agent, an earlier version. */
  things?: ThingsNow | null;
  /** The web pages on the board (pages/useBoardPages.tsx): their pictures, and the one the person is at. */
  pages?: PagesNow | null;
  /** Dot vote (Labs, vote.ts): the dots on each shape, and once shown the counts. */
  votes?: readonly VoteMark[];
  /** Focus a frame (Labs, focus.ts): the frame and what it holds, drawn at full strength; the rest at `alpha`. */
  focus?: { keep: ReadonlySet<ShapeId>; alpha: number };
  /** The lit grid (Labs): lights that brighten the grid's dots around your pointer and each collaborator's selection. */
  lanterns?: readonly Lantern[];
  /** Side dots (Labs): the dots a line in hand can land on, `on` easing from 0 to 1 as a taken one grows in. */
  ports?: readonly (PortMark & { on: number })[];
  /** Shapes just placed, settling in (motion.ts `arrival`): drawn a little smaller about their middle, and fainter. Live board only. */
  arriving?: ReadonlyMap<ShapeId, { scale: number; alpha: number }>;
  /** Selection outlines fading in (motion.ts `selectionFade`), by shape. Live board only. */
  selectionAlpha?: ReadonlyMap<ShapeId, number>;
  /** Shapes just taken off the board, fading away (motion.ts `leaving`), in paint order, over the rest. Live board only. */
  leaving?: readonly Ghost[];
  /** How opaque the snap guides are: below 1 while guides a drag let go of fade out. */
  guideAlpha?: number;
  /** Connectors just drawn, growing from their start (motion.ts `growth`): how much of each line shows, 0..1. Live board only. */
  growing?: ReadonlyMap<ShapeId, number>;
  /**
   * The size of the shape being drawn ("240 × 120"), in a small pill beside the pointer at `at` (canvas coordinates);
   * `alpha` below 1 while it fades once the drag lets go; `finger` puts it above the point, where a finger does not
   * cover it. Live board only: pictures, exports and print never show it.
   */
  readout?: { text: string; at: { x: number; y: number }; finger?: boolean; alpha?: number } | null;
  /**
   * How the resize handles look: `grow` draws a handle larger (the one under the pointer, easing in and out; motion.ts
   * `handleGrow`), and while `active` is dragged it is drawn at full size and the others faded. Live board only.
   */
  handleLook?: { grow?: Partial<Record<Handle, number>>; active?: Handle | null } | null;
  /** Where the one dashed box around several selected shapes is drawn, while it eases after the selection changed; otherwise it is drawn around them. */
  groupBox?: Rect | null;
  /**
   * Depth on the live board: each sticky rests on a soft shadow, like paper on a desk. Pictures, exports and print are
   * drawn flat. Left out past `DEPTH_MAX_SHAPES` shapes in view or below `DEPTH_MIN_ZOOM`, where it would only cost.
   */
  depth?: boolean;
  /** Shapes on their way from one frame to another: painted over the rest until they are there, as in a hand. Live board only. */
  over?: ReadonlySet<ShapeId>;
  /** Shapes in hand, by how far they are lifted (0 resting, 1 in hand; motion.ts `liftEase`): a deeper shadow under each. Live board only. */
  lift?: ReadonlyMap<ShapeId, number>;
  /** How far a sticky in hand leans with the drag, in radians (motion.ts `sway`), times how far it is lifted. Live board only. */
  sway?: number;
  /** Follow the flow (Labs, flow.ts): where the selection leads, drawn as moving dots and step numbers. Live board only. */
  flow?: FlowLook | null;
  /** A thing in hand over a timeline (timelineDraw.ts): the columns it would settle on, and their date beside it. Live board only. */
  aim?: TimelineAim | null;
  /** Keeping the board in step (Labs, boardInStep.ts): parts just brought in from the app, outlined in the accent as it fades (1 to 0). Live board only. */
  lit?: ReadonlyMap<ShapeId, number>;
  /** Strokes on their way, mine and everybody else's, which are not on the board yet (ink/useInk.ts). Live board only. */
  strokes?: readonly HeldStroke[];
  /** What an eraser in hand has rubbed out so far: drawings that will go are faint, and the others are what is left of them. Live board only. */
  rubbed?: Rubbed | null;
}

/** The flow from the selection as drawn this frame. */
export interface FlowLook {
  /** Connectors downstream, by which way along the line the dots run and how many steps out they are. */
  out: ReadonlyMap<ShapeId, { reverse: boolean; step: number }>;
  /** Connectors that lead in: quieter dots coming in. */
  in: ReadonlyMap<ShapeId, { reverse: boolean; from?: ShapeId }>;
  /** Shapes downstream, by their step number. */
  steps: ReadonlyMap<ShapeId, number>;
  /** How far the dots have travelled, in gaps between dots (0..1 repeats). */
  phase: number;
  /** How much of the flow has rippled out from the selection, in steps (fractions fade the next step in); Infinity is all of it. */
  reach: number;
  /** How far the shapes off the path have stepped back (0 not at all, 1 to `FLOW_HUSH`); absent is 0. */
  hush?: number;
}

/** What stays at full strength while the flow hushes the board: the selection, the shapes and lines on its path, and the lines that lead in with the shapes they come from. */
function hushOf(flow: FlowLook, selection: readonly ShapeId[]): ReadonlySet<ShapeId> {
  const keep = new Set<ShapeId>([...selection, ...flow.steps.keys(), ...flow.out.keys(), ...flow.in.keys()]);
  for (const { from } of flow.in.values()) if (from) keep.add(from);
  return keep;
}

/** The gap between two dots on a line of the flow, and a dot's radius, in screen pixels. */
export const FLOW_GAP = 22;
export const FLOW_DOT = 2.25;

/** Past this many shapes in view the resting shadows are left out: a busy board stays quick. Shapes in hand keep theirs. */
export const DEPTH_MAX_SHAPES = 400;
/** Zoomed out below this the resting shadows are left out: from far away a board reads as flat. */
export const DEPTH_MIN_ZOOM = 0.3;

/** The box around several selected shapes, as drawn (`moved` first): null for fewer than two, or none that shows. */
export function selectionBounds(layout: Layout, moved: ReadonlyMap<ShapeId, Placed>, ids: readonly ShapeId[]): Rect | null {
  if (ids.length < 2) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of ids) {
    if (layout.hidden.has(id)) continue;
    const p = moved.get(id), b = p ? placedBounds(p) : layout.bounds(id);
    if (!b) continue;
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  return x0 <= x1 && y0 <= y1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** How far the size pill sits from the pointer, and how far it keeps from the edge of the board, in screen pixels. */
export const READOUT_GAP = 14;
/** For a finger the pill sits this far above the point it presses (a fingertip, the 44 px touch target), or below it at the top edge. */
export const READOUT_FINGER_GAP = 44;
const READOUT_EDGE = 4;

/** Where the size pill (`w` by `h`) goes for a pointer at screen point (px, py) on a board `size` large: its top-left corner. */
export function readoutBox(px: number, py: number, w: number, h: number, size: { w: number; h: number }, finger = false): { x: number; y: number } {
  let sx = px + READOUT_GAP, sy = py + READOUT_GAP;
  if (finger) {
    sx = px - w / 2;
    sy = py - READOUT_FINGER_GAP - h;
    if (sy < READOUT_EDGE) sy = py + READOUT_FINGER_GAP;
  }
  return { x: Math.max(READOUT_EDGE, Math.min(sx, size.w - w - READOUT_EDGE)), y: Math.max(READOUT_EDGE, Math.min(sy, size.h - h - READOUT_EDGE)) };
}

/** A small pill of words, in screen pixels: the same size at every zoom. `at` says where its top-left corner goes for its size. */
function drawPill(g: CanvasRenderingContext2D, text: string, at: (w: number, h: number) => { x: number; y: number }, alpha: number | undefined, size: { dpr: number }, pal: Palette) {
  g.save();
  g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  if (alpha !== undefined) g.globalAlpha = alpha;
  g.font = `600 11px ${pal.font}`;
  const w = g.measureText(text).width + 12, h = 20, { x, y } = at(w, h);
  g.fillStyle = pal.ink;
  g.beginPath();
  if (typeof g.roundRect === "function") g.roundRect(x, y, w, h, h / 2); else g.rect(x, y, w, h);
  g.fill();
  g.fillStyle = pal.ground;
  g.textAlign = "left"; g.textBaseline = "middle";
  g.fillText(text, x + 6, y + h / 2);
  g.restore();
}
/** The size pill beside the pointer, kept inside the board. */
const drawReadout = (g: CanvasRenderingContext2D, r: NonNullable<Scene["readout"]>, vp: Viewport, size: { w: number; h: number; dpr: number }, pal: Palette) =>
  drawPill(g, r.text, (w, h) => readoutBox((r.at.x - vp.x) * vp.zoom, (r.at.y - vp.y) * vp.zoom, w, h, size, r.finger), r.alpha, size, pal);
/** The date of a thing in hand over a timeline: just above it, or below it at the top edge of the board. */
const AIM_GAP = 6;
const drawAimWords = (g: CanvasRenderingContext2D, a: TimelineAim, vp: Viewport, size: { w: number; h: number; dpr: number }, pal: Palette) =>
  drawPill(g, a.words, (w, h) => {
    const x = (a.box.x - vp.x) * vp.zoom, y = (a.box.y - vp.y) * vp.zoom, over = y - h - AIM_GAP;
    return { x: Math.max(READOUT_EDGE, Math.min(x, size.w - w - READOUT_EDGE)), y: over >= READOUT_EDGE ? over : Math.min(y + a.box.h * vp.zoom + AIM_GAP, size.h - h - READOUT_EDGE) };
  }, undefined, size, pal);

/** A shape no longer on the board, as it was last drawn: a box by its world transform, a connector by its line. */
export type Departed =
  | { shape: BoxShape; m: Mat; clips: readonly Clip[] }
  | { shape: Connector; line: ConnectorPath; clips: readonly Clip[] };
/** A shape fading away: as it was last drawn, drawn `scale` times as large about its middle, `alpha` opaque. */
export type Ghost = Departed & { scale: number; alpha: number };

export { TEXT_SIZE };
const layouts = new Map<string, string[]>();

/** Lines of a text shape, wrapped to its width. Cached: text is laid out once and drawn every frame. */
function layout(g: CanvasRenderingContext2D, text: string, width: number, edge: number): string[] {
  const key = `${g.font}|${Math.round(width)}|${Math.round(edge)}|${text}`;
  const hit = layouts.get(key);
  if (hit) {
    layouts.delete(key);
    layouts.set(key, hit);
    return hit;
  }
  const lines = wrapLines(text, width, (t) => g.measureText(t).width, edge);
  if (layouts.size >= 2000) {
    let drop = Math.max(1, Math.floor(layouts.size * 0.25));
    for (const k of layouts.keys()) {
      layouts.delete(k);
      if (--drop <= 0) break;
    }
  }
  layouts.set(key, lines);
  return lines;
}

/** How tall the caps of a cylinder are, as a share of its height (and never taller than half its width). */
export const capOf = (r: Rect) => Math.min(r.h * 0.15, r.w / 2);

/** Adds one kind's outline to the current path. */
export type Outline = (g: CanvasRenderingContext2D, r: Rect) => void;
const box: Outline = (g, r) => g.rect(r.x, r.y, r.w, r.h);
/** The library's shapes (moreShapes.ts), each by its own outline. */
const MORE_OUTLINES = Object.fromEntries(MORE_KINDS.map((k) => [k, (g: CanvasRenderingContext2D, r: Rect) => traceSegs(g, outlineOf(k, r.w, r.h), r.x, r.y)])) as Record<MoreKind, Outline>;
/** The outline of each kind of box. `spatial.ts` `contains` hit-tests the same outlines. */
export const OUTLINES: Record<BoxKind, Outline> = {
  rect: box, text: box, frame: box, sticky: box, table: box, drawing: box, icon: box, sticker: box, ...MORE_OUTLINES,
  ellipse: (g, r) => g.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2),
  diamond: (g, r) => {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h;
    g.moveTo(cx, r.y); g.lineTo(x1, cy); g.lineTo(cx, y1); g.lineTo(r.x, cy); g.closePath();
  },
  hexagon: (g, r) => {
    const cy = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h, inset = (r.w / 2) * HEX_INSET;
    g.moveTo(r.x + inset, r.y); g.lineTo(x1 - inset, r.y); g.lineTo(x1, cy); g.lineTo(x1 - inset, y1); g.lineTo(r.x + inset, y1); g.lineTo(r.x, cy); g.closePath();
  },
  pill: (g, r) => {
    const x1 = r.x + r.w, y1 = r.y + r.h, rad = Math.min(r.w, r.h) / 2;
    g.moveTo(r.x + rad, r.y); g.lineTo(x1 - rad, r.y); g.arc(x1 - rad, r.y + rad, rad, -Math.PI / 2, 0);
    g.lineTo(x1, y1 - rad); g.arc(x1 - rad, y1 - rad, rad, 0, Math.PI / 2);
    g.lineTo(r.x + rad, y1); g.arc(r.x + rad, y1 - rad, rad, Math.PI / 2, Math.PI);
    g.lineTo(r.x, r.y + rad); g.arc(r.x + rad, r.y + rad, rad, Math.PI, Math.PI * 1.5); g.closePath();
  },
  cylinder: (g, r) => {
    const cx = r.x + r.w / 2, x1 = r.x + r.w, y1 = r.y + r.h, cap = capOf(r);
    g.moveTo(r.x, r.y + cap); g.ellipse(cx, r.y + cap, r.w / 2, cap, 0, Math.PI, 0);
    g.lineTo(x1, y1 - cap); g.ellipse(cx, y1 - cap, r.w / 2, cap, 0, 0, Math.PI); g.closePath();
  },
};

/** Starts a path with the kind's outline, its corners rounded by `round`; a kind this build does not know is outlined as a rectangle. */
function path(g: CanvasRenderingContext2D, kind: BoxKind, r: Rect, round = 0) {
  g.beginPath();
  if (round > 0 && typeof g.roundRect === "function") { g.roundRect(r.x, r.y, r.w, r.h, Math.min(round, r.w / 2, r.h / 2)); return; }
  (Object.hasOwn(OUTLINES, kind) ? OUTLINES[kind] : OUTLINES.rect)(g, r);
}

/** The screen's own pixels while a crisp frame is drawn (`Scene.crisp`): pixels per canvas unit, and where the canvas's origin falls. */
let px: { s: number; x: number; y: number } | null = null;
/** How the things of other apps are now while a frame is drawn (`Scene.things`). */
let thingsNow: ThingsNow | null = null;
let pagesNow: PagesNow | null = null;

/** A line width as a whole number of screen pixels, never less than one; `w` as it is when the frame is not crisp. */
const crispWidth = (w: number): number => (px ? Math.max(1, Math.round(w * px.s)) / px.s : w);
/** `v` moved to where a line `w` wide covers whole screen pixels: a pixel's middle for an odd width, its edge for an even one (or for a fill, 0). */
function crispAt(v: number, origin: "x" | "y", w: number): number {
  if (!px) return v;
  const half = Math.round(w * px.s) % 2 ? 0.5 : 0, o = px[origin];
  return (Math.round(v * px.s + o - half) + half - o) / px.s;
}
/** `r` with each side moved, by at most half a pixel, to where a stroke `w` wide is sharp. */
export function crispRect(r: Rect, w: number): Rect {
  if (!px) return r;
  const x = crispAt(r.x, "x", w), y = crispAt(r.y, "y", w);
  return { x, y, w: Math.max(0, crispAt(r.x + r.w, "x", w) - x), h: Math.max(0, crispAt(r.y + r.h, "y", w) - y) };
}

/** The lines of a label that fit `room` tall, at least one: past that, the last one ends in "…" so nothing reads as the whole of it. */
export function fitLines(lines: readonly string[], room: number, step: number, width: number, measure: (t: string) => number): readonly string[] {
  const n = Math.max(1, Math.floor(room / step + 0.1));
  if (lines.length <= n) return lines;
  let last = (lines[n - 1] ?? "").trimEnd();
  while (last && measure(`${last}…`) > width) last = last.slice(0, wholeLetters(last, last.length - 1)).trimEnd();
  return [...lines.slice(0, n - 1), `${last}…`];
}

/** `name`, or as much of it as fits `width` with "…" after it. */
export function nameWithin(name: string, width: number, measure: (t: string) => number): string {
  if (measure(name) <= width) return name;
  let lo = 0, hi = name.length;
  while (lo < hi) { const n = Math.ceil((lo + hi) / 2); if (measure(`${name.slice(0, n).trimEnd()}…`) <= width) lo = n; else hi = n - 1; }
  return `${name.slice(0, wholeLetters(name, lo)).trimEnd()}…`;
}

/** Text in the middle of a shape, wrapped to its width less a margin; what is too long for the shape ends in "…". A checklist's lines start under each other. */
function label(g: CanvasRenderingContext2D, text: string, box: Rect, pal: Palette, size: number, list = false) {
  const pad = labelPad(box.w), width = Math.max(1, box.w - pad * 2), step = size * LINE;
  const lines = fitLines(layout(g, text, width, box.w), box.h, step, width, (t) => cachedTextWidth(g, t));
  g.save();
  g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
  g.fillStyle = pal.ink; g.textAlign = list ? "left" : "center"; g.textBaseline = "middle";
  if (!list && runsLeftward(text)) g.direction = "rtl";
  const top = box.y + box.h / 2 - ((lines.length - 1) * step) / 2, middle = box.x + box.w / 2;
  const x = list ? checkLeft(lines, middle, (t) => cachedTextWidth(g, t)) : middle;
  lines.forEach((line, i) => { g.fillText(line, x, crispAt(top + i * step, "y", 0)); });
  g.restore();
}

const laidOut = new Map<string, Words>();
const numbers = new WeakMap<object, number>();
let lastNumber = 0;
/** A list of looks by a number: it stays the same list for as long as the shape's marks and words do (wordStyle.ts `looksOf`). */
const numberOf = (chars: object): number => { const n = numbers.get(chars) ?? ++lastNumber; numbers.set(chars, n); return n; };
/** `layWords` (wordLayout.ts) with this canvas's letters, kept as `layout` keeps plain lines: laid out once and drawn every frame. */
function laid(g: CanvasRenderingContext2D, kind: BoxKind, text: string, w: number, h: number, look: WordLook | null, px: number, theme: string): Words {
  const key = `${px}|${theme}|${kind}|${w}|${h}|${look?.align}|${look?.place}|${look?.font}|${look?.chars ? numberOf(look.chars) : 0}|${text}`;
  const hit = laidOut.get(key);
  if (hit) return hit;
  const face = (f: Parameters<typeof fontCss>[1]): Measure => { const css = fontCss(px, f, theme); return (t) => { g.font = css; return cachedTextWidth(g, t); }; };
  const made = layWords(kind, text, w, h, look, Object.assign(face({}), { as: face }), px);
  if (laidOut.size >= 1000) { let drop = 250; for (const k of laidOut.keys()) { laidOut.delete(k); if (--drop <= 0) break; } }
  laidOut.set(key, made);
  return made;
}

/** The words of a shape whose words have marks, a place, a face or a list: each run in its own look, cut off at the box. */
function drawWords(g: CanvasRenderingContext2D, s: BoxShape, box: Rect, pal: Palette, look: WordLook | null) {
  const size = textPx(s), words = laid(g, s.kind, s.text ?? "", s.w, s.h, look, size, pal.font), up = s.kind === "text";
  g.save();
  g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
  g.textAlign = "left"; g.textBaseline = up ? "top" : "middle";
  if (words.leftward) g.direction = "rtl";
  const usual = isSourceLine(s) ? pal.muted : pal.ink, thick = Math.max(1, size / 15);
  for (const [i, line] of words.lines.entries()) {
    const top = box.y + words.top + i * words.step, y = up ? top : crispAt(top + words.step / 2, "y", 0), middle = up ? top + size / 2 : y;
    for (const seg of line.sign ? [line.sign, ...line.segs] : line.segs) {
      const l = readLook(seg.look), sign = seg === line.sign;
      g.font = fontCss(size, { bold: l.b, italic: l.i && !sign, font: look?.font }, pal.font);
      g.fillStyle = (l.ink && pal.inks?.[l.ink]) || usual;
      g.fillText(seg.text, box.x + seg.x, y);
      if (sign) continue;
      if (l.u) g.fillRect(box.x + seg.x, middle + size * 0.45, seg.w, thick);
      if (l.s) g.fillRect(box.x + seg.x, middle + size * 0.04, seg.w, thick);
    }
  }
  g.restore();
}

/** A line through these points, added to the current path. */
function trace(g: CanvasRenderingContext2D, pts: readonly { x: number; y: number }[]) {
  for (const [i, p] of pts.entries()) { if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
}

/** A path with its corners softened to arcs of at most `r`, each no wider than half of either side it joins. */
function traceRound(g: CanvasRenderingContext2D, pts: readonly Pt[], r: number) {
  const first = pts[0];
  if (!first) return;
  g.moveTo(first.x, first.y);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], prev = pts[i - 1], next = pts[i + 1];
    if (!p || !prev) continue;
    if (!next) { g.lineTo(p.x, p.y); continue; }
    const k = Math.min(r, Math.hypot(p.x - prev.x, p.y - prev.y) / 2, Math.hypot(next.x - p.x, next.y - p.y) / 2);
    if (k > 0) g.arcTo(p.x, p.y, next.x, next.y, k); else g.lineTo(p.x, p.y);
  }
}

/** The small turning arrow that marks a line going back (Loops, Labs), on a patch of ground at the line's middle. */
function drawLoopMark(g: CanvasRenderingContext2D, at: Pt, colour: string, pal: Palette, zoom: number) {
  const r = LOOP_MARK / zoom, a0 = Math.PI * 0.3, a1 = Math.PI * 1.85;
  g.fillStyle = pal.ground;
  g.beginPath(); g.arc(at.x, at.y, r + 3 / zoom, 0, Math.PI * 2); g.fill();
  g.strokeStyle = colour; g.lineWidth = 1.5 / zoom;
  g.beginPath(); g.arc(at.x, at.y, r, a0, a1); g.stroke();
  // The arrowhead at the arc's end, pointing on round the circle.
  const tip = { x: at.x + r * Math.cos(a1), y: at.y + r * Math.sin(a1) }, along = { x: -Math.sin(a1), y: Math.cos(a1) }, s = 3.2 / zoom;
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(tip.x + along.x * s, tip.y + along.y * s);
  g.lineTo(tip.x - along.x * s * 0.4 + Math.cos(a1) * s, tip.y - along.y * s * 0.4 + Math.sin(a1) * s);
  g.lineTo(tip.x - along.x * s * 0.4 - Math.cos(a1) * s, tip.y - along.y * s * 0.4 - Math.sin(a1) * s);
  g.closePath(); g.fill();
}

/** The curved line of a connector, added to the current path. */
function traceCurve(g: CanvasRenderingContext2D, [a, b, c, d]: Curve) {
  g.moveTo(a.x, a.y);
  g.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y);
}
/** The whole of a connector's line, from end to end, added to the current path. */
function traceLine(g: CanvasRenderingContext2D, line: ConnectorPath) {
  if (line.curve) traceCurve(g, line.curve); else trace(g, line.points);
}
/** The dash of the box drawn round a kind this build does not know, and round a selection of several. */
const LINE_DASH: readonly number[] = [4, 3];

const textWidths = new Map<string, number>();
const TEXT_WIDTH_CACHE_MAX = 2000;
function cachedTextWidth(g: CanvasRenderingContext2D, text: string): number {
  const key = `${g.font}|${text}`;
  const hit = textWidths.get(key);
  if (hit !== undefined) return hit;
  const w = g.measureText(text).width;
  if (textWidths.size >= TEXT_WIDTH_CACHE_MAX) {
    let drop = TEXT_WIDTH_CACHE_MAX >> 2;
    for (const k of textWidths.keys()) { textWidths.delete(k); if (--drop <= 0) break; }
  }
  textWidths.set(key, w);
  return w;
}

/**
 * A snap guide less the parts that would run through a shape with words in it, so it lines the shapes up without
 * striking the words out. Along a shape's edge (within `slack`) it is kept. A guide of a turned frame stays whole.
 */
export function guideParts(l: Guide, boxes: readonly Rect[], slack: number): [number, number, number, number][] {
  const flat = l.y1 === l.y2, whole: [number, number, number, number] = [l.x1, l.y1, l.x2, l.y2];
  if (!flat && l.x1 !== l.x2) return [whole];
  const at = flat ? l.y1 : l.x1, end = flat ? Math.max(l.x1, l.x2) : Math.max(l.y1, l.y2);
  const cuts = boxes.filter((b) => (flat ? at > b.y + slack && at < b.y + b.h - slack : at > b.x + slack && at < b.x + b.w - slack))
    .map((b): [number, number] => (flat ? [b.x, b.x + b.w] : [b.y, b.y + b.h])).sort((a, b) => a[0] - b[0]);
  const out: [number, number, number, number][] = [];
  let from = flat ? Math.min(l.x1, l.x2) : Math.min(l.y1, l.y2);
  const add = (to: number) => { if (to - from > slack) out.push(flat ? [from, at, to, at] : [at, from, at, to]); };
  for (const [a, b] of cuts) { if (a > from) add(Math.min(a, end)); from = Math.max(from, b); if (from >= end) return out; }
  add(end);
  return out;
}

/** Where a connector's label stands, with its patch of ground: the context's font must be the label's, `size` large. */
function labelBox(g: CanvasRenderingContext2D, text: string, mid: Pt, size: number): Rect {
  const w = cachedTextWidth(g, text) + 8, h = size * LINE;
  return { x: mid.x - w / 2, y: mid.y - h / 2, w, h };
}

/** `points` with `from` and `to` taken off its ends, where a mark stands (marks.ts `markInset`), so the stroke never blunts an arrow's point. */
export function shaftOf(points: readonly Pt[], from: number, to: number): Pt[] {
  const out = points.map((p) => ({ ...p }));
  const pull = (tip: Pt | undefined, prev: Pt | undefined, most: number) => {
    if (!tip || !prev) return;
    const len = Math.hypot(tip.x - prev.x, tip.y - prev.y), by = Math.min(most, len);
    if (!len) return;
    tip.x -= ((tip.x - prev.x) / len) * by; tip.y -= ((tip.y - prev.y) / len) * by;
  };
  if (to) pull(out[out.length - 1], out[out.length - 2], to);
  if (from) pull(out[0], out[1], from);
  return out;
}

/** What of a connector its drawing looks at. */
type DrawnLine = Pick<Connector, "stroke" | "fromHead" | "toHead" | "fromMark" | "toMark" | "text" | "textSize" | "line" | "weight" | "dash">;

/** A connector along its line: the stroke, the mark at each end that has one, and its label on a patch of ground at the middle. */
function drawConnector(g: CanvasRenderingContext2D, c: DrawnLine, line: ConnectorPath, pal: Palette, zoom: number, editing: boolean, loop = false, patch = pal.ground) {
  const { stroke } = pal.fills[c.stroke], width = crispWidth((Math.max(LINE_PX.regular, 1 / zoom) * linePx(c)) / LINE_PX.regular);
  // A curve has no straight part to put on whole pixels: moved there, its pieces would only wobble.
  const pts = px && !line.curve ? line.points.map((p) => ({ x: crispAt(p.x, "x", width), y: crispAt(p.y, "y", width) })) : line.points;
  const lowDetail = zoom < 0.2;
  if (lowDetail) {
    // Low-LOD fast path: skip save/restore, arrowheads, dashes, and illegible sub-3px labels.
    g.strokeStyle = stroke; g.lineWidth = width;
    g.beginPath();
    if (line.curve) traceCurve(g, line.curve); else trace(g, pts);
    g.stroke();
    return;
  }
  g.save();
  // Loops (Labs): a line that goes back is quieter, dashed and soft-cornered, so the forward path reads first.
  if (loop) g.globalAlpha = (typeof g.globalAlpha === "number" ? g.globalAlpha : 1) * LOOP_ALPHA;
  g.strokeStyle = stroke; g.fillStyle = stroke; g.lineWidth = width; g.lineJoin = "round"; g.lineCap = "round";
  // The line stops at its words on both sides: on a see-through frame (Liquid Glass) a patch of ground alone let it strike them out.
  const words = c.text && !editing;
  if (words) {
    g.font = `${textPx(c)}px ${pal.font}`;
    const b = labelBox(g, c.text!, line.mid, textPx(c)), r = line.bounds, out = 8 / zoom + markSize(width);
    g.save(); g.beginPath(); g.rect(r.x - out, r.y - out, r.w + out * 2, r.h + out * 2); g.rect(b.x, b.y, b.w, b.h); g.clip("evenodd");
  }
  g.beginPath();
  const size = markSize(linePx(c)), ends = { from: markOf(c, "from"), to: markOf(c, "to") }, inset = { from: markInset(ends.from, size), to: markInset(ends.to, size) };
  if (line.curve) traceCurve(g, curveBetweenMarks(line.curve, inset.from, inset.to));
  else if (loop) traceRound(g, shaftOf(pts, inset.from, inset.to), LOOP_ROUND / zoom);
  else trace(g, shaftOf(pts, inset.from, inset.to));
  const style = lineDashOf(c), dashed = style !== "solid" || loop;
  if (dashed) g.setLineDash(dashOf(style === "solid" ? "dashed" : style, width));
  g.stroke();
  if (words) g.restore();
  if (dashed) g.setLineDash([]);
  for (const end of ["from", "to"] as const) {
    for (const part of markParts(pts, end, ends[end], size)) {
      g.beginPath();
      if ("r" in part) g.arc(part.at.x, part.at.y, part.r, 0, Math.PI * 2);
      else { trace(g, part.points); if (part.closed) g.closePath(); }
      if (part.paint === "fill") g.fill();
      else { if (part.paint === "ground") { g.fillStyle = patch; g.fill(); g.fillStyle = stroke; } g.setLineDash([]); g.stroke(); }
    }
  }
  if (c.text && !editing) {
    g.font = `${textPx(c)}px ${pal.font}`;
    const b = labelBox(g, c.text, line.mid, textPx(c));
    g.fillStyle = patch; g.fillRect(b.x, b.y, b.w, b.h);
    g.fillStyle = pal.ink; g.textAlign = "center"; g.textBaseline = "middle";
    if (runsLeftward(c.text)) g.direction = "rtl";
    g.fillText(c.text, line.mid.x, line.mid.y);
  } else if (loop && !editing) drawLoopMark(g, line.mid, stroke, pal, zoom);
  g.restore();
}

/**
 * How wide a line meant to be `css` screen pixels is drawn, in canvas units at `zoom`. On a high-density screen (2x, 3x)
 * it is a whole, even number of device pixels: a line along an edge on a whole screen pixel then covers whole device
 * pixels instead of smearing over a half one each side (1 px at 3x, 1.5 px at 2x). At 1x a line keeps its width.
 */
export function hairline(css: number, zoom: number, dpr: number): number {
  if (!(dpr >= 2)) return css / zoom;
  return Math.max(2, 2 * Math.round((css * dpr) / 2)) / (dpr * zoom);
}

/**
 * Draw `s` placed by its world transform `m`. An unturned shape is drawn straight at its world position. `up` (0..1)
 * puts a soft shadow under its fill, deeper the higher it is lifted; below 0 (the default) it is drawn flat.
 */
function drawShape(g: CanvasRenderingContext2D, s: BoxShape, m: Mat, pal: Palette, zoom: number, editing: boolean, dpr = 1, up = -1, tally?: ShownTally, patch = pal.ground, marked = false, checked?: Checked) {
  if (!s.notInApp) { drawShapeBody(g, s, m, pal, zoom, editing, dpr, up, tally, patch, marked, checked); return; }
  // Keeping the board in step (Trail, Labs; boardInStep.ts): a part no longer in the app is dimmed and says so.
  g.save();
  g.globalAlpha = (typeof g.globalAlpha === "number" ? g.globalAlpha : 1) * NOT_IN_APP_ALPHA;
  drawShapeBody(g, s, m, pal, zoom, editing, dpr, up, tally, patch, marked, checked);
  g.restore();
  drawNotInApp(g, s, m, pal, zoom);
}

/**
 * The soft shadow a shape was given (`shadow`), round it and not under it, so it is the same under a solid fill, a see-through one
 * and none. It belongs to the shape, so it grows and shrinks with the zoom.
 */
function drawShadow(g: CanvasRenderingContext2D, outline: () => void, box: Rect, pal: Palette, zoom: number, dpr: number) {
  const shade = pal.shadow ?? pal.hair;
  if (!shade) return;
  const out = (SHADOW.blur + SHADOW.drop) * 2;
  g.save();
  outline();
  g.rect(box.x - out, box.y - out, box.w + out * 2, box.h + out * 2);
  g.clip("evenodd");
  g.shadowColor = shade; g.shadowBlur = SHADOW.blur * zoom * dpr; g.shadowOffsetX = 0; g.shadowOffsetY = SHADOW.drop * zoom * dpr;
  g.fillStyle = pal.ink;
  outline();
  g.fill();
  g.restore();
}

/** What a timeline is drawn with: this frame's hairline, its whole screen pixels (not for a turned frame) and its measured words. */
const penOf = (g: CanvasRenderingContext2D, line: number, plain: boolean): Pen => ({
  line, x: (v) => (plain ? crispAt(v, "x", line) : v), y: (v) => (plain ? crispAt(v, "y", line) : v), width: (t) => cachedTextWidth(g, t),
});

/** The outline of the shape a line in hand joins when let go, in screen pixels. */
const JOIN_LINE = 3;
/** How strongly the outline of the shape under the pointer is drawn. */
const UNDER_ALPHA = 0.35;
/** How strongly a part no longer in the app is drawn, and the words it shows. */
const NOT_IN_APP_ALPHA = 0.45;
export const NOT_IN_APP_WORDS = "Not in the app now";
const NOT_IN_APP_SIZE = 12;

/** "Not in the app now", small and quiet along the bottom of the shape, where it is big enough to read. */
function drawNotInApp(g: CanvasRenderingContext2D, s: BoxShape, m: Mat, pal: Palette, zoom: number) {
  if (NOT_IN_APP_SIZE * zoom < 8 || s.h * zoom < 40) return;
  g.save();
  g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.beginPath(); g.rect(0, 0, s.w, s.h); g.clip();
  g.fillStyle = pal.muted;
  g.font = `${NOT_IN_APP_SIZE}px ${pal.font}`;
  g.textBaseline = "bottom";
  g.fillText(NOT_IN_APP_WORDS, 8, s.h - 6);
  g.restore();
}

function drawShapeBody(g: CanvasRenderingContext2D, s: BoxShape, m: Mat, pal: Palette, zoom: number, editing: boolean, dpr = 1, up = -1, tally?: ShownTally, patch = pal.ground, marked = false, checked?: Checked) {
  if (s.kind === "drawing") {
    if (Math.max(s.w, s.h) * zoom < 0.75) return;
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    drawInk(g, s, pal, zoom);
    g.restore();
    return;
  }
  const page = editing ? null : pageOf(s);
  if (page && Math.max(s.w, s.h) * zoom >= 6) {
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (up > 0 && pal.shadow) { g.save(); castShadow(g, pal.shadow, Math.min(1, up), zoom, dpr); g.fillStyle = pal.stage ?? pal.ground; g.fillRect(0, 0, s.w, s.h); g.restore(); }
    drawPage(g, page, s, pal, zoom, dpr, pagesNow);
    g.restore();
    return;
  }
  const card = editing ? undefined : cardOf(s), thing = editing || card ? null : thingOf(s, thingsNow?.shared === true);
  if ((card || thing) && Math.max(s.w, s.h) * zoom >= 16) {
    const under = (g: CanvasRenderingContext2D) => {
      if (up < 0 || !pal.shadow || typeof g.roundRect !== "function") return;
      g.save();
      castShadow(g, pal.shadow, Math.min(1, up), zoom, dpr);
      g.fillStyle = pal.stage ?? pal.ground;
      g.beginPath();
      g.roundRect(0, 0, s.w, s.h, card ? 18 : Math.min(THING_ROUND, s.h / 3));
      g.fill();
      g.restore();
    };
    const key = thing ? thingKey(thing) : "", paint = thing && thingPaint(g, thing, thingsNow?.states.get(key), s, pal, zoom, thingsNow?.offered, thingsNow?.inside?.get(key));
    // On the live board a card at rest is laid down from its kept picture; one in hand, turned or in a picture is painted.
    if (paint && px && up <= 0 && isTranslation(m) && stampThing(g, paint, (into) => { under(into); paint(into); }, s, { x: m[4] * px.s + px.x, y: m[5] * px.s + px.y, scale: px.s, dpr }, up === 0)) return;
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    under(g);
    const drawn = card ? drawCard(g, card, s, pal, zoom) : !!paint;
    if (paint) paint(g);
    g.restore();
    if (drawn) return;
  }
  const code = editing ? undefined : codeOf(s);
  if (code && Math.max(s.w, s.h) * zoom >= 16) {
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    const drawn = drawCode(g, s, code, pal, zoom, hintOf(s.code) || saidOf(s.text));
    g.restore();
    if (drawn) return;
  }
  const plain = isTranslation(m);
  const parts = s.kind === "table" && Math.max(s.w, s.h) * zoom >= 16 ? tableParts(s) : null;
  if (parts) {
    g.save();
    if (!plain) g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    const at = plain ? { x: m[4], y: m[5] } : { x: 0, y: 0 }, line = crispWidth(hairline(1, zoom, dpr));
    if (up >= 0 && pal.shadow && typeof g.roundRect === "function") {
      g.save(); castShadow(g, pal.shadow, Math.min(1, up), zoom, dpr); g.fillStyle = pal.ground; g.beginPath(); g.roundRect(at.x, at.y, s.w, s.h, TABLE_ROUND); g.fill(); g.restore();
    }
    drawTable(g, s, parts, at, pal, zoom, { line, x: (v) => (plain ? crispAt(v, "x", line) : v), y: (v) => (plain ? crispAt(v, "y", line) : v), within: (t, room) => nameWithin(t, room, (x) => cachedTextWidth(g, x)) });
    g.restore();
    return;
  }
  const pxW = s.w * zoom, pxH = s.h * zoom, maxPx = Math.max(pxW, pxH);
  const { fill } = pal.fills[s.fill], { stroke } = pal.fills[s.stroke];
  // Tiny-LOD fast path: when an unrotated shape is < 16px on screen, skip save/restore, rounded paths, clipping, and illegible text.
  if (plain && !editing && maxPx < 16) {
    if (maxPx < 0.75) return;
    if (s.fill !== "none") { g.fillStyle = fill; g.fillRect(m[4], m[5], s.w, s.h); }
    if (s.stroke !== "none" && maxPx >= 6) { g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = stroke; g.strokeRect(m[4], m[5], s.w, s.h); }
    return;
  }
  // A text box one line high is all words: it shows them for as long as the words around it show.
  const showText = !editing && zoom >= 0.22 && pxH >= (s.kind === "text" ? 6 : 14);
  if (!plain) {
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  }
  // A picture keeps its box, whatever shape a build that does not know pictures made of it.
  const picture = pictureOf(s), wide = picture ? 1 : edgePx(s), round = picture ? 0 : radiusOf(s), sheer = !picture && isSheer(s);
  const line = crispWidth(wide === 1 ? hairline(1, zoom, dpr) : Math.max(wide, 1 / zoom)), exact: Rect = { x: plain ? m[4] : 0, y: plain ? m[5] : 0, w: s.w, h: s.h };
  const box = plain ? crispRect(exact, s.stroke === "none" ? 0 : line) : exact;
  if (isArtKind(s.kind)) {
    // An icon's own colour is the strong one of its fill; plain, it is the ink.
    const ink = s.fill === "none" || s.fill === "neutral" ? pal.ink : pal.fills[s.fill].stroke, lift = up >= 0 && pal.shadow ? () => castShadow(g, pal.shadow as string, Math.min(1, up), zoom, dpr) : undefined;
    if (!drawArt(g, s, plain ? m[4] : 0, plain ? m[5] : 0, ink, lift)) {
      g.save(); g.setLineDash([4 / zoom, 4 / zoom]); g.strokeStyle = pal.muted; g.lineWidth = line; g.strokeRect(box.x, box.y, box.w, box.h); g.restore();
    }
    if (!plain) g.restore();
    return;
  }
  const outlineOf = () => path(g, picture ? PICTURE_KIND : s.kind, box, round);
  // In hand every shape casts the board's own shadow; a see-through one cannot, as that is cast by a patch of ground under it.
  const shaded = !picture && maxPx >= 16 && (up > 0 ? sheer : hasShadow(s));
  if (shaded) drawShadow(g, outlineOf, box, pal, zoom, dpr);
  outlineOf();
  if (!shaded && !sheer && up >= 0 && s.fill !== "none" && pal.shadow) {
    // The board's depth (the live board): the shadow is cast by a patch of ground under the fill, not by the fill
    // itself, as a see-through wash would otherwise show its own shadow through it. A shape in hand casts it longer.
    g.save();
    castShadow(g, pal.shadow, Math.min(1, up), zoom, dpr);
    g.fillStyle = pal.stage ?? pal.ground; g.fill();
    g.restore();
  } else if (!shaded && !sheer && s.kind === "sticky" && s.fill !== "none" && pal.hair && maxPx >= 40) {
    // Without depth (a picture, an export, or a theme with no shade), a sticky note still sits a little above the
    // board: a soft shadow in the theme's hairline colour (the screen's own pixels, so it is as soft at any zoom).
    // Only where it is big enough to see, as drawing a shadow costs more than a fill. Cast by ground, as on the board:
    // cast by the see-through fill, the note was painted twice and stood out twice as strong as on the board.
    g.save();
    g.shadowColor = pal.hair; g.shadowBlur = 8 * dpr; g.shadowOffsetY = 2 * dpr;
    g.fillStyle = pal.stage ?? pal.ground; g.fill();
    g.restore();
  }
  else if (!sheer && px && s.fill !== "none" && s.fill !== "neutral") {
    // A coloured fill is a see-through wash: a patch of what it stands on keeps the words of a shape below from showing through this one's.
    g.fillStyle = patch; g.fill();
  }
  if (s.fill !== "none") {
    const thin = sheer ? sheerAlpha(s) : 1, was = g.globalAlpha;
    if (thin < 1) g.globalAlpha = (typeof was === "number" ? was : 1) * thin;
    g.fillStyle = fill; g.fill();
    if (thin < 1) g.globalAlpha = was;
  }
  const dash = picture || s.stroke === "none" ? [] : edgeDash(s, line, 1.5 / zoom);
  if (s.stroke !== "none") {
    if (dash.length) { g.setLineDash(dash); g.lineCap = s.dash === "dotted" ? "round" : "butt"; }
    g.lineWidth = line; g.strokeStyle = stroke; g.stroke();
    if (s.kind === "cylinder" && !picture) {
      // The front half of the top cap: what makes it read as a cylinder and not a rounded box.
      const cap = capOf(box);
      g.beginPath(); g.ellipse(box.x + box.w / 2, box.y + cap, box.w / 2, cap, 0, 0, Math.PI); g.stroke();
    }
    if (isMoreKind(s.kind) && !picture) {
      const inner = innerOf(s.kind, box.w, box.h);
      if (inner.length) { g.beginPath(); traceSegs(g, inner, box.x, box.y); g.stroke(); }
    }
    if (dash.length) { g.setLineDash([]); g.lineCap = "butt"; }
  }
  const look = s.text && showText && s.kind !== "frame" && !picture ? wordLook(s) : null, own = !!s.text && showText && s.kind !== "frame" && !picture && laidHere(s.kind, s.text, look);
  if (s.kind === "text" && own) drawWords(g, s, box, pal, look);
  else if (s.kind === "text" && s.text && showText) {
    g.fillStyle = isSourceLine(s) ? pal.muted : pal.ink;
    const size = textPx(s);
    g.font = `${size}px ${pal.font}`;
    g.textBaseline = "top";
    g.save();
    g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
    if (runsLeftward(s.text)) { g.direction = "rtl"; g.textAlign = "left"; }
    layout(g, s.text, s.w, s.w).forEach((line, i) => g.fillText(line, box.x, box.y + i * size * LINE));
    g.restore();
  }
  // A timeline (Labs, timelineDraw.ts): its ruler, its columns and today, on the frame and under what stands on it.
  if (s.timeline !== undefined && maxPx >= 40) drawTimeline(g, s, exact, pal, zoom, penOf(g, line, plain));
  // While a frame is being named, the field stands where its name is drawn.
  // Rows of web pages (Labs) are read by their names from as far away as the board goes, where the row is wide enough for one.
  if (s.kind === "frame" && (zoom >= FRAME_NAME_ZOOM || (pagesNow !== null && s.w * zoom >= 160)) && !editing) {
    // A part (parts.ts) has its name in the accent, with a diamond before it: whole for the original, in outline for a copy.
    const part = partOf(s), named = part ? pal.accent : pal.muted;
    if (part && s.text !== " ") {
      const r = 4 / zoom, cx = exact.x - 8 / zoom, cy = exact.y - (FRAME_LABEL.gap + FRAME_LABEL.size / 2) / zoom;
      g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath();
      if (part.copy) { g.lineWidth = 1.2 / zoom; g.strokeStyle = named; g.stroke(); } else { g.fillStyle = named; g.fill(); }
    }
    g.fillStyle = named;
    g.font = `${FRAME_LABEL.size / zoom}px ${pal.font}`;
    g.textBaseline = "bottom";
    // A long name ends in "…" at its frame's right side, so it never runs over the next frame's; on the board it has a
    // patch of ground under it, as a grid dot over a letter reads as an accent.
    const counted = tally ? tallyWidth(tally, (cachedTextWidth(g, String(tally.total)) * zoom * TALLY_SIZE) / FRAME_LABEL.size) : 0;
    const said = checked ? checkedWords(checked) : "", saidWide = said ? (cachedTextWidth(g, said) * zoom * CHECKED_SIZE) / FRAME_LABEL.size : 0;
    const listed = said ? checkedWidth(s.w * zoom, saidWide, counted) : 0, after = counted + listed;
    const room = marked && markFits(s.w * zoom, after) ? nameLimit(s.w * zoom, after) / zoom : listed ? s.w - after / zoom : Math.max(s.w, 48 / zoom);
    const name = nameWithin(s.text || FRAME_LABEL.fallback, room, (t) => cachedTextWidth(g, t)), foot = crispAt(exact.y - FRAME_LABEL.gap / zoom, "y", 0);
    if (px) { g.fillStyle = patch; g.fillRect(exact.x, foot - (FRAME_LABEL.size + 1) / zoom, cachedTextWidth(g, name) + 2 / zoom, (FRAME_LABEL.size + 1) / zoom); g.fillStyle = named; }
    if (runsLeftward(name)) { g.direction = "rtl"; g.textAlign = "left"; g.fillText(name, exact.x, foot); g.direction = "ltr"; g.textAlign = "start"; }
    else g.fillText(name, exact.x, foot);
    const end = exact.x + cachedTextWidth(g, name);
    if (tally) drawTally(g, tally, box.x + cachedTextWidth(g, name), box.y - FRAME_LABEL.gap / zoom, pal, zoom);
    if (listed) {
      const at = end + (after - saidWide) / zoom;
      g.font = `${CHECKED_SIZE / zoom}px ${pal.font}`;
      if (px) { g.fillStyle = patch; g.fillRect(at, foot - (CHECKED_SIZE + 1) / zoom, (saidWide + 2) / zoom, (CHECKED_SIZE + 1) / zoom); }
      g.fillStyle = pal.muted;
      g.fillText(said, at, foot);
    }
  }
  if (picture) {
    g.save();
    g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
    g.translate(box.x, box.y);
    drawPicture(g, picture, box, !!s.text);
    if (s.text && showText && box.h > CAPTION_H * 2) {
      g.font = `${CAPTION_SIZE}px ${pal.font}`;
      g.fillStyle = pal.ink; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(nameWithin(s.text.replace(/\s+/g, " "), Math.max(1, box.w - 16), (t) => cachedTextWidth(g, t)), box.w / 2, box.h - CAPTION_H / 2);
    }
    g.restore();
  } else if (s.kind !== "text" && own) drawWords(g, s, box, pal, look);
  else if (s.kind !== "text" && s.kind !== "frame" && s.text && showText) {
    g.font = `${textPx(s)}px ${pal.font}`;
    const list = checkText(s);
    label(g, list ?? s.text, wordBox(s.kind, box), pal, textPx(s), list !== null);
  }
  if (!plain) g.restore();
}

/**
 * Frame tallies (Labs): after a frame's name (ending at `x`, its baseline at `y`), the number of things inside it in
 * the name's own quiet colour, and, when they are coloured in more than one way, a thin bar split by each colour's
 * share. A pulse, just after the count changed, draws it a little larger in the accent colour.
 */
function drawTally(g: CanvasRenderingContext2D, t: ShownTally, x: number, y: number, pal: Palette, zoom: number) {
  const k = 1 / zoom, grow = 1 + 0.18 * t.pulse;
  const text = String(t.total);
  g.save();
  g.font = `${(TALLY_SIZE * grow) / zoom}px ${pal.font}`;
  g.textBaseline = "bottom";
  g.fillStyle = t.pulse > 0 ? pal.accent : pal.muted;
  g.globalAlpha = (typeof g.globalAlpha === "number" ? g.globalAlpha : 1) * (0.75 + 0.25 * t.pulse);
  const at = x + TALLY_GAP * k;
  g.fillText(text, at, y);
  const colours = t.parts.filter((p) => p.fill !== "none");
  if (colours.length > 1) {
    const bx = at + cachedTextWidth(g, text) + TALLY_BAR_GAP * k, by = y - (TALLY_SIZE * 0.5 + TALLY_BAR.h / 2) * k;
    const w = TALLY_BAR.w * k, h = TALLY_BAR.h * k, sum = colours.reduce((a, p) => a + p.n, 0);
    g.save();
    g.beginPath();
    if (typeof g.roundRect === "function") g.roundRect(bx, by, w, h, h / 2); else g.rect(bx, by, w, h);
    g.clip();
    let from = bx;
    for (const p of colours) {
      const part = (w * p.n) / sum;
      g.fillStyle = p.fill === "neutral" ? pal.muted : pal.fills[p.fill].stroke || pal.muted;
      g.fillRect(from, by, part, h);
      from += part;
    }
    g.restore();
  }
  g.restore();
}

/** Dot vote (Labs): the size of a voter's dot, the overlap between dots, and the space kept from the shape's corner, in screen pixels. */
const VOTE_R = 6;
const VOTE_STEP = 9;
const VOTE_INSET = 6;
const VOTE_LABEL = 11;

/**
 * Dot vote (Labs): on each shape that has dots, a row of round dots in its top right corner, one per voter in their
 * colour with a ring of the ground colour so dots that overlap stay apart, and, once the votes are shown, the count
 * beside them, in the accent colour for the shapes that lead.
 */
function drawVotes(g: CanvasRenderingContext2D, layout: Layout, marks: readonly VoteMark[], pal: Palette, zoom: number, dpr: number) {
  const k = 1 / zoom;
  g.save();
  for (const m of marks) {
    const b = layout.bounds(m.id);
    if (!b) continue;
    const small = b.w * zoom < 48 || b.h * zoom < 24;
    const hues = small ? m.hues.slice(0, 1) : m.hues.slice(0, VOTE_DOTS_SHOWN);
    const cy = b.y + (VOTE_INSET + VOTE_R) * k;
    let cx = b.x + b.w - (VOTE_INSET + VOTE_R) * k;
    g.lineWidth = hairline(2, zoom, dpr); g.strokeStyle = pal.ground;
    for (let i = hues.length - 1; i >= 0; i--) {
      const x = cx - i * VOTE_STEP * k;
      g.beginPath(); g.arc(x, cy, VOTE_R * k, 0, Math.PI * 2);
      g.fillStyle = pal.peers[(hues[i] ?? 0) % 8] ?? pal.accent; g.fill(); g.stroke();
    }
    cx -= (hues.length - 1) * VOTE_STEP * k;
    if (m.count > 1 || m.lead || m.count > hues.length) {
      const text = String(m.count);
      g.font = `600 ${VOTE_LABEL * k}px ${pal.font}`;
      const w = cachedTextWidth(g, text) + 10 * k, h = (VOTE_LABEL + 6) * k, x = cx - VOTE_R * k - 3 * k - w;
      g.fillStyle = m.lead ? pal.accent : pal.ink;
      g.beginPath();
      if (typeof g.roundRect === "function") g.roundRect(x, cy - h / 2, w, h, h / 2); else g.rect(x, cy - h / 2, w, h);
      g.fill();
      g.fillStyle = pal.ground; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(text, x + w / 2, cy);
      g.textAlign = "start";
    }
  }
  g.restore();
}

/** How long the ticks at each end of a marked space are, and the size of its label, in screen pixels. */
const GAP_TICK = 4;
const GAP_LABEL = 10;

/**
 * A measured space (gaps.ts, measure.ts), marked end to end with a short tick at each end, and its size in a small pill at
 * its middle, or beside it when the space is too short to hold one. Equal spaces are in the accent colour, so they read as
 * the same at a glance; the plain distance to a neighbour is a quiet line with its size in ink.
 */
function drawGap(g: CanvasRenderingContext2D, l: Guide, pal: Palette, zoom: number, dpr: number) {
  const k = 1 / zoom, dx = l.x2 - l.x1, dy = l.y2 - l.y1, len = Math.hypot(dx, dy);
  if (len * zoom < 2) return;
  const nx = (-dy / len) * GAP_TICK * k, ny = (dx / len) * GAP_TICK * k;
  const tone = l.even && pal.fills.ok?.stroke ? pal.fills.ok.stroke : l.near ? pal.muted : pal.accent;
  g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = tone;
  g.beginPath();
  g.moveTo(l.x1, l.y1); g.lineTo(l.x2, l.y2);
  g.moveTo(l.x1 - nx, l.y1 - ny); g.lineTo(l.x1 + nx, l.y1 + ny);
  g.moveTo(l.x2 - nx, l.y2 - ny); g.lineTo(l.x2 + nx, l.y2 + ny);
  g.stroke();
  const text = String(l.gap);
  g.font = `${GAP_LABEL * k}px ${pal.font}`;
  const w = cachedTextWidth(g, text) + 8 * k, h = (GAP_LABEL + 6) * k;
  // Too short to label without hiding what it measures: the pill stands beside it, below a space across or right of one down.
  const across = Math.abs(dx) >= Math.abs(dy), aside = len < (across ? w : h) + 8 * k ? (across ? h : w) / 2 + (GAP_TICK + 3) * k : 0;
  const cx = (l.x1 + l.x2) / 2 + (across ? 0 : aside), cy = (l.y1 + l.y2) / 2 + (across ? aside : 0);
  g.fillStyle = l.near && !l.even ? pal.ground : tone;
  g.beginPath();
  if (typeof g.roundRect === "function") g.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2); else g.rect(cx - w / 2, cy - h / 2, w, h);
  g.fill();
  if (l.near && !l.even) g.stroke();
  g.fillStyle = l.near && !l.even ? pal.ink : pal.ground; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, cx, cy);
  g.textAlign = "start";
}

/**
 * Sprout (Labs): a small round "+" outside each side of the one selected shape, in the accent colour. The one under the
 * pointer fills in, and the shape it would add is drawn faintly where it would go, dashed, with a dashed line to it.
 */
function drawSprout(g: CanvasRenderingContext2D, sp: NonNullable<Scene["sprout"]>, pal: Palette, zoom: number, dpr: number) {
  const k = 1 / zoom, line = hairline(1, zoom, dpr);
  g.save();
  if (sp.ghost && sp.hot) {
    const { shape, m } = sp.ghost, b = boxBounds(m, shape.w, shape.h), from = sp.buttons.find((x) => x.dir === sp.hot)?.at;
    g.globalAlpha = 0.55;
    g.setLineDash([4 * k, 4 * k]);
    g.lineWidth = line; g.strokeStyle = pal.accent;
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    path(g, shape.kind, { x: 0, y: 0, w: shape.w, h: shape.h });
    g.restore();
    g.stroke();
    if (from) {
      const to = sp.hot === "up" ? { x: b.x + b.w / 2, y: b.y + b.h } : sp.hot === "down" ? { x: b.x + b.w / 2, y: b.y }
        : sp.hot === "left" ? { x: b.x + b.w, y: b.y + b.h / 2 } : { x: b.x, y: b.y + b.h / 2 };
      g.beginPath(); g.moveTo(from.x, from.y); g.lineTo(to.x, to.y); g.stroke();
    }
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  for (const btn of sp.buttons) {
    const hot = btn.dir === sp.hot, r = (hot ? SPROUT_R + 2 : SPROUT_R) * k, arm = r * 0.5;
    g.beginPath(); g.arc(btn.at.x, btn.at.y, r, 0, Math.PI * 2);
    g.fillStyle = hot ? pal.accent : pal.ground; g.fill();
    g.lineWidth = line; g.strokeStyle = pal.accent; g.stroke();
    g.beginPath();
    g.moveTo(btn.at.x - arm, btn.at.y); g.lineTo(btn.at.x + arm, btn.at.y);
    g.moveTo(btn.at.x, btn.at.y - arm); g.lineTo(btn.at.x, btn.at.y + arm);
    g.lineWidth = 1.5 * line; g.strokeStyle = hot ? pal.ground : pal.accent; g.stroke();
  }
  g.restore();
}

/** In screen pixels: how far out from the corner the curved arrow sits, and its radius. */
const TURN_HINT_OUT = 14;
const TURN_HINT_R = 7;

/** A small curved arrow just outside a corner, bending round it, with a head at each end: this corner turns the shape. */
function drawTurnHint(g: CanvasRenderingContext2D, hint: NonNullable<Scene["turnHint"]>, pal: Palette, zoom: number, dpr: number) {
  const k = 1 / zoom, r = TURN_HINT_R * k, c = { x: hint.at.x + hint.out.x * TURN_HINT_OUT * k, y: hint.at.y + hint.out.y * TURN_HINT_OUT * k };
  // The arc faces the corner: it bends round the side away from the shape.
  const face = Math.atan2(hint.out.y, hint.out.x), a0 = face - Math.PI / 2, a1 = face + Math.PI / 2;
  g.save();
  g.lineWidth = 1.5 * hairline(1, zoom, dpr); g.strokeStyle = pal.accent; g.lineCap = "round";
  g.beginPath(); g.arc(c.x, c.y, r, a0, a1); g.stroke();
  const head = 3 * k;
  for (const [a, turn] of [[a0, -1], [a1, 1]] as const) {
    const p = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }, t = { x: -Math.sin(a) * turn, y: Math.cos(a) * turn };
    const n = { x: Math.cos(a), y: Math.sin(a) };
    g.beginPath();
    g.moveTo(p.x - t.x * head + n.x * head, p.y - t.y * head + n.y * head); g.lineTo(p.x, p.y);
    g.lineTo(p.x - t.x * head - n.x * head, p.y - t.y * head - n.y * head);
    g.stroke();
  }
  g.restore();
}

/** In screen pixels: how far the lender's ring stands off its shape, and the dash. */
const LENDER_GAP = 4;
const LENDER_DASH = 4;

/** A dashed accent ring a little outside the shape lending its look: this is where the look comes from. */
function drawLender(g: CanvasRenderingContext2D, r: Rect, pal: Palette, zoom: number, dpr: number) {
  const k = 1 / zoom, gap = LENDER_GAP * k;
  g.save();
  g.lineWidth = 1.5 * hairline(1, zoom, dpr); g.strokeStyle = pal.accent; g.setLineDash([LENDER_DASH * k, LENDER_DASH * k]);
  g.beginPath();
  const x = r.x - gap, y = r.y - gap, w = r.w + gap * 2, h = r.h + gap * 2;
  if (typeof g.roundRect === "function") g.roundRect(x, y, w, h, 4 * k); else g.rect(x, y, w, h);
  g.stroke();
  g.restore();
}

/** How far inside its top-left corner a placeholder's label starts. */
const PLACEHOLDER_PAD = 6;
/** How long a placeholder's label may be before it is cut. */
const PLACEHOLDER_LABEL_MAX = 40;
/** The label on a placeholder: the kind as it was stored, on one line (white space and control characters become single spaces) and cut short. */
export function placeholderLabel(kind: string): string {
  const name = kindName(kind).replace(/[\s\p{Cc}]+/gu, " ").trim();
  return name.length > PLACEHOLDER_LABEL_MAX ? `${cutText(name, PLACEHOLDER_LABEL_MAX)}…` : name;
}

/**
 * Draw an element of a kind this build does not know, by the one thing it can read of it: its box. A dashed outline in
 * the muted colour with the kind's name inside, and no fill, text or style of its own: none of those fields are ours.
 */
function drawPlaceholder(g: CanvasRenderingContext2D, kind: string, w: number, h: number, m: Mat, pal: Palette, zoom: number, dpr = 1) {
  g.save();
  g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.beginPath(); g.rect(0, 0, w, h);
  g.setLineDash(LINE_DASH);
  g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = pal.muted; g.stroke();
  g.clip();
  g.fillStyle = pal.muted;
  g.font = `${TEXT_SIZE}px ${pal.font}`;
  g.textAlign = "left"; g.textBaseline = "top";
  g.fillText(placeholderLabel(kind), PLACEHOLDER_PAD, PLACEHOLDER_PAD);
  g.restore();
}

/** `turned` when the context is already turned to the shape, where whole screen pixels mean nothing. `css` is the line's width in screen pixels. */
function outline(g: CanvasRenderingContext2D, r: Rect, color: string, zoom: number, dashed: boolean, dpr = 1, turned = false, css = 2) {
  g.save();
  g.strokeStyle = color;
  const width = turned ? hairline(css, zoom, dpr) : crispWidth(hairline(css, zoom, dpr)), pad = (dashed ? GROUP_PAD : 0) / zoom;
  g.lineWidth = width;
  if (dashed) g.setLineDash([3 / zoom, 3 / zoom]);
  const at = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }, b = turned ? at : crispRect(at, width);
  g.strokeRect(b.x, b.y, b.w, b.h);
  g.restore();
}

/** The four corners of one cell of a table on the board, turned as the table is; null when it has no such cell. */
function cellOf(layout: Layout, id: ShapeId, cell: string): [Pt, Pt, Pt, Pt] | null {
  const s = layout.doc.get(id), t = tableOf(s), m = layout.transform(id), [row, col] = cell.split(".");
  const r = t?.rows.findIndex((x) => x.id === row) ?? -1, c = t?.cols.findIndex((x) => x.id === col) ?? -1;
  if (!t || !m || r < 0 || c < 0) return null;
  const l = layoutOf(s as BoxShape, t), [x0 = 0, x1 = 0] = l.xs.slice(c, c + 2), [y0 = 0, y1 = 0] = l.ys.slice(r, r + 2);
  return [apply(m, { x: x0, y: y0 }), apply(m, { x: x1, y: y0 }), apply(m, { x: x1, y: y1 }), apply(m, { x: x0, y: y1 })];
}

/** Someone's (or a moment's) mark on a connector: a soft band along the line itself, as a box round a bent line would hold half the board. */
function traceMark(g: CanvasRenderingContext2D, line: ConnectorPath, color: string, zoom: number) {
  g.save();
  g.strokeStyle = color; g.globalAlpha = 0.45; g.lineWidth = 5 / zoom; g.lineJoin = "round"; g.lineCap = "round";
  g.beginPath(); traceLine(g, line); g.stroke();
  g.restore();
}

/**
 * The eight resize handles of `r`, in the space the context is drawing in (spatial.ts `handleAt` hit-tests the same
 * squares), those there is room for. One under the pointer or in hand is drawn larger; while one is in hand the others are faded.
 */
function handles(g: CanvasRenderingContext2D, r: Rect, pal: Palette, zoom: number, look?: Scene["handleLook"], dpr = 1, turned = false) {
  const width = turned ? hairline(1, zoom, dpr) : crispWidth(hairline(1, zoom, dpr));
  const active = look?.active ?? null, base = g.globalAlpha;
  for (const [h, x, y] of handlePoints(r)) {
    // The one in hand stays, however small the shape is made.
    if (h !== active && !handleShown(r, h, zoom)) continue;
    const half = (4 / zoom) * (h === active ? HANDLE_HOVER_SCALE : look?.grow?.[h] ?? 1), faded = active !== null && h !== active;
    if (faded) { g.save(); g.globalAlpha = base * HANDLE_IDLE_ALPHA; }
    const at = { x: x - half, y: y - half, w: half * 2, h: half * 2 }, b = turned ? at : crispRect(at, width);
    g.fillStyle = pal.ground; g.fillRect(b.x, b.y, b.w, b.h);
    g.lineWidth = width; g.strokeStyle = pal.accent; g.strokeRect(b.x, b.y, b.w, b.h);
    if (faded) g.restore();
  }
}

/** On a selected shape that is locked, in the place of its handles: a small lock on its outline, the same size at any zoom. */
function lockMark(g: CanvasRenderingContext2D, at: Pt, pal: Palette, zoom: number) {
  const k = 1 / zoom;
  g.save();
  g.beginPath(); g.arc(at.x, at.y, 9 * k, 0, Math.PI * 2);
  g.fillStyle = pal.ground; g.fill();
  g.lineWidth = 1.5 * k; g.strokeStyle = pal.accent; g.stroke();
  g.fillStyle = pal.accent; g.fillRect(at.x - 4 * k, at.y - 0.5 * k, 8 * k, 5 * k);
  g.beginPath(); g.arc(at.x, at.y - 1.5 * k, 2.5 * k, Math.PI, 0); g.stroke();
  g.restore();
}

function grip(g: CanvasRenderingContext2D, p: Pt, pal: Palette, zoom: number) {
  g.beginPath(); g.arc(p.x, p.y, 5 / zoom, 0, Math.PI * 2);
  g.fillStyle = pal.ground; g.fill();
  g.lineWidth = 1.5 / zoom; g.strokeStyle = pal.accent; g.stroke();
}

function tag(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, pal: Palette, zoom: number) {
  g.save();
  g.font = `600 ${11 / zoom}px ${pal.font}`;
  const w = g.measureText(text).width + 10 / zoom, h = 16 / zoom;
  g.fillStyle = color;
  g.fillRect(x, y - h - 4 / zoom, w, h);
  g.fillStyle = pal.ground;
  g.textBaseline = "middle";
  g.fillText(text, x + 5 / zoom, y - h / 2 - 4 / zoom);
  g.restore();
}

/** The mark on a folded mind map node: its height, its words' size and how far off the node it sits, in canvas units. */
const FOLD = { h: 22, size: 13, off: 10 } as const;

/** How many nodes a folded one hides, on the side its branch grew: without it a folded branch looks deleted. */
function drawFolded(g: CanvasRenderingContext2D, layout: Layout, id: ShapeId, s: BoxShape, m: Mat, pal: Palette, patch: string, zoom: number, dpr: number) {
  const forest = mindForest(layout.doc), node = forest.nodes.get(id), n = node?.children.length ? subtreeOf(forest, id).length - 1 : 0;
  if (!node || n < 1) return;
  const root = dirOfRoot(layout.doc.get(node.root)), dir = root === "both" ? node.side ?? "right" : root;
  const words = `+${n}`;
  g.save();
  g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.font = `${FOLD.size}px ${pal.font}`;
  const w = Math.max(FOLD.h, cachedTextWidth(g, words) + 14), { h, off } = FOLD;
  const x = dir === "right" ? s.w + off : dir === "left" ? -off - w : (s.w - w) / 2;
  const y = dir === "down" ? s.h + off : dir === "up" ? -off - h : (s.h - h) / 2;
  g.beginPath(); g.roundRect(x, y, w, h, h / 2);
  g.fillStyle = patch; g.fill();
  g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = s.stroke === "none" ? pal.muted : pal.fills[s.stroke].stroke; g.stroke();
  g.fillStyle = pal.ink; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(words, x + w / 2, y + h / 2 + 0.5);
  g.restore();
}

/** The dot grid: a dot every `GRID_BASE` canvas units at 100 %, never closer than `GRID_MIN_PX` on screen. */
export const GRID_BASE = 24;
export const GRID_MIN_PX = 12;
/** Zoomed out past `full` the grid starts to fade, and by `gone` it is not drawn: an overview stays calm. */
export const GRID_FADE = { full: 0.4, gone: 0.1 } as const;
/** The most dots one frame draws; past it the in-between dots are left out, then the grid altogether. */
export const GRID_MAX_DOTS = 12_000;

/**
 * The dot grid at this zoom. `step` is the spacing in canvas units, a power of two times `GRID_BASE`, chosen so it is
 * between `GRID_MIN_PX` and twice that on screen: zooming halves or doubles it, so the dots never crowd or thin out.
 * Every other dot (multiples of `2 * step`) is drawn in full; the ones between fade in by `fade` as they spread apart,
 * so a halving or doubling is never a jump. `alpha` fades the whole grid out when zoomed far out.
 */
export function gridSpacing(zoom: number): { step: number; fade: number; alpha: number } {
  if (!Number.isFinite(zoom) || zoom <= 0) return { step: GRID_BASE, fade: 0, alpha: 0 };
  let step = GRID_BASE * 2 ** -Math.floor(Math.log2((GRID_BASE * zoom) / GRID_MIN_PX));
  // Rounding in log2 can land one level off at an exact power of two.
  if (step * zoom < GRID_MIN_PX) step *= 2;
  else if (step * zoom >= GRID_MIN_PX * 2) step /= 2;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return {
    step,
    fade: clamp((step * zoom - GRID_MIN_PX) / GRID_MIN_PX),
    alpha: clamp((zoom - GRID_FADE.gone) / (GRID_FADE.full - GRID_FADE.gone)),
  };
}

/**
 * Side dots (Labs, ports.ts), in canvas space at a steady size on screen: a small ring on each side a line can land on,
 * fainter on shapes further from the pointer, and the taken side filled with the accent and a soft halo around it.
 */
function drawPorts(g: CanvasRenderingContext2D, ports: readonly (PortMark & { on: number })[], pal: Palette, zoom: number, dpr: number) {
  g.save();
  g.lineWidth = hairline(1.25, zoom, dpr);
  g.strokeStyle = pal.accent;
  for (const p of ports) {
    const k = Math.max(0, Math.min(1, p.k)), on = p.taken ? Math.max(0, Math.min(1, p.on)) : 0;
    if (k <= 0) continue;
    if (on > 0) {
      g.globalAlpha = 0.2 * on;
      g.fillStyle = pal.accent;
      g.beginPath(); g.arc(p.at.x, p.at.y, (PORT_DOT_ON + 5 * on) / zoom, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = k * (0.55 + 0.45 * Math.max(on, p.taken ? 1 : 0));
    g.fillStyle = p.taken ? pal.accent : pal.ground;
    g.beginPath(); g.arc(p.at.x, p.at.y, (PORT_DOT + (PORT_DOT_ON - PORT_DOT) * on) / zoom, 0, Math.PI * 2);
    g.fill(); g.stroke();
  }
  g.restore();
}

/** Tiny cached repeating dot-grid tiles so panning never issues 12,000 `arc` calls per frame in real browsers. */
const gridTiles = new Map<string, { tile: OffscreenCanvas; tileCss: number }>();
const GRID_TILE_MAX = 8;

function getGridTile(stepPx: number, fade: number, alpha: number, colour: string, minors: boolean, dpr: number): { tile: OffscreenCanvas; tileCss: number } | null {
  if (typeof OffscreenCanvas !== "function") return null;
  const tileCss = stepPx * 2;
  const pxSize = Math.max(2, Math.round(tileCss * dpr));
  if (pxSize > 512) return null;
  const key = `${pxSize}|${minors ? Math.round(fade * 100) : 0}|${Math.round(alpha * 100)}|${colour}|${dpr}`;
  const hit = gridTiles.get(key);
  if (hit) {
    gridTiles.delete(key);
    gridTiles.set(key, hit);
    return hit;
  }
  const tile = new OffscreenCanvas(pxSize, pxSize);
  const tg = tile.getContext("2d");
  if (!tg) return null;
  const r = Math.max(0.75, 1 * dpr);
  const half = pxSize / 2;
  tg.fillStyle = colour;
  tg.globalAlpha = alpha;
  // Major dot at tile corners (0,0) wrapped symmetrically so repeating edges never clip.
  const dot = (x: number, y: number) => { tg.beginPath(); tg.arc(x, y, r, 0, Math.PI * 2); tg.fill(); };
  dot(0, 0); dot(pxSize, 0); dot(0, pxSize); dot(pxSize, pxSize);
  if (minors && fade > 0.02) {
    tg.globalAlpha = alpha * fade;
    dot(half, 0); dot(half, pxSize); dot(0, half); dot(pxSize, half); dot(half, half);
  }
  if (gridTiles.size >= GRID_TILE_MAX) {
    const first = gridTiles.keys().next().value;
    if (first !== undefined) gridTiles.delete(first);
  }
  const entry = { tile, tileCss: pxSize / dpr };
  gridTiles.set(key, entry);
  return entry;
}

/** The dot grid behind the shapes, in screen space (the context is at device pixels per CSS pixel), only where it shows. */
function drawGrid(g: CanvasRenderingContext2D, vp: Viewport, size: { w: number; h: number }, pal: Palette, lanterns?: readonly Lantern[], dpr = 1) {
  const { step, fade, alpha } = gridSpacing(vp.zoom);
  // Each dot sits on the corner of whole screen pixels, so every dot is the same round dot wherever the board has been moved to.
  const at = (v: number) => Math.round(v * dpr) / dpr;
  if (alpha <= 0) return;
  const px = step * vp.zoom, cols = Math.floor(size.w / px) + 1, rows = Math.floor(size.h / px) + 1;
  const minors = fade > 0.02 && cols * rows <= GRID_MAX_DOTS;
  if (!minors && (cols * rows) / 4 > GRID_MAX_DOTS) return;
  // Without the theme's hair colour the muted ink stands in, faded to about the same weight.
  const weight = pal.hair ? 1 : 0.35;
  const colour = pal.hair ?? pal.muted;
  // Fast browser path: 1 repeating CanvasPattern fillRect instead of up to 12,000 arc() calls per frame.
  if (typeof g.createPattern === "function") {
    const cached = getGridTile(px, fade, alpha * weight, colour, minors, dpr);
    if (cached) {
      const pat = g.createPattern(cached.tile, "repeat");
      if (pat) {
        const period = step * 2;
        const ox = at((Math.floor(vp.x / period) * period - vp.x) * vp.zoom);
        const oy = at((Math.floor(vp.y / period) * period - vp.y) * vp.zoom);
        const sx = (px * 2) / cached.tile.width;
        const sy = (px * 2) / cached.tile.height;
        g.save();
        g.translate(ox, oy);
        g.scale(sx, sy);
        g.fillStyle = pat;
        g.fillRect(-ox / sx, -oy / sy, size.w / sx + cached.tile.width, size.h / sy + cached.tile.height);
        g.restore();
        if (lanterns?.length) lightGrid(g, vp, size, step, fade, alpha, lanterns);
        return;
      }
    }
  }
  const i0 = Math.ceil(vp.x / step), j0 = Math.ceil(vp.y / step);
  const major = new DotBatch(), minor = new DotBatch();
  for (let j = j0; j < j0 + rows; j++) {
    const y = (j * step - vp.y) * vp.zoom;
    if (y >= size.h) break;
    const oddRow = j % 2 !== 0;
    for (let i = i0; i < i0 + cols; i++) {
      const x = (i * step - vp.x) * vp.zoom;
      if (x >= size.w) break;
      if (!oddRow && i % 2 === 0) major.dot(at(x), at(y));
      else if (minors) minor.dot(at(x), at(y));
    }
  }
  g.save();
  g.fillStyle = colour;
  g.globalAlpha = alpha * weight;
  major.fill(g);
  if (minors) { g.globalAlpha = alpha * weight * fade; minor.fill(g); }
  g.restore();
  if (lanterns?.length) lightGrid(g, vp, size, step, fade, alpha, lanterns);
}

/** How many shades a light is drawn in: each shade one fill, so a light costs a few fills, not one per dot. */
const LIT_SHADES = 4;
/** A lit dot at the centre of a light is this much wider than a plain one. */
export const LIT_GROW = 1.25;

/**
 * The lit grid: around each light, the grid's dots drawn again in the light's colour, brighter and a little larger the
 * nearer they are to its centre. The finer in-between dots wake under a light too, a little quieter, so a light shows
 * where a shape would snap even when the board is zoomed out to its wider grid. Fades with the grid itself.
 */
function lightGrid(g: CanvasRenderingContext2D, vp: Viewport, size: { w: number; h: number }, step: number, fade: number, alpha: number, lanterns: readonly Lantern[]) {
  const z = vp.zoom, fine = 0.35 + 0.65 * fade;
  g.save();
  for (const l of lanterns) {
    if (!(l.strength > 0) || !(l.r > 0) || l.x + l.r < 0 || l.y + l.r < 0 || l.x - l.r > size.w || l.y - l.r > size.h) continue;
    const i0 = Math.ceil((vp.x + (l.x - l.r) / z) / step), i1 = Math.floor((vp.x + (l.x + l.r) / z) / step);
    const j0 = Math.ceil((vp.y + (l.y - l.r) / z) / step), j1 = Math.floor((vp.y + (l.y + l.r) / z) / step);
    const shades: number[][] = Array.from({ length: LIT_SHADES }, () => []);
    for (let j = j0; j <= j1; j++) {
      const y = (j * step - vp.y) * z;
      for (let i = i0; i <= i1; i++) {
        const x = (i * step - vp.x) * z, k = glow(Math.hypot(x - l.x, y - l.y), l.r) * (i % 2 === 0 && j % 2 === 0 ? 1 : fine);
        if (k <= 0.02) continue;
        shades[Math.min(LIT_SHADES - 1, Math.floor(k * LIT_SHADES))]?.push(x, y);
      }
    }
    g.fillStyle = l.colour;
    for (let n = 0; n < LIT_SHADES; n++) {
      const pts = shades[n];
      if (!pts?.length) continue;
      const k = (n + 1) / LIT_SHADES, r = 1 + LIT_GROW * k;
      g.globalAlpha = Math.min(1, alpha * l.strength * (0.25 + 0.65 * k));
      g.beginPath();
      for (let q = 0; q + 1 < pts.length; q += 2) {
        const x = pts[q] ?? 0, y = pts[q + 1] ?? 0;
        g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2);
      }
      g.fill();
    }
  }
  g.restore();
}

/** Dots gathered as points and filled as one path: one fill a layer, however many dots. */
class DotBatch {
  private readonly pts: number[] = [];
  dot(x: number, y: number) { this.pts.push(x, y); }
  fill(g: CanvasRenderingContext2D) {
    if (!this.pts.length) return;
    const r = 1;
    g.beginPath();
    for (let k = 0; k < this.pts.length; k += 2) {
      const x = this.pts[k], y = this.pts[k + 1];
      if (x === undefined || y === undefined) break;
      g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2);
    }
    g.fill();
  }
}

/** `m`, then made `k` times as large about the point `cx`, `cy` of the shape's own box. */
/** The points `gap` apart along a line, starting `offset` in from its start (or its end, `reverse`). */
export function dotsAlong(points: readonly Pt[], gap: number, offset: number, reverse: boolean): Pt[] {
  const pts = reverse ? [...points].reverse() : points, out: Pt[] = [];
  if (!(gap > 0) || pts.length < 2) return out;
  let next = ((offset % gap) + gap) % gap, run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    while (next <= run + len && len > 0) {
      const k = (next - run) / len;
      out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
      next += gap;
      if (out.length > 2000) return out;
    }
    run += len;
  }
  return out;
}

/** How visible step `step` of the flow is while it ripples out to `reach` steps: 0 before it, 1 once it is there. */
export const flowShown = (step: number, reach: number): number => Math.min(1, Math.max(0, reach - (step - 1)));

/**
 * Follow the flow (Labs): dots travel along each connector downstream of the selection in the accent colour, and along
 * each one that leads in, quieter, in the muted ink; each shape downstream wears its step number on its top-right corner.
 */
function drawFlow(g: CanvasRenderingContext2D, f: FlowLook, lineOf: (id: ShapeId) => ConnectorPath | null | undefined, boundsOf: (id: ShapeId) => Rect | undefined, pal: Palette, zoom: number) {
  const gap = FLOW_GAP / zoom, r = FLOW_DOT / zoom, offset = f.phase * gap;
  g.save();
  const dots = (id: ShapeId, reverse: boolean, colour: string, alpha: number) => {
    const line = lineOf(id);
    if (!line || alpha <= 0) return;
    g.globalAlpha = alpha; g.fillStyle = colour;
    g.beginPath();
    for (const p of dotsAlong(line.points, gap, offset, reverse)) { g.moveTo(p.x + r, p.y); g.arc(p.x, p.y, r, 0, Math.PI * 2); }
    g.fill();
  };
  for (const [id, d] of f.in) dots(id, d.reverse, pal.muted, 0.7 * flowShown(1, f.reach));
  for (const [id, d] of f.out) dots(id, d.reverse, pal.accent, flowShown(d.step, f.reach));
  if (zoom >= 0.25) {
    // A small round badge with the step number, on the shape's top-right corner, the same size at every zoom.
    const size = 16 / zoom;
    g.font = `600 ${10 / zoom}px ${pal.font}`; g.textAlign = "center"; g.textBaseline = "middle";
    for (const [id, step] of f.steps) {
      const b = boundsOf(id), alpha = flowShown(step, f.reach);
      if (!b || alpha <= 0) continue;
      const x = b.x + b.w, y = b.y;
      g.globalAlpha = alpha;
      g.fillStyle = pal.accent; g.beginPath(); g.arc(x, y, size / 2, 0, Math.PI * 2); g.fill();
      g.fillStyle = pal.ground; g.fillText(String(step), x, y + 0.5 / zoom);
    }
  }
  g.restore();
}

/** `m`, then turned by `a` radians about the point `cx`, `cy` of the shape's own box. */
function turnedAbout(m: Mat, cx: number, cy: number, a: number): Mat {
  const c = Math.cos(a), s = Math.sin(a);
  return multiply(m, [c, s, -s, c, cx - (c * cx - s * cy), cy - (s * cx + c * cy)]);
}

/** Where a shape is drawn: a sticky in hand (`held`, 0..1) leans by `sway` as far as it is lifted; anything else as placed. */
function leaning(m: Mat, s: BoxShape, held: number | undefined, sway: number | undefined): Mat {
  if (held === undefined || !sway || s.kind !== "sticky") return m;
  return turnedAbout(m, s.w / 2, s.h / 2, sway * held);
}

/**
 * The soft shadow under the next fill: a short, close one for a sticky at rest (`up` 0), growing longer and further
 * below as it is lifted (`up` 1). Shadows are drawn in device pixels whatever the zoom, so they are sized for the screen,
 * a little smaller when zoomed out, where shapes are small too.
 */
function castShadow(g: CanvasRenderingContext2D, colour: string, up: number, zoom: number, dpr: number) {
  const k = Math.min(1.25, Math.max(0.5, zoom)) * dpr;
  g.shadowColor = colour;
  g.shadowBlur = (2 + 16 * up) * k;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = (1 + 7 * up) * k;
}

function scaledAbout(m: Mat, cx: number, cy: number, k: number): Mat {
  const c = { x: m[0] * cx + m[2] * cy + m[4], y: m[1] * cx + m[3] * cy + m[5] };
  return [m[0] * k, m[1] * k, m[2] * k, m[3] * k, c.x + (m[4] - c.x) * k, c.y + (m[5] - c.y) * k];
}

/** Optional controls used by ViewportCache to render static strips and dynamic overlays independently. */
export interface DrawOptions {
  /** Render only background, grid, and static shapes (omit selection, handles, guides, marquee, hover, peers, etc.). */
  onlyStatic?: boolean;
  /** Render only dynamic overlays (moved shapes, selection, handles, guides, marquee, hover, peers, etc.) on top of a blitted static layer. */
  onlyOverlays?: boolean;
  /** World-space dirty sub-rect to restrict spatial queries when painting an exposed pan edge strip. */
  queryRect?: Rect;
  /** Skip clearing and painting the background/grid (used when overpainting a strip or overlay). */
  skipClear?: boolean;
  /** Shape ids to exclude during a static-layer pass (e.g. shapes currently being dragged or edited). */
  skipIds?: ReadonlySet<ShapeId>;
}

/** Thresholds for engaging the hierarchical SpatialPyramid LOD fast path on massive zoomed-out boards. */
const PYRAMID_MIN_BOARD = 8_000;
const PYRAMID_MIN_VISIBLE = 12_000;
const PYRAMID_MAX_CELLS = 14_000;

/** Reusable scratch arrays for zero-GC slot filtering and pyramid color bucketing. */
let renderSlotBuf = new Int32Array(2048);
const pyramidBuckets: Int32Array[] = Array.from({ length: FILLS.length }, () => new Int32Array(512));
const pyramidBucketLens = new Int32Array(FILLS.length);
const sortStack = new Int32Array(128);

/** Iterative in-place quicksort + insertion sort of dense slot indices ordered by `rankArr[slot]`. Zero allocations. */
function sortSlotsByRank(arr: Int32Array, len: number, rankArr: Int32Array): void {
  if (len <= 1) return;
  let sp = 0;
  sortStack[sp++] = 0;
  sortStack[sp++] = len - 1;
  while (sp > 0) {
    const hi = sortStack[--sp];
    const lo = sortStack[--sp];
    if (hi - lo <= 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const v = arr[i], rv = rankArr[v];
        let j = i - 1;
        while (j >= lo && rankArr[arr[j]] > rv) { arr[j + 1] = arr[j]; j--; }
        arr[j + 1] = v;
      }
      continue;
    }
    const mid = (lo + hi) >> 1;
    // Median-of-3 pivot selection to guarantee O(N log N) even on sorted/reverse-sorted slices.
    if (rankArr[arr[mid]] < rankArr[arr[lo]]) { const t = arr[lo]; arr[lo] = arr[mid]; arr[mid] = t; }
    if (rankArr[arr[hi]] < rankArr[arr[lo]]) { const t = arr[lo]; arr[lo] = arr[hi]; arr[hi] = t; }
    if (rankArr[arr[mid]] < rankArr[arr[hi]]) { const t = arr[mid]; arr[mid] = arr[hi]; arr[hi] = t; }
    const pivotRank = rankArr[arr[hi]];
    let i = lo - 1;
    for (let j = lo; j < hi; j++) {
      if (rankArr[arr[j]] <= pivotRank) {
        i++;
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
    }
    const p = i + 1;
    const t = arr[p]; arr[p] = arr[hi]; arr[hi] = t;
    if (p - 1 - lo > hi - (p + 1)) {
      if (lo < p - 1) { sortStack[sp++] = lo; sortStack[sp++] = p - 1; }
      if (p + 1 < hi) { sortStack[sp++] = p + 1; sortStack[sp++] = hi; }
    } else {
      if (p + 1 < hi) { sortStack[sp++] = p + 1; sortStack[sp++] = hi; }
      if (lo < p - 1) { sortStack[sp++] = lo; sortStack[sp++] = p - 1; }
    }
  }
}

/** Paint zoomed-out massive scenes (12K–1M+ visible shapes) via color-batched SpatialPyramid cells in ~1–3 ms. */
function drawPyramidCells(
  g: CanvasRenderingContext2D,
  layout: Layout,
  queryView: Rect,
  zoom: number,
  dpr: number,
  fillStyles: readonly string[],
  strokeStyles: readonly string[],
  dimAlpha: number,
): number {
  const pyramid = layout.getPyramid();
  const minCellWorld = Math.max(4 / zoom, Math.sqrt((queryView.w * queryView.h) / PYRAMID_MAX_CELLS));
  const res = pyramid.query(queryView, minCellWorld, PYRAMID_MAX_CELLS);
  const { level, indices, length, totalShapes } = res;
  if (length === 0) return 0;

  const minX = level.minX, minY = level.minY, maxX = level.maxX, maxY = level.maxY;
  const domFill = level.domFill, frameCount = level.frameCount;
  const minDim = 1 / zoom;

  pyramidBucketLens.fill(0);
  for (let i = 0; i < length; i++) {
    const idx = indices[i];
    const f = domFill[idx];
    if (f >= FILLS.length - 1) continue; // "none" fill
    let bucket = pyramidBuckets[f];
    const bl = pyramidBucketLens[f];
    if (bl >= bucket.length) {
      const next = new Int32Array(bucket.length * 2);
      next.set(bucket);
      bucket = pyramidBuckets[f] = next;
    }
    bucket[bl] = idx;
    pyramidBucketLens[f] = bl + 1;
  }

  const prevAlpha = dimAlpha < 1 ? g.globalAlpha : 1;
  if (dimAlpha < 1) g.globalAlpha = prevAlpha * dimAlpha;

  // At most 6 fillStyle switches total for up to 1,000,000+ shapes.
  for (let f = 0; f < FILLS.length - 1; f++) {
    const bl = pyramidBucketLens[f];
    if (bl === 0) continue;
    g.fillStyle = fillStyles[f];
    const bucket = pyramidBuckets[f];
    for (let i = 0; i < bl; i++) {
      const idx = bucket[i];
      const x = minX[idx], y = minY[idx];
      const w = maxX[idx] - x, h = maxY[idx] - y;
      g.fillRect(x, y, Math.max(w, minDim), Math.max(h, minDim));
    }
  }

  // Subtle frame outlines when a cluster represents frame boundaries large enough to read.
  const strokeMin = 8 / zoom;
  let stroked = false;
  for (let i = 0; i < length; i++) {
    const idx = indices[i];
    if (frameCount[idx] === 0) continue;
    const x = minX[idx], y = minY[idx], w = maxX[idx] - x, h = maxY[idx] - y;
    if (w < strokeMin && h < strokeMin) continue;
    if (!stroked) {
      g.lineWidth = hairline(1, zoom, dpr);
      g.strokeStyle = strokeStyles[0];
      stroked = true;
    }
    g.strokeRect(x, y, w, h);
  }

  if (dimAlpha < 1) g.globalAlpha = prevAlpha;
  return totalShapes;
}

/** Draw a frame. Returns how many shapes were drawn (what culling let through). */
export function draw(
  g: CanvasRenderingContext2D,
  scene: Scene,
  vp: Viewport,
  size: { w: number; h: number; dpr: number },
  pal: Palette,
  opts?: DrawOptions,
): number {
  const { layout, moved } = scene, { doc, tree } = layout, zoom = vp.zoom, dpr = size.dpr;
  const onlyStatic = !!opts?.onlyStatic;
  const onlyOverlays = !!opts?.onlyOverlays;
  const skipIds = opts?.skipIds;

  if (!onlyOverlays && !opts?.skipClear) {
    // Liquid Glass uses a transparent ground, so filling alone leaves the previous frame visible.
    g.resetTransform();
    g.clearRect(0, 0, g.canvas.width, g.canvas.height);
    g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    g.fillStyle = pal.stage ?? pal.ground;
    g.fillRect(0, 0, size.w, size.h);
    if (scene.grid) drawGrid(g, vp, size, pal, scene.lanterns, scene.crisp ? dpr : 1);
  } else if (onlyStatic && opts?.skipClear) {
    g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    g.fillStyle = pal.stage ?? pal.ground;
    g.fillRect(0, 0, size.w, size.h);
    if (scene.grid) drawGrid(g, vp, size, pal, scene.lanterns, scene.crisp ? dpr : 1);
  }

  const view: Rect = opts?.queryRect ?? { x: vp.x, y: vp.y, w: size.w / zoom, h: size.h / zoom };
  const hasMoved = moved.size > 0;
  const hidden = layout.hidden;
  const hasHidden = hidden.size > 0;
  const boundsOf = (id: ShapeId): Rect | undefined => { const p = hasMoved ? moved.get(id) : undefined; return p ? placedBounds(p) : layout.bounds(id); };
  const growing = scene.growing;
  const lineOf = (id: ShapeId): ConnectorPath | null | undefined => {
    const p = hasMoved ? moved.get(id) : undefined, line = p ? ("path" in p ? layout.besides(id, p.path) : null) : layout.path(id), part = growing?.get(id);
    if (!line || part === undefined) return line;
    const { curve: _whole, ...rest } = line;
    return { ...rest, points: partLine(line.points, part) };
  };

  // A crisp frame starts on a whole pixel too, so moving the board never changes how a shape's edges fall.
  const scale = dpr * zoom, ox = -vp.x * scale, oy = -vp.y * scale;
  thingsNow = scene.things ?? null;
  pagesNow = scene.pages ?? null;
  if (scene.crisp && !onlyOverlays) stampFrame(size.w * size.h * dpr * dpr);
  px = scene.crisp ? { s: scale, x: Math.round(ox), y: Math.round(oy) } : null;
  g.setTransform(scale, 0, 0, scale, px?.x ?? ox, px?.y ?? oy);

  // Shapes under the same clipping frames follow one another in paint order, so the canvas is cut once for each run
  // of them and not once a shape. A shape drawn away from the doc brings its own list: none while it is in a hand.
  let under: readonly Clip[] = NO_CLIP;
  const cutTo = (want: readonly Clip[]) => {
    if (sameClips(under, want)) return;
    if (under.length) g.restore();
    if (want.length) {
      g.save();
      for (const c of want) {
        g.beginPath();
        trace(g, cornersOf(c.m, c.w, c.h));
        g.closePath();
        g.clip();
      }
    }
    under = want;
  };

  const editing = scene.editing, arriving = scene.arriving, lifted = scene.lift;
  // Follow the flow: while its dots run, the shapes off the path step back so the path reads first.
  const hushed = scene.flow?.hush ? hushOf(scene.flow, scene.selection) : null;
  const hushAlpha = 1 - (1 - FLOW_HUSH) * (scene.flow?.hush ?? 0);
  // Focus a frame (Labs): what is outside the focused frame steps back.
  const focused = scene.focus ?? null;
  const patchOf = (c: BoxShape | Connector): string => {
    const f = c.parent.id !== "root" ? doc.get(c.parent.id) : undefined;
    return f?.kind === "frame" && isBox(f) && f.fill === "neutral" ? pal.fills.neutral.fill : pal.stage ?? pal.ground;
  };
  let resting = false;

  const paintOne = (id: ShapeId, p: Placed | undefined, s: Shape, dim: number): void => {
    if (isConnector(s)) {
      const line = lineOf(id), kind = line?.d === undefined ? undefined : cableOf(s);
      if (line && kind && drawCable(g, line, kind, pal, zoom, id === editing)) return;
      if (line) drawConnector(g, s, line, pal, zoom, id === editing, !!scene.loops?.has(id), patchOf(s));
      return;
    }
    const at = p ? p.m : layout.transform(id)!;
    const left = scene.rubbed?.left.get(id);
    if (left && isBox(s)) { g.save(); g.transform(at[0], at[1], at[2], at[3], at[4], at[5]); drawParts(g, s, left, pal, zoom); g.restore(); return; }
    if (scene.rubbed?.gone.has(id) && isBox(s)) { g.save(); g.globalAlpha = dim * GOING_ALPHA; drawShape(g, s, at, pal, zoom, false, dpr); g.restore(); return; }
    if (isOpaque(s)) { const b = boxed(s); if (b) drawPlaceholder(g, s.kind, b.w, b.h, at, pal, zoom, dpr); return; }
    const held = lifted?.get(id), up = held ?? (resting && (s.kind === "sticky" || s.kind === "sticker" || s.kind === "table" || s.card || s.thing) ? 0 : -1), m = leaning(at, s, held, scene.sway);
    const a = arriving?.get(id);
    if (a) {
      g.save();
      g.globalAlpha = a.alpha * dim;
      drawShape(g, s, scaledAbout(m, s.w / 2, s.h / 2, a.scale), pal, zoom, id === editing, dpr, up, scene.tallies?.get(id), patchOf(s), scene.marked?.has(id), scene.checked?.get(id));
      g.restore();
      return;
    }
    drawShape(g, s, m, pal, zoom, id === editing, dpr, up, scene.tallies?.get(id), patchOf(s), scene.marked?.has(id), scene.checked?.get(id));
    if (scene.crisp && zoom >= 0.22 && s.mind?.folded === true) drawFolded(g, layout, id, s, m, pal, patchOf(s), zoom, dpr);
  };

  /** On a stack, under its items: the places that wait for what is in hand, and in an empty one on the live board, what it is for. */
  const drawStackMarks = (id: ShapeId, s: BoxShape, m: Mat | undefined): void => {
    const slots = scene.slots?.filter((x) => x.into === id) ?? [], empty = !slots.length && !!scene.crisp && isStack(s) && !(tree.children.get(id)?.length);
    if (!m || !(slots.length || empty)) return;
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    const round = (r: Rect, by: number) => { g.beginPath(); if (typeof g.roundRect === "function") g.roundRect(r.x, r.y, r.w, r.h, Math.min(by, r.w / 2, r.h / 2)); else g.rect(r.x, r.y, r.w, r.h); };
    if (slots.length) {
      g.strokeStyle = pal.accent; g.fillStyle = pal.accent; g.lineWidth = 2 / zoom;
      round({ x: 0, y: 0, w: s.w, h: s.h }, 0); g.stroke();
      for (const { box } of slots) {
        round(box, 6);
        g.save(); g.globalAlpha *= 0.14; g.fill(); g.restore();
        g.setLineDash([5 / zoom, 4 / zoom]); g.lineWidth = 1.5 / zoom; g.stroke(); g.setLineDash([]);
      }
    } else if (s.w * zoom >= 80 && s.h * zoom >= 40) {
      const pad = Math.min(stackOf(s)?.pad ?? 0, s.w / 4, s.h / 4), size = 12 / zoom;
      g.strokeStyle = pal.muted; g.fillStyle = pal.muted; g.lineWidth = 1 / zoom;
      g.save(); g.globalAlpha *= 0.6; round({ x: pad, y: pad, w: s.w - pad * 2, h: s.h - pad * 2 }, 6); g.setLineDash([4 / zoom, 4 / zoom]); g.stroke(); g.setLineDash([]); g.restore();
      g.font = `${size}px ${pal.font}`;
      if (g.measureText(EMPTY_STACK).width <= s.w - pad * 2 - size) { g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(EMPTY_STACK, s.w / 2, s.h / 2); }
    }
    g.restore();
  };

  const paintEntry = (id: ShapeId, p: Placed | undefined, s: Shape) => {
    cutTo(p ? p.clips : layout.clipOf(id));
    const quiet = hushed !== null && !hushed.has(id), faded = focused !== null && !focused.keep.has(id);
    const alpha = (quiet ? hushAlpha : 1) * (faded ? focused.alpha : 1);
    if (alpha < 1) { g.save(); g.globalAlpha = alpha; }
    paintOne(id, p, s, alpha);
    if (scene.aim?.frame === id && isBox(s)) {
      const m = p ? p.m : layout.transform(id);
      if (m) { g.save(); g.transform(m[0], m[1], m[2], m[3], m[4], m[5]); drawAim(g, s, { x: 0, y: 0, w: s.w, h: s.h }, scene.aim, pal); g.restore(); }
    }
    if (s.kind === "frame" && isBox(s)) drawStackMarks(id, s, p ? p.m : layout.transform(id));
    // The lines round named groups lie on the frame, under its cards. While something in it is in hand they follow the cards.
    if (s.kind === "frame") { const kids = tree.children.get(id) ?? []; for (const r of hasMoved && kids.some((k) => moved.has(k)) ? ringsOf(doc, kids, boundsOf, lineOf) : layout.rings(id)) drawRing(g, r, pal); }
    if (alpha < 1) g.restore();
  };

  let drawnCount = 0;
  let visibleList: ShapeId[] | null = null;

  if (!onlyOverlays) {
    // Pre-resolve fill/stroke palette strings once per frame for zero-lookup SoA/pyramid loops.
    const fillStyles = FILLS.map((f) => pal.fills[f].fill);
    const strokeStyles = FILLS.map((f) => pal.fills[f].stroke);

    // Check if the hierarchical SpatialPyramid LOD fast path should engage (massive zoomed-out boards: 12K–1M+ shapes in view).
    let usedPyramid = false;
    if (layout.placedCount >= PYRAMID_MIN_BOARD && !scene.over?.size && !skipIds?.size) {
      const cellSpanX = Math.ceil(view.w / layout.index.cell) + 1;
      const cellSpanY = Math.ceil(view.h / layout.index.cell) + 1;
      if (layout.index.isFullView(view) || cellSpanX * cellSpanY > 196) {
        const est = layout.getPyramid().estimateCount(view);
        if (est >= PYRAMID_MIN_VISIBLE) {
          usedPyramid = true;
          const dimAlpha = (hushed ? hushAlpha : 1) * (focused ? focused.alpha : 1);
          drawnCount = drawPyramidCells(g, layout, view, zoom, dpr, fillStyles, strokeStyles, dimAlpha);
          // Re-paint focused/kept or moved shapes crisply on top of the pyramid overview.
          if (focused) {
            for (const id of focused.keep) {
              if (!doc.has(id) || (hasHidden && hidden.has(id))) continue;
              const b = boundsOf(id);
              if (b && intersects(b, view)) {
                const p = hasMoved ? moved.get(id) : undefined, s = p ? p.shape : doc.get(id)!;
                paintEntry(id, p, s);
              }
            }
          }
          if (hasMoved && !onlyStatic) {
            for (const [id, p] of moved) {
              if (!doc.has(id) || (hasHidden && hidden.has(id))) continue;
              const b = placedBounds(p);
              if (b && intersects(b, view)) paintEntry(id, p, p.shape);
            }
          }
        }
      }
    }

    if (!usedPyramid) {
      const vx0 = view.x, vy0 = view.y, vx1 = view.x + view.w, vy1 = view.y + view.h;
      const bx = layout.bx, by = layout.by, bw = layout.bw, bh = layout.bh;
      const flags = layout.flags, fillStroke = layout.fillStroke, rankArr = layout.rankArr;
      const hasSkip = !!skipIds && skipIds.size > 0;
      const hasOver = !!scene.over?.size;
      const hasExtraEffects = hushed !== null || focused !== null || !!arriving?.size || !!scene.rubbed || !!lifted?.size || !!scene.aim;

      // Fast zero-allocation SoA slot collection + integer rank sort (no per-shape Rect/string allocations).
      let visCount = 0;
      const pushSlot = (slot: number) => {
        if (visCount >= renderSlotBuf.length) {
          const next = new Int32Array(renderSlotBuf.length * 2);
          next.set(renderSlotBuf);
          renderSlotBuf = next;
        }
        renderSlotBuf[visCount++] = slot;
      };

      if (layout.index.isFullView(view) && !hasMoved && !hasSkip && !hasOver) {
        // Walk tree.order in exact paint order without sorting, reading bounds directly from TypedArrays.
        const order = tree.order;
        for (let i = 0; i < order.length; i++) {
          const id = order[i];
          if (hasHidden && hidden.has(id)) continue;
          const slot = layout.index.slotOf(id);
          if (slot === undefined || (flags[slot] & FLAG_PLACED) === 0) continue;
          if ((flags[slot] & FLAG_CLIPPED) !== 0) {
            const b = layout.visible(id);
            if (!b || b.x > vx1 || b.x + b.w < vx0 || b.y > vy1 || b.y + b.h < vy0) continue;
          } else {
            const x = bx[slot], y = by[slot];
            if (x > vx1 || x + bw[slot] < vx0 || y > vy1 || y + bh[slot] < vy0) continue;
          }
          pushSlot(slot);
        }
      } else {
        const { buf, count } = layout.seenSlots(view);
        for (let i = 0; i < count; i++) {
          const slot = buf[i];
          const fl = flags[slot];
          if ((fl & FLAG_PLACED) === 0) continue;
          if ((fl & FLAG_CLIPPED) !== 0) {
            const id = layout.index.idOf(slot);
            if (!id || (hasMoved && moved.has(id)) || (hasSkip && skipIds!.has(id))) continue;
            const b = layout.visible(id);
            if (!b || b.x > vx1 || b.x + b.w < vx0 || b.y > vy1 || b.y + b.h < vy0) continue;
          } else {
            const x = bx[slot], y = by[slot];
            if (x > vx1 || x + bw[slot] < vx0 || y > vy1 || y + bh[slot] < vy0) continue;
            if (hasMoved || hasSkip) {
              const id = layout.index.idOf(slot);
              if (!id || (hasMoved && moved.has(id)) || (hasSkip && skipIds!.has(id))) continue;
            }
          }
          pushSlot(slot);
        }
        if (visCount > 1) sortSlotsByRank(renderSlotBuf, visCount, rankArr);
      }

      // Merge any `moved` shapes (or `scene.over` shapes) only when present (rare during idle pan/zoom).
      if ((hasMoved && !onlyStatic) || hasOver) {
        const list: ShapeId[] = new Array(visCount);
        for (let i = 0; i < visCount; i++) list[i] = layout.index.idOf(renderSlotBuf[i])!;
        if (hasMoved && !onlyStatic) {
          for (const id of moved.keys()) {
            if (!doc.has(id) || (hasHidden && hidden.has(id)) || (hasSkip && skipIds!.has(id))) continue;
            const b = boundsOf(id);
            if (b && intersects(b, view)) list.push(id);
          }
          if (list.length > 1) list.sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
        }
        if (hasOver) {
          const top = list.filter((id) => scene.over?.has(id));
          if (top.length) {
            const rest = list.filter((id) => !scene.over?.has(id));
            list.length = 0;
            list.push(...rest, ...top);
          }
        }
        drawnCount = list.length;
        visibleList = list;
        resting = !!scene.depth && !!pal.shadow && zoom >= DEPTH_MIN_ZOOM && drawnCount <= DEPTH_MAX_SHAPES;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          const p = hasMoved ? moved.get(id) : undefined, s = p ? p.shape : doc.get(id)!;
          paintEntry(id, p, s);
        }
      } else {
        drawnCount = visCount;
        resting = !!scene.depth && !!pal.shadow && zoom >= DEPTH_MIN_ZOOM && drawnCount <= DEPTH_MAX_SHAPES;
        const tinyLineW = hairline(1, zoom, dpr);
        let lastFill = "", lastStroke = "", lastLineW = -1;

        for (let i = 0; i < visCount; i++) {
          const slot = renderSlotBuf[i];
          const fl = flags[slot];
          // Ultra-fast SoA Tiny-LOD path: unrotated, unclipped simple box < 16px on screen (zero doc.get, zero allocations).
          if (!hasExtraEffects && (fl & (FLAG_SIMPLE_BOX | FLAG_FRAME)) === FLAG_SIMPLE_BOX) {
            const w = bw[slot], h = bh[slot];
            const maxPx = Math.max(w, h) * zoom;
            if (maxPx < 16) {
              if (editing === null || layout.index.idOf(slot) !== editing) {
                if (under.length) { cutTo(NO_CLIP); lastFill = ""; lastStroke = ""; lastLineW = -1; }
                if (maxPx >= 0.75) {
                  const fs = fillStroke[slot];
                  const fi = fs & 0x0f;
                  if (fi < FILLS.length - 1) {
                    const fStyle = fillStyles[fi];
                    if (lastFill !== fStyle) { g.fillStyle = fStyle; lastFill = fStyle; }
                    g.fillRect(bx[slot], by[slot], w, h);
                  }
                  if ((fl & FLAG_HAS_STROKE) !== 0 && maxPx >= 6) {
                    const sStyle = strokeStyles[fs >>> 4];
                    if (lastLineW !== tinyLineW) { g.lineWidth = tinyLineW; lastLineW = tinyLineW; }
                    if (lastStroke !== sStyle) { g.strokeStyle = sStyle; lastStroke = sStyle; }
                    g.strokeRect(bx[slot], by[slot], w, h);
                  }
                }
                continue;
              }
            }
          }
          const id = layout.index.idOf(slot)!;
          const s = doc.get(id);
          if (!s) continue;
          lastFill = ""; lastStroke = ""; lastLineW = -1;
          paintEntry(id, undefined, s);
        }
      }
    }
    cutTo(NO_CLIP);
    if (onlyStatic) {
      px = null;
      return drawnCount;
    }
  } else if (hasMoved) {
    // Overlay-only pass with active `moved` shapes: draw the moved shapes on top of the blitted static background.
    const movedList: ShapeId[] = [];
    for (const [id, p] of moved) {
      if (!doc.has(id) || (hasHidden && hidden.has(id))) continue;
      const b = placedBounds(p);
      if (b && intersects(b, view)) movedList.push(id);
    }
    if (movedList.length > 1) movedList.sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
    resting = !!scene.depth && !!pal.shadow && zoom >= DEPTH_MIN_ZOOM;
    for (const id of movedList) {
      const p = moved.get(id)!;
      paintEntry(id, p, p.shape);
    }
    cutTo(NO_CLIP);
  }

  for (const ghost of scene.leaving ?? []) {
    cutTo(ghost.clips);
    g.save();
    g.globalAlpha = ghost.alpha;
    if ("line" in ghost) drawConnector(g, ghost.shape, ghost.line, pal, zoom, false);
    else drawShape(g, ghost.shape, scaledAbout(ghost.m, ghost.shape.w / 2, ghost.shape.h / 2, ghost.scale), pal, zoom, false, dpr);
    g.restore();
  }
  cutTo(NO_CLIP);
  for (const st of scene.strokes ?? []) drawHeld(g, st, pal, zoom);
  for (const [id, alpha] of scene.lit ?? []) {
    const b = layout.hidden.has(id) ? undefined : boundsOf(id);
    if (!b || !(alpha > 0)) continue;
    g.save(); g.globalAlpha = Math.min(1, alpha); outline(g, { x: b.x - 3 / zoom, y: b.y - 3 / zoom, w: b.w + 6 / zoom, h: b.h + 6 / zoom }, pal.accent, zoom, false, dpr); g.restore();
  }
  if (scene.flow) drawFlow(g, scene.flow, lineOf, (id) => (layout.hidden.has(id) ? undefined : boundsOf(id)), pal, zoom);

  for (const p of scene.peers) {
    const color = pal.peers[p.hue % 8];
    let first = true;
    for (const id of p.selection) {
      // A teammate's stale selection must not outline the parts a frame hides from this view.
      const b = moved.has(id) ? boundsOf(id) : layout.visible(id);
      if (!b || layout.hidden.has(id)) continue;
      // In a table it is the cell that says where they are, not the whole of it.
      const cell = p.cell?.id === id && !moved.has(id) ? cellOf(layout, id, p.cell.cell) : null;
      if (cell) {
        g.save(); g.strokeStyle = color ?? pal.accent; g.lineWidth = 2 / zoom; g.lineJoin = "round";
        g.beginPath(); cell.forEach((q, i) => { if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); }); g.closePath(); g.stroke(); g.restore();
        if (first) { tag(g, cell[0].x - 1 / zoom, cell[0].y + 3 / zoom, p.name, color, pal, zoom); first = false; }
        continue;
      }
      const line = isConnector(doc.get(id)) ? lineOf(id) : null;
      if (line) traceMark(g, line, color, zoom); else outline(g, b, color, zoom, true, dpr);
      // Over a frame the tag stands above the frame's own name, not on it.
      const over = doc.get(id)?.kind === "frame" ? FRAME_LABEL.size + FRAME_LABEL.gap : 0;
      if (first) { tag(g, b.x - 4 / zoom, b.y - (4 + over) / zoom, p.name, color, pal, zoom); first = false; }
    }
  }
  // Several shapes selected: each keeps a thin line and the dashed box around them all leads, so a full board selected stays readable.
  const ringOf = scene.selection.length > 1 ? 1 : 2;
  /** Keep what is drawn next off a connector's label: a line through its words would strike them out. */
  const aroundLabel = (id: ShapeId, line: ConnectorPath) => {
    const c = doc.get(id);
    if (!c || !isConnector(c) || !c.text || id === editing || zoom < 0.2) return;
    g.font = `${textPx(c)}px ${pal.font}`;
    const b = labelBox(g, c.text, line.mid, textPx(c)), r = line.bounds, out = 8 / zoom + markSize(linePx(c));
    g.beginPath(); g.rect(r.x - out, r.y - out, r.w + out * 2, r.h + out * 2); g.rect(b.x, b.y, b.w, b.h); g.clip("evenodd");
    // The words' own box takes the mark too, as a long label can cover the whole of a short line.
    g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.stroke();
  };
  // The shape a press would select: its own outline, faint, so it is plain what the pointer is on.
  const pointed = scene.under && !scene.selection.includes(scene.under) && !layout.hidden.has(scene.under) ? scene.under : null;
  if (pointed) {
    const at = doc.get(pointed), line = at && isConnector(at) ? lineOf(pointed) : null, s = boxed(at), m = layout.transform(pointed);
    g.save();
    g.strokeStyle = pal.accent; g.globalAlpha = UNDER_ALPHA; g.lineWidth = (line ? 5 : 3) / zoom; g.lineJoin = "round";
    cutTo(layout.clipOf(pointed));
    if (line) { g.lineWidth = Math.max(5 / zoom, linePx(at as Connector) + 3 / zoom); aroundLabel(pointed, line); g.beginPath(); traceLine(g, line); g.stroke(); }
    else if (s && m) { g.transform(m[0], m[1], m[2], m[3], m[4], m[5]); path(g, at && !isConnector(at) && !isOpaque(at) ? at.kind : "rect", ownBox(s), isBox(at) ? radiusOf(at) : 0); g.stroke(); }
    g.restore();
    cutTo(NO_CLIP);
  }
  const drawSelected = (id: ShapeId, b: Rect, line: ConnectorPath | null | undefined, alpha: number) => {
    if (line) {
      // A selected connector: its line again in the selection colour, and a round grip on each end to drag it elsewhere.
      g.save(); g.strokeStyle = pal.accent; g.lineWidth = 3 / zoom; g.globalAlpha = 0.5 * alpha;
      aroundLabel(id, line);
      g.beginPath(); traceLine(g, line);
      g.stroke(); g.restore();
      if (scene.handles && scene.selection.length === 1) for (const p of [line.from.p, line.to.p]) grip(g, p, pal, zoom);
      return;
    }
    const p = moved.get(id), at = p ? p.shape : doc.get(id), s = boxed(at), placedAt = p ? p.m : layout.transform(id);
    // A sticky leaning in hand: its outline leans with it.
    const m = placedAt && s && at && !isConnector(at) && !isOpaque(at) ? leaning(placedAt, at, scene.lift?.get(id), scene.sway) : placedAt;
    // A placeholder is selected, moved and deleted, never resized: its size is its own build's to set.
    const resizable = scene.handles && scene.selection.length === 1 && !isOpaque(at) && id !== editing;
    if (s && m && !isTranslation(m)) {
      // A turned shape (or one in a turned frame): its own outline and handles, turned with it, so each handle is on the side or corner it resizes.
      g.save();
      g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      outline(g, ownBox(s), pal.accent, zoom, false, dpr, true, ringOf);
      if (resizable) handles(g, ownBox(s), pal, zoom, scene.handleLook, dpr, true);
      g.restore();
      return;
    }
    outline(g, b, pal.accent, zoom, false, dpr, false, ringOf);
    if (resizable) handles(g, b, pal, zoom, scene.handleLook, dpr);
  };
  const fading = scene.selectionAlpha;
  for (const id of scene.selection) {
    const b = boundsOf(id), line = lineOf(id);
    // A shape being typed into has the text field's own ring; a second outline and handles behind it would only crowd the words.
    // A frame's name is typed above it, so the frame keeps its outline, which says whose name it is.
    if (!b || layout.hidden.has(id) || (id === editing && !line && doc.get(id)?.kind !== "frame")) continue;
    const alpha = fading?.get(id);
    if (alpha !== undefined) { g.save(); g.globalAlpha = alpha; }
    drawSelected(id, b, line, alpha ?? 1);
    const own = moved.get(id)?.shape ?? doc.get(id), at = moved.get(id)?.m ?? layout.transform(id), sized = boxed(own);
    // Not on a shape so small on the screen that the lock would hide it.
    if (isLocked(own) && Math.max(b.w, b.h) * zoom >= 24) lockMark(g, line ? line.from.p : sized && at ? apply(at, { x: sized.w, y: 0 }) : { x: b.x + b.w, y: b.y }, pal, zoom);
    if (alpha !== undefined) g.restore();
  }
  // Several shapes selected: one dashed box around them all, so they read as one selection.
  const group = scene.selection.length > 1 ? scene.groupBox ?? selectionBounds(layout, moved, scene.selection) : null;
  if (group) outline(g, group, pal.accent, zoom, true, dpr);
  if (group && scene.handles && scene.groupHandles) handles(g, groupOutline(group, zoom), pal, zoom, scene.handleLook, dpr);
  if (scene.guides?.length) {
    g.save();
    if (scene.guideAlpha !== undefined) g.globalAlpha = scene.guideAlpha;
    const width = crispWidth(hairline(1, zoom, dpr)), gx = (v: number) => crispAt(v, "x", width), gy = (v: number) => crispAt(v, "y", width);
    g.lineWidth = width; g.strokeStyle = pal.accent;
    g.beginPath();
    const guideSource = visibleList ?? (layout.placedCount <= 4000 ? layout.seen(view) : layout.seen(view).slice(0, 500));
    const words = guideSource.flatMap((id) => { const s = doc.get(id);
      if (s && isConnector(s) && s.text) { const line = lineOf(id); g.font = `${textPx(s)}px ${pal.font}`; return line ? [labelBox(g, s.text, line.mid, textPx(s))] : []; }
      const b = s && isBox(s) && s.kind !== "frame" && s.text ? boundsOf(id) : undefined;
      return b ? [b] : [];
    });
    for (const l of scene.guides) if (l.gap === undefined) for (const [x1, y1, x2, y2] of guideParts(l, words, 2 / zoom)) { g.moveTo(gx(x1), gy(y1)); g.lineTo(gx(x2), gy(y2)); }
    g.stroke();
    for (const l of scene.guides) if (l.gap !== undefined) drawGap(g, l, pal, zoom, dpr);
    g.restore();
  }
  if (scene.sprout) drawSprout(g, scene.sprout, pal, zoom, dpr);
  if (scene.turnHint) drawTurnHint(g, scene.turnHint, pal, zoom, dpr);
  if (scene.lender) drawLender(g, scene.lender, pal, zoom, dpr);
  if (scene.measure?.length) { g.save(); for (const l of scene.measure) drawGap(g, l, pal, zoom, dpr); g.restore(); }
  if (scene.votes?.length) drawVotes(g, scene.layout, scene.votes, pal, zoom, dpr);
  if (scene.draft) {
    g.save(); g.setLineDash([4 / zoom, 4 / zoom]);
    path(g, scene.draft.kind, scene.draft.rect);
    g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = pal.accent; g.stroke();
    g.restore();
  }
  if (scene.link) {
    const over = scene.link.over ? boundsOf(scene.link.over) : undefined, line = scene.link.path;
    // The shape this end joins when let go: a full line in its own outline, turned with it. The dashed box is a selection's.
    const joins = scene.link.over ? doc.get(scene.link.over) : undefined, own = boxed(joins), turned = scene.link.over ? layout.transform(scene.link.over) : undefined;
    if (over && own && turned) {
      g.save();
      g.strokeStyle = pal.accent; g.lineWidth = JOIN_LINE / zoom; g.lineJoin = "round";
      g.transform(turned[0], turned[1], turned[2], turned[3], turned[4], turned[5]);
      path(g, joins && !isConnector(joins) && !isOpaque(joins) ? joins.kind : "rect", ownBox(own), isBox(joins) ? radiusOf(joins) : 0);
      g.stroke();
      g.restore();
    } else if (over) outline(g, over, pal.accent, zoom, true, dpr);
    if (line) {
      g.save(); g.setLineDash([4 / zoom, 4 / zoom]);
      if (scene.link.alpha !== undefined) g.globalAlpha = Math.max(0, Math.min(1, scene.link.alpha));
      drawConnector(g, { stroke: "accent", fromHead: "none", toHead: "arrow", ...scene.link.look }, line, pal, zoom, false);
      g.restore();
    }
  }
  if (scene.ports) drawPorts(g, scene.ports, pal, zoom, dpr);
  if (scene.marquee) {
    const m = scene.marquee;
    g.fillStyle = pal.sel; g.fillRect(m.x, m.y, m.w, m.h);
    g.lineWidth = hairline(1, zoom, dpr); g.strokeStyle = pal.accent; g.strokeRect(m.x, m.y, m.w, m.h);
  }
  if (scene.aim) drawAimWords(g, scene.aim, vp, size, pal);
  if (scene.readout) drawReadout(g, scene.readout, vp, size, pal);
  px = null;
  return drawnCount;
}
