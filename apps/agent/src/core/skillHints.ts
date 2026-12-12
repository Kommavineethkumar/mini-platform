// Counts the tasks a person types again and again, so the Agent can offer to save one as a skill. Pure: no model call, no
// storage of its own. A run is reduced to the 32-bit hashes of its content words, so nothing readable is kept; two runs are
// the same task when their word sets overlap enough. The caller keeps the HintStore in one kv value, through `updateKv`.
import type { Step } from "./types";
import { contentSet } from "./memory/text";

/** Jaccard score at which two prompts count as the same task. "Fix failing tests in the auth module" and the same for the
 *  billing module score 0.67 and stay apart; a task reworded with a stop word or two scores 1. */
export const MATCH_THRESHOLD = 0.7;
/** A prompt needs this many content words to be counted, and at most this many: "yes" and a long one-off brief are not tasks. */
export const MIN_WORDS = 3;
export const MAX_WORDS = 40;
export const MAX_HINTS = 200;
/** Run ids kept per hint; the offer and the draft need only the latest few. */
export const KEEP_RUNS = 10;
export const EXPIRE_MS = 30 * 86_400_000;
export const WINDOW_MS = 14 * 86_400_000;
export const OFFER_GAP_MS = 86_400_000;
export const OFFER_RUNS = 3;
export const OFFER_DAYS = 2;
const OFFER_IDS = 3;
const MAX_ACTIONS = 30;

export type HintState = "counting" | "dismissed" | "saved";

export interface Hint {
  id: string;
  /** Sorted hashes of the first prompt's content words. Later matches do not change it. */
  words: number[];
  /** Runs seen in all, of which `runs` keeps the last few. */
  count: number;
  runs: { id: string; at: number }[];
  firstAt: number;
  lastAt: number;
  state: HintState;
  /** Name of the skill saved from this hint. */
  skill?: string;
}

export interface HintStore {
  hints: Hint[];
  lastOfferAt?: number;
}

export interface SkillOffer {
  hintId: string;
  title: string;
  /** Runs of the hint inside `WINDOW_MS`. */
  count: number;
  /** The latest three, newest first. */
  runIds: string[];
}

/** FNV-1a over the UTF-16 code units, unsigned. */
export function hash32(word: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Sorted unique hashes of the prompt's content words, or `undefined` when it has fewer than `MIN_WORDS` or more than `MAX_WORDS`. */
export function fingerprint(prompt: string): number[] | undefined {
  const set = contentSet(prompt);
  if (set.size < MIN_WORDS || set.size > MAX_WORDS) return undefined;
  const hashes = [...new Set([...set].map(hash32))].sort((a, b) => a - b);
  return hashes.length < MIN_WORDS ? undefined : hashes;
}

/** Jaccard score of two fingerprints; 0 when either is empty (unlike `jaccard`, which scores two empty sets 1). */
export function similarity(a: number[], b: number[]): number {
  if (!a.length || !b.length) return 0;
  let i = 0;
  let j = 0;
  let shared = 0;
  while (i < a.length && j < b.length) {
    const x = a[i] as number;
    const y = b[j] as number;
    if (x === y) {
      shared++;
      i++;
      j++;
    } else if (x < y) i++;
    else j++;
  }
  return shared / (a.length + b.length - shared);
}

const localDay = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Enough runs, on enough days, inside the window. */
function due(inside: Hint["runs"], dayOf: (at: number) => string): boolean {
  return inside.length >= OFFER_RUNS && new Set(inside.map((r) => dayOf(r.at))).size >= OFFER_DAYS;
}

/**
 * Counts one finished run. Finds the hint with the best match at `MATCH_THRESHOLD` (in any state, so a dismissed task is not
 * counted again as a new one) or starts one, drops hints not seen for `EXPIRE_MS` and, at `MAX_HINTS`, the least recently seen.
 * The offer is set when the hint has `OFFER_RUNS` runs on `OFFER_DAYS` days inside `WINDOW_MS` and none was made for
 * `OFFER_GAP_MS`; `lastOfferAt` is set in the same store, so one write makes the offer. The input is never changed. A prompt
 * that has no fingerprint, or a run id already counted, returns the store as it was.
 */
export function recordRun(
  store: HintStore | undefined,
  r: { runId: string; prompt: string; title: string; at: number },
  dayOf: (at: number) => string = localDay,
): { store: HintStore; offer?: SkillOffer } {
  const cur: HintStore = store ?? { hints: [] };
  const words = fingerprint(r.prompt);
  if (!words || cur.hints.some((h) => h.runs.some((x) => x.id === r.runId))) return { store: cur };

  let hints = cur.hints.filter((h) => r.at - h.lastAt <= EXPIRE_MS);
  let best = -1;
  let bestScore = 0;
  for (const [i, h] of hints.entries()) {
    const s = similarity(words, h.words);
    if (s >= MATCH_THRESHOLD && s > bestScore) {
      best = i;
      bestScore = s;
    }
  }

  let hit: Hint;
  if (best >= 0) {
    const h = hints[best] as Hint;
    hit = { ...h, count: h.count + 1, runs: [...h.runs, { id: r.runId, at: r.at }].slice(-KEEP_RUNS), lastAt: r.at };
    hints = hints.map((x, i) => (i === best ? hit : x));
  } else {
    const base = `h${hash32(words.join(",")).toString(36)}${r.at.toString(36)}`;
    let id = base;
    for (let k = 2; hints.some((h) => h.id === id); k++) id = `${base}-${k}`;
    hit = { id, words, count: 1, runs: [{ id: r.runId, at: r.at }], firstAt: r.at, lastAt: r.at, state: "counting" };
    hints = [...hints, hit];
    if (hints.length > MAX_HINTS) {
      // The new hint is kept first so a timestamp tie can never drop it.
      const others = hints.filter((h) => h !== hit).sort((a, b) => b.lastAt - a.lastAt);
      const keep = new Set([hit.id, ...others.slice(0, MAX_HINTS - 1).map((h) => h.id)]);
      hints = hints.filter((h) => keep.has(h.id));
    }
  }

  const next: HintStore = { ...cur, hints };
  const recent = hit.runs.filter((x) => r.at - x.at <= WINDOW_MS);
  if (hit.state !== "counting" || !due(recent, dayOf) || (cur.lastOfferAt !== undefined && r.at - cur.lastOfferAt <= OFFER_GAP_MS)) return { store: next };
  next.lastOfferAt = r.at;
  return { store: next, offer: { hintId: hit.id, title: r.title, count: recent.length, runIds: recent.slice(-OFFER_IDS).reverse().map((x) => x.id) } };
}

/** The store with one hint's state (and saved skill name) changed; `undefined` when there is no such hint, so `updateKv` leaves the value alone. */
export function setHintState(store: HintStore | undefined, hintId: string, state: HintState, skill?: string): HintStore | undefined {
  if (!store?.hints.some((h) => h.id === hintId)) return undefined;
  return { ...store, hints: store.hints.map((h) => (h.id === hintId ? { ...h, state, ...(skill !== undefined ? { skill } : {}) } : h)) };
}

/**
 * Takes deleted runs out of every hint. A `counting` hint left with no runs is dropped; a `dismissed` or `saved` one stays,
 * so "Not now" survives deleting the chats. `undefined` when no hint holds any of the runs.
 */
export function scrubRuns(store: HintStore | undefined, runIds: ReadonlySet<string>): HintStore | undefined {
  if (!store || !runIds.size || !store.hints.some((h) => h.runs.some((x) => runIds.has(x.id)))) return undefined;
  const hints: Hint[] = [];
  for (const h of store.hints) {
    const runs = h.runs.filter((x) => !runIds.has(x.id));
    if (runs.length === h.runs.length) hints.push(h);
    else if (runs.length || h.state !== "counting") hints.push({ ...h, runs });
  }
  return { ...store, hints };
}

/** Action ids of the tool steps that finished and did something, in order and once each: not a model or agent step, a loop's own
 *  tool, or a step that was blocked, denied, failed or still running. */
export function toolActions(steps: readonly Step[]): string[] {
  const out = new Set<string>();
  for (const s of steps) {
    if (s.kind !== "tool" || s.status !== "ok" || s.blocked || s.virtual || !s.action) continue;
    out.add(s.action);
    if (out.size >= MAX_ACTIONS) break;
  }
  return [...out];
}
