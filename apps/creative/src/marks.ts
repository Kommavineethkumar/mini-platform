// Session marks (Labs): every session gets a small face of its own, a field of glyphs drawn from its id in the shape
// language of its kind, so a long list of sessions reads at a glance and a session is recognised before its title is read.
// The idea comes from vibrant.design's "ASCII Glow Focus Cards" by Sean Galt
// (https://vibrant.design/feed/kratz70-ascii-glow-focus-cards), dark cards whose generated glyph art glows above a mono
// line of facts. Nothing is copied. What is Mini's own:
// - the mark is a mirrored 5 by 5 field, seeded by the session, so two sessions seldom look alike and a session always looks
//   the same, on every device;
// - each kind has its own glyphs (a brainstorm sparks, a meeting is rings, a build is blocks, a review is lines), in the
//   kind's colour the list already uses;
// - the mark fills in as the board does: one glyph lights for each card, so an empty session is an unlit outline and a
//   busy one is a full, glowing face. The session's own header lights a glyph the moment a card lands, and the list shows
//   each session as full as it was when this person last looked (kept on this device);
// - the mark tells time without words: a session still to come is faint, a live one twinkles, a finished one is still.
//   The words beside it (Live, the time) stay, so the mark is never the only signal.
import type { Kind } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const MARKS_SETTING = "labsMarks";
/** The lab is on only when the setting is exactly `true`. */
export function marksLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[MARKS_SETTING] === true;
}

export type GlyphShape = "dot" | "spark" | "ring" | "block" | "half" | "line";

/** One glyph of a mark, in a 40 by 40 box. `cell` names the glyph and its mirror image (0 to 14), `order` is when it
 *  lights as cards arrive (0 lights with the first card). */
export interface Glyph { x: number; y: number; shape: GlyphShape; size: 1 | 2 | 3; cell: number; order: number }

/** How many glyphs a mark can light: the cells of its left half and middle column, each lit together with its mirror. */
export const MARK_CELLS = 15;
const SIDE = 5;
const STEP = 8;

/** Each kind's glyphs. The first is the kind's main glyph and comes up most often. */
export const KIND_GLYPHS: Record<Kind, readonly [GlyphShape, GlyphShape]> = {
  brainstorm: ["spark", "dot"],
  meeting: ["ring", "dot"],
  build: ["block", "half"],
  review: ["line", "dot"],
};

/** FNV-1a, 32 bits: a stable number from a string. */
export function hashOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A small seeded random source (mulberry32): the same seed gives the same numbers everywhere. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A session's mark: the same session and kind always give the same glyphs. */
export function markOf(session: string, kind: Kind): Glyph[] {
  const rand = seeded(hashOf(`${kind}:${session}`));
  const [main, other] = KIND_GLYPHS[kind];
  const order = Array.from({ length: MARK_CELLS }, (_, i) => i);
  // Fisher-Yates, so the cards light the face in an order of its own rather than row by row.
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  const glyphs: Glyph[] = [];
  for (let cell = 0; cell < MARK_CELLS; cell++) {
    const row = Math.floor(cell / 3);
    const col = cell % 3;
    const shape = rand() < 0.62 ? main : other;
    const size = (1 + Math.floor(rand() * 3)) as 1 | 2 | 3;
    const at = order.indexOf(cell);
    const y = STEP / 2 + row * STEP;
    glyphs.push({ x: STEP / 2 + col * STEP, y, shape, size, cell, order: at });
    if (col < 2) glyphs.push({ x: STEP / 2 + (SIDE - 1 - col) * STEP, y, shape, size, cell, order: at });
  }
  return glyphs;
}

/** How many of a mark's cells are lit for a board of `cards` cards: one for each card, up to the whole face. A session
 *  this person has never looked at (`undefined`) shows its whole face. */
export function litCount(cards: number | undefined): number {
  if (cards === undefined || !Number.isFinite(cards)) return MARK_CELLS;
  return Math.max(0, Math.min(MARK_CELLS, Math.floor(cards)));
}

/** On now, by the same rule the list uses for its first section: it has started and not yet ended. */
export function onNow(s: { starts?: number; ends?: number }, now: number): boolean {
  return s.starts !== undefined && s.ends !== undefined && s.starts <= now && now < s.ends;
}

/** Where a session is in time, for the mark: still to come, on now, over, or with no times at all. */
export type MarkWhen = "soon" | "live" | "over" | "still";
export function markWhen(s: { starts?: number; ends?: number }, now: number, on: boolean): MarkWhen {
  if (on) return "live";
  if (s.starts !== undefined && s.starts > now) return "soon";
  if (s.ends !== undefined && s.ends <= now) return "over";
  return "still";
}

/** Where this device keeps how many cards each session had when this person last looked. */
export const MARKS_KEY = "mini.creative.marks";
/** How many sessions it keeps: the ones looked at most recently. */
export const MARKS_KEPT = 80;

type Kept = Record<string, [cards: number, at: number]>;

function readKept(): Kept {
  try {
    const raw = localStorage.getItem(MARKS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Kept) : {};
  } catch { return {}; /* storage is off or the value is not ours: start afresh */ }
}

/** The number of cards a session had when this person last looked at it here, if they have. */
export function rememberedCards(session: string): number | undefined {
  const v = readKept()[session];
  return Array.isArray(v) && typeof v[0] === "number" && Number.isFinite(v[0]) && v[0] >= 0 ? v[0] : undefined;
}

/** Keeps how many cards a session has, for its mark on the list. Only the most recent sessions are kept. */
export function rememberCards(session: string, cards: number, at: number): void {
  if (!Number.isFinite(cards) || cards < 0) return;
  const kept = readKept();
  const was = kept[session];
  if (Array.isArray(was) && was[0] === cards) return;
  kept[session] = [Math.floor(cards), at];
  const ids = Object.keys(kept);
  if (ids.length > MARKS_KEPT) {
    ids.sort((a, b) => (kept[b]?.[1] ?? 0) - (kept[a]?.[1] ?? 0));
    for (const id of ids.slice(MARKS_KEPT)) delete kept[id];
  }
  try { localStorage.setItem(MARKS_KEY, JSON.stringify(kept)); } catch { /* no storage: the list shows each whole face */ }
}
