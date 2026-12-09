// Patch cables (labs, core setting `labs.cables`; CONTRACT § 5 "Patch cables"): the person plugged a cable from another
// pane into this Agent pane, and the shell carries what crossed with the command `cable.in {text, from}`. It goes into the
// message box as a draft, after anything already there, and is never sent: a cable hand-off has `source: "cable"`, which
// parseLaunch never sends whatever else it says. Nothing runs, nothing is approved. `cable.undo {text}` takes that text
// back out of the message box if it is still there.
export const CABLE_IN = "cable.in";
export const CABLE_UNDO = "cable.undo";
export const CABLE_SOURCE = "cable";
/** The most a cable puts in the message box at once. */
export const CABLE_MAX = 2000;

const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** The text of a `cable.in` / `cable.undo` input: hidden characters dropped, trimmed, cut to CABLE_MAX. */
export function cableText(input: unknown): string {
  const raw = (input as { text?: unknown } | null | undefined)?.text;
  if (typeof raw !== "string") return "";
  const t = raw.replace(/\r\n?/g, "\n").replace(HIDDEN, "").trim();
  return t.length > CABLE_MAX ? `${t.slice(0, CABLE_MAX - 1).trimEnd()}…` : t;
}

/**
 * `draft` without the last place `piece` stands in it, with the blank line the composer put before it (or after it, at
 * the very start), or null when `piece` is not in the draft.
 */
export function takeBack(draft: string, piece: string): string | null {
  if (!piece) return null;
  const at = draft.lastIndexOf(piece);
  if (at < 0) return null;
  let start = at, end = at + piece.length;
  if (draft.slice(start - 2, start) === "\n\n") start -= 2;
  else if (start === 0 && draft.slice(end, end + 2) === "\n\n") end += 2;
  return draft.slice(0, start) + draft.slice(end);
}
