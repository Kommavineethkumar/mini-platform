// Find on the board (Mod+F; it began in Labs, so its setting is `labsFind`): type a word once and every shape that holds it lights up,
// the rest of the board steps back, and the view glides from one match to the next in the order you read them. The
// bar says how many there are and which frame the current one sits in, and `Select all` turns the matches into a
// selection, so they can be lined up, recoloured or moved together. It only reads the board: nothing is written until
// you act on the selection.
//
// The search is forgiving the way a person is: case, accents and runs of spaces are ignored, and a shape matches when
// its text holds the words you typed in that order (sticky notes, labels on shapes and lines, and frame names).
import { artName } from "./art";
import { wordsIn } from "./table";
import { isDrawn, isKnown, type Rect, type ShapeId } from "./model";
import { readRows } from "./lineup";
import type { Layout } from "./spatial";

/** Whether it is on: it is for everyone now, and only a person's own `false` (manifest setting `labsFind`) keeps it off. */
export const findLab = (settings: unknown): boolean =>
  !settings || typeof settings !== "object" || (settings as Record<string, unknown>).labsFind !== false;

/** The longest search kept; past it the extra letters are dropped. */
export const FIND_MAX = 200;
/** How far the view keeps a match from the stage's edges, in screen pixels. */
export const FIND_PAD = 48;
/** The band at the top of the stage the find bar covers: a match is never shown under it. */
export const FIND_BAR_CLEAR = 72;
/** Below this zoom text is too small to read, so a match is brought up to it. */
export const FIND_READABLE = 0.6;
/** How faint the shapes that do not match are drawn while finding. */
export const FIND_DIM = 0.28;
/** How long the board takes to step back or come forward when finding starts or ends. */
export const FIND_MS = 200;

/** Lower case, no accents, every run of spaces one space, trimmed. */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export interface FindMatch {
  id: ShapeId;
  /** Where the match shows on the board (the part a clipping frame leaves visible). */
  box: Rect;
}

/**
 * Every shape whose text holds `query`, in reading order (rows top to bottom, each row left to right). Shapes a
 * folded mind map or a clipping frame hides are left out, because the view could not show them.
 */
export function findMatches(layout: Pick<Layout, "doc" | "hidden" | "visible">, query: string): FindMatch[] {
  const q = foldText(query.slice(0, FIND_MAX));
  if (!q) return [];
  const items: (FindMatch & { x: number; y: number; w: number; h: number })[] = [];
  const hidden = layout.hidden;
  for (const [id, s] of layout.doc) {
    if (!isKnown(s) || !isDrawn(s) || hidden.has(id)) continue;
    const text = wordsIn(s) || artName(s);
    if (!text || !foldText(text).includes(q)) continue;
    const box = layout.visible(id);
    if (!box) continue;
    items.push({ id, box, x: box.x, y: box.y, w: box.w, h: box.h });
  }
  return readRows(items).flat().map(({ id, box }) => ({ id, box }));
}

/** The match to start on: the first one in reading order that is already in view, so the view does not jump; else the first. */
export function startIndex(matches: readonly FindMatch[], view: Rect): number {
  if (!matches.length) return -1;
  const i = matches.findIndex(({ box: b }) => b.x >= view.x && b.y >= view.y && b.x + b.w <= view.x + view.w && b.y + b.h <= view.y + view.h);
  return Math.max(0, i);
}

/** The next (or previous) match, going round at either end. */
export const stepIndex = (i: number, n: number, dir: 1 | -1): number => (n <= 0 ? -1 : (((i < 0 ? (dir > 0 ? -1 : 0) : i) + dir) % n + n) % n);

export interface View { x: number; y: number; zoom: number }
export interface StageSize { w: number; h: number; zoomMin: number; zoomMax: number }

/**
 * Where the view should go so `box` shows clear of the edges and the find bar, moving as little as it can: null when
 * it already shows at a readable size. A match that fits keeps the zoom and is brought to the middle; one too small to
 * read is zoomed up to a readable size; one too big for the stage is zoomed out until it fits.
 */
export function viewFor(vp: View, box: Rect, stage: StageSize): View | null {
  const w = Math.max(1, stage.w), h = Math.max(1, stage.h - FIND_BAR_CLEAR), pad = FIND_PAD;
  const fits = (z: number) => box.w * z <= w - pad * 2 && box.h * z <= h - pad * 2;
  const seen = {
    x: vp.x + pad / vp.zoom, y: vp.y + (FIND_BAR_CLEAR + pad) / vp.zoom,
    r: vp.x + (w - pad) / vp.zoom, b: vp.y + (stage.h - pad) / vp.zoom,
  };
  const inView = box.x >= seen.x && box.y >= seen.y && box.x + box.w <= seen.r && box.y + box.h <= seen.b;
  if (inView && vp.zoom >= FIND_READABLE - 1e-9) return null;
  let zoom = Math.max(FIND_READABLE, vp.zoom);
  if (!fits(zoom)) zoom = Math.min((w - pad * 2) / Math.max(1, box.w), (h - pad * 2) / Math.max(1, box.h));
  zoom = Math.min(stage.zoomMax, Math.max(stage.zoomMin, zoom));
  return { zoom, x: box.x + box.w / 2 - w / 2 / zoom, y: box.y + box.h / 2 - (FIND_BAR_CLEAR + h / 2) / zoom };
}

/** The frame a shape sits in, nearest first: null on the open board. */
export function matchFrame(layout: Pick<Layout, "doc" | "tree">, id: ShapeId): ShapeId | null {
  let at = layout.tree.parents.get(id);
  while (at && at !== "root") {
    if (layout.doc.get(at)?.kind === "frame") return at;
    at = layout.tree.parents.get(at);
  }
  return null;
}

/** "3 of 12", "12 matches" (none in view yet), "1 match", "No matches", or "" before anything is typed. */
export function countWords(index: number, n: number, typed: boolean): string {
  if (!typed) return "";
  if (n === 0) return "No matches";
  if (n === 1) return "1 match";
  return index < 0 ? `${n} matches` : `${index + 1} of ${n}`;
}

/** A short piece of the text round the first place it matches, for a screen reader to hear which shape it is on. */
export function snippet(text: string, query: string, room = 48): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= room) return flat;
  const q = foldText(query), at = Math.max(0, foldText(flat).indexOf(q));
  const start = Math.max(0, Math.min(at - Math.floor((room - q.length) / 2), flat.length - room));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + room).trim()}${start + room < flat.length ? "…" : ""}`;
}

/** What is said as the view lands on a match: "Match 3 of 12, in Retro: …the deploy went well…". */
export function matchWords(index: number, n: number, text: string, query: string, frame: string | null): string {
  const where = frame ? `, in ${frame}` : "";
  return `${n === 1 ? "The only match" : `Match ${index + 1} of ${n}`}${where}: ${snippet(text, query)}`;
}

/** What the board says after Select all: "Selected 12 matches. Line them up, recolour or move them together." */
export const selectWords = (n: number): string => (n === 1 ? "Selected the match." : `Selected ${n} matches.`);

/** What the draw loop is told while finding: the matches, the one in view, and when finding began or began to end. */
export interface FindLook {
  matches: ReadonlySet<ShapeId>;
  current: ShapeId | null;
  since: number;
  leaving: boolean;
}

/** Whether two sets of matches hold the same shapes. */
export const sameIds = (a: ReadonlySet<ShapeId>, b: ReadonlySet<ShapeId>): boolean => a.size === b.size && [...a].every((id) => b.has(id));

/** The rings drawn while finding, on top of any already lit: every match faintly, the one in view at full strength. */
export function findRings(base: ReadonlyMap<ShapeId, number> | null, look: FindLook, amount: number): Map<ShapeId, number> {
  const out = new Map(base ?? []);
  for (const id of look.matches) out.set(id, Math.max(out.get(id) ?? 0, (id === look.current ? 1 : 0.4) * amount));
  return out;
}

/** How far finding has eased in (or, leaving, back out), 0 to 1. */
export function findAmount(since: number, now: number, leaving: boolean, reduced: boolean): number {
  const t = reduced ? 1 : Math.min(1, Math.max(0, (now - since) / FIND_MS));
  return leaving ? 1 - t : t;
}
