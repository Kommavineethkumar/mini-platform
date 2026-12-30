// Notes from a list (Labs, `labsListNotes`, off by default): paste a plain list onto the board and every line becomes a
// sticky note, laid out the way the list was written. Lines in one run make one grid; runs split by blank lines become
// columns side by side, each in its own colour; a run that starts with a heading ("Went well:" or "# Went well") becomes
// a frame of that name holding its notes. Cells copied from a spreadsheet become columns too, the top row naming them.
// `Copy notes as a list` goes the other way: the selected notes, frame by frame, as lines another app (or this board)
// can take, so a board, a chat and a doc pass the same notes back and forth without retyping.
//
// Nothing here reads the screen or writes the board: App.tsx says where the notes go and commits the ops, one undo step.
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import { readRows } from "./lineup";
import { edgePos, isBox, isConnector, MAX_TEXT, removeOps, textOf, toLocal, type BoxShape, type Doc, type DocOp, type Fill, type ParentId, type ShapeId, type Tree } from "./model";
import { quoteStickyHeight } from "./seams";
import type { Layout } from "./spatial";
import { cutText, textPx, type TextSize } from "./textLayout";

/** The Canvas app's own Labs switch (manifest setting `labsListNotes`): only an explicit `true` turns it on. */
export const listNotesLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsListNotes === true;

/** The most notes one paste adds; the lines past it are left out and the message says how many. */
export const LIST_NOTES_MAX = 120;
/** A new note's width (and its least height): the size a sticky note drawn by hand has. */
export const LIST_NOTE = 160;
/** The space between notes, and between a frame's edge and its notes. */
export const LIST_GAP = 24;
/** The space between groups. */
export const LIST_GROUP_GAP = 56;
/** Past this many notes a group's column becomes two columns, so it does not run far down the board. */
export const LIST_TALL = 6;
/** The colours groups take in turn, starting from the colour a new sticky has on this device. */
export const LIST_COLOURS: readonly Fill[] = ["progress", "accent", "ok", "danger", "private"];

export interface NoteGroup {
  /** The heading the group started with, without its marks; null for a run of lines with none. */
  title: string | null;
  items: string[];
}

export interface ListRead {
  groups: NoteGroup[];
  /** How many notes the groups hold. */
  notes: number;
  /** Lines left out past `LIST_NOTES_MAX`. */
  left: number;
  /** The text was cells copied from a spreadsheet. */
  table: boolean;
}

// A list mark at the start of a line: a bullet, a number, or a task box, alone or together ("- [ ] Book the room").
const MARK = /^(?:[-*+•▪◦‣]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s+)/;
// A line that is only a mark, with nothing written after it.
const BARE_MARK = /^(?:[-*+•▪◦‣]|\d{1,3}[.)]|\[[ xX]?\])$/;
const HEADING = /^#{1,6}\s+(.+)$/;

/** A line's words: no list marks, no spaces at the ends, inner runs of spaces kept to one. */
export function noteWords(line: string): string {
  let s = line.replace(/\t+/g, " ").trim();
  for (let i = 0; i < 3 && MARK.test(s); i++) s = s.replace(MARK, "").trim();
  if (BARE_MARK.test(s)) return "";
  return cutText(s.replace(/ {2,}/g, " "), MAX_TEXT);
}

/** The heading a run of lines starts with, or null: a Markdown heading, or a short line ending in a colon. */
export function headingOf(line: string): string | null {
  const t = line.trim(), h = HEADING.exec(t);
  if (h?.[1]) return h[1].replace(/:$/, "").trim() || null;
  if (t.length > 1 && t.length <= 80 && t.endsWith(":") && !MARK.test(t)) return t.slice(0, -1).trim() || null;
  return null;
}

const isTable = (lines: readonly string[]): boolean => {
  const filled = lines.filter((l) => l.trim());
  if (!filled.length) return false;
  const tabbed = filled.filter((l) => l.includes("\t")).length;
  return tabbed > 0 && tabbed >= Math.ceil(filled.length * 0.8);
};

/**
 * The notes a pasted text makes, or null when it holds no words. Spreadsheet cells (lines split by tabs) become
 * columns, the top row naming them when there is more than one row. Otherwise blank lines split the text into groups,
 * and a group of two or more lines whose first line is a heading takes it as its title.
 */
export function readList(text: string): ListRead | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let groups: NoteGroup[] = [];
  const table = isTable(lines);
  if (table) {
    const rows = lines.filter((l) => l.trim()).map((l) => l.split("\t").map(noteWords));
    const cols = Math.max(...rows.map((r) => r.length));
    if (rows.length === 1) groups = [{ title: null, items: (rows[0] ?? []).filter(Boolean) }];
    else for (let c = 0; c < cols; c++) {
      const items = rows.slice(1).map((r) => r[c] ?? "").filter(Boolean);
      if (items.length) groups.push({ title: rows[0]?.[c] || null, items });
    }
  } else {
    let run: string[] = [];
    const close = () => {
      if (!run.length) return;
      const title = run.length > 1 ? headingOf(run[0] ?? "") : null;
      const items = (title ? run.slice(1) : run).map(noteWords).filter(Boolean);
      if (items.length) groups.push({ title, items });
      run = [];
    };
    for (const l of lines) { if (l.trim()) run.push(l); else close(); }
    close();
  }
  // Keep the first LIST_NOTES_MAX notes, in the order they were written.
  let room = LIST_NOTES_MAX, left = 0;
  groups = groups.map((g) => {
    const keep = g.items.slice(0, Math.max(0, room));
    left += g.items.length - keep.length;
    room -= keep.length;
    return { title: g.title, items: keep };
  }).filter((g) => g.items.length);
  const notes = groups.reduce((n, g) => n + g.items.length, 0);
  return notes ? { groups, notes, left, table } : null;
}

/** How many notes wide one group is laid out: one run reads as a square-ish grid, a column of many becomes two. */
export function gridCols(n: number, alone: boolean): number {
  if (!alone) return n > LIST_TALL ? 2 : 1;
  if (n <= 4) return Math.max(1, n);
  return Math.min(6, Math.ceil(Math.sqrt(n)));
}

/** The colour group `i` takes: one group keeps the colour a new sticky has here, more groups step through the rest. */
export function groupFill(i: number, groups: number, base: Fill): Fill {
  if (groups <= 1) return base;
  const start = Math.max(0, LIST_COLOURS.indexOf(base));
  return LIST_COLOURS[(start + i) % LIST_COLOURS.length] ?? base;
}

export interface ListTarget {
  doc: Doc;
  tree: Tree;
  /** The frame the paste landed in, or the board. */
  parent: ParentId;
  /** The point the notes are centred on, in `parent`'s space. */
  anchor: { x: number; y: number };
  nextId: () => ShapeId;
  /** The colour a new sticky has on this device. */
  base?: Fill;
  /** How wide and at least how tall each note is; absent, the size of a new sticky. */
  size?: { w: number; h: number; /** How large its words are, when not the usual size. */ textSize?: TextSize };
}

export interface ListPlaced {
  ops: DocOp[];
  /** What to select once they are in: the frames, and the notes not in one. */
  top: ShapeId[];
  /** Every note added. */
  notes: ShapeId[];
}

/**
 * The create ops that put `read` on the board, centred on the anchor, in front of what `parent` already holds. Groups
 * sit side by side, tops aligned; a titled group is a frame sized to its notes, the rest are loose notes.
 */
export function listNotesOps(read: ListRead, t: ListTarget): ListPlaced {
  type Part = { kind: "sticky" | "frame"; x: number; y: number; w: number; h: number; text: string; fill?: Fill; in?: number };
  const parts: Part[] = [];
  const base = t.base ?? DEFAULT_FILL.sticky.fill;
  const alone = read.groups.length === 1, nw = t.size?.w ?? LIST_NOTE, nh = t.size?.h ?? LIST_NOTE;
  let x = 0, tallest = 0;
  read.groups.forEach((g, gi) => {
    const cols = gridCols(g.items.length, alone);
    const hs = g.items.map((s) => quoteStickyHeight(s, nw, nh, textPx(t.size)));
    const rows: number[] = [];
    hs.forEach((h, i) => { const r = Math.floor(i / cols); rows[r] = Math.max(rows[r] ?? 0, h); });
    const pad = g.title ? LIST_GAP : 0;
    const w = cols * nw + (cols - 1) * LIST_GAP + 2 * pad;
    const h = rows.reduce((n, r) => n + r, 0) + (rows.length - 1) * LIST_GAP + 2 * pad;
    const frame = g.title ? parts.push({ kind: "frame", x, y: 0, w, h, text: g.title }) - 1 : undefined;
    const fill = groupFill(gi, read.groups.length, base);
    let ry = pad;
    rows.forEach((rh, r) => {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c, text = g.items[i];
        if (text === undefined) continue;
        const nx = pad + c * (nw + LIST_GAP);
        parts.push({ kind: "sticky", x: frame === undefined ? x + nx : nx, y: ry, w: nw, h: hs[i] ?? nh, text, fill, ...(frame === undefined ? {} : { in: frame }) });
      }
      ry += rh + LIST_GAP;
    });
    x += w + LIST_GROUP_GAP;
    tallest = Math.max(tallest, h);
  });
  const width = x - LIST_GROUP_GAP;
  const dx = Math.round(t.anchor.x - width / 2), dy = Math.round(t.anchor.y - tallest / 2);

  const ids = parts.map(() => t.nextId());
  const last = new Map<ParentId, string>();
  const pos = (parent: ParentId): string => {
    const prev = last.get(parent);
    const next = prev ? between(prev, null) : parent === t.parent ? edgePos(t.doc, t.tree, parent, "front") : between(null, null);
    last.set(parent, next);
    return next;
  };
  const ops: DocOp[] = [], top: ShapeId[] = [], notes: ShapeId[] = [];
  // Frames first, so each is behind the loose notes that follow it and exists before the notes it holds.
  const order = parts.map((p, i) => ({ p, i })).sort((a, b) => Number(b.p.kind === "frame") - Number(a.p.kind === "frame"));
  for (const { p, i } of order) {
    const id = ids[i] as ShapeId;
    const inside = p.in === undefined ? undefined : ids[p.in];
    const parent: ParentId = inside ?? t.parent;
    const look = p.kind === "frame" ? DEFAULT_FILL.frame : { fill: p.fill ?? base, stroke: DEFAULT_FILL.sticky.stroke };
    const shape: BoxShape = {
      kind: p.kind, parent: { id: parent, pos: pos(parent) },
      x: inside ? p.x : p.x + dx, y: inside ? p.y : p.y + dy, w: p.w, h: p.h, rot: 0,
      fill: look.fill, stroke: look.stroke, text: p.text, ...(p.kind === "sticky" && t.size?.textSize ? { textSize: t.size.textSize } : {}),
    };
    ops.push({ op: "create", id, shape });
    if (!inside) top.push(id);
    if (p.kind === "sticky") notes.push(id);
  }
  return { ops, top, notes };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n === 1 ? "a" : n} ${n === 1 ? one : many}`;

/** What is said once the notes are in. */
export function listNotesWords(read: ListRead): string {
  const framed = read.groups.filter((g) => g.title).length;
  const notes = plural(read.notes, "sticky note");
  const how = read.groups.length < 2
    ? framed ? ` in a frame named ${read.groups[0]?.title}` : ""
    : framed === read.groups.length ? ` in ${read.groups.length} frames` : ` in ${read.groups.length} groups`;
  const left = read.left ? ` ${plural(read.left, "line")} past ${LIST_NOTES_MAX} ${read.left === 1 ? "was" : "were"} left out.` : "";
  return `Added ${notes} from the pasted ${read.table ? "cells" : "list"}${how}.${left}`;
}

/**
 * The selected notes as a list another app can take, and this board can paste back into the same groups: shapes not in
 * a frame first, in reading order, then each frame as a heading ("Name:") over its notes, groups split by a blank
 * line. A selected frame brings the notes in it. A note's own line breaks become spaces, so each note is one line.
 * Connectors and shapes with no words are left out; null when nothing has words.
 */
export function listText(layout: Pick<Layout, "doc" | "tree" | "visible">, ids: readonly ShapeId[]): { text: string; notes: number; groups: number } | null {
  const { doc, tree } = layout;
  const words = (id: ShapeId): string => {
    const s = doc.get(id);
    return s && !isConnector(s) ? (textOf(s) ?? "").replace(/\s*\n\s*/g, " ").trim() : "";
  };
  const isFrame = (id: ShapeId) => doc.get(id)?.kind === "frame";
  const boxOf = (id: ShapeId) => { const b = layout.visible(id); return b ? { id, x: b.x, y: b.y, w: b.w, h: b.h } : null; };
  const inOrder = (list: readonly ShapeId[]) => readRows(list.map(boxOf).filter((b) => b !== null)).flat().map((b) => b.id);

  const picked = new Set(ids.filter((id) => doc.has(id)));
  const frames = new Map<ShapeId, ShapeId[]>();
  const loose: ShapeId[] = [];
  for (const id of picked) {
    if (isFrame(id)) { if (!frames.has(id)) frames.set(id, []); continue; }
    const p = tree.parents.get(id);
    if (p && p !== "root" && picked.has(p) && isFrame(p)) continue; // listed with its frame below
    loose.push(id);
  }
  for (const f of frames.keys()) frames.set(f, (tree.children.get(f) ?? []).filter((c) => !isFrame(c)));

  const blocks: string[][] = [];
  const looseLines = inOrder(loose).map(words).filter(Boolean);
  if (looseLines.length) blocks.push(looseLines);
  for (const f of inOrder([...frames.keys()])) {
    const lines = inOrder(frames.get(f) ?? []).map(words).filter(Boolean);
    if (!lines.length) continue;
    blocks.push([`${words(f) || "Frame"}:`, ...lines]);
  }
  if (!blocks.length) return null;
  const notes = blocks.reduce((n, b, i) => n + b.length - (i === 0 && looseLines.length ? 0 : 1), 0);
  return { text: blocks.map((b) => b.join("\n")).join("\n\n"), notes, groups: blocks.length };
}

/** What is said once the list is copied. */
export function copyListWords(notes: number, groups: number): string {
  return `Copied ${plural(notes, "note")} as a list${groups > 1 ? ` in ${groups} groups` : ""}. Paste it into a message or a doc, or back onto a board.`;
}

/**
 * A pasted list that became a mind map, as sticky notes in the map's place: one step takes the map off and puts them there. Null when
 * the list makes fewer than two notes, or when the map is no longer the shapes that were made (`made`): then it is somebody's work.
 */
export function mapAsNotesOps(text: string, made: readonly ShapeId[], l: Layout, nextId: () => ShapeId): { ops: DocOp[]; top: ShapeId[] } | null {
  const read = readList(text), boxes = made.map((id) => l.doc.get(id)).filter(isBox);
  if (!read || read.notes < 2 || !boxes.length || made.some((id) => !l.doc.has(id))) return null;
  const all = made.flatMap((id) => { const b = isBox(l.doc.get(id)) ? l.bounds(id) : undefined; return b ? [b] : []; });
  const x = Math.min(...all.map((b) => b.x)), y = Math.min(...all.map((b) => b.y));
  const middle = { x: (x + Math.max(...all.map((b) => b.x + b.w))) / 2, y: (y + Math.max(...all.map((b) => b.y + b.h))) / 2 };
  const root = made.find((id) => isBox(l.doc.get(id))) as ShapeId, parent = l.tree.parents.get(root) ?? "root";
  const placed = listNotesOps(read, { doc: l.doc, tree: l.tree, parent, anchor: toLocal(l, parent, middle), nextId });
  return { ops: [...removeOps(l.doc, l.tree, [...made]), ...placed.ops], top: placed.top };
}
