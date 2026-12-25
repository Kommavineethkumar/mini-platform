// Study (Labs, the Reader's own `labsStudy` setting; docs/design/reader-study.md). MarginNote's idea, in the Reader: a passage
// the person excerpts becomes a card that stays lit on its page and grows a map beside the PDF. The map starts as the PDF's own
// shape (its chapters, from the outline), the person can hang a card under another, and every card goes back to its passage.
// "Map it in Canvas" sends the same tree to Canvas as a real mind map (canvasMap below).
//
// What is kept: the excerpts of one PDF, in the Reader's own storage on this device, one key per workspace and document
// (`studyKey`), written only on the person's press (Excerpt, a note typed on a card, Under the one above, Remove). The words
// are the person's own selection; the boxes are where those words sit on the page, as fractions of the page box. One action
// reads the key: `kept.items`, which answers the Notes app for the person and nobody else (keptExcerpts.ts), so the Agent never
// sees what someone studies unless they send it (share.ts). Pure: no DOM, no host.
import { leftOut } from "../stored";
import type { Rotation } from "../core";

export const STUDY_PREFIX = "mini.reader.study.v1:";
/** One key per workspace and PDF. A PDF picked from the computer has no path, and so keeps nothing. */
export const studyKey = (workspace: string, path: string): string => `${STUDY_PREFIX}${encodeURIComponent(workspace)}:${encodeURIComponent(path)}`;

export const STUDY_LIMITS = { from: 60, excerpts: 400, quote: 1200, note: 2000, rects: 24, chapter: 160, title: 200, depth: 6 } as const;
/** The colours a card can wear: the kit's hue names, in the order the swatch shows them. */
export const HUES = ["amber", "green", "blue", "violet", "rose"] as const;
export type Hue = (typeof HUES)[number];

/** A box on a page: fractions of the page box (0..1 from its left and top), as the page was drawn turned `rot`. */
export interface Box { x: number; y: number; w: number; h: number }

export interface Excerpt {
  /** "x" and ten letters or digits, made here. */
  id: string;
  page: number;
  /** The words, as the person selected them, spaces folded. */
  quote: string;
  /** The line boxes round those words on `page`; empty when excerpted in the reading view. */
  rects: Box[];
  /** The rotation the boxes were measured at. */
  rot: Rotation;
  /** The person's own words on the card. */
  note: string;
  /** Another excerpt this one hangs under, or null: under its chapter. */
  parent: string | null;
  /** The chapter the passage sat in when it was excerpted ("" when the PDF has none). */
  chapter: string;
  hue: Hue;
  /** When it was excerpted (ms). */
  at: number;
  /** The teammate this is a copy of (Team highlights): their words, so it is never shared on. Absent on the person's own. */
  from?: string;
}

export interface Study { excerpts: Excerpt[] }
export const EMPTY_STUDY: Study = { excerpts: [] };

const ROTS: readonly Rotation[] = [0, 90, 180, 270];
const ID = /^x[a-z0-9]{10}$/;
const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Half of a letter outside the first plane (an emoji, a mathematical letter), left by a PDF or by a cut. It would reach teammates as a broken character. */
const HALF = /\p{Surrogate}/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
export const oneLine = (s: string): string => s.replace(HALF, "").replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
/** The person's note keeps its line breaks, at most one blank line in a row. */
export const noteText = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  s.replace(HALF, "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(HALF, "").trimEnd()}…` : s);

/** A new excerpt id. */
export function excerptId(random: () => number = Math.random): string {
  let out = "x";
  for (let i = 0; i < 10; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

function readBox(v: unknown): Box | null {
  const r = rec(v);
  if (!r || !unit(r.x) || !unit(r.y) || !unit(r.w) || !unit(r.h) || r.w === 0 || r.h === 0) return null;
  if ((r.x as number) + (r.w as number) > 1.0001 || (r.y as number) + (r.h as number) > 1.0001) return null;
  return { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number };
}

function readExcerpt(v: unknown, pages: number): Excerpt | null {
  const r = rec(v);
  if (!r || typeof r.id !== "string" || !ID.test(r.id)) return null;
  if (!Number.isSafeInteger(r.page) || (r.page as number) < 1 || (pages > 0 && (r.page as number) > pages)) return null;
  const quote = typeof r.quote === "string" ? cut(oneLine(r.quote), STUDY_LIMITS.quote) : "";
  if (!quote) return null;
  const rects = Array.isArray(r.rects) ? r.rects.slice(0, STUDY_LIMITS.rects).map(readBox).filter((b): b is Box => b !== null) : [];
  const from = typeof r.from === "string" ? cut(oneLine(r.from), STUDY_LIMITS.from) : "";
  return {
    ...(from ? { from } : {}),
    id: r.id, page: r.page as number, quote, rects,
    rot: ROTS.includes(r.rot as Rotation) ? (r.rot as Rotation) : 0,
    note: typeof r.note === "string" ? cut(noteText(r.note), STUDY_LIMITS.note) : "",
    parent: typeof r.parent === "string" && ID.test(r.parent) ? r.parent : null,
    chapter: typeof r.chapter === "string" ? cut(oneLine(r.chapter), STUDY_LIMITS.chapter) : "",
    hue: HUES.includes(r.hue as Hue) ? (r.hue as Hue) : "amber",
    at: typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? r.at : 0,
  };
}

/**
 * What was stored, as this version reads it: each excerpt checked on its own (a bad one is left out, never the lot), ids once,
 * at most STUDY_LIMITS.excerpts, and a parent that is gone, or that would make a loop, read as none. `pages` (0: unknown) drops
 * excerpts past the end of a document that got shorter.
 */
export function readStudy(stored: unknown, pages = 0): Study {
  const r = rec(stored);
  if (r?.v !== 1 || !Array.isArray(r.excerpts)) return EMPTY_STUDY;
  const seen = new Set<string>();
  const out: Excerpt[] = [];
  for (const raw of r.excerpts) {
    if (out.length >= STUDY_LIMITS.excerpts) break;
    const e = readExcerpt(raw, pages);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return { excerpts: repairParents(out) };
}

/** As stored. The PDF's title goes with its excerpts, so they can be named where the PDF is not open (All PDFs, Notes). */
export const writeStudy = (s: Study, title = ""): { v: 1; excerpts: Excerpt[]; title?: string } => {
  const t = cut(oneLine(title), STUDY_LIMITS.title);
  return { v: 1, excerpts: s.excerpts, ...(t ? { title: t } : {}) };
};
/**
 * As stored in place of `stored`, which was read as `was`. An excerpt that was left out stays with the rest: one a newer Reader wrote,
 * or one past the end of a file that got shorter. Throws when nothing of it could be read.
 */
export const writeStudyOver = (stored: unknown, was: Study, next: Study, title = ""): { v: 1; excerpts: unknown[]; title?: string } => {
  const rest = leftOut(stored, "excerpts", was.excerpts.map((e) => e.id)), made = writeStudy(next, title);
  return rest.length ? { ...made, excerpts: [...made.excerpts, ...rest] } : made;
};
/** The title kept with a PDF's excerpts, or "" (one kept before titles were). */
export const readStudyTitle = (stored: unknown): string => { const t = rec(stored)?.title; return typeof t === "string" ? cut(oneLine(t), STUDY_LIMITS.title) : ""; };

/** Parents that are gone, deeper than STUDY_LIMITS.depth, or in a loop read as none. */
function repairParents(list: Excerpt[]): Excerpt[] {
  const by = new Map(list.map((e) => [e.id, e]));
  return list.map((e) => {
    let at = e.parent, depth = 0;
    const path = new Set([e.id]);
    while (at) {
      const p = by.get(at);
      if (!p || path.has(at) || ++depth > STUDY_LIMITS.depth) return { ...e, parent: null };
      path.add(at);
      at = p.parent;
    }
    return e;
  });
}

// ---------------------------------------------------------------- changes (each returns a new Study, or the same one)

export interface NewExcerpt { page: number; quote: string; rects: Box[]; rot: Rotation; chapter: string; note?: string; from?: string }

/** Why an excerpt was not added, in words; or null. */
export function cannotAdd(s: Study, n: NewExcerpt): string | null {
  if (!oneLine(n.quote)) return "Select some words on the page first.";
  if (s.excerpts.length >= STUDY_LIMITS.excerpts) return `This PDF already has ${STUDY_LIMITS.excerpts} excerpts. Remove some to add more.`;
  return null;
}

/** The same words on the same page excerpted again: the card already there. */
export function sameExcerpt(s: Study, n: NewExcerpt): Excerpt | undefined {
  const q = oneLine(n.quote);
  return s.excerpts.find((e) => e.page === n.page && e.quote === cut(q, STUDY_LIMITS.quote));
}

export function addExcerpt(s: Study, n: NewExcerpt, id: string, at: number, hue: Hue = "amber"): Study {
  if (cannotAdd(s, n) || sameExcerpt(s, n)) return s;
  const e: Excerpt = {
    id, page: n.page, quote: cut(oneLine(n.quote), STUDY_LIMITS.quote), rects: n.rects.slice(0, STUDY_LIMITS.rects).map((b) => readBox(b)).filter((b): b is Box => b !== null),
    rot: n.rot, note: cut(noteText(n.note ?? ""), STUDY_LIMITS.note), parent: null, chapter: cut(oneLine(n.chapter), STUDY_LIMITS.chapter), hue, at,
    ...(n.from ? { from: cut(oneLine(n.from), STUDY_LIMITS.from) } : {}),
  };
  return { excerpts: [...s.excerpts, e] };
}

const change = (s: Study, id: string, fn: (e: Excerpt) => Excerpt): Study => {
  let changed = false;
  const excerpts = s.excerpts.map((e) => { if (e.id !== id) return e; const n = fn(e); changed ||= n !== e; return n; });
  return changed ? { excerpts } : s;
};

export const setNote = (s: Study, id: string, note: string): Study =>
  change(s, id, (e) => { const n = cut(noteText(note), STUDY_LIMITS.note); return n === e.note ? e : { ...e, note: n }; });
export const setHue = (s: Study, id: string, hue: Hue): Study => change(s, id, (e) => (e.hue === hue || !HUES.includes(hue) ? e : { ...e, hue }));

/** Take an excerpt off: the cards under it move up to where it was. */
export function removeExcerpt(s: Study, id: string): Study {
  const gone = s.excerpts.find((e) => e.id === id);
  if (!gone) return s;
  return { excerpts: s.excerpts.filter((e) => e.id !== id).map((e) => (e.parent === id ? { ...e, parent: gone.parent } : e)) };
}

/** Put back an excerpt just removed, with the cards that moved up from under it hung under it again. */
export function restoreExcerpt(s: Study, e: Excerpt, kids: readonly string[]): Study {
  if (s.excerpts.some((x) => x.id === e.id) || s.excerpts.length >= STUDY_LIMITS.excerpts) return s;
  const back = { ...e, parent: e.parent && s.excerpts.some((x) => x.id === e.parent) ? e.parent : null };
  return { excerpts: [...s.excerpts, back].map((x) => (x.id !== e.id && kids.includes(x.id) && x.parent === back.parent ? { ...x, parent: e.id } : x)) };
}

/** How deep a card hangs (0: right under its chapter). */
export function depthOf(s: Study, id: string): number {
  const by = new Map(s.excerpts.map((e) => [e.id, e]));
  let d = 0, at = by.get(id)?.parent ?? null;
  while (at && d <= STUDY_LIMITS.depth) { d++; at = by.get(at)?.parent ?? null; }
  return d;
}

/** Hang `id` under `parent` (null: back under its chapter). Refused (the same Study) for a loop or past the deepest. */
export function moveUnder(s: Study, id: string, parent: string | null): Study {
  const me = s.excerpts.find((e) => e.id === id);
  if (!me || me.parent === parent) return s;
  if (parent !== null) {
    if (parent === id || !s.excerpts.some((e) => e.id === parent)) return s;
    // A loop: the new parent hangs, somewhere up, under this card.
    const by = new Map(s.excerpts.map((e) => [e.id, e]));
    for (let at: string | null = parent; at; at = by.get(at)?.parent ?? null) if (at === id) return s;
    if (depthOf(s, parent) + 1 + subtreeDepth(s, id) > STUDY_LIMITS.depth) return s;
  }
  return change(s, id, (e) => ({ ...e, parent }));
}

function subtreeDepth(s: Study, id: string): number {
  const kids = s.excerpts.filter((e) => e.parent === id);
  return kids.length ? 1 + Math.max(...kids.map((k) => subtreeDepth(s, k.id))) : 0;
}

// ---------------------------------------------------------------- the map

/** Where a card sits in reading order: its page, then how far down its first box is. */
const readingKey = (e: Excerpt): number => e.page * 10 + (e.rects[0] ? Math.min(0.9999, e.rects[0].y) * 10 : 0);
export const byReading = (a: Excerpt, b: Excerpt): number => readingKey(a) - readingKey(b) || a.at - b.at;

export interface MapCard { excerpt: Excerpt; children: MapCard[] }
export interface MapBranch {
  /** The chapter's title; "" for the cards in a PDF with no chapters, or before the first one. */
  title: string;
  /** The page the chapter starts on, for "go to chapter" (0: none). */
  page: number;
  cards: MapCard[];
}

/** A chapter as the outline gives it. */
export interface Chapter { title: string; page: number; level: number }

/**
 * The map of a study: the PDF's top-level chapters that hold cards, in page order, each with its cards in reading order, and the
 * cards hung under other cards beneath them. A card's chapter is where its page falls among the outline's top level today
 * (so a card follows the PDF's own structure, as MarginNote's map starts from the book's), else the chapter it was kept with.
 */
export function studyMap(s: Study, outline: readonly Chapter[]): MapBranch[] {
  const top = topChapters(outline);
  const branchOf = (e: Excerpt): { title: string; page: number } => {
    let at: Chapter | null = null;
    for (const c of top) if (c.page <= e.page && (!at || c.page >= at.page)) at = c;
    return at ? { title: at.title, page: at.page } : { title: e.chapter, page: 0 };
  };
  const by = new Map(s.excerpts.map((e) => [e.id, e]));
  const kids = new Map<string, Excerpt[]>();
  const roots: Excerpt[] = [];
  for (const e of s.excerpts) {
    if (e.parent && by.has(e.parent)) { const l = kids.get(e.parent) ?? []; l.push(e); kids.set(e.parent, l); }
    else roots.push(e);
  }
  const card = (e: Excerpt): MapCard => ({ excerpt: e, children: (kids.get(e.id) ?? []).sort(byReading).map(card) });
  const branches = new Map<string, MapBranch>();
  for (const e of [...roots].sort(byReading)) {
    const b = branchOf(e), key = `${b.page}\u0000${b.title}`;
    let branch = branches.get(key);
    if (!branch) { branch = { title: b.title, page: b.page, cards: [] }; branches.set(key, branch); }
    branch.cards.push(card(e));
  }
  return [...branches.values()].sort((a, b) => a.page - b.page || (a.title ? 1 : 0) - (b.title ? 1 : 0));
}

/** The outline's top level: its lowest level present, in page order. */
function topChapters(outline: readonly Chapter[]): Chapter[] {
  if (!outline.length) return [];
  const level = Math.min(...outline.map((c) => c.level));
  return outline.filter((c) => c.level === level && Number.isSafeInteger(c.page) && c.page >= 1).sort((a, b) => a.page - b.page);
}

/** The cards in the order the map shows them, top to bottom: for keyboard moves and "the one above". */
export function mapOrder(branches: readonly MapBranch[]): Excerpt[] {
  const out: Excerpt[] = [];
  const walk = (c: MapCard) => { out.push(c.excerpt); c.children.forEach(walk); };
  for (const b of branches) b.cards.forEach(walk);
  return out;
}

/** The card above `id` at its own depth or shallower in the map, the one Tab hangs it under (null: none). */
export function siblingAbove(s: Study, branches: readonly MapBranch[], id: string): string | null {
  const order = mapOrder(branches), at = order.findIndex((e) => e.id === id);
  if (at <= 0) return null;
  const me = order[at];
  if (!me) return null;
  // The nearest card above with the same parent: hanging under it moves this card one step in.
  for (let i = at - 1; i >= 0; i--) {
    const o = order[i];
    if (!o) continue;
    if (o.parent === me.parent) return sameBranch(branches, o.id, me.id) ? o.id : null;
    if (depthOf(s, o.id) < depthOf(s, me.id)) return null;
  }
  return null;
}

function sameBranch(branches: readonly MapBranch[], a: string, b: string): boolean {
  const branchOf = (id: string) => branches.findIndex((br) => mapOrder([br]).some((e) => e.id === id));
  return branchOf(a) === branchOf(b);
}

// ---------------------------------------------------------------- boxes on a turned page

/** Turn a box on a page a quarter clockwise, with the page. */
const quarter = (b: Box): Box => ({ x: 1 - b.y - b.h, y: b.x, w: b.h, h: b.w });

/** The boxes measured at `from`, as they sit on the page drawn at `to`. */
export function turnBoxes(boxes: readonly Box[], from: Rotation, to: Rotation): Box[] {
  const steps = (((to - from) / 90) % 4 + 4) % 4;
  return boxes.map((b) => { let out = b; for (let i = 0; i < steps; i++) out = quarter(out); return out; });
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/**
 * The line boxes of a selection on one page, as fractions of the page's box: each screen box clipped to the page, boxes on one
 * line (their middles within half a line of each other) joined, tiny ones dropped, top to bottom. At most STUDY_LIMITS.rects.
 */
export function lineBoxes(rects: readonly { left: number; top: number; width: number; height: number }[], page: { left: number; top: number; width: number; height: number }): Box[] {
  if (!(page.width > 0) || !(page.height > 0)) return [];
  const clipped: { l: number; t: number; r: number; b: number }[] = [];
  for (const c of rects) {
    const l = Math.max(c.left, page.left), t = Math.max(c.top, page.top);
    const r = Math.min(c.left + c.width, page.left + page.width), b = Math.min(c.top + c.height, page.top + page.height);
    if (r - l < 1 || b - t < 1) continue;
    clipped.push({ l, t, r, b });
  }
  clipped.sort((a, b) => a.t - b.t || a.l - b.l);
  const lines: { l: number; t: number; r: number; b: number }[] = [];
  for (const c of clipped) {
    const last = lines.at(-1);
    const mid = (c.t + c.b) / 2;
    if (last && Math.abs(mid - (last.t + last.b) / 2) < Math.max(c.b - c.t, last.b - last.t) / 2) {
      last.l = Math.min(last.l, c.l); last.r = Math.max(last.r, c.r); last.t = Math.min(last.t, c.t); last.b = Math.max(last.b, c.b);
    } else lines.push({ ...c });
  }
  return lines.slice(0, STUDY_LIMITS.rects).map((c) => {
    const x = round((c.l - page.left) / page.width), y = round((c.t - page.top) / page.height);
    return { x, y, w: Math.min(round((c.r - c.l) / page.width), round(1 - x)), h: Math.min(round((c.b - c.t) / page.height), round(1 - y)) };
  }).filter((b) => b.w > 0.002 && b.h > 0.002);
}

// ---------------------------------------------------------------- to Canvas

/** One node of the map Canvas draws: words, and for a card the passage it goes back to. */
export interface MapNode { t: string; x?: string; p?: number; c?: MapNode[] }
export const CANVAS_LIMITS = { nodes: 150, text: 240 } as const;

/** A card's words on the board: the person's note first when there is one, then the passage in quotes. */
export function nodeText(e: Excerpt): string {
  const quote = `“${cut(e.quote, 160)}”`;
  const note = cut(e.note.replace(/\s+/g, " ").trim(), 120);
  return cut(note ? `${note}\n${quote}` : quote, CANVAS_LIMITS.text);
}

/**
 * The map as Canvas takes it (studyArrival.ts there): the PDF's title at the root, a branch per chapter (none when the PDF has
 * no chapters), a node per card with the page and excerpt id it goes back to. At most CANVAS_LIMITS.nodes in all: past that,
 * the later cards are left out and `left` says how many.
 */
export function canvasMap(title: string, branches: readonly MapBranch[]): { map: MapNode; left: number } {
  let room = CANVAS_LIMITS.nodes - 1, left = 0;
  const node = (c: MapCard): MapNode | null => {
    if (room <= 0) { left += 1 + countCards(c.children); return null; }
    room--;
    const children = c.children.map(node).filter((n): n is MapNode => n !== null);
    return { t: nodeText(c.excerpt), x: c.excerpt.id, p: c.excerpt.page, ...(children.length ? { c: children } : {}) };
  };
  const flat = branches.length === 1 && !branches[0]?.title;
  const kids: MapNode[] = [];
  for (const b of branches) {
    if (flat) { kids.push(...b.cards.map(node).filter((n): n is MapNode => n !== null)); continue; }
    if (room <= 0) { left += b.cards.reduce((n, c) => n + 1 + countCards(c.children), 0); continue; }
    room--;
    const cards = b.cards.map(node).filter((n): n is MapNode => n !== null);
    kids.push({ t: cut(b.title || "Before the first chapter", CANVAS_LIMITS.text), ...(b.page ? { p: b.page } : {}), ...(cards.length ? { c: cards } : {}) });
  }
  return { map: { t: cut(oneLine(title) || "Study", STUDY_LIMITS.title), c: kids }, left };
}

const countCards = (cards: readonly MapCard[]): number => cards.reduce((n, c) => n + 1 + countCards(c.children), 0);
