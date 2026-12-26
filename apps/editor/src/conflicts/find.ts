// Settle merge conflicts: where git left two versions of the same lines in a text, what each side is called in plain words, and
// what the text becomes for each choice. Pure: lines and offsets in and out, no editor.

/** A text as the Editor holds it (CodeMirror's `Text`), as far as this needs it. */
export interface Lines { iterLines(): Iterable<string> }

/** One conflict. Each number is where the line of a marker starts; `to` is the end of the last one's line. */
export interface Conflict {
  from: number;
  /** The line over what both sides started from, when git was asked to write that too (diff3). */
  base?: number;
  mid: number;
  end: number;
  to: number;
  /** What git wrote after the first and the last marker. */
  ours: string;
  theirs: string;
  /** More than one line of seven equals signs: which of them parts the sides can't be told, so no choice is offered. */
  unsure?: true;
}

const MARK = 7;
/** Which marker a line is: seven of one character at its start, then the end of the line or a space (never more of them). */
export function markerOf(line: string): "<" | "|" | "=" | ">" | null {
  const c = line[0];
  if ((c !== "<" && c !== "|" && c !== "=" && c !== ">") || line.length < MARK) return null;
  for (let i = 1; i < MARK; i++) if (line[i] !== c) return null;
  // git writes nothing after the one in the middle.
  return line.length === MARK || (c !== "=" && line[MARK] === " ") ? c : null;
}
const labelOf = (line: string): string => line.slice(MARK).trim();

/** Every full set of markers in their order. A lone one, one out of order, or a heading underlined with "=======" is just text. */
export function findConflicts(text: Lines): Conflict[] {
  const out: Conflict[] = [];
  let at = 0, open: { from: number; ours: string; base?: number; mid?: number; unsure?: true } | null = null;
  for (const line of text.iterLines()) {
    const m = markerOf(line);
    if (m === "<") open = { from: at, ours: labelOf(line) };
    else if (m && open) {
      if (m === "|") { if (open.mid === undefined && open.base === undefined) open.base = at; }
      else if (m === "=") { if (open.mid === undefined) open.mid = at; else open.unsure = true; }
      else {
        if (open.mid !== undefined) out.push({ ...open, mid: open.mid, end: at, to: at + line.length, theirs: labelOf(line) });
        open = null;
      }
    }
    at += line.length + 1;
  }
  return out;
}

export type Keep = "ours" | "theirs" | "both";
/** What is put in place of a conflict: from `from` to `to`, `insert`. `slice` reads the text. */
export function settled(c: Conflict, keep: Keep, slice: (from: number, to: number) => string, length: number): { from: number; to: number; insert: string } {
  // What stands between two marker lines, each line with its line break.
  const between = (marker: number, next: number) => { const s = slice(marker, next), i = s.indexOf("\n"); return i < 0 ? "" : s.slice(i + 1); };
  const ours = between(c.from, c.base ?? c.mid), theirs = between(c.mid, c.end), text = keep === "ours" ? ours : keep === "theirs" ? theirs : ours + theirs;
  // The last marker's own line break goes with it, so the lines kept end as they did. At the very end of the file it has none.
  if (c.to < length) return { from: c.from, to: c.to + 1, insert: text };
  if (text) return { from: c.from, to: c.to, insert: text.slice(0, -1) };
  return { from: Math.max(0, c.from - 1), to: c.to, insert: "" };
}

/** The conflict to go to from `head`: the next one that begins after it (or the one before), round to the other end. */
export function stepTo(list: readonly Conflict[], head: number, dir: 1 | -1): number {
  // Up to where the caret is: how many begin there or before, and how many end before.
  const begun = list.filter((c) => c.from <= head).length, over = list.filter((c) => c.to < head).length;
  return dir > 0 ? (begun < list.length ? begun : 0) : (over || list.length) - 1;
}

// ------------------------------------------------------------------ words

/** What git calls a side, without what only git needs: empty when that says nothing to a person. `branch`: the one they are on, when known. */
export function plainName(label: string, branch: string | null): string {
  // A renamed file: the side, then the name the file has there. No branch name holds a colon.
  const name = /^[^\s:]+(?=:)/.exec(label)?.[0] ?? label;
  if (name === "HEAD") return branch ?? "";
  if (/^(?:ours|theirs|current|incoming|updated upstream)$/i.test(name)) return "";
  if (/^stashed changes$/i.test(name)) return "what you set aside";
  if (/^[0-9a-f]{40,64}$/.test(name)) return `commit ${name.slice(0, 7)}`;
  // A commit being applied: its message says more than its number.
  const said = /^[0-9a-f]{7,64}(?:\.\.\. (.+)| \((.+)\))$/.exec(name);
  return said?.[1] ?? said?.[2] ?? name;
}
export function sideWords(side: "ours" | "theirs", label: string, branch: string | null): string {
  if (!label) return side === "ours" ? "Current" : "Incoming";
  const name = plainName(label, branch), words = side === "ours" ? "On this side" : "Coming in";
  return name ? `${words} (${name})` : words;
}
export const BASE_WORDS = "Before both changes";
export const UNSURE_NAME = "Two versions of these lines";
export const UNSURE_WORDS = "There is more than one ======= line in here, so settle this one by hand.";
export const toSettle = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "conflict" : "conflicts"} to settle`;
