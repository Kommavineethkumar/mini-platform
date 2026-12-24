// Patch cables (labs, core setting `labs.cables`; CONTRACT § 5 "Patch cables"): the person plugged a cable from another
// pane into this Notes pane, and the shell carries what crossed with the command `cable.in {text, from}`. Notes adds it as
// a new line at the end of the note open here, through the same path as typing, so it saves like any edit. `cable.undo
// {text}` takes that line back out if it is still in the open note. Notes refuses a cable in a team workspace (its notes
// leave this device), on a view-only note, in Trash and while two versions of a note wait to be settled.
export const CABLE_IN = "cable.in";
export const CABLE_UNDO = "cable.undo";
/** The longest line a cable adds. */
export const CABLE_MAX = 2000;

const HIDDEN = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** What crossed, as one line: hidden characters and line breaks become spaces, collapsed and trimmed, cut to CABLE_MAX. */
export function cableLine(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const one = raw.replace(/\r\n?|\n/g, " ").replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  return one.length > CABLE_MAX ? `${one.slice(0, CABLE_MAX - 1).trimEnd()}…` : one;
}

/** The text read from a `cable.in` / `cable.undo` input. */
export const cableText = (input: unknown): string => cableLine((input as { text?: unknown } | null | undefined)?.text);

/** `draft` with `line` added as a new line at its end. */
export function appendLine(draft: string, line: string): string {
  if (!draft) return line;
  if (!draft.endsWith("\n")) return `${draft}\n${line}`;
  // Keep the note's terminal line break, so removing the added line restores the original text.
  return `${draft}${line}${draft.endsWith("\r\n") ? "\r\n" : "\n"}`;
}

/** `draft` without the last line that is exactly `line`, or null when no line is. */
export function removeLine(draft: string, line: string): string | null {
  if (!line) return null;
  const lines = draft.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = lines[i]!;
    if (candidate !== line && (i === lines.length - 1 || candidate !== `${line}\r`)) continue;
    lines.splice(i, 1);
    return lines.join("\n");
  }
  return null;
}

export interface CableState { team: boolean; readOnly: boolean; conflict: boolean; trash: boolean; locked: boolean }

/** Why Notes cannot take a cable right now, in words the shell lists beside the crossing, or null when it can. */
export function cableRefusal(s: CableState): string | null {
  if (s.team) return "Notes is in a team workspace here, and a connection between panes only moves things on this device.";
  if (s.readOnly) return "This note is view only.";
  if (s.trash) return "Notes is showing Trash.";
  if (s.conflict) return "Notes is waiting for you to settle two versions of this note.";
  if (s.locked) return "This note is being deleted.";
  return null;
}
