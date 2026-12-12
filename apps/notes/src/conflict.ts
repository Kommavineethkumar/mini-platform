// Conflict safety for shared notes (not a CRDT): decide when a teammate's version and mine have diverged, and what each
// way of settling it produces. Pure, so every rule is tested without a room or a screen.
//
// The version signal is the room entry's `seq` (the portal numbers every write). `base` is what this person last saw in
// sync: its `seq` and text, plus `saved`, the text this device last sent (its own echo must never count as a teammate's).
// An entry from before versions (no `seq`) is compared by text alone, which errs on the side of showing a conflict.
import { NOTE_ENTRY_BYTES } from "./collab";
import { MAX_TEXT } from "./core";

export interface Base { seq?: number; text: string; saved?: string }
/** What the room holds now. `pending` is this device's own write still in the offline queue. */
export interface Remote { seq?: number; text: string; pending?: boolean; by?: string }

export type Verdict =
  | { kind: "none" }
  | { kind: "adopt"; text: string }
  | { kind: "conflict"; mine: string; theirs: string; by?: string; deleted: boolean };

export interface DetectInput {
  base: Base | undefined;
  /** `null`: the note is gone from the room. */
  remote: Remote | null;
  /** The text in the editor. */
  mine: string;
  /** Edits here that the room has not accepted yet (typed, saving, or queued offline). */
  unsynced: boolean;
}

/** Used when a remote write lands, and again just before a save is sent. */
export function detect({ base, remote, mine, unsynced }: DetectInput): Verdict {
  if (remote === null) return unsynced ? { kind: "conflict", mine, theirs: "", deleted: true } : { kind: "none" };
  if (remote.pending) return { kind: "none" };
  if (remote.text === mine) return { kind: "none" };
  if (base) {
    if (remote.text === base.text) return { kind: "none" };
    if (base.saved !== undefined && remote.text === base.saved) return { kind: "none" };
    if (base.seq !== undefined && remote.seq !== undefined && remote.seq <= base.seq) return { kind: "none" };
  }
  if (!unsynced) return { kind: "adopt", text: remote.text };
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
  // The shared room limits the serialized note, not its character count. If the text alone
  // fills that budget, there is no room left for the note's metadata.
  if (text.length > MAX_TEXT || new TextEncoder().encode(JSON.stringify(text)).length >= NOTE_ENTRY_BYTES) {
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
