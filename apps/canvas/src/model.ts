// The canvas document: one room entry per shape (docs/design/collaboration-framework.md, "Data shapes"), and the pure
// rules for changing it. Creating and deleting are explicit ops: an update to an id that is not there does nothing, so
// a late edit can never bring back a shape someone deleted. Undo keeps a deleted shape's props, so only the person who
// deleted it can bring it back. A shape's x, y are relative to its parent frame, so moving a frame is one write.
import { inClips, type Clip } from "./clip";
import { between, validPos } from "./fractional";
import type { TextSize } from "./textLayout";
import { sizedTable } from "./table";
import { BOX_KINDS, isKnownKind, type BoxKind } from "./kinds";
import type { TextMarks } from "./wordStyle";
import { IDENTITY, apply, applyLinear, invert, localMatrix, multiply, placementOf, type Mat, type Pt } from "./transform";

/** Kinds that are a box: placed at x, y with a size and a turn. */
export type { BoxKind } from "./kinds";
export { BOX_KINDS, DEFAULT_FILL, KIND_NAME } from "./kinds";
export type ShapeKind = BoxKind | "connector";
export const SHAPE_KINDS: readonly ShapeKind[] = [...BOX_KINDS, "connector"];
/** Client id plus a counter: made offline, unique without asking the server. */
export type ShapeId = `${string}:${number}`;
export type ParentId = ShapeId | "root";
/** Fills are token names, drawn with the theme's colours, so a canvas reads in light and dark alike. */
export const FILLS = ["neutral", "accent", "ok", "progress", "danger", "private", "none"] as const;
export type Fill = (typeof FILLS)[number];

export interface BoxShape {
  kind: BoxKind;
  /** The parent and the position among its children are one property, so they always change together. */
  parent: { id: ParentId; pos: string };
  /** The top-left corner in the parent frame's space: relative to its origin (the canvas origin at the root). */
  x: number; y: number; w: number; h: number; rot: number;
  fill: Fill; stroke: Fill;
  text?: string;
  /**
   * How large the shape's words are drawn (textSize.ts). Absent: the usual size. Read leniently (`textPx`): a value this build
   * does not know is the usual size, and the shape stands. A build that does not know the field keeps it and draws the usual size.
   */
  textSize?: TextSize;
  /**
   * How the shape's words look beside their size (wordStyle.ts): bold, italic, underlined, struck through or coloured, on all of them or on
   * chosen ones; the side and the end of the shape they stand at; their face. Absent: the usual look. Each is read leniently, so a value
   * this build does not know is the usual look and the shape stands. A build that does not know the fields keeps them and draws plain words.
   */
  textMarks?: TextMarks;
  textAlign?: "left" | "center" | "right";
  textPlace?: "top" | "middle" | "bottom";
  textFont?: "serif" | "hand" | "mono";
  /**
   * Set on a node of a mind map (mindTree.ts), and only there. The tree itself is not stored: it is read from the
   * connectors between the marked shapes. `dir` is where the map grows and counts on its root only (none: both sides);
   * `folded` hides the branch under the node. A build that does not know the field keeps it and draws plain shapes.
   */
  mind?: MindMark;
  /**
   * Set on a top-level frame that is passed over when the board is presented (slides.ts); `false` and absent mean the
   * same. It is the board's, so everyone presents the same deck. A build that does not know the field keeps it (an
   * update merges into the stored shape) and presents every frame.
   */
  skip?: boolean;
  /**
   * Set on a frame that shows what it holds only inside its own box (clip.ts): the rest is not drawn, not hit and not
   * exported. `false` and absent mean the same, and it means nothing on any other kind. It is the board's, so everyone
   * sees the same picture. A build that does not know the field keeps it (an update merges into the stored shape) and
   * draws the frame's contents whole.
   */
  clip?: boolean;
  /**
   * Set on a sticky that a Builder app put on the board (Trail, Labs: "Keeping the board in step", boardInStep.ts) whose part
   * is no longer in the app: it is drawn dimmed with "Not in the app now", and never deleted. When and nothing else: no
   * person. Taken off (absent) when the part comes back. A build that does not know the field keeps it and draws it plainly.
   */
  notInApp?: NotInApp;
  /**
   * Set on a frame a Builder app was made from (Trail, Labs: "The sketch knows its app", madeIn.ts), and only on a frame: which
   * app it became, by the app's own name, and when. It is the board's, so everyone on it sees "Made in Builder · <app>"; no
   * project id, no person. A copy of the frame does not carry it. A build that does not know the field keeps it and draws nothing.
   */
  madeIn?: MadeIn;
  /**
   * Set beside `madeIn` when the frame is first marked as made (Trail, Labs: "The board remembers the sketch", sketchKept.ts): the
   * parts as the sketch had them then, by kind and words only, in page order, so the board still knows what was first drawn after
   * Update has brought the frame in step with the app. Never rewritten; a copy of the frame does not carry it. Read strictly
   * (`readSketched`): a malformed one is read as none and the rest of the frame stands. A build that does not know it keeps it.
   */
  sketched?: SketchedPart[];
  /**
   * Set on a made frame once it was talked over in Creative (Trail, Labs: "The talk travels with the board", talkAgain.ts): the talk's
   * opaque key alone (16 letters and digits), so every device on the board finds the same talk. No card words, no session, no
   * person, no time. A copy of the frame does not carry it. Read strictly (`frameTalkKey`): a malformed one is read as none and the
   * rest of the frame stands. A build that does not know it keeps it.
   */
  talk?: FrameTalk;
  /**
   * Set on a frame that is a part (parts.ts): the original everyone's copies follow, or (`copy`) one linked copy of it. Read
   * strictly (`partOf`): a malformed one is read as none and the frame stands. A build that does not know it keeps it, and shows
   * the frame and what it holds as plain shapes.
   */
  part?: PartMark;
  /** Set on a shape inside a part, and on the part's own frame: which shape of the original it is, and, in a copy, how that one looked when the copy last followed it (parts.ts). Read strictly (`pieceOf`). */
  piece?: PieceMark;
  /** Where this shape leads when the board is played as a prototype (prototype.ts). Read strictly (`linkOf`): a malformed one is read as none and the shape stands. A build that does not know it keeps it. */
  proto?: ProtoLink;
  /** Set on the one frame a prototype starts on. `false` and absent mean the same. A build that does not know it keeps it. */
  starts?: boolean;
  /**
   * Set on a frame once its sketch was sent to Creative for review (Trail, Labs: "The review travels with the board",
   * sketchReview.ts): the sketch's opaque key alone (16 letters and digits, the `sketchKey` the review went with), so every device on
   * the board finds the same review. No title, no session, no person, no time. A fresh "Start a session about this" puts its new key
   * here (the newest review is the one that follows); opening the review again never changes it. A copy of the frame does not carry
   * it. Read strictly (`frameReviewKey`): a malformed one is read as none and the rest of the frame stands. A build that does not know
   * it keeps it.
   */
  review?: FrameReview;
  /**
   * What to say over a frame when it is presented as a slide (Speaker notes, Labs, speakerNotes.ts), and only on a frame.
   * It is the board's, so everyone who presents the deck has the same notes; they are shown only to the person presenting.
   * Absent: no notes. A build that does not know the field keeps it (an update merges into the stored shape) and shows nothing.
   */
  notes?: string;
  /**
   * Set on a rectangle that is a card of a session board (Live board, Labs; cards.ts): what the card says, as the agent described
   * it. The shape's `text` holds the same words in plain lines. Read strictly (`cardOf`): one that does not read is drawn as a plain
   * rectangle with those words, which is also what a build that does not know the field shows. Unknown keys inside it are kept.
   */
  card?: unknown;
  /**
   * Where the shape's words came from (shapeSource.ts, docs/design/sources.md): a `SourceRef` from the SDK, for the button that opens
   * the place again. On a board other people can open only a page's address is ever written here; a PDF's path, a note or a chat stays
   * on this device. A copy of the shape carries it. Read strictly (`sourceOf`, `parseSource`): one that does not read is no source and
   * the rest of the shape stands. A build that does not know the field keeps it and shows no button.
   */
  source?: unknown;
  /** Set on a rectangle that is a card of code from the Editor (codemap/look.ts): what kind of card. Its words are the shape's `text`. A build that does not know the field draws them on a plain rectangle. */
  code?: unknown;
  /**
   * Set on a rectangle that is a web page (Labs: "Web pages on a board", pages/page.ts): `{v: 1, wide?}`, how wide the page is laid out. Its
   * address is the shape's `source` and its words the page's title and site. How it looks, where it is scrolled to and who is signed in
   * are on this device alone. Read strictly (`pageOf`). A build that does not know the field draws a box with those words, which opens.
   */
  page?: unknown;
  /**
   * Set on a frame that is a timeline (Time on the board, Labs, timeline.ts), and only on a frame: `{ v: 1, from, by, count, w? }`, the days its
   * columns cover, and how wide the frame was when they were laid out. A thing in it is dated by where it stands, and no date is written anywhere else. It is the board's: everyone sees
   * its ruler, and a copy of the frame carries it. Read strictly (`timelineOf`): one that does not read is no timeline and the rest of
   * the frame stands. A build that does not know the field keeps it and draws a plain frame.
   */
  timeline?: unknown;
  /**
   * Set on a rectangle that is a picture (pictures.ts): a small copy of it as a `data:` address, its size and its own colour; the
   * shape's `text` is its caption. Read strictly (`pictureOf`): one that does not read is no picture and the rest of the shape stands.
   * A build that does not know the field keeps it and draws a rectangle with the caption, or changes its shape: it is a picture then too.
   */
  picture?: unknown;
  /**
   * Set on a rectangle that is a card of something in another app (things.ts, docs/design/canvas-things.md): which task, note, event
   * or file it is, and its title as it was then, which `text` holds too. How the thing is now is never written here. On a board other
   * people can open only a task of its own Board is. A copy of the shape carries it. Read strictly (`thingOf`): one that does not read
   * is no thing and the rest of the shape stands. A build that does not know the field keeps it and draws a plain box with the title,
   * or changes its shape: it is a card then too.
   */
  thing?: unknown;
  /**
   * The cells of a shape of kind "table" (table.ts has the stored form), and only there; `text` is the table's name. Read leniently
   * (`tableOf`): one that does not read draws an empty box, and the shape stands. `w` and `h` follow from it (`sizedTable`).
   */
  table?: unknown;
  /** Which picture a shape of kind "icon" or "sticker" is, by name (art.ts), and only there. A name this build does not have is kept. */
  art?: string;
  /**
   * Set on a frame that arranges what it holds (autoStack.ts), and only on a frame: `{ v: 1, dir, gap, pad, align, wrap?, cols? }`. Its items
   * stand in the order of their `parent.pos`, and their places and the frame's size are written as on any frame. Read leniently (`stackOf`):
   * one that does not read is a plain frame. A build that does not know the field keeps it and draws the frame with its items where they are.
   */
  stack?: unknown;
  /**
   * The line a drawing follows (ink/ink.ts), on that kind only: its points in a short string, how wide the nib was, and whether it is a
   * highlighter's. Its colour is the shape's `stroke`. Read strictly (`readInk`): one that does not read is drawn as an empty box.
   */
  ink?: unknown;
  /**
   * Set from Layers (layerFlags.ts): `locked`, a press or a box drawn round it does not pick the shape; `hidden`, neither it nor what it
   * holds is drawn or exported. Absent means not. On any kind of shape, a connector too. A build that does not know them keeps
   * them and draws the shape plainly.
   */
  locked?: boolean;
  hidden?: boolean;
  /**
   * How the shape is drawn when that is not plain (drawStyle.ts): the width and the dash of its outline, its corners, a fill what is
   * under it shows through, and a soft shadow. Each is absent when it is plain. Read leniently: a value this build does not know is
   * the plain one, and the shape stands. A build that does not know them keeps them and draws the shape plainly.
   */
  weight?: Weight;
  dash?: "dashed" | "dotted";
  corners?: Corners;
  sheer?: boolean;
  shadow?: boolean;
}

/** The width of a line or an outline, by name (drawStyle.ts says how wide each is). */
export type Weight = "thin" | "regular" | "thick" | "heavy";
export type Corners = "soft" | "round";
/** What stands at an end of a line that has something there. */
export type Mark = "arrow" | "open" | "hollow" | "dot" | "diamond" | "bar" | "cross";

/** The talk a made frame was talked over in: its key and nothing else. */
export interface FrameTalk { key: string }
/** The review a frame's sketch was sent to: the sketch's key and nothing else. */
export interface FrameReview { sketch: string }

/** The "Not in the app now" mark on a sticky: only when it was set. */
export interface NotInApp { at: number }
/** Exactly `{ at }`, a time in ms: any other key (a person, an id) is refused. */
export const validNotInApp = (m: unknown): m is NotInApp =>
  !!m && typeof m === "object" && !Array.isArray(m) && Object.keys(m).length === 1 && finite((m as NotInApp).at) && (m as NotInApp).at >= 0;

/** The longest app name a frame's made mark keeps. */
export const MADE_IN_NAME_MAX = 120;
/** The made mark on a frame: the app it became (Builder's, by its name) and when. */
export interface MadeIn { app: "builder"; name: string; at: number }
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const NOT_ONE_LINE = /[\u0000-\u001f\u007f\u2028\u2029]/;
/** Exactly `{ app: "builder", name, at }`: a name of one line, 1 to 120 characters with no space at either end, and a time in ms. Any other key (a project, a person) is refused. */
export const validMadeIn = (m: unknown): m is MadeIn => {
  if (!m || typeof m !== "object" || Array.isArray(m) || own(m) !== "app,at,name") return false;
  const { app, name, at } = m as MadeIn;
  return app === "builder" && typeof name === "string" && name.length > 0 && name.length <= MADE_IN_NAME_MAX && name === name.trim()
    && !NOT_ONE_LINE.test(name) && finite(at) && at >= 0;
};

/** One part of a sketch as a made frame keeps it: its kind (a text a heading, an accent box a button, any other box a field) and words. */
export interface SketchedPart { k: SketchedKind; t: string }
export type SketchedKind = "heading" | "button" | "field";
const SKETCHED_KINDS: ReadonlySet<string> = new Set<SketchedKind>(["heading", "button", "field"]);
/** At most 40 parts, each at most 60 characters: what Make an app from this sends Builder (`WORK_SCREEN_LIMITS`). */
export const SKETCHED_LIMITS = { parts: 40, text: 60 } as const;
/**
 * The parts a made frame keeps, read strictly: a list of 1 to 40, each exactly `{ k, t }`, a known kind and words of one line, 1 to
 * 60 characters with no space at either end. Anything else is read as none (undefined), never half a sketch, and never throws.
 */
export function readSketched(v: unknown): SketchedPart[] | undefined {
  if (!Array.isArray(v) || v.length < 1 || v.length > SKETCHED_LIMITS.parts) return undefined;
  const out: SketchedPart[] = [];
  for (const p of v) {
    if (!p || typeof p !== "object" || Array.isArray(p) || own(p) !== "k,t") return undefined;
    const { k, t } = p as SketchedPart;
    if (!SKETCHED_KINDS.has(k) || typeof t !== "string" || !t || t.length > SKETCHED_LIMITS.text || t !== t.trim() || NOT_ONE_LINE.test(t)) return undefined;
    out.push({ k, t });
  }
  return out;
}

export const MIND_DIRS = ["both", "right", "left", "down", "up"] as const;
export type MindDir = (typeof MIND_DIRS)[number];
export interface MindMark { dir?: MindDir; folded?: boolean }

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
/** One end of a connector: on a shape (`auto` picks the side nearest the other end), or a free point in the parent's space. */
export type End = { shape: ShapeId; side: Side | "auto" } | { x: number; y: number };
export type Route = "elbow" | "straight";
export const ROUTES: readonly Route[] = ["elbow", "straight"];
export type Head = "none" | "arrow";
export const HEADS: readonly Head[] = ["none", "arrow"];
/** How a connector's line is drawn when it is not plain. A plain line stores no `line` at all. */
export type Line = "dashed" | "thick";
export const LINES: readonly Line[] = ["dashed", "thick"];

/**
 * A line between two ends, one room entry like any shape, so undo, sync and validation are the same. It stores no
 * geometry of the shapes it joins: where it runs is derived from their boxes as drawn (connector.ts), so moving a shape
 * writes nothing here. Each end and each head is its own field: the portal merges an entry field by field, and two
 * people re-attaching different ends both keep their change.
 *
 * `line` came in 0.3.0 and is written only on a dashed or thick connector, so a plain one is stored exactly as 0.2.0
 * stored it. A 0.2.0 build refuses a connector that carries `line` (its `validConnector` allows no key it does not
 * know): it does not draw that connector and cannot select or change it, and it leaves the entry in the room untouched.
 */
/** Where pressing a shape leads when the board is played as a prototype (prototype.ts). `to` is a frame, or one of two words. */
export interface ProtoLink { v: 1; to: ShapeId | "back" | "start"; on: ProtoTrigger; /** With "after": how long, in ms. */ after?: number; /** With "key": which, as the browser names it. */ key?: string; how: ProtoChange; /** With a change that has one: which way the new screen comes in from. */ from?: "right" | "left" | "bottom" | "top"; ms?: number }
export type ProtoTrigger = "press" | "hover" | "after" | "key";
export type ProtoChange = "none" | "fade" | "slide" | "push" | "zoom";

/** The mark of a part's frame (parts.ts): which part of the library, and whether this is a linked copy of it or the original. `name` is the part's name as the original last had it. */
export interface PartMark { v: 1; key: string; copy?: boolean; name?: string }
/** What a copy may have of its own, as the original had it when the copy last followed it; a field that is not there was not set. */
export type PieceLook = Partial<Pick<BoxShape, "text" | "textSize" | "textMarks" | "textAlign" | "textPlace" | "textFont" | "fill" | "stroke" | "weight" | "dash" | "corners" | "sheer" | "shadow" | "hidden">>;
export interface PieceMark { of: ShapeId; b?: PieceLook }

export interface Connector {
  kind: "connector";
  parent: { id: ParentId; pos: string };
  from: End; to: End;
  route: Route;
  fromHead: Head; toHead: Head;
  stroke: Fill;
  /** Absent: a plain line. */
  line?: Line;
  text?: string;
  /** How far along the line its label stands, from 0 at `from` to 1 at `to`. Absent: halfway. A build that does not know it keeps it and draws the label halfway. */
  labelAt?: number;
  /** How large its label is drawn, as on a box (`BoxShape`). */
  textSize?: TextSize;
  /**
   * Set on a connector between two cards (Live board, Labs; cards.ts): drawn as a thick cable of this kind that runs round the cards
   * in its way. A build that does not know the field keeps it and draws the plain connector.
   */
  cable?: string;
  /** Set on an arrow of a map of code (codemap/way.ts): the points it goes through, in its parent's space. A build that does not know the field draws the plain connector. */
  via?: unknown;
  /** As on a box (`BoxShape`). */
  piece?: PieceMark;
  locked?: boolean;
  hidden?: boolean;
  /**
   * What an older Canvas has no word for (drawStyle.ts), each beside the nearest thing it does know, which is stored too: `curve` beside
   * the elbow route, a mark beside an arrow head, `weight` beside a plain or thick `line`, `dash` beside a dashed one. Absent when the
   * other field says it all, and read leniently as on a box. A build that does not know them keeps them and draws that nearest thing.
   */
  curve?: boolean;
  fromMark?: Mark;
  toMark?: Mark;
  weight?: Weight;
  dash?: "dashed" | "dotted";
}
export type Shape = BoxShape | Connector | OpaqueShape;
export const isConnector = (s: Shape | undefined): s is Connector => s?.kind === "connector";
/** A shape of a kind this build knows. */
export type KnownShape = BoxShape | Connector;
/** The kind of a shape made by a build newer than this one: any string that is not one of ours. */
export type OpaqueKind = string & { readonly opaque: true };
/**
 * A shape whose kind this build does not know. It is kept whole, every field as stored, so the build that made it
 * gets it back unchanged. With a box (see `isPlaceholderBox`) it is drawn as a placeholder; without one it is hidden.
 */
export interface OpaqueShape { kind: OpaqueKind; parent: { id: ParentId; pos: string }; [k: string]: unknown }
type Kinded = { kind: string } | undefined;
const BOX_KIND_SET: ReadonlySet<string> = new Set(BOX_KINDS);
export const isKnown = (s: Kinded): s is KnownShape => !!s && isKnownKind(s.kind);
/** One of this build's box kinds: not a connector, and not a kind it does not know, whatever fields that carries. */
export const isBox = (s: Kinded): s is BoxShape => !!s && BOX_KIND_SET.has(s.kind);
/** A box with an outline that "Change shape" can make another one: neither text, a frame nor a drawing. */
export const isOutlined = (s: Kinded): s is BoxShape => isBox(s) && s.kind !== "text" && s.kind !== "frame" && s.kind !== "drawing";
/** Whether words can be typed into it: any shape this build knows but a drawing. */
export const holdsWords = (s: Kinded): s is KnownShape => isKnown(s) && s.kind !== "drawing";
export const isOpaque = (s: Kinded): s is OpaqueShape => !!s && !isKnownKind(s.kind);
/** An opaque shape with a usable box: x, y, w, h finite, no negative size, and a finite `rot` if it has one. */
export const isPlaceholderBox = (s: Kinded): s is OpaqueShape => {
  if (!isOpaque(s)) return false;
  const { x, y, w, h, rot } = s;
  return finite(x) && finite(y) && finite(w) && finite(h) && w >= 0 && h >= 0 && (rot === undefined || finite(rot));
};
/** Whether the shape appears on the canvas: every known shape, and an opaque one that has a box. */
export const isDrawn = (s: Kinded): boolean => !!s && (!isOpaque(s) || isPlaceholderBox(s));
/** A known shape's text. An opaque shape's `text` is whatever its own build meant by it, so it is never read. */
export const textOf = (s: Kinded): string | undefined => (isKnown(s) ? s.text : undefined);
/** The shape at `id` when it is one with a box (anything but a connector). */
export const boxOf = (doc: Doc, id: ShapeId): BoxShape | undefined => { const s = doc.get(id); return isBox(s) ? s : undefined; };

export const attached = (e: End): e is Extract<End, { shape: ShapeId }> => "shape" in e;
export type Doc = ReadonlyMap<ShapeId, Shape>;

export type DocOp =
  | { op: "create"; id: ShapeId; shape: Shape }
  | { op: "update"; id: ShapeId; patch: Partial<Shape> }
  | { op: "delete"; id: ShapeId };

export interface Rect { x: number; y: number; w: number; h: number }

export const MAX_TEXT = 4000;
const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
export const isShapeId = (s: unknown): s is ShapeId => typeof s === "string" && SHAPE_ID.test(s);
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const CONNECTOR_KEYS: ReadonlySet<string> = new Set(["kind", "parent", "from", "to", "route", "fromHead", "toHead", "stroke", "line", "text", "cable", "via", "locked", "hidden", "curve", "fromMark", "toMark", "weight", "dash", "piece"]);
/** A shape inside a linked copy of a part, or the copy's own frame: nothing is dropped into it, as its original says what it holds (parts.ts). */
export const inCopy = (s: BoxShape): boolean => typeof s.piece === "object" && s.piece !== null && typeof s.piece.b === "object";
const LINE_ONLY: ReadonlySet<string> = new Set(["from", "to", "route", "fromHead", "toHead", "line", "cable", "via", "curve", "fromMark", "toMark"]);
/** Whether a shape of this kind stores `key`: a connector has no box or fill, a box has no ends. */
export const hasField = (s: Shape, key: string): boolean => (isConnector(s) ? CONNECTOR_KEYS.has(key) : !LINE_ONLY.has(key));
const own = (o: object) => Object.keys(o).sort().join();

function validEnd(e: unknown): boolean {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  const v = e as Record<string, unknown>;
  if ("shape" in v) return own(v) === "shape,side" && isShapeId(v.shape) && (v.side === "auto" || SIDES.includes(v.side as Side));
  return own(v) === "x,y" && finite(v.x) && finite(v.y);
}

/** What only a box stores. On a connector these are refused: left there, one would be read as geometry or a fill. */
const BOX_ONLY: ReadonlySet<string> = new Set(["x", "y", "w", "h", "rot", "fill", "mind", "skip", "clip", "notInApp", "madeIn", "sketched", "talk", "review", "notes", "card", "source", "timeline", "thing", "code", "page", "table", "stack", "part", "ink", "art", "proto", "starts"]);

/**
 * A connector is checked field by field. A box's field on one is refused; a key this build does not know is let
 * through and kept, as it is on a box, so that a field a later build adds does not make this one refuse the whole
 * connector (DECISIONS D76). An unknown value of a field it does know is still refused.
 */
function validConnector(id: string, c: Record<string, unknown>): string | null {
  for (const k of Object.keys(c)) if (BOX_ONLY.has(k)) return `a connector has no ${k}`;
  if (!validEnd(c.from) || !validEnd(c.to)) return "an end is {shape, side} or {x, y}";
  const from = c.from as End, to = c.to as End;
  if (attached(from) && (from.shape === id || (attached(to) && to.shape === from.shape))) return "a connector joins two different shapes";
  if (attached(to) && to.shape === id) return "a connector joins two different shapes";
  if (!ROUTES.includes(c.route as Route)) return "unknown route";
  if (!HEADS.includes(c.fromHead as Head) || !HEADS.includes(c.toHead as Head)) return "unknown arrowhead";
  if (c.stroke === "none" || !FILLS.includes(c.stroke as Fill)) return "unknown stroke";
  if (c.line !== undefined && !LINES.includes(c.line as Line)) return "unknown line style";
  if (c.text !== undefined && (typeof c.text !== "string" || c.text.length > MAX_TEXT)) return "the text is too long";
  if (c.labelAt !== undefined && !(typeof c.labelAt === "number" && c.labelAt >= 0 && c.labelAt <= 1)) return "a label stands on its line";
  return null;
}

/** The room's `validate`: a teammate's malformed write must not break the canvas. */
export function validShape(id: string, value: unknown): string | null {
  if (!isShapeId(id)) return "a shape id is <client>:<counter>";
  const s = value as Partial<BoxShape> | null;
  if (!s || typeof s !== "object" || Array.isArray(s)) return "a shape is an object";
  const kind: unknown = s.kind;
  if (typeof kind !== "string" || !kind) return "unknown shape kind";
  const p = s.parent;
  if (!p || typeof p !== "object" || !(p.id === "root" || isShapeId(p.id)) || !validPos(p.pos)) return "the parent is {id, pos}";
  // A kind this build does not know is kept on its envelope alone: its other fields belong to the build that wrote it.
  if (!isKnownKind(kind)) return null;
  if ((s.kind as ShapeKind) === "connector") return validConnector(id, s as Record<string, unknown>);
  if (![s.x, s.y, s.w, s.h, s.rot].every(finite) || s.w! < 0 || s.h! < 0) return "the geometry is not numbers";
  if (!FILLS.includes(s.fill as Fill) || !FILLS.includes(s.stroke as Fill)) return "unknown fill";
  if (s.text !== undefined && (typeof s.text !== "string" || s.text.length > MAX_TEXT)) return "the text is too long";
  if (s.art !== undefined && (typeof s.art !== "string" || s.art.length > 40)) return "a picture is a short name";
  if (s.mind !== undefined && !validMind(s.mind)) return "the mind map mark is {dir?, folded?}";
  if (s.skip !== undefined && typeof s.skip !== "boolean") return "skip is true or false";
  if (s.clip !== undefined && typeof s.clip !== "boolean") return "clip is true or false";
  if (s.notInApp !== undefined && !validNotInApp(s.notInApp)) return "the not-in-the-app mark is {at}";
  if (s.madeIn !== undefined && (s.kind !== "frame" || !validMadeIn(s.madeIn))) return "the made mark is {app, name, at}, on a frame";
  // `source` (shapeSource.ts), `thing` (things.ts), `page` (pages/page.ts), `sketched`, `talk`, `review`, `stack` and `timeline` are not refused here: one that does not
  // read (`sourceOf`, `thingOf`, `pageOf`, `readSketched`, `frameTalkKey`, `frameReviewKey`, `stackOf`, `timelineOf`) is read as none, and the rest stands.
  if (s.notes !== undefined && (s.kind !== "frame" || typeof s.notes !== "string" || s.notes.length > MAX_TEXT)) return "the speaker notes are text, on a frame";
  return null;
}

function validMind(m: unknown): boolean {
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  const { dir, folded } = m as Record<string, unknown>;
  return (dir === undefined || MIND_DIRS.includes(dir as MindDir)) && (folded === undefined || typeof folded === "boolean");
}

/** The shape with `patch` laid over it. A field the patch sets to `undefined` is removed, not stored as `undefined` (an optional field, such as a connector's `line`, is cleared by absence). */
function patched(cur: Shape, patch: Partial<Shape>): Shape {
  const out: Record<string, unknown> = { ...cur, ...patch };
  for (const k of Object.keys(patch)) if (out[k] === undefined) delete out[k];
  return sizedTable(out as unknown as Shape);
}

/** Copy-on-write threshold: docs at or above this size use a flat-base LayeredDoc overlay to avoid O(N) Map cloning on every edit. */
const LAYERED_DOC_THRESHOLD = 8_192;
const DELETED = Symbol("deleted");
type OverlayValue = Shape | typeof DELETED;

/**
 * Persistent copy-on-write view over a flat base Map for large documents (8K–1M+ shapes).
 * Depth is always 1: lookups touch at most 2 Maps (O(1)) and edits clone only the small delta overlay.
 */
class LayeredDoc implements ReadonlyMap<ShapeId, Shape> {
  readonly size: number;
  constructor(
    readonly base: ReadonlyMap<ShapeId, Shape>,
    readonly overlay: ReadonlyMap<ShapeId, OverlayValue>,
    size: number,
  ) {
    this.size = size;
  }

  get(id: ShapeId): Shape | undefined {
    const o = this.overlay.get(id);
    if (o !== undefined) return o === DELETED ? undefined : o;
    return this.base.get(id);
  }

  has(id: ShapeId): boolean {
    const o = this.overlay.get(id);
    if (o !== undefined) return o !== DELETED;
    return this.base.has(id);
  }

  *entries(): MapIterator<[ShapeId, Shape]> {
    const ov = this.overlay;
    for (const [id, s] of this.base) {
      const o = ov.get(id);
      if (o === DELETED) continue;
      yield [id, o === undefined ? s : o];
    }
    for (const [id, o] of ov) {
      if (o !== DELETED && !this.base.has(id)) yield [id, o];
    }
  }

  *keys(): MapIterator<ShapeId> {
    const ov = this.overlay;
    for (const id of this.base.keys()) {
      if (ov.get(id) !== DELETED) yield id;
    }
    for (const [id, o] of ov) {
      if (o !== DELETED && !this.base.has(id)) yield id;
    }
  }

  *values(): MapIterator<Shape> {
    const ov = this.overlay;
    for (const [id, s] of this.base) {
      const o = ov.get(id);
      if (o === DELETED) continue;
      yield o === undefined ? s : o;
    }
    for (const [id, o] of ov) {
      if (o !== DELETED && !this.base.has(id)) yield o;
    }
  }

  [Symbol.iterator](): MapIterator<[ShapeId, Shape]> {
    return this.entries();
  }

  forEach(cb: (value: Shape, key: ShapeId, map: ReadonlyMap<ShapeId, Shape>) => void, thisArg?: unknown): void {
    for (const [k, v] of this.entries()) cb.call(thisArg, v, k, this);
  }

  /** Materialize into a flat native Map when the overlay grows large. */
  flatten(): Map<ShapeId, Shape> {
    const out = new Map<ShapeId, Shape>(this.base);
    for (const [id, o] of this.overlay) {
      if (o === DELETED) out.delete(id);
      else out.set(id, o);
    }
    return out;
  }
}

/** Exact change set between two consecutive Doc versions so Layout.update runs in O(changed) instead of O(N). */
export interface DocDelta {
  readonly prev: Doc;
  readonly changed: readonly ShapeId[];
  readonly removed: readonly ShapeId[];
}

const docDeltas = new WeakMap<Doc, DocDelta>();
export function recordDocDelta(prev: Doc, next: Doc, changed: readonly ShapeId[], removed: readonly ShapeId[]): void {
  if (prev !== next) docDeltas.set(next, { prev, changed, removed });
}
export function getDocDelta(doc: Doc): DocDelta | undefined {
  return docDeltas.get(doc);
}

/** Create a mutable builder over `doc`: uses a flat-base LayeredDoc overlay for large docs, or a plain Map for small ones. */
function beginDocEdit(doc: Doc): {
  get(id: ShapeId): Shape | undefined;
  set(id: ShapeId, s: Shape): void;
  delete(id: ShapeId): void;
  finish(): Doc;
} {
  if (doc.size < LAYERED_DOC_THRESHOLD) {
    const next = new Map(doc);
    return {
      get: (id) => next.get(id),
      set: (id, s) => { next.set(id, s); },
      delete: (id) => { next.delete(id); },
      finish: () => next,
    };
  }
  const base = doc instanceof LayeredDoc ? doc.base : doc;
  const overlay = doc instanceof LayeredDoc ? new Map(doc.overlay) : new Map<ShapeId, OverlayValue>();
  let size = doc.size;
  const get = (id: ShapeId): Shape | undefined => {
    const o = overlay.get(id);
    if (o !== undefined) return o === DELETED ? undefined : o;
    return base.get(id);
  };
  return {
    get,
    set(id, s) {
      if (get(id) === undefined) size++;
      overlay.set(id, s);
    },
    delete(id) {
      if (get(id) === undefined) return;
      size--;
      if (base.has(id)) overlay.set(id, DELETED);
      else overlay.delete(id);
    },
    finish() {
      const compactLimit = Math.max(4096, base.size >> 3);
      if (overlay.size >= compactLimit) return new LayeredDoc(base, overlay, size).flatten();
      return new LayeredDoc(base, overlay, size);
    },
  };
}

/** Apply bulk room mutations (`entries` set, `removed` deleted) using copy-on-write for large docs and recording the delta. */
export function patchDoc(doc: Doc, entries: readonly { id: ShapeId; value: Shape }[], removed: readonly ShapeId[]): Doc {
  if (!entries.length && !removed.length) return doc;
  const edit = beginDocEdit(doc);
  const changed: ShapeId[] = [];
  const del: ShapeId[] = [];
  for (const x of entries) {
    edit.set(x.id, sizedTable(x.value));
    changed.push(x.id);
  }
  for (const id of removed) {
    if (edit.get(id) !== undefined) {
      edit.delete(id);
      del.push(id);
    }
  }
  const next = edit.finish();
  recordDocDelta(doc, next, changed, del);
  return next;
}

/** One op. Returns the same doc when the op does nothing (create over an existing id, update or delete of a missing one). */
export function applyOp(doc: Doc, op: DocOp): Doc {
  const cur = doc.get(op.id);
  if (op.op === "create" ? cur : !cur) return doc;
  const edit = beginDocEdit(doc);
  if (op.op === "delete") {
    edit.delete(op.id);
    const next = edit.finish();
    recordDocDelta(doc, next, [], [op.id]);
    return next;
  }
  edit.set(op.id, op.op === "create" ? sizedTable(op.shape) : patched(cur!, op.patch));
  const next = edit.finish();
  recordDocDelta(doc, next, [op.id], []);
  return next;
}

/** What puts `op` back, read from the doc before it applies. */
function inverseOf(cur: Shape | undefined, op: DocOp): DocOp {
  if (op.op === "create") return { op: "delete", id: op.id };
  if (op.op === "delete") return { op: "create", id: op.id, shape: cur! };
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(op.patch)) patch[k] = (cur as unknown as Record<string, unknown>)[k];
  return { op: "update", id: op.id, patch: patch as Partial<Shape> };
}

/**
 * Several ops as one change. `applied` leaves out the ones that did nothing; `inverse` undoes the rest. Undo and redo
 * both go through here, so each rewrites the other's history against the doc as it is then (Figma's undo rule:
 * undo a lot, redo back, and the document has not changed).
 */
export function transact(doc: Doc, ops: DocOp[]): { doc: Doc; applied: DocOp[]; inverse: DocOp[] } {
  const applied: DocOp[] = [], inverse: DocOp[] = [];
  if (!ops.length) return { doc, applied, inverse };
  let edit: ReturnType<typeof beginDocEdit> | null = null;
  const changed: ShapeId[] = [];
  const removed: ShapeId[] = [];
  for (const op of ops) {
    const cur = edit ? edit.get(op.id) : doc.get(op.id);
    if (op.op === "create" ? cur : !cur) continue;
    inverse.push(inverseOf(cur, op));
    if (!edit) edit = beginDocEdit(doc);
    if (op.op === "delete") {
      edit.delete(op.id);
      removed.push(op.id);
    } else {
      edit.set(op.id, op.op === "create" ? sizedTable(op.shape) : patched(cur!, op.patch));
      changed.push(op.id);
    }
    applied.push(op);
  }
  inverse.reverse();
  if (!edit) return { doc, applied, inverse };
  const next = edit.finish();
  recordDocDelta(doc, next, changed, removed);
  return { doc: next, applied, inverse };
}

// ------------------------------------------------------------------ undo history

export interface History { undo: DocOp[][]; redo: DocOp[][] }
export const emptyHistory = (): History => ({ undo: [], redo: [] });
const HISTORY_MAX = 200;

/** A new change: its inverse goes on the undo stack and the redo stack is dropped. `extend` folds it into the last step (a drag written in parts). */
export function record(h: History, inverse: DocOp[], extend = false): History {
  if (!inverse.length) return h;
  if (extend && h.undo.length) return { undo: [...h.undo.slice(0, -1), squash([...inverse, ...h.undo[h.undo.length - 1]])], redo: [] };
  return { undo: [...h.undo, inverse].slice(-HISTORY_MAX), redo: [] };
}

/** Merge updates of one id into one, the later op winning per field, as long as nothing creates or deletes it in between. */
function squash(ops: DocOp[]): DocOp[] {
  if (ops.some((o) => o.op !== "update")) return ops;
  const byId = new Map<ShapeId, Partial<Shape>>();
  for (const o of ops as Extract<DocOp, { op: "update" }>[]) byId.set(o.id, { ...byId.get(o.id), ...o.patch } as Partial<Shape>);
  return [...byId].map(([id, patch]) => ({ op: "update", id, patch }));
}

/** Step back (or forward). The ops to write are what `transact` applied; the step taken goes on the other stack. */
export function stepHistory(h: History, doc: Doc, dir: "undo" | "redo"): { history: History; doc: Doc; applied: DocOp[] } | null {
  const from = dir === "undo" ? h.undo : h.redo;
  const ops = from[from.length - 1];
  if (!ops) return null;
  const r = transact(doc, ops);
  const rest = from.slice(0, -1), other = [...(dir === "undo" ? h.redo : h.undo), r.inverse].filter((x) => x.length);
  return { history: dir === "undo" ? { undo: rest, redo: other } : { undo: other, redo: rest }, doc: r.doc, applied: r.applied };
}

// ------------------------------------------------------------------ tree and order

/** Whether walking up the declared parents from `from` meets `target`. */
function chainHas(doc: Doc, from: ParentId, target: ShapeId): boolean {
  let seen: Set<ShapeId> | null = null;
  for (let p = from; p !== "root"; ) {
    if (p === target) return true;
    const s = doc.get(p);
    if (!s) return false;
    const next = s.parent.id;
    if (next === "root") return false;
    if (!seen) seen = new Set();
    if (seen.has(p)) return false;
    seen.add(p);
    p = next;
  }
  return false;
}

/**
 * Each shape's parent as drawn. Only a frame holds shapes. A parent that is missing, not a frame, or would close a
 * loop (two people reparenting at once; the portal cannot see the tree) counts as the root, the same on every device.
 */
export function effectiveParents(doc: Doc): Map<ShapeId, ParentId> {
  const out = new Map<ShapeId, ParentId>();
  for (const [id, s] of doc) {
    const p = s.parent.id;
    if (p === "root") { out.set(id, "root"); continue; }
    out.set(id, doc.get(p)?.kind === "frame" && !chainHas(doc, p, id) ? p : "root");
  }
  return out;
}

/** Sort a sibling list by `(parent.pos, id)` in place, skipping the sort in O(M) if already ordered and avoiding O(M log M) Map lookups. */
function sortChildren(list: ShapeId[], doc: Doc): void {
  const n = list.length;
  if (n <= 1) return;
  // Fast O(M) pre-check: boards built or loaded in order are already sorted.
  let sorted = true;
  let prevId = list[0];
  let prevPos = doc.get(prevId)!.parent.pos;
  for (let i = 1; i < n; i++) {
    const id = list[i];
    const pos = doc.get(id)!.parent.pos;
    if (prevPos > pos || (prevPos === pos && prevId > id)) { sorted = false; break; }
    prevPos = pos;
    prevId = id;
  }
  if (sorted) return;
  // Schwartzian transform for large lists so doc.get() runs O(M) times instead of O(M log M).
  if (n >= 64) {
    const keyed = new Array<{ id: ShapeId; pos: string }>(n);
    for (let i = 0; i < n; i++) {
      const id = list[i];
      keyed[i] = { id, pos: doc.get(id)!.parent.pos };
    }
    keyed.sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (let i = 0; i < n; i++) list[i] = keyed[i].id;
    return;
  }
  list.sort((a, b) => {
    const pa = doc.get(a)!.parent.pos, pb = doc.get(b)!.parent.pos;
    return pa < pb ? -1 : pa > pb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

export interface Tree { parents: Map<ShapeId, ParentId>; children: Map<ParentId, ShapeId[]>; order: ShapeId[]; rank: Map<ShapeId, number> }

/** The paint order without the hidden elements: what the canvas draws, hit-tests and selects. They stay in the doc. */
export function drawnOrder(doc: Doc, tree: Tree): ShapeId[] {
  return tree.order.filter((id) => isDrawn(doc.get(id)));
}

/** Children by parent, sorted by position (ties by id), and the paint order: a frame, then what it holds. */
export function buildTree(doc: Doc): Tree {
  const parents = new Map<ShapeId, ParentId>();
  const rootChildren: ShapeId[] = [];
  const children = new Map<ParentId, ShapeId[]>([["root", rootChildren]]);
  let rootSorted = true;
  let prevRootPos = "";
  let prevRootId = "";
  let hasRoot = false;
  for (const [id, s] of doc) {
    const p = s.parent.id;
    const eff: ParentId = p === "root" ? "root" : (doc.get(p)?.kind === "frame" && !chainHas(doc, p, id) ? p : "root");
    parents.set(id, eff);
    if (eff === "root") {
      if (rootSorted) {
        const pos = s.parent.pos;
        if (hasRoot && (prevRootPos > pos || (prevRootPos === pos && prevRootId > id))) rootSorted = false;
        prevRootPos = pos;
        prevRootId = id;
        hasRoot = true;
      }
      rootChildren.push(id);
    } else {
      let list = children.get(eff);
      if (!list) children.set(eff, (list = []));
      list.push(id);
    }
  }
  if (!rootSorted) sortChildren(rootChildren, doc);
  if (children.size > 1) {
    for (const [k, list] of children) {
      if (k !== "root") sortChildren(list, doc);
    }
  }
  const total = parents.size;
  // Fast flat path when every shape is at root (no nested frames): zero recursion.
  if (children.size === 1) {
    const order = rootChildren.slice();
    const rank = new Map<ShapeId, number>();
    for (let i = 0; i < total; i++) rank.set(order[i], i);
    return { parents, children, order, rank };
  }
  const order = new Array<ShapeId>(total);
  const rank = new Map<ShapeId, number>();
  let oi = 0;
  const walk = (p: ParentId) => {
    const list = children.get(p);
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const id = list[i];
      rank.set(id, oi);
      order[oi++] = id;
      if (children.has(id)) walk(id);
    }
  };
  walk("root");
  if (oi < total) order.length = oi;
  return { parents, children, order, rank };
}

/**
 * Incrementally update `prev` when only a delta of shapes changed.
 * Reuses `prev` in O(changed) when no shape was created/deleted/reparented/reordered/toggled frame kind,
 * which covers 99% of interactive edits (drag, resize, rotate, recolor, text edit).
 */
export function updateTree(
  prev: Tree,
  prevDoc: Doc,
  nextDoc: Doc,
  changed: readonly ShapeId[],
  removed: readonly ShapeId[],
): Tree {
  if (!removed.length && !changed.length) return prev;
  if (removed.length) return buildTree(nextDoc);
  for (let i = 0; i < changed.length; i++) {
    const id = changed[i];
    const old = prevDoc.get(id);
    const now = nextDoc.get(id);
    if (!old || !now) return buildTree(nextDoc);
    if (old.parent.id !== now.parent.id || old.parent.pos !== now.parent.pos) return buildTree(nextDoc);
    if ((old.kind === "frame") !== (now.kind === "frame")) return buildTree(nextDoc);
  }
  return prev;
}

export function descendants(tree: Tree, id: ShapeId): ShapeId[] {
  const out: ShapeId[] = [];
  const walk = (p: ShapeId) => { for (const c of tree.children.get(p) ?? []) { out.push(c); walk(c); } };
  walk(id);
  return out;
}

/** The selection plus everything inside selected frames, each once: what a move carries. */
export function withContents(tree: Tree, ids: ShapeId[]): ShapeId[] {
  const out = new Set<ShapeId>();
  for (const id of ids) { out.add(id); for (const d of descendants(tree, id)) out.add(d); }
  return [...out];
}

/** A position in front of every child of `parent` (or behind all of them). */
export function edgePos(doc: Doc, tree: Tree, parent: ParentId, side: "front" | "back"): string {
  const list = tree.children.get(parent) ?? [];
  if (!list.length) return between(null, null);
  return side === "front" ? between(doc.get(list[list.length - 1])!.parent.pos, null) : between(null, doc.get(list[0])!.parent.pos);
}

/** Bring to front or send to back, keeping the shapes' order among themselves. */
export function reorder(doc: Doc, tree: Tree, ids: ShapeId[], side: "front" | "back"): DocOp[] {
  const ops: DocOp[] = [];
  const sorted = [...ids].filter((id) => doc.has(id)).sort((a, b) => tree.rank.get(a)! - tree.rank.get(b)!);
  if (side === "back") sorted.reverse();
  // Track each parent's current frontier position incrementally so K reorders run in O(K log K) instead of O(K * N log N).
  const edge = new Map<ParentId, string>();
  for (const id of sorted) {
    const parent = tree.parents.get(id)!;
    const prev = edge.get(parent);
    const pos = prev !== undefined
      ? (side === "front" ? between(prev, null) : between(null, prev))
      : edgePos(doc, tree, parent, side);
    edge.set(parent, pos);
    // The displayed root can stand in for a frame not yet present. A stack-order change must not reparent the shape.
    ops.push({ op: "update", id, patch: { parent: { id: doc.get(id)!.parent.id, pos } } });
  }
  return ops;
}

/** The connectors with an end on one of `ids`. */
export function connectorsOf(doc: Doc, ids: Iterable<ShapeId>): ShapeId[] {
  const set = new Set(ids), out: ShapeId[] = [];
  for (const [id, s] of doc) {
    if (isConnector(s) && ((attached(s.from) && set.has(s.from.shape)) || (attached(s.to) && set.has(s.to.shape)))) out.push(id);
  }
  return out;
}

/**
 * Delete shapes, what their frames hold, and the connectors attached to any of them: all in one change, so it is one
 * undo step and undo brings the connectors back with their shapes.
 */
export function removeOps(doc: Doc, tree: Tree, ids: ShapeId[]): DocOp[] {
  const gone = withContents(tree, ids), set = new Set(gone);
  const lines = connectorsOf(doc, gone).filter((id) => !set.has(id));
  return [...lines, ...gone.reverse()].map((id) => ({ op: "delete", id }));
}

/** A shape moved by an offset in its parent's space. A connector moves by its free ends: an attached end stays on its shape. */
export function shifted<S extends Shape>(s: S, by: Pt): S {
  // A placeholder moves by its box; a hidden opaque element has no place to move from, and is handed back as it is.
  if (isOpaque(s)) return isPlaceholderBox(s) ? ({ ...s, x: (s.x as number) + by.x, y: (s.y as number) + by.y } as S) : s;
  if (isConnector(s)) {
    const end = (e: End): End => (attached(e) ? e : { x: e.x + by.x, y: e.y + by.y });
    return { ...s, from: end(s.from), to: end(s.to) };
  }
  const box: BoxShape = s;
  return { ...s, x: box.x + by.x, y: box.y + by.y };
}

export const center = (s: Rect) => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });

/** Where shapes are on the canvas, for one version of the doc (spatial.ts `Layout` keeps it). */
export interface World {
  readonly doc: Doc;
  readonly tree: Tree;
  /** From a shape's own box to canvas coordinates: the transforms up its parent chain. */
  transform(id: ShapeId): Mat | undefined;
  /** The clipping frames a shape is drawn inside (clip.ts), outermost first. */
  clipOf(id: ShapeId): readonly Clip[];
}
/** The space the children of `parent` are placed in. */
export const frameMatrix = (w: World, parent: ParentId): Mat => (parent === "root" ? IDENTITY : w.transform(parent) ?? IDENTITY);
/** A canvas point in the space of `parent`'s children. */
export const toLocal = (w: World, parent: ParentId, p: Pt): Pt => apply(invert(frameMatrix(w, parent)), p);

/** The x, y (rounded, like every write) and rotation that put a shape at `world` inside `space`. */
export function placeIn(space: Mat, world: Mat, s: BoxShape): Pick<BoxShape, "x" | "y"> & Partial<Pick<BoxShape, "rot">> {
  const at = placementOf(multiply(invert(space), world), s.w, s.h);
  return { x: Math.round(at.x), y: Math.round(at.y), ...(Math.abs(at.rot - s.rot) > 1e-9 ? { rot: at.rot } : {}) };
}

/** The topmost frame under a canvas point, leaving out `skip` (what is being moved) and any frame a clipping frame hides there: nothing is dropped into what cannot be seen. */
export function frameAt(w: World, p: Pt, skip: ReadonlySet<ShapeId> = new Set()): ParentId {
  const { doc, tree } = w;
  const seenFn = (w as World & { seen?: (r: Rect) => ShapeId[] }).seen;
  if (typeof seenFn === "function") {
    const candidates = seenFn.call(w, { x: p.x, y: p.y, w: 0, h: 0 });
    let best: ParentId = "root";
    let bestRank = -1;
    for (const id of candidates) {
      const rank = tree.rank.get(id) ?? -1;
      if (rank <= bestRank || skip.has(id)) continue;
      const s = doc.get(id);
      if (!s || !isBox(s) || s.kind !== "frame" || inCopy(s)) continue;
      const q = apply(invert(w.transform(id)!), p);
      if (q.x >= 0 && q.x <= s.w && q.y >= 0 && q.y <= s.h && inClips(w.clipOf(id), p)) {
        best = id;
        bestRank = rank;
      }
    }
    return best;
  }
  for (let i = tree.order.length - 1; i >= 0; i--) {
    const id = tree.order[i], s = doc.get(id)!;
    if (!isBox(s) || s.kind !== "frame" || inCopy(s) || skip.has(id)) continue;
    const q = apply(invert(w.transform(id)!), p);
    if (q.x >= 0 && q.x <= s.w && q.y >= 0 && q.y <= s.h && inClips(w.clipOf(id), p)) return id;
  }
  return "root";
}

/**
 * Move shapes by a canvas offset. Only the top-level ones are written: a frame carries what it holds. With `drop`, each
 * lands in the frame under its centre (or out on the root), and its parent, a new position there and its x, y in the new
 * parent's space go in one write, so it stays where it was dropped. Every reparent writes a new `pos` too: the portal
 * merges nested fields one by one, and a fresh `pos` keeps the pair from being merged apart. A connector is never
 * dropped into a frame: only its free ends move, rounded like every write.
 */
export function moveOps(w: World, ids: ShapeId[], dx: number, dy: number, drop: boolean): DocOp[] {
  const { doc, tree } = w;
  const top = topLevel(tree, ids.filter((id) => doc.has(id)));
  const moving = new Set(withContents(tree, top));
  const front = new Map<ParentId, string>();
  const ops: DocOp[] = [];
  for (const id of top) {
    const s = doc.get(id)!, parent = tree.parents.get(id)!, space = frameMatrix(w, parent);
    if (isOpaque(s) && !isPlaceholderBox(s)) continue;
    const by = applyLinear(invert(space), { x: dx, y: dy });
    if (isConnector(s)) {
      const end = (e: End): End => (attached(e) ? e : { x: Math.round(e.x), y: Math.round(e.y) });
      const at = shifted(s, by), from = end(at.from), to = end(at.to);
      const patch: Partial<Connector> = { ...(sameEnd(from, s.from) ? {} : { from }), ...(sameEnd(to, s.to) ? {} : { to }) };
      if (patch.from || patch.to) ops.push({ op: "update", id, patch });
      continue;
    }
    if (isOpaque(s)) {
      // A placeholder moves by its box and stays in the parent it was stored with: what its kind may sit in is not ours to say.
      const at = shifted(s, by), x = Math.round(at.x as number), y = Math.round(at.y as number);
      if (x !== s.x || y !== s.y) ops.push({ op: "update", id, patch: { x, y } });
      continue;
    }
    const moved = shifted(s, by);
    let patch: Partial<BoxShape> = { x: Math.round(moved.x), y: Math.round(moved.y) };
    if (drop) {
      const world = multiply(space, localMatrix(moved));
      const target = frameAt(w, apply(world, { x: s.w / 2, y: s.h / 2 }), moving);
      if (target !== parent) {
        const last = front.get(target);
        const pos = last ? between(last, null) : edgePos(doc, tree, target, "front");
        front.set(target, pos);
        patch = { parent: { id: target, pos }, ...placeIn(frameMatrix(w, target), world, s) };
      }
    }
    if (patch.parent || patch.x !== s.x || patch.y !== s.y) ops.push({ op: "update", id, patch });
  }
  return ops;
}

/** The selection's top-level shapes: those whose frame is not selected too (a frame carries its contents). */
export function topLevel(tree: Tree, ids: ShapeId[]): ShapeId[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) if (set.has(p)) return false;
    return true;
  });
}

export const sameEnd = (a: End, b: End): boolean =>
  attached(a) ? attached(b) && a.shape === b.shape && a.side === b.side : !attached(b) && a.x === b.x && a.y === b.y;

/** A new connector's colour: the neutral stroke is too faint for a line that has no fill behind it. */
export const CONNECTOR_STROKE: Fill = "accent";

/** A new client id for this session: short, because presence carries ids and is capped at 4 KB. */
export function newClientId(): string {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  const n = c?.getRandomValues ? c.getRandomValues(new Uint32Array(2)) : [Math.random() * 2 ** 32, Math.random() * 2 ** 32];
  return ((n[0] ?? 0) >>> 0).toString(36) + ((n[1] ?? 0) >>> 0).toString(36).slice(0, 3);
}
