// Baton (labs, core setting `labs.baton`; design hub moonshots.html, the grounded set): a note has one writer at a time,
// and the person holds the baton while they type. An edit the Agent makes to the note open here while the person holds it
// is held, not put under their cursor: Notes keeps it in this pane's memory, puts the person's text back in the note
// (the Agent's version stays in the note's History), and says how many are waiting. When the person stops typing for a
// moment, or presses the marker, the held edits are rebased onto what they wrote since: the ones that still apply cleanly
// are listed to take one by one or all at once, and the ones that now touch lines the person changed are shown as clashes
// with both versions, never merged on their own. Handing the baton to the Agent is an explicit press; the Agent's edits
// then go straight into the open note, and the person's first keystroke takes the baton back.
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
}

/** One change as it stands against what the person wrote since: still clean (it can be taken as it is) or a clash. */
export type Rebased =
  | { kind: "clean"; id: string; at: number; remove: string[]; insert: string[] }
  | { kind: "clash"; id: string; at: number; mine: string[]; theirs: string[]; was: string[] };

/** A change between two texts, by lines: base lines `[start, end)` became `lines`. */
export interface Hunk { start: number; end: number; lines: string[] }

export const linesOf = (text: string): string[] => text.split("\n");
const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The line changes that turn `before` into `after`, smallest first found by a longest-common-subsequence walk over the
 * lines both do not share at their start and end. Hunks never touch: at least one unchanged line sits between two.
 */
export function lineHunks(before: string, after: string): Hunk[] {
  if (before === after) return [];
  const a = linesOf(before), b = linesOf(after);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const am = a.slice(p, a.length - q), bm = b.slice(p, b.length - q);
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
  return lineHunks(before, after).map((h) => ({ id: nextId(), before, ...h }));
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

/**
 * Each held edit as it stands against `draft`, the person's latest text. An edit whose lines the person left alone is
 * clean, placed where those lines are now. One that meets a line the person changed is a clash, with the person's lines
 * and the Agent's for the same stretch. One that the note already says (the person wrote the same) is listed in `already`.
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
      if (sameLines(now.slice(at, at + remove.length), remove)) { items.push({ kind: "clean", id: h.id, at, remove, insert: h.lines }); continue; }
    }
    const grown = [...reached].reduce((n, m) => n + m.lines.length - (m.end - m.start), 0);
    const mineLines = now.slice(at, at + (ce - cs) + grown);
    const theirs = [...base.slice(cs, h.start), ...h.lines, ...base.slice(h.end, ce)];
    if (sameLines(mineLines, theirs)) { already.push(h.id); continue; }
    items.push({ kind: "clash", id: h.id, at, mine: mineLines, theirs, was: base.slice(cs, ce) });
  }
  return { items, already };
}

/** `draft` with a clean edit taken, or a clash settled with the Agent's lines; null when the note no longer reads as it was rebased. */
export function takeItem(draft: string, item: Rebased): string | null {
  const now = linesOf(draft);
  const out = item.kind === "clean" ? item.remove : item.mine;
  const put = item.kind === "clean" ? item.insert : item.theirs;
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

/** The lab's switch from the shell's `baton.state` command, or null when the input is not one. */
export function batonSwitch(args: unknown): boolean | null {
  const on = (args as { on?: unknown } | null | undefined)?.on;
  return typeof on === "boolean" ? on : null;
}

/** What the marker says: how many of the Agent's edits wait. */
export const markerWords = (n: number): string => `${n} Agent ${n === 1 ? "edit" : "edits"} waiting`;

/** What the person is told when waiting edits stop waiting without their press (another note opened, or the lab turned off). */
export const setAsideWords = (n: number): string =>
  `${n} Agent ${n === 1 ? "edit was" : "edits were"} set aside, not put in. ${n === 1 ? "It is" : "They are"} in that note's History.`;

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
