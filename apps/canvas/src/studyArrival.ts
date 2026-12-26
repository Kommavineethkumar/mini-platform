// Study from Reader (Labs: the Reader's `labsStudy`; docs/design/reader-study.md). The Reader's "Map it in Canvas" opens the Canvas
// with `{ handoff: { v: 1, id, at, from: "reader", title, map, back: { path } } }`: the excerpts of one PDF as a tree, the PDF's
// title at the root, a branch per chapter and a node per excerpt, each excerpt node naming its page and its excerpt id. It lands
// as a two-sided mind map beside what is on the board, one step of Undo, as Creative's and Builder's hand-offs do (handoff.ts),
// and each node keeps, on this device only, the way back to its passage: "Open in Reader · p. 12" under a selected node opens
// the PDF at that page with the passage lit.
//
// Read gently: a node past the limits is left out and counted, never a refusal of the whole map. What comes from Reader is
// only text, page numbers and ids, so the map cannot carry anything the board would run. Pure but for nothing: App.tsx does the rest.
import { HANDOFF_KEY, HANDOFF_MAX_AGE_MS, HANDOFF_V, type Read } from "./handoff";
import type { GraphColor, TreeNode } from "./graph/types";
import { textOf, type Doc, type ShapeId } from "./model";

export const READER_APP = "dev.mini.reader";
export const READER_NAME = "Reader";
export const STUDY_MAP_LIMITS = { nodes: 150, depth: 7, label: 240, title: 200, path: 1024 } as const;

const ID = /^[a-z0-9]{8,40}$/;
const EXCERPT = /^x[a-z0-9]{10}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const lines = (s: string): string => s.split(/\r\n|\r|\n/).map((l) => l.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim()).filter(Boolean).join("\n");
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** Where a node goes back to in the PDF: the page, and the excerpt when the node is one. */
export interface StudySource { page: number; excerpt?: string }

/** A map from Reader, ready to put down. */
export interface StudyArrival {
  id: string;
  title: string;
  /** The PDF it came from, as the Reader named it: the way back. */
  path: string;
  tree: TreeNode;
  /** Tree node id to where it goes back to. */
  sources: Map<string, StudySource>;
  /** Nodes left out past the limits. */
  left: number;
}

const BRANCHES: readonly GraphColor[] = ["accent", "ok", "progress", "danger", "private"];
const page = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 100_000 ? v : undefined);

/** A PDF path as the Reader sends it: one line, not too long, ending in .pdf. */
export function studyPath(v: unknown): string | null {
  if (typeof v !== "string" || !v || v.length > STUDY_MAP_LIMITS.path || line(v) !== v.trim() || !/\.pdf$/i.test(v.trim())) return null;
  return v.trim();
}

/**
 * A map from Reader read from view params: null when they carry no hand-off from Reader (anything else is left to handoff.ts),
 * a refusal in words when one is there but cannot be used, else the map to put down.
 */
export function readStudyArrival(params: unknown, now: number): Read<StudyArrival> {
  const p = rec(params);
  const h = p ? rec(p[HANDOFF_KEY]) : null;
  // Reader's "Put on a board" sends groups of notes instead of a map (handoff.ts).
  if (h?.from !== "reader" || (h.map === undefined && Array.isArray(h.groups))) return null;
  const refuse = (why: string): Read<StudyArrival> => ({ ok: false, reason: `${why} Try again from ${READER_NAME}.` });
  if (h.v !== HANDOFF_V || typeof h.id !== "string" || !ID.test(h.id)) return refuse("Canvas could not read the map that was sent.");
  if (typeof h.at !== "number" || !Number.isFinite(h.at) || Math.abs(now - h.at) > HANDOFF_MAX_AGE_MS) return refuse("That was sent a while ago, so Canvas left the board as it is.");
  const path = studyPath(rec(h.back)?.path);
  if (!path) return refuse("Canvas could not tell which PDF the map came from.");
  const root = rec(h.map);
  if (!root) return refuse("Canvas could not read the map that was sent.");

  let count = 0, left = 0;
  const sources = new Map<string, StudySource>();
  const countAll = (v: unknown): number => { const r = rec(v); return r ? 1 + (Array.isArray(r.c) ? r.c.reduce((n: number, c) => n + countAll(c), 0) : 0) : 0; };
  const node = (v: unknown, depth: number): TreeNode | null => {
    const r = rec(v);
    if (!r) return null;
    const label = typeof r.t === "string" ? cut(lines(r.t), STUDY_MAP_LIMITS.label) : "";
    if (!label || count >= STUDY_MAP_LIMITS.nodes || depth > STUDY_MAP_LIMITS.depth) { left += countAll(v); return null; }
    const id = `s${count++}`;
    const at = page(r.p), ex = typeof r.x === "string" && EXCERPT.test(r.x) ? r.x : undefined;
    if (at) sources.set(id, { page: at, ...(ex ? { excerpt: ex } : {}) });
    const children: TreeNode[] = [];
    for (const c of Array.isArray(r.c) ? r.c : []) { const n = node(c, depth + 1); if (n) children.push(n); }
    return { id, label, children };
  };
  const title = cut(line(typeof root.t === "string" ? root.t : "") || (typeof h.title === "string" ? line(h.title) : "") || "Study", STUDY_MAP_LIMITS.title);
  count = 1;
  const tree: TreeNode = { id: "s0", label: title, shape: "pill", color: "neutral", children: [] };
  for (const c of Array.isArray(root.c) ? root.c : []) { const n = node(c, 1); if (n) tree.children.push(n); }
  if (!tree.children.length) return refuse("The map that was sent has no excerpts yet.");
  // A colour to each top-level branch, as an outline pasted on the board gets (mindOps.ts).
  tree.children.forEach((b, i) => {
    const color = BRANCHES[i % BRANCHES.length] ?? "accent";
    const paint = (n: TreeNode) => { n.color = color; n.children.forEach(paint); };
    paint(b);
  });
  return { ok: true, value: { id: h.id, title, path, tree, sources, left } };
}

/** Why the board cannot take the map now, in words, or null when it can. */
export interface StudyBoardState { status: string; readOnly: boolean; past: boolean; presenting: boolean; fits: boolean }
export function studyRefusal(s: StudyBoardState): string | null {
  if (s.status === "loading" || s.status === "closed" || s.status === "none") return "The map from Reader could not go on the board: the board is not open. Open Canvas, then try again.";
  if (s.readOnly) return "This board is view only, so the map from Reader was not added. Ask for edit access, or put it on a board of your own.";
  if (s.past) return "Canvas is showing an earlier version of this board. Close Board history, then try again from Reader.";
  if (s.presenting) return "Canvas is presenting this board. Stop presenting, then try again from Reader.";
  if (!s.fits) return "This board does not have room for the map from Reader. Delete some shapes, or start another board.";
  return null;
}

/** The notice's second line: how much arrived, and what was left out. */
export function studySentence(excerpts: number, left: number): string {
  const n = excerpts === 1 ? "1 excerpt" : `${excerpts} excerpts`;
  const out = left ? ` ${left === 1 ? "1 more was" : `${left} more were`} left out: the board takes ${STUDY_MAP_LIMITS.nodes} at a time.` : "";
  return `${n}, each going back to its page.${out}`;
}

// ------------------------------------------------------------------ the way back, kept on this device

/** Device storage: which shapes on which board go back to which passage. Never on the board itself, which others see. */
export const STUDY_LINKS_KEY = "mini.canvas.studylinks.v1";
const MAX_ARRIVALS = 40;

/** One map put down: the board, the PDF and, per shape, its page and excerpt. */
export interface StudyLinks { board: string; at: number; path: string; links: [ShapeId, number, string?][] }

export function readStudyLinks(stored: unknown): StudyLinks[] {
  const s = rec(stored);
  if (s?.v !== 1 || !Array.isArray(s.arrivals)) return [];
  const out: StudyLinks[] = [];
  for (const a of s.arrivals.slice(-MAX_ARRIVALS)) {
    const r = rec(a), path = studyPath(r?.path);
    if (!r || typeof r.board !== "string" || r.board.length > 400 || !path || typeof r.at !== "number" || !Array.isArray(r.links)) continue;
    const links: StudyLinks["links"] = [];
    for (const l of r.links.slice(0, STUDY_MAP_LIMITS.nodes)) {
      if (!Array.isArray(l) || typeof l[0] !== "string" || l[0].length > 64 || !page(l[1])) continue;
      links.push(typeof l[2] === "string" && EXCERPT.test(l[2]) ? [l[0] as ShapeId, l[1] as number, l[2]] : [l[0] as ShapeId, l[1] as number]);
    }
    out.push({ board: r.board, at: r.at, path, links });
  }
  return out;
}

export function keepStudyLinks(book: readonly StudyLinks[], add: StudyLinks): { v: 1; arrivals: StudyLinks[] } {
  return { v: 1, arrivals: [...book, add].slice(-MAX_ARRIVALS) };
}

/** What the shapes `placed` (tree node id to shape) go back to, for the book. */
export function linksFor(sources: ReadonlyMap<string, StudySource>, placed: ReadonlyMap<string, ShapeId>): StudyLinks["links"] {
  const out: StudyLinks["links"] = [];
  for (const [node, src] of sources) {
    const shape = placed.get(node);
    if (shape) out.push(src.excerpt ? [shape, src.page, src.excerpt] : [shape, src.page]);
  }
  return out;
}

/** A way back from one shape on the board open now. */
export interface StudyWay { shape: ShapeId; path: string; page: number; excerpt?: string; nodeLabel?: string }

/** The ways back from the shapes in `ids` on `board` that are still there (newest arrival first wins), at most `max`. */
export function studyWays(book: readonly StudyLinks[], board: string | null, doc: Doc, ids: readonly ShapeId[], max = 8): StudyWay[] {
  if (!board || !ids.length) return [];
  const want = new Set(ids), out: StudyWay[] = [], done = new Set<ShapeId>();
  for (let i = book.length - 1; i >= 0 && out.length < max; i--) {
    const a = book[i];
    if (a?.board !== board) continue;
    for (const [shape, at, excerpt] of a.links) {
      if (out.length >= max) break;
      if (!want.has(shape) || done.has(shape) || !doc.has(shape)) continue;
      done.add(shape);
      // Use the visible node's words, not the private PDF path or excerpt id, to tell same-page links apart.
      const label = cut(line(textOf(doc.get(shape)) ?? ""), 80);
      out.push({ shape, path: a.path, page: at, ...(excerpt ? { excerpt } : {}), ...(label ? { nodeLabel: label } : {}) });
    }
  }
  return out;
}

/** The view params that open the passage in Reader (its policy.ts `openTarget`, and `excerpt` for Study). */
export const readerParams = (w: StudyWay) => ({ path: w.path, page: w.page, ...(w.excerpt ? { excerpt: w.excerpt } : {}) });
/** The button's words. */
export const wayWords = (w: StudyWay): string => `Open in Reader · p. ${w.page}`;

/** Preserve the visible action words; break identical names within this selection in display order. */
export function studyWayNames(ways: readonly StudyWay[]): string[] {
  const names = ways.map((w) => `${wayWords(w)}, ${w.nodeLabel ?? "the passage this came from"}`);
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1);
  return names.map((name) => {
    const total = totals.get(name) ?? 1;
    if (total === 1) return name;
    const at = (seen.get(name) ?? 0) + 1;
    seen.set(name, at);
    return `${name} (${at} of ${total})`;
  });
}
