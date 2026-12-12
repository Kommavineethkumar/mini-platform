// Replay (Agent labs, app setting `labsReplay`): a rewind drawn over the real code. The hub (agent.html#replay, "Open app &
// split panes") says the world panel "can sit next to the real app and ghost the changes onto it". Replay already sends the
// Editor a read-only review of kind "rewind" (what a rewind would do to the file as it is now, review.ts); this works out,
// from that review's unified diff and the text open here, which lines a rewind would remove and which lines it would bring
// back, and where. The CodeMirror side (rewindGhostField.ts) only draws them; nothing here or there changes the text.
//
// The diff was worked out against the file as Mini read it then. The marks are drawn only when every line the diff says is
// there now (its context and removed lines) is the same line here, so a file edited since is never drawn over wrongly.
// Pure: no CodeMirror, no I/O.

import { splitLines } from "./diff";

/** Lines a rewind would bring back, to be shown after line `after` of the text here (0: before the first line). */
export interface GhostBack { after: number; lines: string[] }

/** What to draw: the lines (1-based, in the text here) a rewind would remove, and the lines it would bring back. */
export interface GhostMarks { gone: number[]; back: GhostBack[] }

export type GhostDraw =
  | { ok: true; marks: GhostMarks; gone: number; back: number; complete: boolean }
  | { ok: false; reason: string };

/** At most this many lines are drawn coming back; the rest are left to the panel's diff. */
export const GHOST_BACK_MAX = 2_000;

interface Hunk { aStart: number; aCount: number; bCount: number; rows: { kind: " " | "+" | "-"; text: string }[] }

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The hunks of a unified diff with `@@` headers. A cut or malformed tail ends it and marks it incomplete. */
export function parseHunks(diff: string): { hunks: Hunk[]; complete: boolean; isNew: boolean } {
  const lines = splitLines(diff);
  const hunks: Hunk[] = [];
  let complete = true, isNew = false, cur: Hunk | null = null;
  const close = () => {
    if (!cur) return;
    const a = cur.rows.filter((r) => r.kind !== "+").length, b = cur.rows.filter((r) => r.kind !== "-").length;
    // A hunk cut short (the diff was truncated) is left out whole: half a hunk would draw in the wrong place.
    if (a === cur.aCount && b === cur.bCount) hunks.push(cur); else complete = false;
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (i < 2 && line.startsWith("--- ")) { isNew = line.slice(4).trim() === "/dev/null"; continue; }
    if (i < 2 && line.startsWith("+++ ")) continue;
    const h = HEADER.exec(line);
    if (h) {
      close();
      cur = { aStart: Number(h[1]), aCount: h[2] === undefined ? 1 : Number(h[2]), bCount: h[4] === undefined ? 1 : Number(h[4]), rows: [] };
      continue;
    }
    if (line.startsWith("\\")) continue; // "\ No newline at end of file"
    const kind = line[0];
    if (cur && (kind === " " || kind === "+" || kind === "-")) { cur.rows.push({ kind, text: line.slice(1) }); continue; }
    if (!line.trim() && i === lines.length - 1) continue; // the diff's own last newline
    // Anything else is a note from the producer ("… diff truncated") or a broken line: stop here.
    close();
    complete = false;
    return { hunks, complete, isNew };
  }
  close();
  return { hunks, complete, isNew };
}

/**
 * What to draw over `text` (the file as it is open here) for a rewind review's `diff` (old side: the file as it was read
 * then; new side: the file after the rewind). Refused, with a sentence, when the text here is not the text the diff was
 * worked out from, when the file was not there, or when there is nothing to draw.
 */
export function ghostDraw(text: string, diff: string): GhostDraw {
  const { hunks, complete, isNew } = parseHunks(diff);
  if (isNew) return { ok: false, reason: "The file was not on disk when this was worked out, so there is no code here to draw it over." };
  if (!hunks.length) {
    return { ok: false, reason: complete ? "A rewind changes nothing here, so there is nothing to draw." : "This change is too large to draw over the code. The diff above shows it." };
  }
  const doc = splitLines(text);
  const gone: number[] = [];
  const back: GhostBack[] = [];
  let backCount = 0, cut = false;
  for (const h of hunks) {
    // An empty old side starts at the line before it (the unified diff convention).
    let line = h.aCount ? h.aStart : h.aStart + 1;
    let group: GhostBack | null = null;
    for (const r of h.rows) {
      if (r.kind === "+") {
        if (backCount >= GHOST_BACK_MAX) { cut = true; continue; }
        if (!group) { group = { after: line - 1, lines: [] }; back.push(group); }
        group.lines.push(r.text);
        backCount++;
        continue;
      }
      group = null;
      if (line < 1 || line > doc.length || doc[line - 1] !== r.text) {
        return { ok: false, reason: `Line ${line} here is not the line this rewind was worked out from, so it can't be drawn over the code. Save or reload the file, then show it beside again from Replay.` };
      }
      if (r.kind === "-") gone.push(line);
      line++;
    }
  }
  return { ok: true, marks: { gone, back }, gone: gone.length, back: backCount, complete: complete && !cut };
}

const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

/** One plain sentence for the panel once the marks are drawn. */
export function ghostDrawnText(d: Extract<GhostDraw, { ok: true }>): string {
  const parts = [
    d.gone ? `${lines(d.gone)} a rewind would remove ${d.gone === 1 ? "is" : "are"} struck through` : "",
    d.back ? `${lines(d.back)} it would bring back ${d.back === 1 ? "is" : "are"} shown in between, marked “Comes back”` : "",
  ].filter(Boolean);
  return `Drawn over the code: ${parts.join(", and ")}. Nothing is applied. Editing the file hides it.${d.complete ? "" : " Only part of the change is drawn."}`;
}
