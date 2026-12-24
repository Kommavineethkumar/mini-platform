// The film: a board explained by itself, beside the agent that works on it (Live board, Labs). The Agent writes a few plain scenes
// (`doc.film`, @mini/boardkit film.ts); this is how they play. One scene is one line said, one place on the board and, where seeing
// helps, one drawing. Nothing here touches the board or the page: BoardFilm.tsx shows it and useFilm.ts moves the view.
import type { Said, Scene } from "@mini/boardkit";
import { fitViewport } from "./fit";
import type { Rect, ShapeId } from "./model";
import type { RunNow } from "./run";
import type { Viewport } from "./tools";

/** A task's film with where its cards are, as the board on screen has it. */
export interface LiveFilm {
  task: string; title: string; active: boolean;
  scenes: Scene[]; said: Said[];
  frame: ShapeId;
  /** A card's or a step's id to its shape. */
  shapes: Record<string, ShapeId>;
  /** The cables between them, in the order they were drawn. */
  cables?: { from: string; to: string; shape: ShapeId }[];
  /** How the run stands, on a chat's own board. */
  now?: { at: number; now: RunNow };
}

/** How the person wants it told. `simple`: everyday words where the Agent gave them. `deep`: one level further down, every time. */
export interface Telling { simple: boolean; deep: boolean }

/** What is said in a scene, the way the person wants it. */
export function line(s: Scene, how: Telling): string {
  const say = how.simple ? s.simple ?? s.say : s.say;
  return how.deep && s.more ? `${say} ${s.more}` : say;
}

/** How long a text takes to read, in ms. A letter of a script without spaces says as much as a few letters of one with them. */
export function readMs(text: string): number {
  const dense = text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length ?? 0;
  return Math.round(2200 + ((text.length - dense) / 15 + dense / 5) * 1000);
}
/** How long a scene stays: its words, and a moment more to look at a drawing. */
export const sceneMs = (s: Scene, how: Telling): number => readMs(line(s, how)) + (s.closeup || s.diagram || s.code ? 1500 : 0);

/** The shapes a scene is about. None: the whole picture. */
export function shapesOf(f: Pick<LiveFilm, "shapes">, show: readonly string[] | undefined, has: (id: ShapeId) => boolean): ShapeId[] {
  return (show ?? []).flatMap((id) => (Object.hasOwn(f.shapes, id) && has(f.shapes[id]) ? [f.shapes[id]] : []));
}

/**
 * Where a film that has changed goes on: the scene that was showing, or the one about the same card, or the same place in the row.
 * The Agent writes while the person watches, so this happens in the middle of a scene.
 */
export function resume(before: readonly Scene[], at: number, now: readonly Scene[]): number {
  const was = before[at];
  if (!was || !now.length) return 0;
  const same = now.findIndex((s) => s.id === was.id);
  if (same >= 0) return same;
  const card = was.show?.[0], about = card ? now.findIndex((s) => s.show?.includes(card)) : -1;
  return about >= 0 ? about : Math.min(at, now.length - 1);
}

export interface Stage { w: number; h: number; /** What the bubble and the box take at the foot. */ dock: number }
/** Below this a drawing would be too small to read: it is then in the article only. */
const LEAST = 130, GAP = 16, EDGE = 20;
const CARD_ZOOM = 1.5;

/** Where a scene's drawing goes on the stage, and what is left for its cards. `ratio`: the drawing's height for each unit of width. */
export function stageFor(s: Stage, ratio: number | null): { cards: Rect; figure: Rect | null } {
  const h = Math.max(80, s.h - s.dock - EDGE), all = { x: 0, y: 0, w: s.w, h };
  if (!ratio || s.h - s.dock < 260) return { cards: all, figure: null };
  const beside = s.w >= 820, room = beside ? { w: s.w * 0.58 - EDGE, h: h - EDGE } : { w: s.w - 2 * EDGE, h: h * 0.62 - GAP };
  const w = Math.min(620, room.w, room.h / ratio), fh = w * ratio;
  if (w < 220 || fh < Math.min(LEAST, 220 * ratio)) return { cards: all, figure: null };
  return beside
    ? { cards: { x: 0, y: 0, w: s.w - w - EDGE - GAP, h }, figure: { x: s.w - EDGE - w, y: Math.max(EDGE, (h - fh) / 2 + EDGE / 2), w, h: fh } }
    : { cards: { x: 0, y: 0, w: s.w, h: h - fh - GAP }, figure: { x: (s.w - w) / 2, y: h - fh, w, h: fh } };
}

/** The view that shows `box` (a place on the board) inside `place` (a part of the stage). */
export function aim(box: Rect, place: Rect, zoom: { min: number; max: number }): Viewport {
  const v = fitViewport(box, { width: place.w, height: place.h, pad: Math.min(40, place.w / 8, place.h / 8), zoomMin: zoom.min, zoomMax: Math.min(CARD_ZOOM, zoom.max) });
  return { zoom: v.zoom, x: v.x - place.x / v.zoom, y: v.y - place.y / v.zoom };
}

/** Something the person said that needs no agent: how to tell it, or where to go. */
export type Heard = "simpler" | "deeper" | "usual" | "pause" | "play" | "again" | "next" | "back" | "read" | "watch" | "weighed" | "source";
const HEARD: readonly [Heard, RegExp][] = [
  ["simpler", /^(make it |say it |explain (it|this) |in )?(simpl(er|y|e)|easier|plain(er)?( words)?|everyday words)( please)?$/],
  ["deeper", /^(go |tell me |show me |a level )?(deep(er)?|more( detail)?s?|lower level|under the hood)( please)?$/],
  ["usual", /^(back to )?(normal|usual|less( detail)?|not so deep)$/],
  ["pause", /^(pause|stop|wait|hold on)( the film| it)?$/],
  ["play", /^(play|go on|continue|resume|carry on)$/],
  ["again", /^(again|from the (start|beginning|top)|start over|replay|restart)$/],
  ["next", /^(next|skip)( one| this)?$/],
  ["back", /^(back|previous|go back)$/],
  ["read", /^(let me read( it)?|read( it)?|article|as (an )?article|text)$/],
  ["watch", /^(watch( it)?|film|movie|as (a )?(film|movie))$/],
  ["weighed", /^(what else (did you (consider|weigh|think of))?|alternatives|other options|why not something else)$/],
  ["source", /^(source|sources|where is that from|says who)$/],
];
/** The command in what was typed, if it is one and nothing else: anything longer is for the agent. */
export function heard(text: string): Heard | null {
  const t = text.trim().toLowerCase().replace(/[.!?\s]+$/, "").replace(/\s+/g, " ");
  return HEARD.find(([, r]) => r.test(t))?.[0] ?? null;
}

/** What the person typed on the board, as the Agent is told it: where it was said, and about which card. */
export function toBoard(text: string, about: { id: string; title: string } | null, scene: Scene | null): string {
  const where = about ? `, about "${about.title}" (${about.id})` : scene?.title ? `, while it showed "${scene.title}"` : "";
  return `To the board${where}: ${text.trim()}`;
}

/** The parts of the article: a scene without a title of its own goes on under the one before it. */
export function sections(scenes: readonly Scene[]): { title?: string; scenes: Scene[] }[] {
  const out: { title?: string; scenes: Scene[] }[] = [];
  for (const s of scenes) {
    if (s.title || !out.length) out.push({ ...(s.title ? { title: s.title } : {}), scenes: [s] });
    else out[out.length - 1].scenes.push(s);
  }
  return out;
}
