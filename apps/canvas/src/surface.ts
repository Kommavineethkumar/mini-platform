// One surface (labs `surface`, a core setting the shell follows; CONTRACT § 5 "One surface"): a sticky on a board can be the
// same object as a note in Notes (and a card on the Team board's personal board). The shell keeps the link on this device, asks the canvas to take a note it is putting here
// (`surface.take`) and tells it the object's text (`surface.state`); the canvas keeps the sticky as an ordinary text shape,
// follows the object (surfaceSteps in @mini/types/oneSurface) and shows where else it lives. Only on a board on this device:
// a team board would carry the note's words to the team. Pure: no DOM, no host.
import { edgePos, isBox, type Doc, type Shape, type ShapeId, type Tree } from "./model";
import { TEXT_SIZE } from "./render";

export const NOTES_APP = "dev.mini.notes";
export const CANVAS_APP = "dev.mini.canvas";
/** What the canvas says when the person puts a sticky in Notes. */
export const puttingWords = "Putting this sticky in Notes. It stays one sticky: edit it in either place.";
/** The view param that opens the board on a sticky (`{ surfaceShape: "<client>:<n>" }`). */
export const SURFACE_PARAM = "surfaceShape";
export const STICKY_W = 220, STICKY_H = 140;

const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;

/** The sticky a view param asks to show, or null. */
export function surfaceShapeParam(params: unknown): ShapeId | null {
  const v = (params as Record<string, unknown> | null | undefined)?.[SURFACE_PARAM];
  return typeof v === "string" && SHAPE_ID.test(v) ? (v as ShapeId) : null;
}

/** What the board is called on the other side ("Also on: Launch canvas"). */
export function boardWhere(title: string | undefined): string {
  const t = (title ?? "").trim() || "Personal";
  return /canvas$/i.test(t) ? t : `${t} canvas`;
}

export interface SurfaceBoardState { team: boolean; copy: boolean; readOnly: boolean; status: string; full: boolean }

/** Why this board cannot hold or follow a linked sticky now, in words the shell shows, or null when it can. */
export function surfaceRefusal(s: SurfaceBoardState): string | null {
  if (s.team) return "This board is shared with a team, and a linked sticky stays on this device.";
  if (s.copy) return "This is a copy of a board.";
  if (s.readOnly) return "This board is view only.";
  if (s.status === "loading" || s.status === "closed") return "The board is not open yet.";
  if (s.full) return "This canvas is full.";
  return null;
}

/** How tall a sticky must be for `text`: its lines, never shorter than a sticky. */
export const stickyHeight = (text: string, h = STICKY_H): number => Math.max(h, Math.ceil(text.split("\n").length * TEXT_SIZE * 1.3) + 8);

/** A new sticky for `text`, centred on canvas point `at`, at the top level of the board and in front of everything. */
export function stickyShape(doc: Doc, tree: Tree, at: { x: number; y: number }, text: string): Shape {
  const h = stickyHeight(text);
  return {
    kind: "text", parent: { id: "root", pos: edgePos(doc, tree, "root", "front") },
    x: Math.round(at.x - STICKY_W / 2), y: Math.round(at.y - h / 2), w: STICKY_W, h, rot: 0,
    fill: "progress", stroke: "progress", text,
  };
}

/** The text a linked shape shows, or undefined when it is not on the board (or holds no text). */
export const textOfShape = (doc: Doc, id: string): string | undefined => {
  const s = doc.get(id as ShapeId);
  return isBox(s) && s.kind === "text" ? s.text ?? "" : undefined;
};

/** "A", "A and B", "A, B and C". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the canvas says after a linked sticky is deleted here: the note (and a linked card) stays, and stops following until an Undo. */
export function deletedWords(where: readonly string[]): string {
  const w = where.length ? listOf(where) : "the other place";
  return `Removed from this board only. It is still in ${w}, which no longer ${where.length > 1 ? "follow" : "follows"} this sticky. Undo puts it back, linked as before.`;
}

/** What "Make a separate copy" says: the other places keep their words and stop following this sticky. */
export function separateWords(where: readonly string[]): string {
  if (where.length <= 1) return `Separate now: ${where[0] ?? "the other place"} keeps its own copy and no longer follows this sticky.`;
  return `Separate now: ${listOf(where)} keep their own copy and no longer follow this sticky.`;
}

/** The label of the button that opens the object in another app: "Open in Notes", "Open on Personal board". */
export const openLabel = (e: { app: string; appName: string; where: string }): string => (e.app === NOTES_APP ? `Open in ${e.appName}` : `Open on ${e.where}`);
