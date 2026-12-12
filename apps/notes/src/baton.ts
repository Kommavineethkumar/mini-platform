// Baton (labs, core setting `labs.baton`; design hub moonshots.html, the grounded set): a note has one writer at a time,
// and the person holds the baton while they type. An edit the Agent makes to the note open here while the person holds it
// is held, not put under their cursor: Notes keeps it beside the note on this device, puts the person's text back in the note
// (the Agent's version stays in the note's History), and says how many are waiting. When the person stops typing for a
// moment, or presses the marker, the held edits are rebased onto what they wrote since: the ones that still apply cleanly
// are listed to take one by one or all at once, and the ones that now touch lines the person changed are shown as clashes
// with both versions, never merged on their own. Handing the baton to the Agent is an explicit press; the Agent's edits
// then go straight into the open note, and the person's first keystroke takes the baton back.
//
// The review is by lines, then by words: a held edit that shares a line with the person's change is laid in word by word
// (a deterministic word diff, no model) when the two changed different words, and is a clash with both versions only when
// both changed the same words. The held list is kept on this device beside the note (`held:<noteId>`, written only by the
// open pane) until each edit is taken or dropped, so it survives a reload; History names the Agent's text it came from.
//
// Nothing here lets the Agent do anything it could not already do: it already writes notes through `notes.update.v1`.
// Baton only holds and orders what it wrote. Pure logic only; App.tsx keeps the state and BatonPanel.tsx draws it.

/** The command the shell sends to Notes with the lab's switch: `{ on: boolean }`. */
export const BATON_STATE = "baton.state";

/** How long without a keystroke counts as "stopped typing for a moment". */
export const BATON_PAUSE_MS = 1500;

/** Held edits kept per note; the oldest go first (they are still in the note's History). */
export const HELD_KEPT = 40;

/** Past this many line pairs a diff stops looking for the smallest change and calls the whole middle one change. */
const DIFF_CELLS = 4_000_000;

/** Who may write into the note open in this pane right now. */
export type Holder = "you" | "agent";

/** One change the Agent made: base lines `[start, end)` of `before` became `lines`. */
export interface HeldEdit {
  id: string;
  /** The note's text the Agent's change is measured from. */
  before: string;
  start: number;
  end: number;
  lines: string[];
  /** The Agent's whole text this change came from (what History keeps of it). */
  after?: string;
}

/**
 * One change as it stands against what the person wrote since: still clean (it can be taken as it is) or a clash. A clean
 * change with `words` shares lines with the person's change: `insert` is those lines with both their words and the Agent's.
 */
export type Rebased = {
  /** Exact draft for a decision whose replaced span is empty and cannot prove its position. */
  atDraft?: string;
} & (
  | { kind: "clean"; id: string; at: number; remove: string[]; insert: string[]; words?: true }
  | { kind: "clash"; id: string; at: number; mine: string[]; theirs: string[]; was: string[] });

/** A change between two texts, by lines: base lines `[start, end)` became `lines`. */
export interface Hunk { start: number; end: number; lines: string[] }

export const linesOf = (text: string): string[] => text.split("\n");
const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The changes that turn the items `a` into `b` (lines, or the words of a line), smallest first found by a
 * longest-common-subsequence walk over the items both do not share at their start and end. Hunks never touch: at least
 * one unchanged item sits between two.
 */
export function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const am = a.slice(p, a.length - q), bm = b.slice(p, b.length - q);
  if (!am.length && !bm.length) return [];
  if (!am.length || !bm.length || am.length * bm.length > DIFF_CELLS) return [{ start: p, end: p + am.length, lines: bm }];
  // lcs[i][j]: the longest common run of am[i..] and bm[j..], in one flat array.
  const w = bm.length + 1;
  const lcs = new Uint32Array((am.length + 1) * w);
  for (let i = am.length - 1; i >= 0; i--) {
    for (let j = bm.length - 1; j >= 0; j--) {
      lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: Hunk[] = [];
  let i = 0, j = 0;
  let open: Hunk | null = null;
  const close = () => { if (open) { out.push(open); open = null; } };
  while (i < am.length || j < bm.length) {
    if (i < am.length && j < bm.length && am[i] === bm[j]) { close(); i++; j++; continue; }
    open ??= { start: p + i, end: p + i, lines: [] };
    if (j < bm.length && (i >= am.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) { open.lines.push(bm[j]); j++; }
    else { i++; open.end = p + i; }
  }
  close();
  return out;
}

/** The line changes that turn `before` into `after`. */
export function lineHunks(before: string, after: string): Hunk[] {
  return before === after ? [] : diffHunks(linesOf(before), linesOf(after));
}

/** How many lines a change touches: a rough size, to tell which base the Agent most likely wrote from. */
const changeSize = (before: string, after: string): number => lineHunks(before, after).reduce((n, h) => n + (h.end - h.start) + h.lines.length, 0);

/**
 * The text the Agent most likely wrote `after` from: of the `candidates` (the note as this pane last saved it, and the
 * Agent's own last write here), the one it differs from least. Ties keep the first.
 */
export function likelyBase(candidates: readonly string[], after: string): string {
  let best = candidates[0] ?? "";
  let size = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const s = changeSize(c, after);
    if (s < size) { best = c; size = s; }
  }
  return best;
}

/** The Agent's write of `after` over `before`, as held edits with ids from `nextId`. */
export function heldFrom(before: string, after: string, nextId: () => string): HeldEdit[] {
  return lineHunks(before, after).map((h) => ({ id: nextId(), before, ...h, after }));
}

/**
 * Whether two line changes of the same base meet: they share a line, or one inserts lines inside the other or at either
 * edge of it (which of the two would come first is the person's call, so that is a clash too).
 */
function meets(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  if (a.start === a.end) return b.start <= a.start && a.start <= b.end;
  if (b.start === b.end) return a.start <= b.start && b.start <= a.end;
  return a.start < b.end && b.start < a.end;
}

const sameHunk = (a: Hunk, b: Hunk): boolean => a.start === b.start && a.end === b.end && sameLines(a.lines, b.lines);

/** The words of a run, without its spaces. */
const solid = (words: readonly string[]): string => words.filter((w) => /\S/.test(w)).join(" ");

/**
 * Each insertion or deletion moved as far right as it can go without changing what it does (and not past the next
 * change), so the same change found from two texts sits in the same place: "and" + " mint" + " tea" and "and " + "mint "
 * + "tea" are one insertion.
 */
function slid(base: readonly string[], hunks: readonly Hunk[]): Hunk[] {
  return hunks.map((h, k) => {
    const limit = hunks[k + 1]?.start ?? base.length;
    let { start, end } = h;
    let lines = h.lines;
    if (start === end && lines.length) {
      while (start < limit && base[start] === lines[0]) { lines = [...lines.slice(1), base[start] ?? ""]; start++; }
      return { start, end: start, lines };
    }
    if (!lines.length) while (end < limit && base[start] === base[end]) { start++; end++; }
    return { start, end, lines };
  });
}

/** A line's words, the spaces between them and each other mark, in order: joined, they are the line again. */
const WORD = /\s+|[\p{L}\p{N}_]+(?:['’-][\p{L}\p{N}_]+)*|[^\s\p{L}\p{N}_]/gu;
export const wordsOf = (line: string): string[] => line.match(WORD) ?? [];

/**
 * One line changed by both: the person's words and the Agent's laid together, word by word, or null when both changed
 * the same words (or one added words right beside the other's change, where which comes first is the person's call).
 * The same change made by both counts once.
 */
export function mergeLine(was: string, mine: string, theirs: string): string | null {
  if (mine === theirs || was === theirs) return mine;
  if (was === mine) return theirs;
  const base = wordsOf(was);
  const m = slid(base, diffHunks(base, wordsOf(mine)));
  const all = [...m];
  for (const t of slid(base, diffHunks(base, wordsOf(theirs)))) {
    if (m.some((x) => sameHunk(x, t))) continue;
    if (m.some((x) => meets(x, t))) return null;
    // The same words added or taken out by both, in two places: likely one change seen two ways, so the person's call.
    const said = solid(t.lines) || solid(base.slice(t.start, t.end));
    if (said && m.some((x) => solid(x.lines) === solid(t.lines) && solid(base.slice(x.start, x.end)) === solid(base.slice(t.start, t.end)))) return null;
    all.push(t);
  }
  all.sort((x, y) => x.start - y.start || x.end - y.end);
  let out = "", i = 0;
  for (const h of all) { out += base.slice(i, h.start).join("") + h.lines.join(""); i = h.end; }
  return out + base.slice(i).join("");
}

/**
 * A stretch both changed, laid together line by line with `mergeLine`: only when neither added or removed a line there,
 * so each line of the person's stands for the same line of the Agent's. Null when they cannot be laid together.
 */
export function mergeLines(was: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] | null {
  if (!was.length || mine.length !== was.length || theirs.length !== was.length) return null;
  const out: string[] = [];
  for (let k = 0; k < was.length; k++) {
    const line = mergeLine(was[k] ?? "", mine[k] ?? "", theirs[k] ?? "");
    if (line === null) return null;
    out.push(line);
  }
  return out;
}

/**
 * Each held edit as it stands against `draft`, the person's latest text. An edit whose lines the person left alone is
 * clean, placed where those lines are now. One that meets a line the person changed is laid in word by word when the two
 * changed different words of the same lines (clean, with `words`), and otherwise is a clash, with the person's lines and
 * the Agent's for the same stretch. One that the note already says (the person wrote the same) is listed in `already`.
 */
export function rebase(held: readonly HeldEdit[], draft: string): { items: Rebased[]; already: string[] } {
  const now = linesOf(draft);
  const mineOf = new Map<string, Hunk[]>();
  const items: Rebased[] = [];
  const already: string[] = [];
  for (const h of held) {
    let mine = mineOf.get(h.before);
    if (!mine) { mine = lineHunks(h.before, draft); mineOf.set(h.before, mine); }
    const base = linesOf(h.before);
    // The stretch of base lines the edit and every change of the person's it reaches cover together.
    let cs = h.start, ce = h.end;
    const reached = new Set<Hunk>();
    for (let grew = true; grew;) {
      grew = false;
      for (const m of mine) {
        if (reached.has(m) || !meets(m, { start: cs, end: ce })) continue;
        reached.add(m); cs = Math.min(cs, m.start); ce = Math.max(ce, m.end); grew = true;
      }
    }
    const shift = (upTo: number) => mine.reduce((n, m) => (!reached.has(m) && m.end <= upTo ? n + m.lines.length - (m.end - m.start) : n), 0);
    const at = cs + shift(cs);
    if (!reached.size) {
      const remove = base.slice(h.start, h.end);
      if (sameLines(now.slice(at, at + remove.length), remove)) { items.push({ kind: "clean", id: h.id, at, remove, insert: h.lines, ...(remove.length ? {} : { atDraft: draft }) }); continue; }
    }
    const grown = [...reached].reduce((n, m) => n + m.lines.length - (m.end - m.start), 0);
    const mineLines = now.slice(at, at + (ce - cs) + grown);
    const theirs = [...base.slice(cs, h.start), ...h.lines, ...base.slice(h.end, ce)];
    if (sameLines(mineLines, theirs)) { already.push(h.id); continue; }
    const was = base.slice(cs, ce);
    // The same lines, but maybe not the same words: laid in word by word when the two changed different words.
    const merged = mergeLines(was, mineLines, theirs);
    if (merged && sameLines(merged, mineLines)) { already.push(h.id); continue; }
    if (merged) { items.push({ kind: "clean", id: h.id, at, remove: mineLines, insert: merged, words: true }); continue; }
    items.push({ kind: "clash", id: h.id, at, mine: mineLines, theirs, was, ...(mineLines.length ? {} : { atDraft: draft }) });
  }
  return { items, already };
}

/** `draft` with a clean edit taken, or a clash settled with the Agent's lines; null when the note no longer reads as it was rebased. */
export function takeItem(draft: string, item: Rebased): string | null {
  const now = linesOf(draft);
  const out = item.kind === "clean" ? item.remove : item.mine;
  const put = item.kind === "clean" ? item.insert : item.theirs;
  if (out.length === 0 && draft !== item.atDraft) return null;
  if (item.at < 0 || item.at > now.length || !sameLines(now.slice(item.at, item.at + out.length), out)) return null;
  return [...now.slice(0, item.at), ...put, ...now.slice(item.at + out.length)].join("\n");
}

/**
 * Take every clean edit among `held`, one after another, each rebased onto the text the one before left. Clashes stay
 * held. Answers the new text and the ids taken.
 */
export function takeAllClean(held: readonly HeldEdit[], draft: string): { text: string; taken: string[] } {
  let text = draft;
  const taken: string[] = [];
  for (let guard = held.length; guard > 0; guard--) {
    const left = held.filter((h) => !taken.includes(h.id));
    const next = rebase(left, text).items.find((i) => i.kind === "clean");
    if (!next) break;
    const t = takeItem(text, next);
    if (t === null) break;
    text = t; taken.push(next.id);
  }
  return { text, taken };
}

/** The held edits with `ids` taken out. */
export const withoutIds = (held: readonly HeldEdit[], ids: readonly string[]): HeldEdit[] => held.filter((h) => !ids.includes(h.id));

/** Add a write's edits to what is held, keeping at most `cap` (the oldest go first). */
export const holdMore = (held: readonly HeldEdit[], more: readonly HeldEdit[], cap = HELD_KEPT): HeldEdit[] => [...held, ...more].slice(-cap);

// ---------------------------------------------------------------- the held list, kept on this device beside the note

/** One key per note in Notes' own storage on this device, written only by the open pane; no action reads or writes it. */
export const HELD_PREFIX = "held:";
export const heldKey = (noteId: string): string => `${HELD_PREFIX}${noteId}`;
/** The most a note's kept list may take in storage; past it the oldest edits are left out (History still has them). */
export const HELD_STORED_BYTES = 512 * 1024;

/** The held list as stored: each text once (`texts`), and each edit pointing into it. */
export interface HeldStored {
  v: 1;
  texts: string[];
  edits: { id: string; b: number; a?: number; start: number; end: number; lines: string[] }[];
  /** The Agent's last write seen here, so the next one is measured from the right text after a reload. */
  agentLast?: number;
  at: number;
}

const byteSize = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * The held list ready to keep, or null when there is nothing to keep (the key is then removed). The oldest edits are
 * left out while it would be over `maxBytes`.
 */
export function packHeld(held: readonly HeldEdit[], agentLast: string | null, at = Date.now(), maxBytes = HELD_STORED_BYTES): HeldStored | null {
  for (let from = Math.max(0, held.length - HELD_KEPT); from < held.length; from++) {
    const texts: string[] = [];
    const ix = (t: string): number => { const k = texts.indexOf(t); return k >= 0 ? k : texts.push(t) - 1; };
    const edits = held.slice(from).map((h) => ({ id: h.id, b: ix(h.before), ...(h.after !== undefined ? { a: ix(h.after) } : {}), start: h.start, end: h.end, lines: [...h.lines] }));
    const out: HeldStored = { v: 1, texts, edits, ...(agentLast !== null ? { agentLast: ix(agentLast) } : {}), at };
    if (byteSize(out) <= maxBytes) return out;
  }
  return null;
}

const isIndex = (v: unknown, n: number): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < n;
const isLines = (v: unknown): v is string[] => Array.isArray(v) && v.every((l) => typeof l === "string");

/** The held list read back from storage, or null when the value is not one. Edits that do not fit their text are left out. */
export function unpackHeld(v: unknown): { held: HeldEdit[]; agentLast: string | null } | null {
  const r = v as Partial<HeldStored> | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1 || !isLines(r.texts) || !Array.isArray(r.edits)) return null;
  const texts = r.texts;
  const held: HeldEdit[] = [];
  for (const e of r.edits.slice(-HELD_KEPT)) {
    if (!e || typeof e !== "object" || typeof e.id !== "string" || !/^[\w-]{1,64}$/.test(e.id) || !isIndex(e.b, texts.length)) continue;
    if (e.a !== undefined && !isIndex(e.a, texts.length)) continue;
    const before = texts[e.b] ?? "";
    if (!Number.isSafeInteger(e.start) || !Number.isSafeInteger(e.end) || e.start < 0 || e.start > e.end || e.end > linesOf(before).length || !isLines(e.lines)) continue;
    if (held.some((h) => h.id === e.id)) continue;
    held.push({ id: e.id, before, start: e.start, end: e.end, lines: [...e.lines], ...(e.a !== undefined ? { after: texts[e.a] ?? "" } : {}) });
  }
  return { held, agentLast: isIndex(r.agentLast, texts.length) ? texts[r.agentLast] ?? null : null };
}

/** The Agent's whole texts that still have an edit held: History names these "held, from the Agent". */
export const heldTexts = (held: readonly HeldEdit[]): Set<string> => new Set(held.flatMap((h) => (h.after !== undefined ? [h.after] : [])));

/** The lab's switch from the shell's `baton.state` command, or null when the input is not one. */
export function batonSwitch(args: unknown): boolean | null {
  const on = (args as { on?: unknown } | null | undefined)?.on;
  return typeof on === "boolean" ? on : null;
}

/** What the marker says: how many of the Agent's edits wait. */
export const markerWords = (n: number): string => `${n} Agent ${n === 1 ? "edit" : "edits"} waiting`;

/** What the person is told when waiting edits leave the pane without their press (another note opened, or the lab turned off). */
export const setAsideWords = (n: number): string =>
  `${n} Agent ${n === 1 ? "edit was" : "edits were"} set aside, not put in. ${n === 1 ? "It waits" : "They wait"} with that note on this device, and ${n === 1 ? "is" : "are"} in its History.`;

/** What the review says above its list, in plain words. */
export function reviewWords(items: readonly Rebased[]): string {
  const clean = items.filter((i) => i.kind === "clean").length;
  const clash = items.length - clean;
  if (!items.length) return "Nothing is waiting.";
  const parts: string[] = [];
  if (clean) parts.push(`${clean} ${clean === 1 ? "edit fits" : "edits fit"} what you wrote`);
  if (clash) parts.push(`${clash} ${clash === 1 ? "clashes" : "clash"} with lines you changed`);
  return `The Agent changed this note while you were writing. ${parts.join("; ")}.`;
}

/** What the baton line says about who may write now. */
export const holderWords = (h: Holder): string => (h === "agent" ? "The Agent has the pen: its edits go straight into this note. Type to take it back." : "You have the pen: the Agent's edits wait here for you.");

/**
 * A small state machine for the baton, apart from the editor so it can be tested on its own. `typed()` is the person
 * writing (it always gives them the baton), `handToAgent()` their press, `paused(at)` whether they have stopped for a moment.
 */
export function createBaton(now: () => number = Date.now) {
  let holder: Holder = "you";
  let lastTyped = Number.NEGATIVE_INFINITY;
  return {
    get holder(): Holder { return holder; },
    typed(): void { holder = "you"; lastTyped = now(); },
    handToAgent(): void { holder = "agent"; },
    takeBack(): void { holder = "you"; },
    /** Typed within the last `BATON_PAUSE_MS`. */
    typing(): boolean { return now() - lastTyped < BATON_PAUSE_MS; },
    /** Whether an Agent edit arriving now goes straight in: only while the Agent holds the baton and the note shows what was saved. */
    straightIn(draftIsSaved: boolean): boolean { return holder === "agent" && draftIsSaved; },
    reset(): void { holder = "you"; lastTyped = Number.NEGATIVE_INFINITY; },
  };
}
