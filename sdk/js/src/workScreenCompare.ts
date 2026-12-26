// Two screens compared part for part (docs/design/trail.md, "The sketch beside the app" and "What the app changed from the
// sketch"). A screen is the app's headings, buttons and fields in page order (`WorkScreen`, workFeedback.ts). A sketch drawn on
// a board becomes an app, and the app then grows its own way; Builder shows the two side by side and Creative's review session
// marks what changed. Both read the same answer from here, so the panel in Builder and the marks in a session never disagree.
//
// The matching, in two plain passes:
//   1. Same part: the same kind and the same words, case, inner space and the punctuation around them aside (`workWordsKey`),
//      each app part used once, so repeats are counted.
//   2. Renamed: of what is left, a sketched part and an app part of the same kind, in order, where the app part sits between the
//      app places of the sketched parts around it that were already matched. So the second button keeps pairing with the second
//      button, and a part is never paired with one on the far side of a part both have.
// What is still left is "not in the app yet" (the sketch's) or "added in the app" (the app's).
//
// A part with no words to compare (empty, or only spaces and punctuation: an icon button read as "", "+", "…") is left out of
// the comparison on both sides: it is never same, renamed, missing or added, and it is not counted. It keeps its place in the
// lists as read, so `at` and `appAt` still point into them. This is the one rule for Canvas, Creative and Builder alike.
//
// Pure and deterministic, no DOM, no names or ids: only kinds and words. Both lists are read strictly: anything but a list of
// exactly `{ k, t }` with a known kind and words is no list, so a malformed screen compares as nothing rather than as half.
import { WORK_SCREEN_KINDS, WORK_SCREEN_LIMITS, type WorkScreen, type WorkScreenKind } from "./workFeedback";

/** At most this many of the app's parts are compared; a page with more is cut, in page order. The sketch keeps the screen's 40. */
export const WORK_COMPARE_LIMITS = { appParts: 120 } as const;

/** One part of the comparison. `at` is the part's place in the sketch, `appAt` in the app (page order). */
export type WorkCompareRow =
  | { state: "same"; k: WorkScreenKind; sketch: string; app: string; at: number; appAt: number }
  | { state: "renamed"; k: WorkScreenKind; sketch: string; app: string; at: number; appAt: number }
  | { state: "missing"; k: WorkScreenKind; sketch: string; at: number }
  | { state: "added"; k: WorkScreenKind; app: string; appAt: number };

export interface WorkScreenCompare {
  /** The sketch as read. */
  sketch: WorkScreen;
  /** The app as read (cut to `WORK_COMPARE_LIMITS.appParts`). */
  app: WorkScreen;
  /** The sketch's parts in its order, then the parts only the app has, in the app's order. */
  rows: WorkCompareRow[];
  /** Sketched parts: in the app as drawn, with other words, not yet; and the app's own additions. */
  counts: { sketched: number; same: number; renamed: number; missing: number; added: number };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const isKind = (k: unknown): k is WorkScreenKind => typeof k === "string" && (WORK_SCREEN_KINDS as readonly string[]).includes(k);

/** Words as compared: case folded, inner space as one, and the punctuation around them left off ("Name:", "“Save”", "Add…"). */
export function workWordsKey(s: string): string {
  return line(s).toLocaleLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}
/** Whether a part's words carry anything to compare: a letter or a digit. "", "  ", "+" and "…" do not. */
export const hasWorkWords = (t: string): boolean => workWordsKey(t) !== "";

/**
 * A list of parts read strictly: a list of at most `max` entries (`cutAt`: entries past it are left off instead), each exactly
 * `{ k, t }`, a known kind and its words as a string, put on one line and cut to 60 characters. Words that are empty once trimmed
 * are kept as "" (a part with no words, which the comparison leaves out), so every part keeps its place. Null for anything else,
 * never throws.
 */
export function readWorkParts(v: unknown, o: { max?: number; cutAt?: number } = {}): WorkScreen | null {
  if (!Array.isArray(v)) return null;
  if (o.max !== undefined && v.length > o.max) return null;
  const list = o.cutAt !== undefined ? v.slice(0, o.cutAt) : v;
  const out: WorkScreen = [];
  for (const p of list) {
    if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
    const r = p as Record<string, unknown>;
    if (Object.keys(r).length !== 2 || !("k" in r) || !("t" in r) || !isKind(r.k) || typeof r.t !== "string") return null;
    const t = cut(line(r.t), WORK_SCREEN_LIMITS.text);
    out.push({ k: r.k, t });
  }
  return out;
}

/**
 * The sketch against the app. `sketch` is 1 to 40 parts, `app` the app's parts in page order (any number; the first 120 are
 * compared). Parts with no words are left out (`hasWorkWords`). Null when either does not read, or the sketch has no part with
 * words.
 */
export function compareWorkScreens(sketch: unknown, app: unknown): WorkScreenCompare | null {
  const s = readWorkParts(sketch, { max: WORK_SCREEN_LIMITS.parts });
  const a = readWorkParts(app, { cutAt: WORK_COMPARE_LIMITS.appParts });
  if (!s || !a) return null;
  const sWords = s.map((p) => hasWorkWords(p.t));
  const aWords = a.map((p) => hasWorkWords(p.t));
  if (!sWords.includes(true)) return null;
  // matchOf[i]: the app index sketched part i is paired with; how: same or renamed.
  const matchOf: (number | null)[] = s.map(() => null);
  const how: ("same" | "renamed" | null)[] = s.map(() => null);
  // A part with no words is "used" from the start, so nothing pairs with it and it is never listed as added.
  const used = aWords.map((w) => !w);
  const aKeys = a.map((p) => workWordsKey(p.t));
  // 1. Same kind, same words, the first unused app part each.
  s.forEach((p, i) => {
    if (!sWords[i]) return;
    const key = workWordsKey(p.t);
    const j = a.findIndex((q, jj) => !used[jj] && q.k === p.k && aKeys[jj] === key);
    if (j < 0) return;
    used[j] = true; matchOf[i] = j; how[i] = "same";
  });
  // 2. Renamed: same kind, in order, between the app places of the matched sketched parts around it.
  const exactAfter = (i: number): number => {
    for (let x = i + 1; x < s.length; x++) { const m = matchOf[x]; if (how[x] === "same" && m !== null && m !== undefined) return m; }
    return a.length;
  };
  s.forEach((p, i) => {
    if (matchOf[i] !== null || !sWords[i]) return;
    let lo = -1;
    for (let x = i - 1; x >= 0; x--) { const m = matchOf[x]; if (m !== null && m !== undefined) { lo = m; break; } }
    const hi = exactAfter(i);
    for (let j = lo + 1; j < hi; j++) {
      if (used[j] || a[j]?.k !== p.k) continue;
      used[j] = true; matchOf[i] = j; how[i] = "renamed";
      break;
    }
  });
  const rows: WorkCompareRow[] = [];
  const counts = { sketched: sWords.filter(Boolean).length, same: 0, renamed: 0, missing: 0, added: 0 };
  s.forEach((p, i) => {
    if (!sWords[i]) return;
    const j = matchOf[i];
    const q = j !== null && j !== undefined ? a[j] : undefined;
    const state = how[i];
    if (q && j !== null && j !== undefined && state) {
      counts[state]++;
      rows.push({ state, k: p.k, sketch: p.t, app: q.t, at: i, appAt: j });
    } else {
      counts.missing++;
      rows.push({ state: "missing", k: p.k, sketch: p.t, at: i });
    }
  });
  a.forEach((q, j) => {
    if (used[j] || !aWords[j]) return;
    counts.added++;
    rows.push({ state: "added", k: q.k, app: q.t, appAt: j });
  });
  return { sketch: s, app: a, rows, counts };
}
