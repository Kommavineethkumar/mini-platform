// What a board became elsewhere (Labs, `labsOutAndBack`; docs/design/boards-out-and-back.md): a frame, or the whole board, kept as a
// note in Notes, a table, a picture or slides. This is the book of those: which board and frame, what it became, and, for a note or a
// table, the words both sides had when they were last the same. With those words each side can be told apart from what it was, so one
// is brought up to date from the other without losing what a person changed on either (inStep.ts).
//
// Kept on this device only, by board. A note's id and a file's path are about this computer, so neither ever goes on a shape or into a
// board's room (docs/design/sources.md). Read strictly: a row that does not read is dropped and the rest stand. Pure: no DOM, no host.
import type { ShapeId } from "./model";

/** The Canvas app's own Labs switch: only an explicit `true` turns it on. */
export const outAndBackLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsOutAndBack === true;

export const COPIES_KEY = "mini.canvas.copies.v1";
/** The newest this many are kept, over all boards; one holds at most this many lines, each at most this long. */
export const COPIES_LIMITS = { copies: 60, lines: 600, words: 4000, title: 200, ref: 1024 } as const;

export type CopyKind = "note" | "table" | "picture" | "slides";
const KINDS: readonly CopyKind[] = ["note", "table", "picture", "slides"];

/** One line both sides had when they were last the same: the shape on the board, the frame it stood in, and its words. */
export interface CopyLine { shape: ShapeId; frame: ShapeId | null; words: string }

/** The columns of a table that are the board's (copyTable.ts), each by its heading as it stood in the file when both were last the same. */
export interface CopyColumns {
  /** The words, and the frame's name; null when the table never had one. */
  words: string; group: string | null;
  /** "Owner: Ann" under a sticky's words is a column of its own: the name the sticky writes, and the heading. */
  parts: { name: string; head: string }[];
}
export const COLUMN_LIMITS = { parts: 12, name: 40, head: 200 } as const;

export interface BoardCopy {
  /** This record's own id. */
  id: string;
  /** The board, as App.tsx `boardKey` names it: its room and copy. */
  board: string;
  /** The workspace it was made in: a note or a path means nothing in another. */
  workspace: string;
  /** The frame it was made from, or null for the whole board. */
  frame: ShapeId | null;
  kind: CopyKind;
  /** The note's id, or the file's path in the workspace. */
  ref: string;
  /** The other side's name when it was last seen. */
  title: string;
  /** When both sides were last the same. */
  at: number;
  /** What the other side was then: a note's `updatedAt`, a file's revision. */
  stamp: string;
  /** A note or a table: the words then. Empty for a picture or slides. */
  lines: CopyLine[];
  /** A table: which of its columns are the board's. */
  table?: CopyColumns;
  /** A fingerprint of what the board showed then (a picture, slides). */
  drawn?: string;
  /** Only a part of the note or table was laid out on the board (layPlan.ts): the frames that hold all of what they are named after. */
  part?: ShapeId[];
  /** What the board was called then, for the app that owns the note or the file (copiesWhere.ts). */
  boardTitle?: string;
}

/** The kinds that are kept in step both ways, in the order they are shown. */
export const KEPT_KINDS = ["note", "table"] as const;
export type KeptKind = (typeof KEPT_KINDS)[number];
export type KeptCopy = BoardCopy & { kind: KeptKind };
export const isKept = (c: BoardCopy): c is KeptCopy => (KEPT_KINDS as readonly CopyKind[]).includes(c.kind);

const SHAPE = /^[a-z0-9]{1,16}:\d{1,9}$/;
const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.length >= min && v.length <= max;
const shape = (v: unknown): v is ShapeId => typeof v === "string" && SHAPE.test(v);

function readLine(v: unknown): CopyLine | null {
  const l = v as Partial<CopyLine> | null;
  if (!l || typeof l !== "object" || !shape(l.shape) || !(l.frame === null || shape(l.frame)) || !text(l.words, COPIES_LIMITS.words, 0)) return null;
  return { shape: l.shape, frame: l.frame, words: l.words };
}

function readColumns(v: unknown): CopyColumns | null {
  const t = v as Partial<Record<keyof CopyColumns, unknown>> | null, { parts: most, name, head } = COLUMN_LIMITS;
  if (!t || typeof t !== "object" || !text(t.words, head) || !(t.group === null || text(t.group, head)) || !Array.isArray(t.parts) || t.parts.length > most) return null;
  const parts = (t.parts as unknown[]).map((p) => { const o = p as { name?: unknown; head?: unknown } | null; return o && typeof o === "object" && text(o.name, name) && text(o.head, head) ? { name: o.name, head: o.head } : null; });
  if (!parts.every((p) => p !== null) || new Set(parts.map((p) => p.name)).size < parts.length) return null;
  return { words: t.words, group: t.group, parts };
}

function readCopy(v: unknown): BoardCopy | null {
  const c = v as Partial<Record<keyof BoardCopy, unknown>> | null;
  if (!c || typeof c !== "object" || !text(c.id, 64) || !text(c.board, 400) || !text(c.workspace, 400) || !(c.frame === null || shape(c.frame))) return null;
  if (!KINDS.includes(c.kind as CopyKind) || !text(c.ref, COPIES_LIMITS.ref) || !text(c.title, COPIES_LIMITS.title, 0) || typeof c.at !== "number" || !Number.isFinite(c.at)) return null;
  if (!text(c.stamp, 200, 0) || !Array.isArray(c.lines) || c.lines.length > COPIES_LIMITS.lines) return null;
  const lines = c.lines.map(readLine);
  // A line that cannot be read would look like one the person deleted, so the whole record goes instead.
  if (!lines.every((l) => l !== null)) return null;
  // The same for a table whose columns cannot be told: every one of its lines would look changed.
  const table = c.kind === "table" && c.table !== undefined ? readColumns(c.table) : undefined;
  if (table === null) return null;
  // Without its part, what was left in the note on purpose would be told as changes.
  if (c.part !== undefined && !(Array.isArray(c.part) && c.part.length <= COPIES_LIMITS.lines && c.part.every(shape))) return null;
  return {
    id: c.id, board: c.board, workspace: c.workspace, frame: c.frame, kind: c.kind as CopyKind, ref: c.ref, title: c.title, at: c.at, stamp: c.stamp, lines,
    ...(table ? { table } : {}),
    ...(text(c.drawn, 200) ? { drawn: c.drawn } : {}),
    ...(c.part ? { part: c.part as ShapeId[] } : {}),
    // Only a name to show: without it the record is as good as before.
    ...(text(c.boardTitle, COPIES_LIMITS.title) ? { boardTitle: c.boardTitle } : {}),
  };
}

/** A board's name as a record keeps it. */
export const boardTitleOf = (title: string): Pick<BoardCopy, "boardTitle"> => { const t = title.replace(/\s+/g, " ").trim().slice(0, COPIES_LIMITS.title); return t ? { boardTitle: t } : {}; };

export interface CopiesBook { v: 1; copies: BoardCopy[] }

/** The book as stored; the newest last. */
export function readCopies(stored: unknown): BoardCopy[] {
  const s = stored as { v?: unknown; copies?: unknown } | null | undefined;
  if (!s || typeof s !== "object" || s.v !== 1 || !Array.isArray(s.copies)) return [];
  return s.copies.slice(-COPIES_LIMITS.copies).flatMap((c: unknown) => readCopy(c) ?? []);
}

/** What a copy is of, as one key: a frame, or the board, has one of each kind and place. */
const same = (a: BoardCopy, b: BoardCopy): boolean => a.id === b.id || (a.board === b.board && a.frame === b.frame && a.kind === b.kind && a.workspace === b.workspace);

/** The book with this one in it, in place of the one it follows; the oldest go past the limit. */
export const keepCopy = (copies: readonly BoardCopy[], copy: BoardCopy): CopiesBook => ({ v: 1, copies: [...copies.filter((c) => !same(c, copy)), copy].slice(-COPIES_LIMITS.copies) });
export const dropCopy = (copies: readonly BoardCopy[], id: string): CopiesBook => ({ v: 1, copies: copies.filter((c) => c.id !== id) });

/** The copies of one board, in one workspace. */
export const copiesOn = (copies: readonly BoardCopy[], board: string | null, workspace: string | null): BoardCopy[] =>
  board && workspace ? copies.filter((c) => c.board === board && c.workspace === workspace) : [];
export const copyOf = (copies: readonly BoardCopy[], frame: ShapeId | null, kind: CopyKind): BoardCopy | undefined => copies.find((c) => c.frame === frame && c.kind === kind);
