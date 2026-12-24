// Conflict safety for shared notes (not a CRDT): decide when a teammate's version and mine have diverged, whether the two
// can be laid together (mergeNotes.ts), and what each way of settling it produces when they cannot. Pure, so every rule is
// tested without a room or a screen.
//
// The version signal is the room entry's `seq` (the portal numbers every write). `base` is what this person last saw in
// sync: its `seq` and text, plus `saved`, the text this device last sent (its own echo must never count as a teammate's).
// An entry from before versions (no `seq`) is compared by text alone, which errs on the side of showing a conflict.
import { NOTE_ENTRY_BYTES } from "./collab";
import { MAX_TEXT } from "./core";
import { holds, mergeNotes } from "./mergeNotes";

export interface Base {
  seq?: number; text: string; saved?: string;
  /** What this device handed to the room last, not known to be stored yet (on its way, or queued offline). */
  sent?: string;
  /** Every text handed over since `text` was agreed on. Any of them may be stored although its answer was lost. */
  tried?: string[];
  /** What the text was made on is not known here (an offline edit from before Mini was closed): never merged from. */
  unsure?: true;
}
/** What the room holds now. `pending` is this device's own write still in the offline queue. */
export interface Remote { seq?: number; text: string; pending?: boolean; by?: string }

export type Verdict =
  | { kind: "none" }
  | { kind: "adopt"; text: string }
  /** Both changed the note, in different places: `text` holds both. Saved on top of theirs when it differs from it. */
  | { kind: "merge"; text: string }
  | { kind: "conflict"; mine: string; theirs: string; by?: string; deleted: boolean };

export interface DetectInput {
  base: Base | undefined;
  /** `null`: the note is gone from the room. */
  remote: Remote | null;
  /** The text in the editor. */
  mine: string;
  /** Edits here that the room has not accepted yet (typed, saving, or queued offline). */
  unsynced: boolean;
  /** The room refused my text (a newer version was there first): it has to be sent again, whatever they changed. */
  refused?: boolean;
}

/** Whether a text fits one entry of the shared room, which limits the stored note, not its character count. */
export const fitsNote = (text: string): boolean =>
  text.length <= MAX_TEXT && new TextEncoder().encode(JSON.stringify(text)).length < NOTE_ENTRY_BYTES;

/** Texts remembered in `tried`: the first, which may have been on its way as the connection went, and the latest. */
const TRIED = 8;
export const tryText = (tried: readonly string[] | undefined, text: string): string[] => {
  const all = [...(tried ?? []).filter((t) => t !== text), text];
  return all.length <= TRIED ? all : [all[0] ?? text, ...all.slice(1 - TRIED)];
};

/**
 * What to measure `remote` from, now that my own last write is no longer on its way. The room says so when it refuses one
 * (`refused`); otherwise it was stored, and what is there now was made on it. `lost`: it was neither, so it goes again.
 */
export function landed(base: Base, remote: Remote, refused = false): { base: Base; lost?: true } {
  const { sent, ...rest } = base;
  if (remote.pending) return { base };
  const seq = remote.seq !== undefined ? { seq: remote.seq } : {};
  if (sent !== undefined && remote.text === sent) return { base: { text: sent, saved: sent, ...seq } };
  const newer = base.seq === undefined || remote.seq === undefined || remote.seq > base.seq;
  if (sent !== undefined && !refused) return newer ? { base: { text: sent, saved: sent } } : { base: rest, lost: true };
  // A write whose answer was lost was stored after all: their version is that text, or holds all it changed.
  if (newer) for (const text of [...(base.tried ?? [])].reverse()) {
    if (text === remote.text) return { base: { text, saved: text, ...seq } };
    if (!base.unsure && text !== base.text && holds(base.text, text, remote.text)) return { base: { text, saved: text } };
  }
  return { base: rest };
}

/** Used when a remote write lands, and again just before a save is sent. */
export function detect({ base, remote, mine, unsynced, refused }: DetectInput): Verdict {
  if (remote === null) return unsynced ? { kind: "conflict", mine, theirs: "", deleted: true } : { kind: "none" };
  if (remote.pending) return { kind: "none" };
  if (remote.text === mine) return { kind: "none" };
  if (base) {
    const seen: Verdict = refused ? { kind: "merge", text: mine } : { kind: "none" };
    if (remote.text === base.text) return seen;
    if (base.saved !== undefined && remote.text === base.saved) return seen;
    if (base.seq !== undefined && remote.seq !== undefined && remote.seq <= base.seq) return seen;
  }
  if (!unsynced) return { kind: "adopt", text: remote.text };
  const both = base && !base.unsure ? mergeNotes(base.text, mine, remote.text) : null;
  if (both !== null && fitsNote(both)) return { kind: "merge", text: both };
  return { kind: "conflict", mine, theirs: remote.text, ...(remote.by ? { by: remote.by } : {}), deleted: false };
}

export type Choice = "mine" | "theirs" | "both";
export const DIVIDER = "\n\n---\n\n";

export type Resolution = { ok: true; text: string } | { ok: false; reason: string };

/** The text that results from a choice. "Keep both" puts theirs below mine, under a divider. */
export function resolve(choice: Choice, mine: string, theirs: string): Resolution {
  if (choice === "mine") return { ok: true, text: mine };
  if (choice === "theirs") return { ok: true, text: theirs };
  const text = mine === theirs ? mine : `${mine}${DIVIDER}${theirs}`;
  // If the text alone fills the entry, there is no room left for the note's metadata.
  if (!fitsNote(text)) {
    return { ok: false, reason: "Both versions together are too long for one note. Keep one of them." };
  }
  return { ok: true, text };
}

/** The banner sentence. */
export function conflictSentence(by: string | undefined, deleted: boolean, offline: boolean): string {
  const who = by?.trim() || "Someone";
  if (deleted) return `${who} deleted this note while you had unsaved changes.`;
  return `${who} edited this note while you ${offline ? "were offline" : "were editing it"}.`;
}
