// What Canvas is handed: a drawing, or some lines (docs/design/cross-app-flow.md, "Code from the Editor"). View params under `fromEditor`,
// read there by apps/canvas/src/codemap/arrive.ts. It goes on the person's press, and says which board it is for.
import { parseSource } from "@mini/sdk";
import type { KeptLines } from "../codenotes/send";
import { CANVAS_APP } from "../handOff";
import { type Ask, type Drawing, many, nameOf } from "./model";

/** Lines on a card: Canvas keeps 4,000 characters in a shape, its name and place among them. */
export const MAX_CARD_CHARS = 3_200;
/** Where it goes: a board of the person's own (`last`: the one code went to before), or the board of this workspace or project. */
export type Goal = "own" | "last" | "here";
export interface LastBoard { board: string; title: string }

const letters = (n: number): string => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join("");
/** A name for a new board of one's own, as Canvas names them. */
export const newBoard = (): string => `canvas.copy.${crypto.randomUUID()}`;

/** The name of the board a map gets when it has one to itself. */
export const boardTitle = (ask: Ask): string => `Map of ${nameOf(ask.path) || "the folder"}`;
export const summary = (d: Drawing): string => {
  const cards = d.cards.filter((c) => c.as !== "outside").length;
  return `${d.byFolder ? many(cards, "folder") : many(cards, "file")}, ${many(d.arrows.length, "arrow")}${d.circles ? `, ${many(d.circles, "circle")}` : ""}`;
};
/** The name on the map's frame, short enough to stand over it: what it is, and the circles in it. */
export const frameName = (ask: Ask, d: Drawing): string => `${ask.kind === "file" ? d.title : `${nameOf(ask.path) || "The folder"}, ${many(d.files, "file")}`}${d.circles ? ` · ${many(d.circles, "circle")}` : ""}`;

const params = (title: string, own: LastBoard | null, what: Record<string, unknown>) => ({
  app: CANVAS_APP, view: "main", slot: "pane" as const,
  params: { fromEditor: { v: 1, id: letters(16), at: Date.now(), title, ...(own ? { own } : {}), ...what } },
});

export function mapToCanvas(ask: Ask, d: Drawing, own: LastBoard | null) {
  const box = ({ x, y, w, h, tint }: { x: number; y: number; w: number; h: number; tint: string }) => ({ x, y, w, h, tint });
  return params(frameName(ask, d), own, { map: {
    w: d.w, h: d.h, ...(d.byFolder ? {} : { of: ask }),
    frames: d.frames.map((f) => ({ ...box(f), name: f.title })),
    cards: d.cards.map((c) => ({ ...box(c), as: c.as, name: c.title, sub: c.sub, frame: c.frame, ...(c.main ? { main: true } : {}), ...(c.as === "file" ? { source: parseSource({ kind: "file", path: c.path, line: 1, title: "" }) } : {}) })),
    arrows: d.arrows.map((a) => ({ from: a.from, to: a.to, via: a.via, ...(a.circle ? { circle: true } : {}), ...(a.both ? { both: true } : {}) })),
  } });
}

const span = ({ line, to }: Pick<KeptLines, "line" | "to">): string => (to > line ? `lines ${line}–${to}` : `line ${line}`);
export const linesTitle = (path: string, part?: string): string => part || nameOf(path);
/** Why these lines can't go on a card, in words, or null when they can. */
export const tooMuch = (kept: KeptLines): string | null => (kept.text.length > MAX_CARD_CHARS || !kept.text ? "Too much for one card. Select fewer lines" : null);
export function linesToCanvas(path: string, kept: KeptLines, part: string | undefined, own: LastBoard | null) {
  return params(linesTitle(path, part), own, { lines: {
    place: `${path}, ${span(kept)}`, short: `${nameOf(path)}, ${span(kept)}`, text: kept.text,
    source: parseSource({ kind: "file", path, line: kept.line, to: kept.to, title: part }),
  } });
}
