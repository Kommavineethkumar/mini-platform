// What changed in a shared note since this person last read it. The versions a team's note keeps (past/) say who
// wrote what, not what this person has read, so each device remembers, for
// its own person, the version of each shared note that was last on screen here (`ReadMark`). Pure: marks.ts keeps the marks,
// useSinceRead.ts says when a note has been read, SinceRead.tsx draws.
import { foldRows, lookRows, type LookFold, type LookRow } from "../rewindLook";

/** The room's entry of a note, as much of it as is needed here. */
export interface SharedRow { seq: number; by: string; at: number; pending?: true; value: { text: string; updatedAt: number } }

/** The version of a shared note this person last read here. */
export interface ReadMark {
  seq: number;
  /** When it was read (ms): the oldest go first. */
  at: number;
  /** Tells whether the text differs after the text itself is no longer kept. */
  sum: string;
  /** The text as it was read. Kept for the notes read last only (`TEXTS_KEPT`). */
  text?: string;
}

/** Notes remembered per team space, and how many of them with their text: the ones read longest ago are dropped first. */
export const MARKS_KEPT = 200;
export const TEXTS_KEPT = 40;

/** A short sum of a text (its length and a 53-bit hash). */
export function sumOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

export const markOf = (row: SharedRow, at: number): ReadMark => ({ seq: row.seq, at, sum: sumOf(row.value.text), text: row.value.text });

/** A mark as it was stored, or null for anything else. */
export function readMark(v: unknown): ReadMark | null {
  const m = v as Partial<ReadMark> | null;
  if (!m || typeof m !== "object" || typeof m.seq !== "number" || typeof m.at !== "number" || typeof m.sum !== "string") return null;
  return { seq: m.seq, at: m.at, sum: m.sum, ...(typeof m.text === "string" ? { text: m.text } : {}) };
}

export const sameText = (mark: ReadMark, text: string): boolean => (mark.text !== undefined ? mark.text === text : mark.sum === sumOf(text));

/**
 * Whether a teammate changed the note's words since `mark`. A pin or another kind is no change to read, and neither is this
 * person's own edit, on this device or another of theirs.
 */
export const changedSince = (mark: ReadMark | undefined, row: SharedRow | undefined, self: string | undefined): boolean =>
  !!mark && !!row && !!self && !row.pending && row.by !== self && row.seq > mark.seq && !sameText(mark, row.value.text);

/** The room says who wrote the entry last. When that was long after the words changed, it was a pin: who wrote is not known. */
const SAME_WRITE_MS = 2 * 60_000;
export const wroteBy = (row: SharedRow): string | undefined => (Math.abs(row.at - row.value.updatedAt) <= SAME_WRITE_MS ? row.by : undefined);

export const sinceSentence = (who: string | undefined): string => `${who?.trim() || "Someone"} changed this since you read it`;

/** The marks to keep, and what to store less of: the oldest go, then the oldest texts. */
export function overKept(marks: ReadonlyMap<string, ReadMark>): { drop: string[]; bare: string[] } {
  const newest = [...marks].sort((a, b) => b[1].at - a[1].at);
  return {
    drop: newest.slice(MARKS_KEPT).map(([id]) => id),
    bare: newest.slice(0, MARKS_KEPT).filter(([, m]) => m.text !== undefined).slice(TEXTS_KEPT).map(([id]) => id),
  };
}

export type SinceRow = { kind: "added" | "removed" | "same"; text: string } | LookFold;
export interface SinceRows { rows: SinceRow[]; words: string }

const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

/** The changed lines with a little of what stands around them, or null when there is nothing to draw (or the note is too long to compare). */
export function sinceRows(before: string | undefined, now: string): SinceRows | null {
  const all = before === undefined || before === now ? undefined : lookRows(now, before);
  if (!all) return null;
  const count = (kind: LookRow["kind"]) => all.filter((r) => r.kind === kind).length;
  const added = count("gone"), removed = count("back");
  return {
    // rewindLook.ts draws the way back, so what it would take away is what was added.
    rows: foldRows(all).map((r) => (r.kind === "fold" ? r : { kind: r.kind === "gone" ? "added" : r.kind === "back" ? "removed" : "same", text: r.text })),
    words: [added ? `${lines(added)} added` : "", removed ? `${lines(removed)} removed` : ""].filter(Boolean).join(", "),
  };
}
