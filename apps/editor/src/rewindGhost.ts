// Replay (Agent labs, app setting `labsReplay`): a rewind drawn over the real code. The hub (agent.html#replay, "Open app &
// split panes") says the world panel "can sit next to the real app and ghost the changes onto it". Replay already sends the
// Editor a read-only review of kind "rewind" (what a rewind would do to the file as it is now, review.ts); this works out,
// from that review's unified diff and the text open here, which lines a rewind would remove and which lines it would bring
// back, and where. The CodeMirror side (rewindGhostField.ts) only draws them; nothing here or there changes the text.
//
// The diff was worked out against the file as Mini read it then, and the text here may have been edited since (a draft not
// yet saved, or the person typing while it is drawn). Each part of the diff (a hunk) is drawn only where every line it says
// is there (its context and removed lines) stands here, line for line: at its own place, or, when edits above it moved it,
// at the nearest place where those lines all stand (`placeHunk`). A part whose lines were edited, or that would fit in two
// places as well, is left out and counted, so a file edited since is never drawn over wrongly. Pure: no CodeMirror, no I/O.

import { splitLines } from "./diff";
import { digitsMasked } from "./stainNumber";

/** Lines a rewind would bring back, to be shown after line `after` of the text here (0: before the first line). */
export interface GhostBack { after: number; lines: string[] }

/** What to draw: the lines (1-based, in the text here) a rewind would remove, and the lines it would bring back. */
export interface GhostMarks { gone: number[]; back: GhostBack[] }

export type GhostDraw =
  | {
    ok: true; marks: GhostMarks; gone: number; back: number; complete: boolean;
    /** Parts of the diff not drawn because their lines were edited here since (or would fit two places as well). */
    left: number;
    /** Parts in all. */
    parts: number;
    /** Some part is drawn away from its own line numbers, because the text above it changed here. */
    moved: boolean;
  }
  | { ok: false; reason: string };

/** How long after the last edit a drawn rewind is worked out again from the new text (App.tsx `redrawGhost`). */
export const GHOST_REDRAW_MS = 250;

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

/** Lines a part may move by and still be drawn: far enough for any edit above it, near enough to stay cheap. */
export const GHOST_SEARCH_MAX = 5_000;

const blockAt = (doc: readonly string[], block: readonly string[], start: number) =>
  start >= 1 && start + block.length - 1 <= doc.length && block.every((l, i) => doc[start - 1 + i] === l);

/**
 * Where (1-based, in `doc`) the lines `block` stand, for a part expected at line `expected`, not before line `floor` (the
 * line after the part drawn before it). Its own place first; else the nearest place within `GHOST_SEARCH_MAX` lines either
 * way where every line of it stands, when there is exactly one nearest. A block of one line, or of blank lines only, is
 * too weak a clue to move, so it is drawn only at its own place. Undefined when it stands nowhere it can be drawn.
 */
export function placeHunk(doc: readonly string[], block: readonly string[], expected: number, floor: number): number | undefined {
  if (!block.length) return expected >= floor && expected >= 1 && expected <= doc.length + 1 ? expected : undefined;
  if (expected >= floor && blockAt(doc, block, expected)) return expected;
  if (block.length < 2 || block.every((l) => !l.trim())) return undefined;
  for (let d = 1; d <= GHOST_SEARCH_MAX; d++) {
    const up = expected - d, down = expected + d;
    if (up < floor && down + block.length - 1 > doc.length) return undefined;
    const atUp = up >= floor && blockAt(doc, block, up), atDown = down >= floor && blockAt(doc, block, down);
    if (atUp && atDown) return undefined; // two places fit as well: draw neither
    if (atUp) return up;
    if (atDown) return down;
  }
  return undefined;
}

/** The first line (1-based) at or after `start` where `doc` is not `block`, for the sentence that says why. */
const firstDiffering = (doc: readonly string[], block: readonly string[], start: number): number => {
  const at = Math.max(1, start);
  const i = block.findIndex((l, j) => doc[at - 1 + j] !== l);
  return i < 0 ? at : at + i;
};

/**
 * What to draw over `text` (the file as it is open here) for a rewind review's `diff` (old side: the file as it was read
 * then; new side: the file after the rewind). Each part is drawn where its lines stand here (`placeHunk`), and a part whose
 * lines were edited here since is left out and counted. Refused, with a sentence, when the file was not there, when there
 * is nothing to draw, or when no part's lines stand here any more.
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
  let backCount = 0, cut = false, left = 0, moved = false, firstLeft = 0;
  // How far the text here has moved from the diff's line numbers, as of the last part drawn, and where the next may start.
  let offset = 0, floor = 1;
  for (const h of hunks) {
    // An empty old side starts at the line before it (the unified diff convention).
    const own = h.aCount ? h.aStart : h.aStart + 1;
    const block = h.rows.filter((r) => r.kind !== "+").map((r) => r.text);
    const start = placeHunk(doc, block, own + offset, floor);
    if (start === undefined) { left++; if (!firstLeft) firstLeft = firstDiffering(doc, block, own + offset); continue; }
    if (start !== own) moved = true;
    offset = start - own;
    floor = start + block.length;
    let line = start;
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
      if (r.kind === "-") gone.push(line);
      line++;
    }
  }
  if (left === hunks.length) {
    return { ok: false, reason: `Line ${firstLeft} here is not the line this rewind was worked out from, and the lines it changes were not found anywhere else here, so it can't be drawn over the code. The diff above still shows it.` };
  }
  return { ok: true, marks: { gone, back }, gone: gone.length, back: backCount, complete: complete && !cut, left, parts: hunks.length, moved };
}

/**
 * Round two hundred and eighty-one: the marks as they are drawn over the code. Each line a rewind would bring back is a
 * past copy of the file that only this drawing shows, so it is shown as the review panel above shows the same line
 * (ReviewPanel.tsx `rowsShown`): the digits of a card or routing number hidden in place but its last four (a routing
 * number's last three), every other character as written, so the line keeps its length and its place (`digitsMasked`).
 * The lines a rewind would remove are the file's own text here and are only struck through, as written. Only for what is
 * drawn: the marks given, the review, its diff and the file are never changed, and nothing is written.
 */
export const marksShown = (m: GhostMarks): GhostMarks => ({
  gone: m.gone,
  back: m.back.map((b) => ({ after: b.after, lines: b.lines.map(digitsMasked) })),
});

const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

/** One plain sentence for the panel once the marks are drawn. */
export function ghostDrawnText(d: Extract<GhostDraw, { ok: true }>): string {
  const parts = [
    d.gone ? `${lines(d.gone)} a rewind would remove ${d.gone === 1 ? "is" : "are"} struck through` : "",
    d.back ? `${lines(d.back)} it would bring back ${d.back === 1 ? "is" : "are"} shown in between, marked “Comes back”` : "",
  ].filter(Boolean);
  const left = d.left
    ? ` ${d.left} of ${d.parts} parts ${d.left === 1 ? "is" : "are"} not drawn, because ${d.left === 1 ? "its lines were" : "their lines were"} edited here since. The diff above shows ${d.left === 1 ? "it" : "them"}.`
    : "";
  const moved = d.moved ? " Lines here have moved since it was worked out, so it is drawn where they are now." : "";
  return `Drawn over the code: ${parts.join(", and ")}. Nothing is applied. It is drawn again as you edit.${moved}${left}${d.complete ? "" : " Only part of the change is drawn."}`;
}
