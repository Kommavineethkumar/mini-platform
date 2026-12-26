// Review round (Labs, Canvas setting `labsReviewRound`, off by default): review a board together the way a team reviews a
// live prototype. Select any shape and edit it right on the canvas (Inspect), pin a comment to that exact shape instead of
// only its frame, and (nextVersion.ts) have Mini's agent turn a frame's open comments into the frame's next version.
//
// Everything here is pure: what an Inspect edit may write, which frame holds a shape, and where comment markers sit.
// Edits go through the canvas room like any other change, so they are undoable and everyone on the board sees them live.
import { artName } from "./art";
import { cardName, cardOf } from "./cards";
import { thingName, thingOf } from "./things";
import { kindName } from "./kinds";
import { isLocked } from "./layerFlags";
import { MAX_TEXT, FILLS, hasField, isConnector, isKnown, type BoxShape, type Connector, type DocOp, type Doc, type Fill, type Line, type Shape, type ShapeId, type Tree, textOf } from "./model";
import type { FrameTally, ThreadView } from "./feedback";

/** The Canvas app's own Labs switch (manifest setting `labsReviewRound`, off by default; also in Settings › Labs). */
export const LABS_REVIEW_ROUND = "labsReviewRound";
export const reviewRoundOn = (settings: Record<string, unknown> | undefined): boolean => settings?.[LABS_REVIEW_ROUND] === true;

export const FILL_LABEL: Record<Fill, string> = {
  neutral: "Neutral", accent: "Accent", ok: "Green", progress: "Blue", danger: "Red", private: "Purple", none: "None",
};

/** A shape as a person would name it: its kind, and for text its first line. */
export function shapeName(s: { kind: string; text?: unknown } | undefined): string {
  if (!s) return "a removed shape";
  const card = cardOf(s as Shape);
  if (card) return `${cardName(card)}: ${card.title.slice(0, 40)}`;
  const thing = thingOf(s as Shape, false), art = artName(s);
  if (thing) return thingName(thing, undefined, 40);
  if (art) return `${kindName(s.kind)}: ${art}`;
  const line = s.kind === "text" ? (textOf(s)?.trim().split("\n")[0] ?? "").slice(0, 40) : "";
  return line ? `Text: ${line}` : kindName(s.kind);
}

/** A shape's first line of words, spaces folded; empty when it has none. */
const firstLine = (s: { kind: string; text?: unknown } | undefined): string =>
  (textOf(s) ?? "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";

/**
 * A frame as Comments names it: its own title (first line), as Present does, or `fallback` ("Frame 2") when it has none
 * or is gone. When `shared` says another frame has the same title, the number follows it ("Plan (Frame 2)"), so a
 * person can still tell which frame a thread is on.
 */
export function frameTitle(s: { kind: string; text?: unknown } | undefined, fallback: string, shared = false): string {
  const line = s?.kind === "frame" ? firstLine(s) : "";
  return !line ? fallback : shared ? `${line} (${fallback})` : line;
}

/** How long a layer row's text snippet may be before it is cut with an ellipsis. */
export const LAYER_SNIPPET = 24;
/**
 * A layer row: the kind first, so rows still read as "Sticky note", "Frame", then a short snippet of the shape's own
 * words (a sticky's text, a frame's title, a connector's label) so look-alike rows can be told apart.
 * A kind this build does not know is named by its stored kind and never shows its text.
 */
export function layerName(s: { kind: string; text?: unknown; notInApp?: unknown }, most = LAYER_SNIPPET): string {
  const line = firstLine(s);
  // Keeping the board in step (Labs): a part no longer in the app says so here too, not only in its colour.
  const gone = s.notInApp && isKnown(s) ? ", not in the app now" : "";
  const art = artName(s);
  if (art) return `${kindName(s.kind)}: ${art}`;
  if (!line) return `${kindName(s.kind)}${gone}`;
  // A card of another app's thing: by what the board holds. The board on screen says how it is now too (useThings.tsx `name`).
  const thing = thingOf(s as Shape, false);
  if (thing) return `${thingName(thing, undefined, most)}${gone}`;
  const card = cardOf(s as Shape), chars = [...(card?.title ?? line)];
  const snippet = chars.length > most ? `${chars.slice(0, most).join("").trimEnd()}…` : chars.join("");
  return `${card ? cardName(card) : kindName(s.kind)}: ${snippet}${gone}`;
}

/** The panel cuts a row's words where its own edge falls; this only keeps a page of text out of it. */
const ROW_SNIPPET = 120;
/** A row of Layers: a connector with no words of its own is named by what it joins, so ten of them do not all read "Connector". */
export function layerRowName(s: Shape | undefined, get: (id: ShapeId) => Shape | undefined): string {
  if (!s) return "";
  if (!isConnector(s) || firstLine(s)) return layerName(s, ROW_SNIPPET);
  const end = (e: Connector["from"]) => { const at = "shape" in e ? get(e.shape) : undefined; return at ? firstLine(at) || kindName(at.kind) : ""; };
  const from = end(s.from), to = end(s.to);
  return from && to ? `${layerName(s)}: ${from} to ${to}` : layerName(s);
}

/** What the eye reads off the board and a row's indent, after its name: the ends of a connector whose name does not say both, the frame a shape is in, and whether it is locked or hidden. */
export function layerWhere(id: ShapeId, { doc, tree, off }: { doc: Doc; tree: Tree; off?: ReadonlySet<ShapeId> }): string {
  const s = doc.get(id);
  if (!s) return "";
  const named = (of: ShapeId) => { const at = doc.get(of); return at ? layerName(at) : "a removed shape"; };
  const end = (e: Connector["from"]) => ("shape" in e ? named(e.shape) : "");
  const ends = isConnector(s) && !layerRowName(s, (of) => doc.get(of)).startsWith(`${layerName(s)}: `) ? [end(s.from), end(s.to)] : [];
  const joins = ends[0] && ends[1] ? `, from ${ends[0]} to ${ends[1]}` : ends[0] ? `, from ${ends[0]}` : ends[1] ? `, to ${ends[1]}` : "";
  const parent = tree.parents.get(id);
  return `${joins}${parent && parent !== "root" ? `, in ${named(parent)}` : ""}${isLocked(s) ? ", locked" : ""}${off?.has(id) ? ", hidden" : ""}`;
}

// ------------------------------------------------------------------ Inspect

export type NumberField = "x" | "y" | "w" | "h" | "rot";
export const NUMBER_FIELDS: readonly { field: NumberField; label: string; unit: string }[] = [
  { field: "x", label: "X", unit: "px" }, { field: "y", label: "Y", unit: "px" },
  { field: "w", label: "Width", unit: "px" }, { field: "h", label: "Height", unit: "px" },
  { field: "rot", label: "Rotation", unit: "°" },
];
/** Bigger than any board anyone draws, small enough that a typo cannot throw a shape out of reach. */
export const MAX_COORD = 1_000_000;
export const MAX_SIZE = 100_000;

export const toDegrees = (rad: number): number => Math.round((rad * 180) / Math.PI * 10) / 10;
/** Degrees to radians, turned into (-180°, 180°] so a rotation always reads the short way round. */
export function toRadians(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return (d * Math.PI) / 180;
}

/** What a number field shows for a shape: rotation in degrees, the rest as stored. */
export const fieldValue = (s: BoxShape, f: NumberField): number => (f === "rot" ? toDegrees(s.rot) : s[f]);

/**
 * The patch a typed number makes, or why it cannot be written. Positions and sizes are whole pixels, like every other
 * write on the canvas; a size is at least 1; a rotation is typed in degrees.
 */
export function numberPatch(field: NumberField, raw: string): { patch: Partial<BoxShape> } | { problem: string } {
  const text = raw.trim().replace(/(px|°|deg)$/i, "").trim();
  if (!text) return { problem: "Type a number." };
  const n = Number(text);
  if (!Number.isFinite(n)) return { problem: "Type a number." };
  if (field === "rot") return { patch: { rot: toRadians(n) } };
  if (field === "w" || field === "h") {
    if (n < 1) return { problem: "A size is at least 1 pixel." };
    if (n > MAX_SIZE) return { problem: `A size is at most ${MAX_SIZE.toLocaleString("en-US")} pixels.` };
    return { patch: { [field]: Math.round(n) } };
  }
  if (Math.abs(n) > MAX_COORD) return { problem: `A position is within ${MAX_COORD.toLocaleString("en-US")} pixels of the origin.` };
  return { patch: { [field]: Math.round(n) } };
}

export function textPatch(text: string): { patch: { text: string } } | { problem: string } {
  return text.length > MAX_TEXT ? { problem: `Text is at most ${MAX_TEXT} characters.` } : { patch: { text } };
}

export const isFill = (v: unknown): v is Fill => typeof v === "string" && (FILLS as readonly string[]).includes(v);

/** The value every shape shares, or `mixed` when they differ (what a field shows for a multiple selection). */
export function shared<S extends Shape, K extends keyof S>(shapes: readonly S[], key: K): S[K] | "mixed" | undefined {
  if (!shapes.length) return undefined;
  const first = (shapes[0] as S)[key];
  return shapes.every((s) => s[key] === first) ? first : "mixed";
}

/** What a connector's line style is called in Inspect: `plain` is the absence of `line`, never a stored value. */
export type LineChoice = "plain" | Line;
export const LINE_CHOICES: { value: LineChoice; label: string }[] = [
  { value: "plain", label: "Plain" }, { value: "dashed", label: "Dashed" }, { value: "thick", label: "Thick" },
];

/** The style every connector shares, or `mixed` when they differ. */
export const lineChoice = (lines: readonly Connector[]): LineChoice | "mixed" | undefined => {
  const v = shared(lines, "line");
  return v === undefined ? (lines.length ? "plain" : undefined) : v;
};

/** The patch for a chosen style: Plain sets `line` to `undefined`, which `applyOp` stores as no `line` key at all. */
export const linePatch = (choice: LineChoice): ShapePatch => ({ line: choice === "plain" ? undefined : choice });

/** Anything Inspect can write: a box's fields, or a connector's. */
export type ShapePatch = Partial<Omit<BoxShape, "kind">> & Partial<Omit<Connector, "kind">>;

/**
 * One update per shape that the patch would change: nothing is written for a shape that already has these values, and a
 * shape takes only the fields its kind has (a fill picked for a mixed selection leaves the connectors in it alone).
 */
export function patchOps(doc: Doc, ids: readonly ShapeId[], patch: ShapePatch): DocOp[] {
  const ops: DocOp[] = [];
  for (const id of new Set(ids)) {
    const s = doc.get(id);
    if (!s) continue;
    const now = s as unknown as Record<string, unknown>, want = patch as Record<string, unknown>;
    // A line with no colour could not be seen or picked again, so "None" leaves a connector as it is.
    const changed = Object.keys(want).filter((k) => hasField(s, k) && now[k] !== want[k] && !(s.kind === "connector" && k === "stroke" && want[k] === "none"));
    if (!changed.length) continue;
    const p: Record<string, unknown> = {};
    for (const k of changed) p[k] = want[k];
    ops.push({ op: "update", id, patch: p as Partial<Shape> });
  }
  return ops;
}

// ------------------------------------------------------------------ comments pinned to a shape

/** The frame a comment on `id` belongs to: the shape itself when it is a frame, else the nearest frame it sits in. */
export function frameOf(doc: Doc, tree: Pick<Tree, "parents">, id: ShapeId): ShapeId | null {
  if (doc.get(id)?.kind === "frame") return id;
  const seen = new Set<ShapeId>();
  for (let p = tree.parents.get(id); p && p !== "root" && !seen.has(p); p = tree.parents.get(p)) {
    seen.add(p);
    if (doc.get(p)?.kind === "frame") return p;
  }
  return null;
}

/** Where a thread's marker sits: on its pinned shape while that shape is on the canvas, else on its frame. */
export const pinOf = (v: Pick<ThreadView, "value">, exists: (id: ShapeId) => boolean): ShapeId =>
  v.value.shape && exists(v.value.shape) ? v.value.shape : v.value.frame;

/** A pin may outlive its original frame if a teammate moved the pinned shape first. */
function visiblePin(v: ThreadView, exists: (id: ShapeId) => boolean): ShapeId | null {
  const at = pinOf(v, exists);
  return v.orphan && at === v.value.frame ? null : at;
}

/** `tally` (feedback.ts), with threads pinned to a shape counted on that shape. */
export function pinTally(views: readonly ThreadView[], exists: (id: ShapeId) => boolean): Map<ShapeId, FrameTally> {
  const out = new Map<ShapeId, FrameTally>();
  for (const v of views) {
    const at = visiblePin(v, exists);
    if (at === null) continue;
    const t = out.get(at) ?? { open: 0, total: 0 };
    t.total++;
    if (v.pending || !v.value.resolved) t.open++;
    out.set(at, t);
  }
  return out;
}

/** The threads whose marker is on `id`: for a frame, the ones on the frame itself; for a shape, the ones pinned to it. */
export function threadsAt(views: readonly ThreadView[], id: ShapeId, exists: (id: ShapeId) => boolean): ThreadView[] {
  return views.filter((v) => visiblePin(v, exists) === id);
}
