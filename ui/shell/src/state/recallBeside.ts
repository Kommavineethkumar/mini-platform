// Half-remembered, "Things I had" (labs.recall; docs/design/mini-vision/command.html#recall): find one thing you half
// remember (a page, a note, a file) by what stood beside it and roughly when, not only whole layouts. "The PDF left of
// Notes on Tuesday" or "the page I had beside the Terminal yesterday" reads the thing, the neighbour, the side and the
// time, and searches the layout record already kept on this device (state/layoutRecall.ts): "beside" is a clue only
// because Mini knows the split. Nothing new is recorded and nothing leaves the device; a result only opens that one view
// again, beside the pane you are in (state/layoutRecallStore.ts `openRecalledThing`).
//
// Pure: the palette rows (frame/recallCommands.ts) call it.
import type { NotItMarks, RecallEntry, RecallRecord, RecallView } from "./layoutRecall";
import {
  FILLER, FUZZY_MIN, assignSureness, bestFacet, clueWords, describeWhen, paramFacets, readSureness, readTime, timeFit, titlePhrase, viewFacets, viewsOf,
  type Facet, type TimeSpec,
} from "./recallMatch";
import { thingNotItCount, thingNotItFactor } from "./recallThingNotIt";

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
  return relationIn(words)?.clue ?? null;
}

/** `readBeside`, with where the relation starts in `words` (the thing's words stand before it, the neighbour's from it on). */
function relationIn(words: readonly string[]): { clue: BesideClue; at: number } | null {
  for (let k = 0; k < words.length; k++) {
    const rel = RELATIONS.find((r) => r.words.every((w, j) => words[k + j] === w));
    if (!rel) continue;
    const keep = (xs: readonly string[]) => xs.filter((w) => !FILLER.has(w) && !/^\d+$/.test(w) && !RELATIONS.some((r) => r.words.length === 1 && r.words[0] === w));
    const near = keep(words.slice(k + rel.words.length));
    if (!near.length) return null;
    return { clue: { thing: keep(words.slice(0, k)), near, side: rel.side }, at: k };
  }
  return null;
}

/** The three clues a typed "beside" search can hold, each of which a how-sure word can mark. */
export type BesideClueKey = "thing" | "near" | "time";

/** A typed "beside" search read whole: the clue, the time, and how sure the person said each part was. */
export interface BesideQuery {
  clue: BesideClue; time?: TimeSpec; levels: ReadonlyMap<BesideClueKey, "sure" | "maybe">;
  /** With `part`: how sure each part of the thing's words was said to be, by the part `part` gave its words. */
  parts?: ReadonlyMap<string, "sure" | "maybe">;
}

/**
 * Read a typed "beside" search with its how-sure words ("the PDF definitely left of Notes, I think Tuesday"): the words
 * come out first (`readSureness`) and mark the clue that follows them, or for "for sure" the one before (`assignSureness`).
 * The relation and the neighbour are one clue, so "definitely left of Notes" and "left of Notes for sure" both mark it.
 * `fits` keeps only the thing and neighbour words that name something; a mark never lands on a word that was left out.
 * `part` names the part of the thing each of its words speaks of ("kind" or "name" in the sketch), so "the budget
 * definitely table" and "definitely the budget table" mark different parts (`parts`). Null without a relation and a neighbour.
 */
export function readBesideQuery(query: string, now: number, fits: (w: string) => boolean = () => true, part?: (w: string) => string): BesideQuery | null {
  const { words: all, marks } = readSureness(clueWords(query));
  const { time, rest, restAt } = readTime(all, now);
  const found = relationIn(rest);
  if (!found) return null;
  const clue = { ...found.clue, thing: found.clue.thing.filter(fits), near: found.clue.near.filter(fits) };
  const spots: { at: number; key: BesideClueKey }[] = [];
  rest.forEach((w, j) => {
    const at = restAt[j];
    if (at === undefined) return;
    if (j >= found.at) spots.push({ at, key: "near" });
    else if (clue.thing.includes(w)) spots.push({ at, key: "thing" });
  });
  if (time) all.forEach((_, i) => { if (!restAt.includes(i)) spots.push({ at: i, key: "time" }); });
  const levels = assignSureness(marks, spots) as Map<BesideClueKey, "sure" | "maybe">;
  if (!part) return { clue, ...(time ? { time } : {}), levels };
  // The thing's words split into parts (what kind it was, words of its name): a how-sure word marks the part it stands by.
  const split = spots.map((x) => (x.key === "thing" ? { at: x.at, key: `thing:${part(rest[restAt.indexOf(x.at)] ?? "")}` } : x));
  const parts = new Map<string, "sure" | "maybe">();
  for (const [k, v] of assignSureness(marks, split)) if (k.startsWith("thing:")) parts.set(k.slice("thing:".length), v);
  return { clue, ...(time ? { time } : {}), levels, parts };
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
  /**
   * True when the search said how sure ("definitely left of Notes", "I think Tuesday"). Then `sure` holds the clues typed
   * as sure (every one of which this thing fits: one that misses a sure clue is left out), and `maybeFits` and
   * `maybeMisses` the others, for the same line a pressed chip gives (`clueLine`): "Sure: left of Notes. Maybe, fits: Tuesday."
   */
  howSure: boolean;
  sure: string[];
  maybeFits: string[];
  maybeMisses: string[];
  /** Times it was said Not it in earlier searches; `score` is already lowered by them. */
  notIt?: number;
}

/** Two results are the same thing when the app, the view and the kept site or file match. */
const thingKey = (v: RecallView) => `${v.appId}/${v.viewId}/${JSON.stringify(v.params ?? {})}`;

type BesideOptions = {
  limit?: number; appName?: AppName; locale?: string; /** Read these clues as maybes, whatever was typed. */ asMaybe?: ReadonlySet<BesideClueKey>;
  /** Not it marks on things from earlier searches (state/recallThingNotIt.ts): each lowers that thing's fit, never leaves it out. */
  notIt?: NotItMarks;
};

/**
 * The things a "beside" clue points to, best first, one per distinct thing (its best-fitting moment, the newest on a tie).
 * Each name word counts by how well it fits (`viewFacets`: a misspelled app, a kind of thing, a site or file name); the
 * neighbour counts once, times how well the side fits; a time counts as one more clue. Words that fit nothing anywhere in
 * the record are ignored. Without a relation and a neighbour that fits something, it finds nothing.
 *
 * How sure, in words: a clue typed as sure leaves out things that miss it. A sure thing needs every one of its words to
 * fit; a sure neighbour must have stood on the side said (for "beside", right next to it, either side); a sure time needs
 * the thing inside it, not a day or an hour off. A maybe clue never leaves a thing out; it only changes the order.
 */
export function besideRecall(r: RecallRecord, query: string, now: number, o: BesideOptions = {}): BesideHit[] {
  const appName = o.appName ?? keepName;
  if (!r.entries.length) return [];
  const facets = r.entries.map((e) => viewsOf(e).map((v, i) => viewFacets(v, i, appName)));
  const read = readBesideQuery(query, now, fitsIn(r, appName, facets));
  if (!read) return [];
  const { clue, time } = read;
  const { thing, near } = clue;
  if (!near.length) return [];
  const isSure = (k: BesideClueKey) => read.levels.get(k) === "sure" && !o.asMaybe?.has(k);
  const thingSure = isSure("thing") && thing.length > 0, nearSure = isSure("near"), timeSure = isSure("time") && !!time;
  const howSure = read.levels.size > 0;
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
      const own = fs[a] ?? [];
      const thingFit = thing.length ? avg(thing, own) : 1;
      if (thing.length && thingFit <= 0) continue;
      // A thing typed as sure has to fit every word of it.
      if (thingSure && thing.some((w) => !(bestFacet(w, own).score > 0))) continue;
      // The neighbour that fits best (its name times the side), among the other views of this layout. A neighbour typed
      // as sure counts only on the side said (for "beside", only right next to the thing).
      let nb: { fit: number; b: number; got: NonNullable<ReturnType<typeof sideOf>> } | undefined;
      for (let b = 0; b < views.length; b++) {
        const got = sideOf(e, a, b);
        if (!got) continue;
        if (nearSure && (clue.side === "beside" ? !got.touching : got.side !== clue.side)) continue;
        const name = avg(near, fs[b] ?? []);
        if (name <= 0) continue;
        const fit = name * sideFit(clue.side, got);
        if (!nb || fit > nb.fit) nb = { fit, b, got };
      }
      if (!nb) continue;
      let sum = thingFit + nb.fit, weight = 2, at = e.at;
      const misses: string[] = [], sure: string[] = [], maybeFits: string[] = [];
      const nbView = views[nb.b];
      if (!nbView) continue;
      const nbName = appName(nbView.appId, nbView.app) || nbView.app;
      if (thing.length) {
        const phrases = [...new Set(thing.map((w) => bestFacet(w, own).f?.phrase).filter((x): x is string => !!x))];
        (thingSure ? sure : maybeFits).push(...phrases);
      }
      if (clue.side !== "beside" && clue.side !== nb.got.side) misses.push(`${SIDE_WORDS[nb.got.side].toLowerCase()} ${nbName}, not ${WANT_WORDS[clue.side].replace(/ of$/, "")}`);
      else (nearSure ? sure : maybeFits).push(`${WANT_WORDS[clue.side]} ${nbName}`);
      if (time) {
        const tf = timeFit(e, time);
        if (timeSure && tf.fit < 1) continue;
        sum += tf.fit; weight += 1; at = tf.at;
        if (tf.fit < 1) misses.push(tf.fit > 0 ? `close to ${time.label}` : `not ${time.label}`);
        else (timeSure ? sure : maybeFits).push(time.label);
      }
      const raw = sum / weight;
      if (raw < FUZZY_MIN) continue;
      const key = thingKey(v);
      // Said Not it in an earlier search: ranks lower, never left out (the threshold is met before the mark counts).
      const marks = thingNotItCount(o.notIt, key);
      const score = raw * thingNotItFactor(marks);
      const prev = best.get(key);
      if (prev && prev.score >= score) continue;
      const reason = `${SIDE_WORDS[nb.got.side]} ${nbName}, ${describeWhen(at, now, o.locale)}`;
      best.set(key, { entry: e, index: a, view: v, label: thingLabel(v, appName), reason, misses, score, at, howSure, sure, maybeFits, maybeMisses: misses, ...(marks ? { notIt: marks } : {}) });
    }
  }
  return [...best.values()].sort((x, y) => y.score - x.score || y.at - x.at).slice(0, o.limit ?? 5);
}

/** Does a word name something anywhere in the record (an app, a kind of thing, a kept site or file)? */
function fitsIn(r: RecallRecord, appName: AppName, facets = r.entries.map((e) => viewsOf(e).map((v, i) => viewFacets(v, i, appName)))): (w: string) => boolean {
  return (w) => facets.some((vs) => vs.some((fs) => bestFacet(w, fs).score > 0));
}

/** What one press could loosen when the clues typed as sure leave no thing: the clue, how it reads, and how many come back. */
export interface BesideLoosening { key: BesideClueKey; name: string; back: number }

/**
 * When a typed "beside" search finds nothing only because of a clue typed as sure: the sure clue that, read as a maybe,
 * brings the most things back ("left of Notes", "the PDF", "yesterday"). Null when there is no sure clue, when something
 * is already found, or when no single loosening brings anything back. Nothing is loosened here; it only names the clue.
 */
export function besideLoosening(r: RecallRecord, query: string, now: number, o: { appName?: AppName } = {}): BesideLoosening | null {
  if (!r.entries.length) return null;
  const appName = o.appName ?? keepName;
  const read = readBesideQuery(query, now, fitsIn(r, appName));
  if (!read || ![...read.levels.values()].includes("sure")) return null;
  if (besideRecall(r, query, now, { ...o, limit: 1 }).length) return null;
  let best: BesideLoosening | null = null;
  for (const [key, level] of read.levels) {
    if (level !== "sure") continue;
    const back = besideRecall(r, query, now, { ...o, limit: 50, asMaybe: new Set([key]) }).length;
    if (!back || (best && best.back >= back)) continue;
    best = { key, name: besideClueName(r, read, key, appName), back };
  }
  return best;
}

/** How a "beside" clue reads: "left of Notes", "the PDF" (by the name it fits best in the record), "yesterday". */
function besideClueName(r: RecallRecord, read: BesideQuery, key: BesideClueKey, appName: AppName): string {
  if (key === "time") return read.time?.label ?? "";
  const words = key === "thing" ? read.clue.thing : read.clue.near;
  const phrases: string[] = [];
  for (const w of words) {
    let top = 0, phrase = "";
    for (const e of r.entries) viewsOf(e).forEach((v, i) => { const b = bestFacet(w, viewFacets(v, i, appName)); if (b.score > top && b.f) { top = b.score; phrase = b.f.phrase; } });
    if (phrase && !phrases.includes(phrase)) phrases.push(phrase);
  }
  const named = phrases.join(" ") || words.join(" ");
  return key === "near" ? `${WANT_WORDS[read.clue.side]} ${named}` : named;
}
