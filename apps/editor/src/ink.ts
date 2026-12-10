// Circle it in the Editor (the shell's lab `labs.circleit`; CONTRACT § 5 "Ink commands"): the shell reads a pen stroke over
// this pane as a command on a block of the file in front and asks the Editor what is there, with the same four commands
// Notes answers. A block here is a paragraph: a run of lines up to an empty line (a single line is called a line). Only the
// shell sends these commands, and each one but `ink.at` waits for the person's press:
//
//   ink.at {x, y} | {caret: true}   which block is at that point of this frame's viewport (CodeMirror's own hit-test,
//                                   `posAtCoords`) or holds the cursor: its id and a few words of it. Changes nothing.
//   ink.pick {id, select?}          that block's text; with `select` (the default) it is also selected in the editor.
//   ink.cut {id}                    take that block out of the file, as an edit through CodeMirror (the same path as typing,
//                                   so the Editor's own undo takes it back too), with a token
//   ink.uncut {token}               put a cut block back where it was, while the same file is in front
//
// The file is never saved by this; it is edited like any keystroke and saved the way the Editor saves.

/** One block of a file: `[from, to)` in its text (`to` is before the line break that closes it), its first line (0-based). */
export interface EdBlock { from: number; to: number; line: number; lines: number; text: string }

/** Every block of `doc`, in order: runs of lines that are not empty (or only spaces). */
export function editorBlocks(doc: string): EdBlock[] {
  const lines = doc.split("\n");
  const out: EdBlock[] = [];
  let at = 0, i = 0;
  const starts: number[] = [];
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  while (i < lines.length) {
    if (!(lines[i] ?? "").trim()) { i++; continue; }
    let j = i + 1;
    while (j < lines.length && (lines[j] ?? "").trim()) j++;
    const from = starts[i] ?? 0, last = j - 1;
    const to = (starts[last] ?? 0) + (lines[last] ?? "").replace(/\r$/, "").length;
    out.push({ from, to, line: i, lines: j - i, text: doc.slice(from, to) });
    i = j;
  }
  return out;
}

/** The block that holds offset `pos`, or null on an empty line. */
export function edBlockAt(blocks: readonly EdBlock[], pos: number): EdBlock | null {
  return blocks.find((b) => pos >= b.from && pos <= b.to) ?? null;
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** The id the shell holds for a block: where it starts and what it says, so it goes stale when the block changes. */
export const edBlockId = (b: EdBlock): string => `${b.from}.${b.to}.${hash(b.text)}`;

/** The block `id` names in `doc` now (the nearest with the same words, if text before it moved), or null when it changed. */
export function findEdBlock(doc: string, id: string): EdBlock | null {
  const m = /^(\d+)\.(\d+)\.([0-9a-z]+)$/.exec(id);
  if (!m) return null;
  const from = Number(m[1]);
  const same = editorBlocks(doc).filter((b) => hash(b.text) === m[3]);
  if (!same.length) return null;
  return same.reduce((a, b) => (Math.abs(b.from - from) < Math.abs(a.from - from) ? b : a));
}

/** Control, direction and other hidden characters as spaces, so a label shows what it says. */
function visible(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const hidden = c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2064) || (c >= 0x2066 && c <= 0x2069) || c === 0xfeff;
    out += hidden ? " " : ch;
  }
  return out;
}

/** A few words of a block for the prompt: one line, at most `n` characters. */
export function edBlockLabel(b: Pick<EdBlock, "text">, n = 48): string {
  const one = visible(b.text).replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
}

/** What the prompt calls a block. */
export const edNoun = (b: Pick<EdBlock, "lines">): string => (b.lines === 1 ? "line" : "paragraph");

/** A cut, as one change: remove `[from, to)` of the file. `removed` is the text taken out, so it can go back. */
export interface EdCut { from: number; to: number; removed: string }

/**
 * The change that takes block `b` out of `doc` with one line break beside it (the one after it, or before it at the end
 * of the file). A block with an empty line on both sides (or at the start) takes the empty line after it too, so a cut
 * paragraph does not leave two empty lines where it was.
 */
export function edCutOf(doc: string, b: Pick<EdBlock, "from" | "to">): EdCut {
  let from = b.from, to = b.to;
  if (doc[to] === "\n") {
    to++;
    const emptyBefore = from === 0 || (doc[from - 1] === "\n" && (from === 1 || doc[from - 2] === "\n"));
    if (emptyBefore && doc[to] === "\n") to++;
  } else if (from > 0 && doc[from - 1] === "\n") from--;
  return { from, to, removed: doc.slice(from, to) };
}

export const INK_AT = "ink.at";
export const INK_PICK = "ink.pick";
export const INK_CUT = "ink.cut";
export const INK_UNCUT = "ink.uncut";

export interface EdInkDeps {
  /** The file in front, while its text is showing to edit: its path and text. Null otherwise (no file, a diff, a review). */
  front(): { path: string; doc: string } | null;
  /** CodeMirror's position at (x, y) in this frame's viewport, or null when the point is not over the text. */
  posAt(x: number, y: number): number | null;
  /** Where the cursor is in the file in front, or null. */
  caret(): number | null;
  /** Select `[from, to)` in the file in front and bring it into view. */
  select(from: number, to: number): void;
  /** Change the file in front through CodeMirror, as typing would. */
  change(c: { from: number; to: number; insert: string }, how: "delete" | "input"): void;
  announce?(text: string): void;
}

export type EdInkAnswer = { ok: true; text?: string; token?: string } | { ok: false; reason: string };
export interface EdInkBlock { id: string; label: string; noun: string }

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

/** The four commands over `d`. Cuts are remembered here, by token, for as long as this Editor is open. */
export function makeEditorInk(d: EdInkDeps) {
  const cuts = new Map<string, { path: string; at: number; removed: string }>();
  let seq = 0;
  const gone: EdInkAnswer = { ok: false, reason: "That part of the file changed or is gone, so the Editor left it alone." };
  const notFront: EdInkAnswer = { ok: false, reason: "Show the file in this pane to edit it, then try again." };
  const info = (b: EdBlock): EdInkBlock => ({ id: edBlockId(b), label: edBlockLabel(b), noun: edNoun(b) });
  return {
    /** Which block is at {x, y} (this frame's viewport) or at the cursor ({caret: true}). Reads only. */
    at(input: unknown): { block: EdInkBlock | null } {
      const f = d.front();
      if (!f) return { block: null };
      const i = rec(input);
      let pos: number | null = null;
      if (i.caret === true) pos = d.caret();
      else if (typeof i.x === "number" && typeof i.y === "number" && Number.isFinite(i.x) && Number.isFinite(i.y)) pos = d.posAt(i.x, i.y);
      const b = pos === null ? null : edBlockAt(editorBlocks(f.doc), pos);
      return { block: b ? info(b) : null };
    },
    /** The block's text; with `select` (the default) also selected in the editor, so the person sees what was picked. */
    pick(input: unknown): EdInkAnswer {
      const f = d.front(), i = rec(input);
      const b = f && typeof i.id === "string" ? findEdBlock(f.doc, i.id) : null;
      if (!b) return f ? gone : notFront;
      if (i.select !== false) {
        d.select(b.from, b.to);
        d.announce?.(`Picked the ${edNoun(b)} “${edBlockLabel(b, 40)}”.`);
      }
      return { ok: true, text: b.text };
    },
    /** Take the block out of the file, as typing would. Answers a token for `uncut`. */
    cut(input: unknown): EdInkAnswer {
      const f = d.front(), i = rec(input);
      if (!f) return notFront;
      const b = typeof i.id === "string" ? findEdBlock(f.doc, i.id) : null;
      if (!b) return gone;
      const c = edCutOf(f.doc, b);
      d.change({ from: c.from, to: c.to, insert: "" }, "delete");
      const token = `cut${++seq}`;
      cuts.set(token, { path: f.path, at: c.from, removed: c.removed });
      d.announce?.(`Cut the ${edNoun(b)} “${edBlockLabel(b, 40)}”.`);
      return { ok: true, token };
    },
    /** Put a cut block back where it was, while the same file is in front. */
    uncut(input: unknown): EdInkAnswer {
      const i = rec(input);
      const cut = typeof i.token === "string" ? cuts.get(i.token) : undefined;
      if (!cut) return { ok: false, reason: "The Editor no longer has that cut to put back." };
      const f = d.front();
      if (!f) return notFront;
      if (f.path !== cut.path) return { ok: false, reason: "Open the file it was cut from in this pane to put it back." };
      if (cut.at > f.doc.length) return { ok: false, reason: "The file changed too much to put it back where it was." };
      d.change({ from: cut.at, to: cut.at, insert: cut.removed }, "input");
      cuts.delete(i.token as string);
      d.announce?.("Put it back.");
      return { ok: true };
    },
    /** A new workspace: no cut from the one being left can be put back here. */
    clear(): void { cuts.clear(); },
  };
}
