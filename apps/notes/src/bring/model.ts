// Notes brought in from another tool: the caps, the names, and how two texts are told to be the same note. Pure: the window
// reads the files with it, and the worker (serve.ts) checks everything again with it. docs/design/bring-and-keep.md
import { MAX_TEXT, isTrashed, type Note, type NoteKind } from "../core";
import type { NoteLook } from "../look/model";

/** Where notes can come from. `files` is any plain folder or pile of files. */
export const TOOLS = { obsidian: "Obsidian", notion: "Notion", evernote: "Evernote", keep: "Google Keep", kindle: "Kindle", readwise: "Readwise", instapaper: "Instapaper", hypothesis: "Hypothesis", mini: "Mini", files: "your files" } as const;
export type Tool = keyof typeof TOOLS;
export const isTool = (v: unknown): v is Tool => typeof v === "string" && Object.hasOwn(TOOLS, v);

/** The most notes one import adds: past it the rest are named as left out, and a second import takes them. */
export const IMPORT_NOTES = 5_000;
/** The most notes read from files at once: more than are added, so that a second import of the same files goes on where the first ended. */
export const READ_NOTES = 20_000;
/** Marks one check takes: a note may be asked about twice, with its folder's tag and without. */
export const CHECK_MARKS = 2 * READ_NOTES;
/** The most characters one import reads into notes, so a pile of very long ones cannot fill the window's memory. */
export const IMPORT_CHARS = 60_000_000;
/** The most one chosen file, and everything in it once unpacked, may hold. */
export const FILE_BYTES = 200 * 1024 * 1024;
/** The most things a ZIP may list. Attachments count, so it is far above the notes. */
export const ZIP_ENTRIES = 40_000;

/**
 * One call to the worker: the host takes 2 MB as JSON, and one write to storage names at most 500 keys (each note twice: that
 * it was not there, and what it is now).
 */
export const CALL_NOTES = 200;
export const CALL_BYTES = 1_200_000;

/** One note as the window hands it to the worker. Everything but the text may be left out. */
export interface NewNote {
  text: string;
  createdAt?: number;
  updatedAt?: number;
  pinned?: boolean;
  kind?: NoteKind;
  agentAccess?: "read";
  look?: NoteLook;
}

/** What is kept about the last import, so that it can be taken back: ids and times, never words. */
export interface ImportRecord {
  id: string;
  from: Tool;
  at: number;
  /** Each note it added with its edit time then, and 1 when it came in as one agents may only read. */
  notes: [id: string, updatedAt: number, read?: 1][];
  /** Notes that were here and got more highlights at their end: what was put in stands at `at`, and `mark` is of the text without it. */
  grown?: Grown[];
  /** The books and pages it brought highlights of (highlights/serve.ts): how many were known before and in which note, and the notes they went to. */
  works?: { key: string; had: number; was: string; ids: string[] }[];
}
export interface Grown { id: string; updatedAt: number; was: number; at: number; length: number; mark: string }
/** The storage key of the last import. One is kept: the next import takes its place. */
export const LAST_KEY = "bring:last";
export interface LastImport { id: string; from: Tool; at: number; count: number }

export interface CheckInput { marks?: string[]; expectedWorkspace?: string }
/** `here`: the marks a note here already has. */
export interface CheckOutput { here: string[]; last?: LastImport }
export interface AddInput {
  notes: NewNote[];
  from: Tool;
  /** The import these belong to, from the call before; left out for the first call. */
  import?: string;
  duplicates?: "skip" | "keep";
  expectedWorkspace?: string;
}
export interface AddOutput {
  import: string;
  added: number;
  /** Notes left out because their text is already a note here. */
  here: number;
  undo?: { action: string; input: Record<string, unknown>; title: string };
}
export interface UndoInput { import: string; expectedWorkspace?: string }
export interface UndoOutput { removed: number; stayed: number; message: string }

/** What two texts are compared by, as everywhere in Notes: blank space at the end is no difference. */
const same = (text: string): string => text.trimEnd();

/**
 * A short mark of a note's text: its length and two 32-bit sums. The window sends marks and not texts to ask what is already
 * here. Not a secret and not proof of anything: a person who builds two texts with one mark only fools their own import.
 */
export function markOf(text: string): string {
  const t = same(text);
  let a = 0x811c9dc5, b = 0x2f0b4a17;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ (c + 0x9e37), 0x5bd1e995);
    b ^= b >>> 15;
  }
  const part = (n: number): string => (n >>> 0).toString(36).padStart(7, "0");
  return `${t.length.toString(36)}z${part(a)}${part(b)}`;
}
/** The form of what `markOf` writes: read from its end, as a length may hold a "z" too. */
export const MARK = /^[0-9a-z]{1,6}z[0-9a-z]{14}$/;
export const markLength = (mark: string): number => Number.parseInt(mark.slice(0, mark.length - 15), 36);
export const lengthForMark = (text: string): number => same(text).length;

/**
 * The id of a note that was brought in, made from its text. So the same file brought in twice, or a call whose answer was lost
 * and is made again, finds its own notes and does not add them a second time, also after they were edited here.
 */
export const noteIdOf = (mark: string): string => `n_b${mark}`;

/** Bytes a text takes in a call, a little over: every character that JSON has to escape counts as six. */
export function callBytes(text: string): number {
  let n = 64;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    n += c < 0x20 ? (c === 10 || c === 9 || c === 13 ? 2 : 6) : c === 0x22 || c === 0x5c ? 2 : c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
  }
  return n;
}

/** The notes in the pieces they are sent in. One note always fits: `MAX_TEXT` characters are at most 1.2 MB. */
export function inCalls<T extends { text: string }>(notes: readonly T[]): T[][] {
  const out: T[][] = [];
  let piece: T[] = [], bytes = 0;
  for (const n of notes) {
    const size = callBytes(n.text);
    if (piece.length && (piece.length >= CALL_NOTES || bytes + size > CALL_BYTES)) { out.push(piece); piece = []; bytes = 0; }
    piece.push(n);
    bytes += size;
  }
  if (piece.length) out.push(piece);
  return out;
}

const DAY = 86_400_000;
/** A time a file gives, when it can be one: after 1970 and not past tomorrow (a clock in another zone). */
export const realTime = (v: unknown, now: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= now + DAY ? Math.floor(v) : undefined;

/** Whether an imported note is as the import left it. */
export const untouched = (n: Note, [, updatedAt, read]: ImportRecord["notes"][number]): boolean =>
  !isTrashed(n) && n.updatedAt === updatedAt && (n.agentAccess === "read") === (read === 1);

export const count = (n: number, one: string, many = `${one}s`): string => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} ${n === 1 ? one : many}`;
export const notesWord = (n: number): string => count(n, "note");
export const TOO_LONG = `It is longer than a note can be (${String(MAX_TEXT).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} characters)`;

/** What taking an import back did, in a line. */
export function undoWords(removed: number, stayed: number): string {
  const gone = removed ? `${notesWord(removed)} moved to Trash.` : "No notes were taken back.";
  return stayed ? `${gone} ${stayed === 1 ? "1 note you changed since stays." : `${notesWord(stayed)} you changed since stay.`}` : gone;
}
