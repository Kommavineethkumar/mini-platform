// Recall (Labs, the Reader's own `labsRecall` setting, with Study; docs/design/reader-study.md "Recall"): the excerpts of a
// PDF come back for review on a spaced schedule, on their own page, the passage covered where it was read. This is the pure
// part: how each excerpt's memory is kept, how a rating moves its next review, which excerpts are due, and the words for it.
//
// The schedule is a small, plain variant of SM-2: a new excerpt or one forgotten comes back within minutes; each good recall
// moves it further away by its ease; "Hard" and "Easy" bend that. Nothing here reads the clock: `now` is passed in.
import { pathKey } from "../pathKey";
import { UNREAD } from "../stored";
import type { Excerpt, Study } from "./model";

export const RECALL_PREFIX = "mini.reader.recall.v1:";
/** Where one PDF's memories are kept, in the Reader's own storage, by workspace and file path (as Study's excerpts are). */
export const recallKey = (workspace: string, path: string): string => pathKey(RECALL_PREFIX, workspace, path);

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** "Again" brings it back this soon. */
export const AGAIN_MS = 10 * MIN;
/** At most this many never-reviewed excerpts join one review, so a big study does not arrive all at once. */
export const NEW_PER_REVIEW = 20;
export const EASE = { start: 2.5, min: 1.3, max: 3.2 } as const;
const MAX_DAYS = 365 * 3;

/** 1 Again, 2 Hard, 3 Good, 4 Easy. */
export type Grade = 1 | 2 | 3 | 4;
export const GRADES: readonly { grade: Grade; name: string }[] = [
  { grade: 1, name: "Again" }, { grade: 2, name: "Hard" }, { grade: 3, name: "Good" }, { grade: 4, name: "Easy" },
];

/** One excerpt's memory. `ivl` in days (0 while it is being learnt); times in ms. */
export interface Memory { due: number; ivl: number; ease: number; reps: number; lapses: number; last: number }
export type Recall = Readonly<Record<string, Memory>>;
export const EMPTY_RECALL: Recall = {};

const ID = /^x[a-z0-9]{10}$/;
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** What storage holds, read gently: a bad entry is dropped, never the whole PDF's memory. */
export function readRecall(stored: unknown): Recall {
  const s = stored && typeof stored === "object" ? (stored as { v?: unknown; cards?: unknown }) : null;
  if (s?.v !== 1 || !s.cards || typeof s.cards !== "object" || Array.isArray(s.cards)) return EMPTY_RECALL;
  const out: Record<string, Memory> = {};
  for (const [id, v] of Object.entries(s.cards as Record<string, unknown>).slice(0, 1000)) {
    if (!ID.test(id) || !Array.isArray(v)) continue;
    const [due, ivl, ease, reps, lapses, last] = v;
    const m = { due: num(due, 0, 8.64e15), ivl: num(ivl, 0, MAX_DAYS), ease: num(ease, EASE.min, EASE.max), reps: num(reps, 0, 1e6), lapses: num(lapses, 0, 1e6), last: num(last, 0, 8.64e15) };
    if (m.due === null || m.ivl === null || m.ease === null || m.reps === null || m.lapses === null || m.last === null) continue;
    out[id] = { due: m.due, ivl: m.ivl, ease: m.ease, reps: Math.floor(m.reps), lapses: Math.floor(m.lapses), last: m.last };
  }
  return out;
}

/** As storage keeps it: compact, one array per excerpt. */
export function writeRecall(r: Recall): { v: 1; cards: Record<string, [number, number, number, number, number, number]> } {
  const cards: Record<string, [number, number, number, number, number, number]> = {};
  for (const [id, m] of Object.entries(r)) cards[id] = [m.due, Math.round(m.ivl * 1000) / 1000, Math.round(m.ease * 100) / 100, m.reps, m.lapses, m.last];
  return { v: 1, cards };
}

/** The same in place of `stored`: a memory that could not be read stays with the rest. Throws when none could. */
export function writeRecallOver(stored: unknown, r: Recall): { v: 1; cards: Record<string, unknown> } {
  const made = writeRecall(r);
  if (stored === undefined || stored === null) return made;
  const s = stored as { v?: unknown; cards?: unknown };
  if (typeof stored !== "object" || s.v !== 1 || !s.cards || typeof s.cards !== "object" || Array.isArray(s.cards)) throw new Error(UNREAD);
  const was = readRecall(stored);
  return { v: 1, cards: { ...Object.fromEntries(Object.entries(s.cards).filter(([id]) => !was[id])), ...made.cards } };
}

const clampEase = (e: number) => Math.min(EASE.max, Math.max(EASE.min, e));

/** The memory after recalling it with `g` at `now`. */
export function rate(m: Memory | undefined, g: Grade, now: number): Memory {
  const was = m ?? { due: now, ivl: 0, ease: EASE.start, reps: 0, lapses: 0, last: now };
  if (g === 1) {
    return { due: now + AGAIN_MS, ivl: 0, ease: clampEase(was.ease - 0.2), reps: 0, lapses: was.lapses + (was.reps > 0 ? 1 : 0), last: now };
  }
  const ease = clampEase(was.ease + (g === 2 ? -0.15 : g === 4 ? 0.15 : 0));
  let ivl: number;
  if (was.reps === 0) ivl = g === 2 ? 1 : g === 3 ? 1 : 4;
  else if (was.reps === 1 && g === 3) ivl = Math.max(3, was.ivl * 1.5);
  else ivl = g === 2 ? Math.max(1, was.ivl * 1.2) : g === 3 ? Math.max(1, was.ivl * was.ease) : Math.max(4, was.ivl * was.ease * 1.3);
  ivl = Math.min(MAX_DAYS, ivl);
  return { due: now + ivl * DAY, ivl, ease, reps: was.reps + 1, lapses: was.lapses, last: now };
}

/** "10 min", "1 day", "3 days", "2 wk", "4 mo": how long until it comes back. */
export function waitWords(ms: number): string {
  const min = Math.max(1, Math.round(ms / MIN));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(ms / DAY);
  if (d < 14) return d === 1 ? "1 day" : `${d} days`;
  if (d < 60) return `${Math.round(d / 7)} wk`;
  if (d < 365) return `${Math.round(d / 30)} mo`;
  const y = Math.round((d / 365) * 10) / 10;
  return y === 1 ? "1 yr" : `${y} yr`;
}

/** What each grade would do, as the words under its button. */
export function nextWords(m: Memory | undefined, now: number): Record<Grade, string> {
  const at = (g: Grade) => waitWords(rate(m, g, now).due - now);
  return { 1: at(1), 2: at(2), 3: at(3), 4: at(4) };
}

/** What was reviewed late in the evening does not come back a few minutes after midnight. */
const LEAST_MS = 6 * 60 * MIN;
/**
 * From when it is there to review. A wait of whole days ends as its day begins where the person is: what was read on Monday at 21:00
 * for "1 day" is there on Tuesday morning, and not only from 21:00 again.
 */
export function backFrom(m: Memory): number {
  return m.ivl < 1 ? m.due : Math.min(m.due, Math.max(new Date(m.due).setHours(0, 0, 0, 0), m.last + LEAST_MS));
}

/**
 * The excerpts to review now, in order: the ones whose time has come, most overdue first, then up to NEW_PER_REVIEW never
 * reviewed, in reading order (page, then down the page).
 */
export function dueNow(s: Study, r: Recall, now: number, newMax = NEW_PER_REVIEW): Excerpt[] {
  const due = s.excerpts.filter((e) => { const m = r[e.id]; return m !== undefined && backFrom(m) <= now; }).sort((a, b) => (r[a.id]?.due ?? 0) - (r[b.id]?.due ?? 0));
  const fresh = s.excerpts.filter((e) => r[e.id] === undefined)
    .sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0) || a.at - b.at).slice(0, newMax);
  return [...due, ...fresh];
}

/** How many to review now: what `dueNow` would give. */
export const dueCount = (s: Study, r: Recall, now: number): number => dueNow(s, r, now).length;

/**
 * How well a passage is held now, for its margin dot: "new" never reviewed, "due" its time has come, "fading" past half its
 * wait, "held" otherwise.
 */
export type Strength = "new" | "due" | "fading" | "held";
export function strength(m: Memory | undefined, now: number): Strength {
  if (!m) return "new";
  const from = backFrom(m), span = from - m.last;
  if (from <= now) return "due";
  return span > 0 && now - m.last > span / 2 ? "fading" : "held";
}

/** "in 10 min", "tomorrow", "in 3 days": a wait of days is told by the calendar, as it ends in the morning (`backFrom`), not after so many hours. */
export function backWords(at: number, now: number): string {
  if (at - now < LEAST_MS) return `in ${waitWords(at - now)}`;
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY);
  return days === 1 ? "tomorrow" : `in ${waitWords(days > 1 ? days * DAY : at - now)}`;
}

/** When the next one comes back, after a review: the soonest due time in the future, or null. */
export function nextDue(s: Study, r: Recall, now: number): number | null {
  let soon: number | null = null;
  for (const e of s.excerpts) { const m = r[e.id], from = m && backFrom(m); if (from !== undefined && from > now && (soon === null || from < soon)) soon = from; }
  return soon;
}

/** Forget memories of excerpts no longer in the study. */
export function prune(r: Recall, s: Study): Recall {
  const ids = new Set(s.excerpts.map((e) => e.id));
  const out: Record<string, Memory> = {};
  let changed = false;
  for (const [id, m] of Object.entries(r)) { if (ids.has(id)) out[id] = m; else changed = true; }
  return changed ? out : r;
}
