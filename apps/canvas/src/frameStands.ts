// Where a frame stands: on a board a team works on together, whoever may edit it says of a frame "Working on it", "Ready to look at"
// or "Agreed", and everyone there sees it beside the frame's name (FrameState.tsx).
//
// It is kept in a room of its own beside the board (`besideBoard`), as the task links are (boardTasks.ts), and not in the frame: a copy
// of a frame has not been agreed, and an older Canvas that writes the frame does not lose it.
//
// "Ready to look at" and "Agreed" are about the frame as it was then, so they are kept with a short print of what was in it. When what
// is in it is something else now, the mark says so; when it is put back, it does not. Pure: no DOM, no host.
import type { CollabEntry } from "@mini/sdk";
import { withoutVotes } from "./handoff";
import { attached, isBox, isConnector, isShapeId, type Doc, type End, type Shape, type ShapeId } from "./model";

export const STATES_ROOM = "canvas-states";
/** In the order of a frame's own way. */
export const FRAME_STATES = ["working", "ready", "agreed"] as const;
export type FrameState = (typeof FRAME_STATES)[number];
export const STATE_WORDS: Readonly<Record<FrameState, string>> = { working: "Working on it", ready: "Ready to look at", agreed: "Agreed" };
export const STATE_ICON: Readonly<Record<FrameState, string>> = { working: "edit", ready: "eye", agreed: "check" };
/** The mark of a frame that was edited since. Work in progress changes all the time, so "Working on it" has none. */
export const CHANGED_WORDS: Readonly<Record<FrameState, string>> = { working: STATE_WORDS.working, ready: "Changed since ready", agreed: "Changed since agreed" };
export const CHANGED_ICON = "history";
export const STILL_WORDS: Readonly<Record<FrameState, string>> = { working: STATE_WORDS.working, ready: "Still ready to look at", agreed: "Still agreed" };

const MAX_NAME = 120, MAX_ID = 200, MAX_PRINT = 40;

export interface FrameStateValue {
  kind: "frame-state";
  state: FrameState;
  /** Who said so, as they were called then, and when (ms). Kept here and not read from the entry, so Undo puts back who said it before. */
  by: { id: string; name: string };
  at: number;
  /** What was in the frame then (`framePrint`). */
  print?: string;
}
export type FrameStateEntry = Pick<CollabEntry<FrameStateValue>, "id" | "value" | "seq" | "pending">;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Why a value cannot be kept, or null: what does not fit is refused on the way out and left out on the way in. */
export function stateProblem(id: string, value: unknown): string | null {
  const v = rec(value), by = rec(v?.by);
  if (!isShapeId(id) || v?.kind !== "frame-state") return "not where a frame stands";
  if (!FRAME_STATES.includes(v.state as FrameState)) return "a frame is working, ready or agreed";
  if (!by || typeof by.id !== "string" || !by.id || by.id.length > MAX_ID || typeof by.name !== "string" || by.name.length > MAX_NAME) return "by is who said so: {id, name}";
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) return "at is a time in milliseconds";
  return v.print === undefined || (typeof v.print === "string" && v.print.length > 0 && v.print.length <= MAX_PRINT) ? null : "print is a short text";
}

// ------------------------------------------------------------------ what is in a frame

/** Written before each print: another way of reading a frame gets another number, and a print of a way not known here says nothing. */
const PRINT_WAY = "1:";
/** 53 bits of a text (cyrb53): two frames on one board that differ do not meet in it by accident. */
function hash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** The same words for the same thing, whatever order its keys were written in. */
const steady = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => { const o = rec(x); return o ? Object.fromEntries(Object.entries(o).sort(([p], [q]) => (p < q ? -1 : 1))) : x; }) ?? "";
/** A shape taken out and put back lands a hair off: that is not a change. */
const near = (n: number): number => Math.round(n * 10) / 10 || 0;
const endOf = (e: End): unknown[] => (attached(e) ? [e.shape, e.side] : [near(e.x), near(e.y)]);

/** The parts of a style that are not plain (drawStyle.ts). A shape nobody styled reads as it did before there were any. */
const styled = (parts: readonly unknown[]): unknown[] => (parts.some((v) => v !== undefined) ? [parts.map((v) => v ?? null)] : []);

/**
 * What a person sees of one shape in the frame. Left out: what Canvas and other apps keep on a shape for themselves (its source, a
 * lock, speaker notes, marks of Builder and Creative), its place among the others from front to back, and dots given in a vote.
 */
function seen(s: Shape): unknown {
  if (isConnector(s)) return [s.kind, s.parent.id, endOf(s.from), endOf(s.to), s.route, s.fromHead, s.toHead, s.stroke, s.line ?? "", s.text ?? "", s.labelAt ?? 0.5, s.cable ?? "", s.hidden === true, ...styled([s.curve, s.fromMark, s.toMark, s.weight, s.dash])];
  if (!isBox(s)) { const { parent, ...own } = s; return [parent.id, own]; }
  const { made: _made, ...card } = rec(s.card) ?? {};
  return [s.kind, s.parent.id, near(s.x), near(s.y), near(s.w), near(s.h), near(s.rot), s.fill, s.stroke, s.kind === "sticky" ? withoutVotes(s.text ?? "") : s.text ?? "", s.clip === true, s.hidden === true, card, s.thing ?? null, ...(s.kind === "table" ? [s.table ?? null] : []), ...(s.kind === "drawing" ? [s.ink ?? null] : []), ...styled([s.weight, s.dash, s.corners, s.sheer, s.shadow])];
}
/** A shape is never changed in place, so each is read once however often the board changes. */
const read = new WeakMap<Shape, string>();
const printOf = (s: Shape): string => { let p = read.get(s); if (p === undefined) { p = hash(steady(seen(s))); read.set(s, p); } return p; };

/**
 * What is in a frame, in a few characters: its name, size and look, and every shape in it at any depth. Where the frame itself stands
 * on the board is not part of it, so moving it changes nothing.
 */
export function framePrint(doc: Doc, children: ReadonlyMap<ShapeId | "root", readonly ShapeId[]>, frame: ShapeId): string | null {
  const f = doc.get(frame);
  if (!isBox(f) || f.kind !== "frame") return null;
  const parts: string[] = [], went = new Set<ShapeId>([frame]);
  const walk = (id: ShapeId) => {
    for (const kid of children.get(id) ?? []) {
      const s = doc.get(kid);
      if (!s || went.has(kid)) continue;
      went.add(kid);
      parts.push(`${kid}=${printOf(s)}`);
      walk(kid);
    }
  };
  walk(frame);
  parts.sort();
  return PRINT_WAY + hash([steady([near(f.w), near(f.h), f.fill, f.stroke, f.text ?? "", f.clip === true]), ...parts].join("|"));
}

/** Whether the frame is not as it was when this was said. A state without a print, or with one read another way, is taken as it stands. */
export const changedSince = (v: Pick<FrameStateValue, "state" | "print">, print: string | null): boolean =>
  v.state !== "working" && !!print && !!v.print?.startsWith(PRINT_WAY) && v.print !== print;

// ------------------------------------------------------------------ the words

/** What the teammates who were asked to look said (frameLooks.ts), in short and in full; `mine`: it waits for me. */
export interface ShownLook { words: string; says: string; icon: string; faces: readonly string[]; mine: boolean }
export interface ShownState { frame: ShapeId; name: string; state: FrameState; changed: boolean; /** "You" for me. */ who: string; at: number; look?: ShownLook }
/** What was said of the frame before it changed is not what it says now, but a look somebody still owes is. */
const lookOf = (s: Pick<ShownState, "changed" | "look">): ShownLook | undefined => (s.look && (!s.changed || s.look.mine) ? s.look : undefined);
export const shownWords = (s: Pick<ShownState, "state" | "changed" | "look">): string => lookOf(s)?.words ?? (s.changed ? CHANGED_WORDS : STATE_WORDS)[s.state];
export const shownIcon = (s: Pick<ShownState, "state" | "changed" | "look">): string => lookOf(s)?.icon ?? (s.changed ? CHANGED_ICON : STATE_ICON[s.state]);
export const shownFaces = (s: Pick<ShownState, "changed" | "look">): readonly string[] => lookOf(s)?.faces ?? [];
/** Who said it and when, for the mark's tooltip and its name: "Agreed. Priya, 2h ago. Changed since then." */
export const stateSentence = (s: ShownState, when: string): string => `${STATE_WORDS[s.state]}. ${s.who}, ${when}.${s.changed ? " Changed since then." : ""}${s.look ? ` ${s.look.says}.` : ""}`;

/** The list: the frames to look at first, then those in work, then those agreed; in each, those that wait for me, then the ones changed since, then by name. */
export const LIST_ORDER: readonly FrameState[] = ["ready", "working", "agreed"];
export const groupStates = (all: readonly ShownState[]): { state: FrameState; frames: ShownState[] }[] =>
  LIST_ORDER.map((state) => ({ state, frames: all.filter((s) => s.state === state).sort((a, b) => Number(!!b.look?.mine) - Number(!!a.look?.mine) || Number(b.changed) - Number(a.changed) || a.name.localeCompare(b.name, undefined, { numeric: true })) })).filter((g) => g.frames.length > 0);

/** The most the team's "What changed" keeps of one line (`DID_MAX` in the SDK's types). */
const DID_MAX = 60;
/** What the team is told, after the person's name. Null for "Working on it", which nobody needs to come and look at. */
export function didWords(state: FrameState, name: string): string | null {
  if (state === "working") return null;
  const [before, after] = state === "ready" ? ["said “", "” is ready to look at"] : ["marked “", "” as agreed"], room = DID_MAX - before.length - after.length;
  const one = name.replace(/\s+/g, " ").trim();
  return `${before}${one.length > room ? `${one.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : one}${after}`;
}

// ------------------------------------------------------------------ beside the frame's name

/** On screen, in pixels: a frame narrower than this has no room for a mark beside its name; the list still has it. */
export const MARK_MIN_WIDTH = 72;
/** `extra`: what is drawn between the name and the mark (a tally, tallies.ts). */
export const markFits = (frameWidth: number, extra = 0): boolean => frameWidth >= MARK_MIN_WIDTH + extra;
/** What a mark takes at the least: its icon, the gap before it, and the frame's own corner, where a comment marker and a handle are. */
const ICON = 18, GAP = 6, CORNER = 14;
/** The least that is left of a name. */
const NAME_MIN = 24;
/** How far the name of a frame with a mark may go, so the two never overlap (render.ts). */
export const nameLimit = (frameWidth: number, extra = 0): number => Math.max(NAME_MIN, frameWidth - ICON - GAP - CORNER - extra);
/** Where the mark goes after `used` pixels of name, and whether its words, `words` wide with their icon, fit before the corner. */
export const markSpot = (frameWidth: number, used: number, words: number): { left: number; small: boolean } =>
  ({ left: used + GAP, small: used + GAP + words > frameWidth - CORNER });
