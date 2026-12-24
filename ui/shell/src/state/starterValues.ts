// How each app keeps what a starter set makes (docs/design/project-starters.md): a plan's items as the entries of the shared rooms of
// Notes, Schedule and Canvas, and the links Board keeps from a task to a note or a canvas. Pure. The apps' own checks are run over
// all of it in starterValues.test.ts, so a change to what an app takes is found there and not in a team's workspace.
import { between } from "../../../../apps/canvas/src/fractional";
import { linkOf, stored } from "../../../../apps/teamboard/src/linkedWork";
import type { PlanItem } from "./starterSets";

export type Of<K extends PlanItem["kind"]> = Extract<PlanItem, { kind: K }>;
export interface Entry { id: string; value: unknown }
export interface Person { id: string; name: string }

const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";
export const randomWord = (n: number): string => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => B36[b % 36]).join("");

/** Notes: the id as Notes makes one. `at` orders the list, newest first, so the first note is given the latest time. */
export function noteEntry(p: Of<"note">, at: number): Entry {
  const id = `n_${at.toString(36)}${randomWord(4)}`;
  return { id, value: { id, text: p.text, pinned: false, createdAt: at, updatedAt: at } };
}

/** Schedule: hosted by the person who made it, with nobody invited yet. */
export function eventEntry(p: Of<"event">, host: Person): Entry {
  const { type: kind, start, end, notes, repeat, every, count, until, title } = p;
  return { id: crypto.randomUUID(), value: { title, kind, start, end, host, attendees: [], ...(notes ? { notes } : {}), ...(repeat ? { repeat, ...(every ? { every } : {}), ...(count ? { count } : {}), ...(until ? { until } : {}) } : {}) } };
}

// ---------------------------------------------------------------- the canvas

const STICKY = 160, GAP = 24, HEAD = 40, COL_W = STICKY + 2 * GAP + 40, COL_GAP = 32;
/** The colour of a column: what is known, what is open, what comes next. */
const FILLS = ["accent", "progress", "ok"] as const;
/** The space kept to what is on the canvas already. */
const APART = 64;

/** What is on the canvas now: its entries, and whether shapes in a frame are placed from the frame (`coords` in Canvas's collab.ts). */
export interface CanvasNow { entries: Record<string, { value?: unknown; seq?: number; tomb?: boolean }>; arrangement: Record<string, unknown> }
export interface CanvasPlan { entries: Entry[]; /** The columns, to open the canvas at. */ frames: string[]; /** Written first on an empty canvas. */ marker?: { key: string; value: unknown } }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The layout beside what is there, never on top of it: a title, and a frame of sticky notes for each column. */
export function canvasEntries(p: Of<"board">, now: CanvasNow): CanvasPlan {
  const there = Object.values(now.entries).filter((e) => e.tomb !== true).map((e) => e.value).filter(isObj);
  const tops = there.filter((s) => isObj(s.parent) && s.parent.id === "root");
  const boxes = tops.filter((s) => fin(s.x) && fin(s.y) && fin(s.w)) as unknown as { x: number; y: number; w: number }[];
  const x = boxes.length ? Math.round(Math.max(...boxes.map((b) => b.x + b.w)) + APART) : 0;
  const y = boxes.length ? Math.round(Math.min(...boxes.map((b) => b.y))) : 0;
  const coords = now.arrangement.coords, relative = !there.length || (isObj(coords) && fin(coords.relativeAfter));
  const front = tops.map((s) => (s.parent as { pos?: unknown }).pos).filter((v): v is string => typeof v === "string").reduce<string | null>((a, b) => (a === null || b > a ? b : a), null);
  const client = randomWord(12);
  let n = 0, last = front;
  const id = () => `${client}:${++n}`;
  const top = () => { last = between(last, null); return { id: "root", pos: last }; };
  const w = p.columns.length * COL_W + (p.columns.length - 1) * COL_GAP;
  const entries: Entry[] = [{ id: id(), value: { kind: "text", parent: top(), x, y, w, h: HEAD, rot: 0, fill: "none", stroke: "none", text: p.title } }];
  const rows = Math.max(1, ...p.columns.map((c) => c.stickies.length)) + 1, frames: string[] = [];
  p.columns.forEach((c, i) => {
    const frame = id(), fx = x + i * (COL_W + COL_GAP), fy = y + HEAD + GAP;
    frames.push(frame);
    entries.push({ id: frame, value: { kind: "frame", parent: top(), x: fx, y: fy, w: COL_W, h: rows * (STICKY + GAP) + GAP, rot: 0, fill: "neutral", stroke: "neutral", text: c.title } });
    let pos: string | null = null;
    c.stickies.forEach((text, r) => {
      pos = between(pos, null);
      const sx = (COL_W - STICKY) / 2, sy = GAP + r * (STICKY + GAP);
      entries.push({ id: id(), value: { kind: "sticky", parent: { id: frame, pos }, x: relative ? sx : fx + sx, y: relative ? sy : fy + sy, w: STICKY, h: STICKY, rot: 0, fill: FILLS[i % FILLS.length], stroke: "none", ...(text ? { text } : {}) } });
    });
  });
  return { entries, frames, ...(there.length || isObj(coords) ? {} : { marker: { key: "coords", value: { relativeAfter: 0 } } }) };
}

// ---------------------------------------------------------------- Board's links

/** What a task links to: the first note and, for some, the canvas. */
export interface Linkable { note?: { id: string; title: string }; canvas?: { frames: string[]; title: string } }
export function linkEntries(tasks: readonly { id: string; canvas?: true }[], to: Linkable, at: number): Entry[] {
  return tasks.flatMap((t) => [
    to.note ? linkOf(t.id, { from: "notes", title: to.note.title, back: { noteId: to.note.id } }, at) : null,
    t.canvas && to.canvas ? linkOf(t.id, { from: "canvas", title: to.canvas.title, back: { go: to.canvas.frames.join(",") } }, at + 1) : null,
  ]).filter((l) => l !== null).map((l) => ({ id: l.key, value: stored(l) }));
}
