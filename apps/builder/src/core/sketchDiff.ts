// The sketch beside the app (Trail, Labs: Builder `labsTrail`, no switch of its own; docs/design/trail.md "The sketch beside the
// app"). An app made from a sketch keeps that sketch (core/arrivedSketch.ts). This reads the sketch part for part against the
// app's parts as the preview has them now, so the panel beside the preview can say, for each sketched part, whether it is in
// the app as drawn, in the app with other words, or not in the app yet, and list what the app gained that the sketch never had.
//
// The matching, in two plain passes:
//   1. Same part: the same kind and the same words, case, inner space and the punctuation around them aside (`partWordsKey`, the
//      rule the "From the sketch" note already uses), each app part used once, so repeats are counted.
//   2. Renamed: of what is left, a sketched part and an app part of the same kind, in order, where the app part sits between the
//      app places of the sketched parts around it that were already matched. So the second button keeps pairing with the second
//      button, and a part is never paired with one on the far side of a part both have.
// What is still left is "not in the app yet" (the sketch's) or "added in the app" (the app's).
//
// Pure, no DOM. Both lists are read strictly: anything but a list of exactly `{ k, t }` with a known kind and words is no list,
// so a malformed sketch shows nothing rather than half a sketch.
import { WORK_SCREEN_KINDS, WORK_SCREEN_LIMITS, type WorkScreenKind, type WorkScreenPart } from "@mini/sdk";
import { addThemRequest, partWordsKey, SKETCH_PART_WORD } from "./arrivedSketch";

/** At most this many of the app's parts are compared; a page with more is cut, in page order. */
export const SKETCH_DIFF_APP_PARTS = 120;

/** How one row of the panel reads the part. `at` is the part's place in the sketch, `appAt` in the app (page order). */
export type SketchRow =
  | { state: "same"; k: WorkScreenKind; sketch: string; app: string; at: number; appAt: number }
  | { state: "renamed"; k: WorkScreenKind; sketch: string; app: string; at: number; appAt: number }
  | { state: "missing"; k: WorkScreenKind; sketch: string; at: number }
  | { state: "added"; k: WorkScreenKind; app: string; appAt: number };

export interface SketchDiff {
  /** The sketch as read. */
  sketch: WorkScreenPart[];
  /** The sketch's parts in page order, then the parts only the app has, in its order. */
  rows: SketchRow[];
  /** Sketched parts: in the app as drawn, with other words, not yet; and the app's own additions. */
  counts: { sketched: number; same: number; renamed: number; missing: number; added: number };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const isKind = (k: unknown): k is WorkScreenKind => typeof k === "string" && (WORK_SCREEN_KINDS as readonly string[]).includes(k);

/**
 * A list of parts read strictly: a list of at most `max` entries (`cutAt`: entries past it are left off instead), each exactly
 * `{ k, t }`, a known kind and words on one line, cut to 60 characters. Null for anything else, never throws.
 */
export function readSketchParts(v: unknown, o: { max?: number; cutAt?: number } = {}): WorkScreenPart[] | null {
  if (!Array.isArray(v)) return null;
  if (o.max !== undefined && v.length > o.max) return null;
  const list = o.cutAt !== undefined ? v.slice(0, o.cutAt) : v;
  const out: WorkScreenPart[] = [];
  for (const p of list) {
    if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
    const keys = Object.keys(p);
    const r = p as Record<string, unknown>;
    if (keys.length !== 2 || !("k" in r) || !("t" in r) || !isKind(r.k) || typeof r.t !== "string") return null;
    const t = cut(line(r.t), WORK_SCREEN_LIMITS.text);
    if (!t) return null;
    out.push({ k: r.k, t });
  }
  return out;
}

/** Words as matched: `partWordsKey`, else (words of punctuation only) the words themselves, lower case. */
const wordsKey = (t: string): string => partWordsKey(t) || line(t).toLocaleLowerCase();

/**
 * The sketch against the app. `sketch` is the kept sketch (1 to 40 parts), `app` the app's parts in page order (each `{ k, t }`,
 * as `screenOf` makes them, or `partsOf`'s mapped). Null when either does not read, or the sketch has no parts.
 */
export function sketchDiff(sketch: unknown, app: unknown): SketchDiff | null {
  const s = readSketchParts(sketch, { max: WORK_SCREEN_LIMITS.parts });
  const a = readSketchParts(app, { cutAt: SKETCH_DIFF_APP_PARTS });
  if (!s?.length || !a) return null;
  // matchOf[i]: the app index sketched part i is paired with; how: same or renamed.
  const matchOf: (number | null)[] = s.map(() => null);
  const how: ("same" | "renamed" | null)[] = s.map(() => null);
  const used = a.map(() => false);
  const aKeys = a.map((p) => wordsKey(p.t));
  // 1. Same kind, same words, the first unused app part each.
  s.forEach((p, i) => {
    const key = wordsKey(p.t);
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
    if (matchOf[i] !== null) return;
    let lo = -1;
    for (let x = i - 1; x >= 0; x--) { const m = matchOf[x]; if (m !== null && m !== undefined) { lo = m; break; } }
    const hi = exactAfter(i);
    for (let j = lo + 1; j < hi; j++) {
      if (used[j] || a[j]?.k !== p.k) continue;
      used[j] = true; matchOf[i] = j; how[i] = "renamed";
      break;
    }
  });
  const rows: SketchRow[] = [];
  const counts = { sketched: s.length, same: 0, renamed: 0, missing: 0, added: 0 };
  s.forEach((p, i) => {
    const j = matchOf[i];
    const q = j !== null && j !== undefined ? a[j] : undefined;
    if (q && j !== null && j !== undefined && how[i]) {
      const state = how[i] as "same" | "renamed";
      counts[state]++;
      rows.push({ state, k: p.k, sketch: p.t, app: q.t, at: i, appAt: j });
    } else {
      counts.missing++;
      rows.push({ state: "missing", k: p.k, sketch: p.t, at: i });
    }
  });
  a.forEach((q, j) => {
    if (used[j]) return;
    counts.added++;
    rows.push({ state: "added", k: q.k, app: q.t, appAt: j });
  });
  return { sketch: s, rows, counts };
}

/** The sketched parts not in the app yet, in the sketch's order, as the sketch has them: the "From the sketch" note's list. */
export function missingOf(d: Pick<SketchDiff, "sketch" | "rows">): WorkScreenPart[] {
  return d.rows.flatMap((r) => { const p = r.state === "missing" ? d.sketch[r.at] : undefined; return p ? [p] : []; });
}

// ------------------------------------------------------------------ words

/** "4 of 6 sketched parts are in the app", with "; 1 has other words" when any was renamed. */
export function sketchSummary(d: Pick<SketchDiff, "counts">): string {
  const { sketched, same, renamed } = d.counts;
  const inApp = same + renamed;
  const other = renamed === 0 ? "" : renamed === 1 ? "; 1 has other words" : `; ${renamed} have other words`;
  if (sketched === 1) return inApp === 1 ? `The sketched part is in the app${other}.` : "The sketched part isn't in the app yet.";
  if (inApp === sketched) return `All ${sketched} sketched parts are in the app${other}.`;
  return `${inApp} of ${sketched} sketched parts ${inApp === 1 ? "is" : "are"} in the app${other}.`;
}

/** The words a row shows: the part's words, or "Sketch: Log in · App: Sign in" for a renamed one. */
export function rowWords(r: SketchRow): string {
  if (r.state === "renamed") return `Sketch: ${r.sketch} · App: ${r.app}`;
  return r.state === "added" ? r.app : r.sketch;
}

/** The row's state in a short phrase. */
export const ROW_STATE: Readonly<Record<SketchRow["state"], string>> = {
  same: "In the app", renamed: "Other words in the app", missing: "Not in the app yet", added: "Added in the app",
};

/** The row's quiet meta line: its kind and its state, "Button · Not in the app yet". */
export const rowMeta = (r: SketchRow): string => `${SKETCH_PART_WORD[r.k]} · ${ROW_STATE[r.state]}`;

/** The words of a part the app has, which the preview outlines (Point at the part); null for a part not in the app. */
export const rowAppWords = (r: SketchRow): string | null => (r.state === "missing" ? null : r.app);

/** The words of the one action of a part not in the app yet. */
export const ADD_IT_WORDS = "Add it";

/**
 * What Add it puts in the chat box for one sketched part, the same request the "From the sketch" note's Add them makes for one
 * part: "Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Export” after the field “Name”."
 * Null for a row that is not a missing part of this sketch.
 */
export function addItRequest(d: Pick<SketchDiff, "sketch">, r: SketchRow): string | null {
  if (r.state !== "missing") return null;
  const p = d.sketch[r.at];
  return p && p.k === r.k && p.t === r.sketch ? addThemRequest(d.sketch, [p]) : null;
}
