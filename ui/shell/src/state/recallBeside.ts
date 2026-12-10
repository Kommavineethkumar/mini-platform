// Half-remembered, "Things I had" (labs.recall; docs/design/mini-vision/command.html#recall): find one thing you half
// remember (a page, a note, a file) by what stood beside it and roughly when, not only whole layouts. "The PDF left of
// Notes on Tuesday" or "the page I had beside the Terminal yesterday" reads the thing, the neighbour, the side and the
// time, and searches the layout record already kept on this device (state/layoutRecall.ts): "beside" is a clue only
// because Mini knows the split. Nothing new is recorded and nothing leaves the device; a result only opens that one view
// again, beside the pane you are in (state/layoutRecallStore.ts `openRecalledThing`).
//
// Pure: the palette rows (frame/recallCommands.ts) call it.
import type { RecallEntry, RecallRecord, RecallView } from "./layoutRecall";
import {
  FILLER, FUZZY_MIN, bestFacet, clueWords, describeWhen, paramFacets, readSureness, readTime, timeFit, titlePhrase, viewFacets, viewsOf, type Facet,
} from "./recallMatch";

type AppName = (appId: string, recorded: string) => string;
const keepName: AppName = (_a, r) => r;

/** Which side the person remembers the thing on, relative to the neighbour they name. */
export type BesideSide = "beside" | "left" | "right" | "below" | "above";

/** Relation phrases, longest first so "to the left of" is read whole. Read on typed words (`clueWords`). */
const RELATIONS: readonly { words: readonly string[]; side: BesideSide }[] = [
  { words: ["to", "the", "left", "of"], side: "left" },
  { words: ["on", "the", "left", "of"], side: "left" },
  { words: ["to", "the", "right", "of"], side: "right" },
  { words: ["on", "the", "right", "of"], side: "right" },
  { words: ["by", "the", "side", "of"], side: "beside" },
  { words: ["the", "left", "of"], side: "left" },
  { words: ["the", "right", "of"], side: "right" },
  { words: ["left", "of"], side: "left" },
  { words: ["right", "of"], side: "right" },
  { words: ["next", "to"], side: "beside" },
  { words: ["beside"], side: "beside" },
  { words: ["besides"], side: "beside" },
  { words: ["alongside"], side: "beside" },
  { words: ["near"], side: "beside" },
  { words: ["under"], side: "below" },
  { words: ["underneath"], side: "below" },
  { words: ["below"], side: "below" },
  { words: ["beneath"], side: "below" },
  { words: ["above"], side: "above" },
];

/** A typed "beside" clue: the words for the thing (may be none), the words for its neighbour, and the side. */
export interface BesideClue { thing: string[]; near: string[]; side: BesideSide }

/**
 * Read a "beside" clue out of words already cleared of how-sure and time words: the words before the first relation name
 * the thing, the words after it name the neighbour. Null when there is no relation or nothing named after it.
 */
export function readBeside(words: readonly string[]): BesideClue | null {
  for (let k = 0; k < words.length; k++) {
    const rel = RELATIONS.find((r) => r.words.every((w, j) => words[k + j] === w));
    if (!rel) continue;
    const keep = (xs: readonly string[]) => xs.filter((w) => !FILLER.has(w) && !/^\d+$/.test(w) && !RELATIONS.some((r) => r.words.length === 1 && r.words[0] === w));
    const near = keep(words.slice(k + rel.words.length));
    if (!near.length) return null;
    return { thing: keep(words.slice(0, k)), near, side: rel.side };
  }
  return null;
}

/** Where view `a` stood relative to view `b` of the same layout: the side, and whether they touched. Null if neither. */
export function sideOf(e: Pick<RecallEntry, "panes" | "dock">, a: number, b: number): { side: Exclude<BesideSide, "beside">; touching: boolean } | null {
  const cols = e.panes.length;
  const n = cols + (e.dock ? 1 : 0);
  const docked = (i: number) => !!e.dock && i === cols;
  if (a === b || a < 0 || b < 0 || a >= n || b >= n) return null;
  if (docked(a) || docked(b)) {
    const col = docked(a) ? b : a;
    const under = e.dock?.span === "all" || col === 0;
    return { side: docked(a) ? "below" : "above", touching: under };
  }
  return { side: a < b ? "left" : "right", touching: Math.abs(a - b) === 1 };
}

/** How well the remembered side fits where the thing really stood: a wrong side still counts a little (people mix them up). */
export function sideFit(want: BesideSide, got: { side: Exclude<BesideSide, "beside">; touching: boolean }): number {
  if (want === "beside") return got.touching ? 1 : 0.8;
  if (want === got.side) return got.touching ? 1 : 0.85;
  const across = (want === "left" && got.side === "right") || (want === "right" && got.side === "left");
  return across ? 0.5 : 0.4;
}

export const SIDE_WORDS: Record<Exclude<BesideSide, "beside">, string> = { left: "Left of", right: "Right of", below: "Under", above: "Above" };
export const WANT_WORDS: Record<BesideSide, string> = { beside: "beside", left: "left of", right: "right of", below: "under", above: "above" };

/** The site or file a view kept, for a result's name ("example.com", "report.pdf"), or undefined. */
export function viewPlace(v: RecallView): string | undefined {
  return paramFacets(v, 0).find((f) => !/^an? /.test(f.phrase))?.phrase;
}
/** How a result names the thing: "Notes, “Atlas notes”" (a kept title), "Reader, report.pdf", or the app alone. */
export function thingLabel(v: RecallView, appName: AppName = keepName): string {
  const name = appName(v.appId, v.app) || v.app || v.appId;
  const place = v.title ? titlePhrase(v.title) : viewPlace(v);
  return place ? `${name}, ${place}` : name;
}

export interface BesideHit {
  entry: RecallEntry;
  /** The thing, numbered as `viewsOf` numbers an entry's views (columns left to right, then the dock). */
  index: number;
  view: RecallView;
  /** "Reader, report.pdf". */
  label: string;
  /** Why it is here: "Left of Notes, Tuesday 3 PM". */
  reason: string;
  /** Clues it did not fit: "close to Tuesday", "right of Notes, not left". */
  misses: string[];
  score: number;
  at: number;
}

/** Two results are the same thing when the app, the view and the kept site or file match. */
const thingKey = (v: RecallView) => `${v.appId}/${v.viewId}/${JSON.stringify(v.params ?? {})}`;

/**
 * The things a "beside" clue points to, best first, one per distinct thing (its best-fitting moment, the newest on a tie).
 * Each name word counts by how well it fits (`viewFacets`: a misspelled app, a kind of thing, a site or file name); the
 * neighbour counts once, times how well the side fits; a time counts as one more clue. Words that fit nothing anywhere in
 * the record are ignored. Without a relation and a neighbour that fits something, it finds nothing.
 */
export function besideRecall(r: RecallRecord, query: string, now: number, o: { limit?: number; appName?: AppName; locale?: string } = {}): BesideHit[] {
  const appName = o.appName ?? keepName;
  const { words: all } = readSureness(clueWords(query));
  const { time, rest } = readTime(all, now);
  const clue = readBeside(rest);
  if (!clue || !r.entries.length) return [];
  const facets = r.entries.map((e) => viewsOf(e).map((v, i) => viewFacets(v, i, appName)));
  const fitsSomewhere = (w: string) => facets.some((vs) => vs.some((fs) => bestFacet(w, fs).score > 0));
  const thing = clue.thing.filter(fitsSomewhere);
  const near = clue.near.filter(fitsSomewhere);
  if (!near.length) return [];
  const avg = (ws: readonly string[], fs: readonly Facet[]) => ws.reduce((n, w) => n + bestFacet(w, fs).score, 0) / ws.length;
  const best = new Map<string, BesideHit>();
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k];
    const fs = facets[k];
    if (!e || !fs) continue;
    const views = viewsOf(e);
    for (let a = 0; a < views.length; a++) {
      const v = views[a];
      if (!v) continue;
      const thingFit = thing.length ? avg(thing, fs[a] ?? []) : 1;
      if (thing.length && thingFit <= 0) continue;
      // The neighbour that fits best (its name times the side), among the other views of this layout.
      let nb: { fit: number; b: number; got: NonNullable<ReturnType<typeof sideOf>> } | undefined;
      for (let b = 0; b < views.length; b++) {
        const got = sideOf(e, a, b);
        if (!got) continue;
        const name = avg(near, fs[b] ?? []);
        if (name <= 0) continue;
        const fit = name * sideFit(clue.side, got);
        if (!nb || fit > nb.fit) nb = { fit, b, got };
      }
      if (!nb) continue;
      let sum = thingFit + nb.fit, weight = 2, at = e.at;
      const misses: string[] = [];
      const nbView = views[nb.b];
      if (!nbView) continue;
      const nbName = appName(nbView.appId, nbView.app) || nbView.app;
      if (clue.side !== "beside" && clue.side !== nb.got.side) misses.push(`${SIDE_WORDS[nb.got.side].toLowerCase()} ${nbName}, not ${WANT_WORDS[clue.side].replace(/ of$/, "")}`);
      if (time) {
        const tf = timeFit(e, time);
        sum += tf.fit; weight += 1; at = tf.at;
        if (tf.fit < 1) misses.push(tf.fit > 0 ? `close to ${time.label}` : `not ${time.label}`);
      }
      const score = sum / weight;
      if (score < FUZZY_MIN) continue;
      const key = thingKey(v);
      const prev = best.get(key);
      if (prev && prev.score >= score) continue;
      const reason = `${SIDE_WORDS[nb.got.side]} ${nbName}, ${describeWhen(at, now, o.locale)}`;
      best.set(key, { entry: e, index: a, view: v, label: thingLabel(v, appName), reason, misses, score, at });
    }
  }
  return [...best.values()].sort((x, y) => y.score - x.score || y.at - x.at).slice(0, o.limit ?? 5);
}
