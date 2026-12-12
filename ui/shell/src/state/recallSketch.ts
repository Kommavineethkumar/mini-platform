// Half-remembered, the sketch (labs.recall; docs/design/mini-vision/command.html#recall): "the search field is replaced by
// a sketch of the memory". On a miniature screen of three columns and a dock, the person places the thing they half
// remember (the question mark) and the apps they remember around it, then adds what it was (a page, a PDF, a note…) and
// roughly when. Mini matches the sketch against the layout record already kept on this device (state/layoutRecall.ts):
// every view that could be the thing is scored by where it stood on the screen, which apps stood beside it and on which
// side, what kind of thing it was, when, and who put it on screen (you, the Agent or another app; state/recallWho.ts). Each clue is a maybe (it only changes the order) until the person marks it
// sure (then a view that misses it leaves the list), and each result says which clues it fit and which it missed.
//
// Nothing new is recorded and nothing leaves the device: a result only opens that one view again, beside the pane you are
// in (state/layoutRecallStore.ts `openRecalledThing`, with Undo). Pure: the sketch form (frame/RecallSketch.tsx) calls it.
import { recallChoices, whenWindow, type NotItMarks, type RecallEntry, type RecallRecord, type RecallView, type RecallWhenChip } from "./layoutRecall";
import { SIDE_WORDS, WANT_WORDS, readBesideQuery, sideFit, sideOf, thingLabel, viewPlace, type BesideSide } from "./recallBeside";
import { FILLER, FUZZY_MIN, bestFacet, describeWhen, paramFacets, timeFit, titleFacet, titlePhrase, viewFacets, viewsOf, wordFit, type Facet, type TimeSpec } from "./recallMatch";
import { thingNotItCount, thingNotItFactor } from "./recallThingNotIt";
import { readWho, whoChoices, whoFit, whoLabel, whoMiss, whoOf, whoPhrase, type WhoClue } from "./recallWho";

type AppName = (appId: string, recorded: string) => string;
const keepName: AppName = (_a, r) => r;

/** A cell of the miniature screen: columns 0, 1 and 2 left to right, and the dock under them. */
export type SketchCell = 0 | 1 | 2 | 3;
export const SKETCH_DOCK: SketchCell = 3;
export const SKETCH_CELLS: readonly SketchCell[] = [0, 1, 2, 3];

/** What the thing was. Each is read against a view's app, its kind and its kept site or file (`viewFacets`). */
export type SketchKind = "page" | "pdf" | "doc" | "table" | "image" | "note" | "file" | "code" | "terminal";
export const SKETCH_KINDS: readonly { id: SketchKind; label: string; words: readonly string[] }[] = [
  { id: "page", label: "A web page", words: ["page", "pages", "web", "website", "site", "webpage", "tab"] },
  { id: "pdf", label: "A PDF", words: ["pdf", "pdfs"] },
  { id: "doc", label: "A document", words: ["document", "documents", "doc", "docs", "article", "paper"] },
  { id: "table", label: "A table", words: ["table", "tables", "spreadsheet", "sheet"] },
  { id: "image", label: "A picture", words: ["picture", "image", "photo", "screenshot"] },
  { id: "note", label: "A note", words: ["note", "notes", "notebook"] },
  { id: "file", label: "A file", words: ["file", "files", "folder"] },
  { id: "code", label: "Code", words: ["code", "source"] },
  { id: "terminal", label: "A terminal", words: ["terminal", "shell", "console"] },
];

/** Roughly when: a chip's window, or a time read from typed words ("tuesday afternoon"). */
export interface SketchWhen extends TimeSpec { chip?: RecallWhenChip }

/**
 * A kept thing the person remembers around the question mark, not just its app (command.html#recall: "the table, Tuesday,
 * next to the Atlas notes"): one view's kept title (only with "Keep titles too" on), or its kept file or site. `key` is
 * what two views share when they showed the same thing; `label` is how the sketch names it (“Atlas notes”, q3-report.pdf).
 */
export interface SketchPlace { key: string; label: string }

/** An app the person remembers in a cell around the thing, or one kept thing of that app (`place`). */
export interface SketchNear { cell: SketchCell; appId: string; place?: SketchPlace }

export interface Sketch {
  /** Where the thing stood. */
  thing: SketchCell;
  near: readonly SketchNear[];
  kind?: SketchKind;
  when?: SketchWhen;
  /** Who put it on screen: the person ("me") or the app that sent or handed it over (state/recallWho.ts). */
  who?: WhoClue;
  /**
   * Words the person remembers from the thing's name ("budget", "q3"), read against its kept title (only with "Keep titles
   * too" on), its kept file name or its site. Never page text.
   */
  name?: readonly string[];
  /** The clues marked sure (`sketchKey` values); every other placed clue is a maybe. */
  sure?: readonly string[];
}
export const emptySketch: Sketch = { thing: 0, near: [] };

/** The key a clue's level is kept under. */
export const sketchKey = { near: (cell: SketchCell) => `near:${cell}`, kind: "kind", when: "when", who: "who", place: "place", name: "name" } as const;
export const sketchLevel = (s: Sketch, key: string): "sure" | "maybe" => (s.sure?.includes(key) ? "sure" : "maybe");

/** The clue keys the sketch holds (the place of the thing counts only beside another clue). */
export function sketchKeys(s: Sketch): string[] {
  return [...(s.kind ? [sketchKey.kind] : []), ...(s.name?.length ? [sketchKey.name] : []), ...s.near.map((n) => sketchKey.near(n.cell)), ...(s.when ? [sketchKey.when] : []), ...(s.who ? [sketchKey.who] : [])];
}
/** Does the sketch say anything to search by? The thing's place alone does not. */
export const sketchHasClue = (s: Sketch): boolean => sketchKeys(s).length > 0;

/** Drop levels kept for clues no longer placed. */
function pruneSure(s: Sketch): Sketch {
  if (!s.sure?.length) return s;
  const live = new Set(sketchKeys(s));
  const sure = s.sure.filter((k) => live.has(k));
  const { sure: _s, ...base } = s;
  return sure.length ? { ...base, sure } : base;
}
export function setSketchLevel(s: Sketch, key: string, level: "sure" | "maybe"): Sketch {
  const rest = (s.sure ?? []).filter((k) => k !== key);
  const sure = level === "sure" ? [...rest, key] : rest;
  const { sure: _s, ...base } = s;
  return pruneSure(sure.length ? { ...base, sure } : base);
}

/** Move the thing to `cell` (an app placed there gives way; it was the person's own press). */
export function placeThing(s: Sketch, cell: SketchCell): Sketch {
  return pruneSure({ ...s, thing: cell, near: s.near.filter((n) => n.cell !== cell) });
}
/**
 * Put `appId` (or one kept thing of it, `place`) in `cell`, or take it out when that same one is already there. The
 * thing's own cell takes nothing. Putting another one in a cell keeps how sure the cell was.
 */
export function placeNear(s: Sketch, cell: SketchCell, appId: string, place?: SketchPlace): Sketch {
  if (cell === s.thing) return s;
  const here = s.near.find((n) => n.cell === cell);
  const same = here?.appId === appId && here.place?.key === place?.key;
  const near = same ? s.near.filter((n) => n.cell !== cell) : [...s.near.filter((n) => n.cell !== cell), { cell, appId, ...(place ? { place } : {}) }];
  return pruneSure({ ...s, near: near.sort((a, b) => a.cell - b.cell) });
}
/** The kept thing in `cell` widened to any view of its app ("“Atlas notes”" becomes "Notes"). The same sketch when there is none. */
export function widenNear(s: Sketch, cell: SketchCell): Sketch {
  if (!s.near.some((n) => n.cell === cell && n.place)) return s;
  return { ...s, near: s.near.map((n) => (n.cell === cell ? { cell: n.cell, appId: n.appId } : n)) };
}
export function clearCell(s: Sketch, cell: SketchCell): Sketch {
  return pruneSure({ ...s, near: s.near.filter((n) => n.cell !== cell) });
}
export function setKind(s: Sketch, kind: SketchKind | undefined): Sketch {
  const { kind: _k, ...rest } = s;
  return pruneSure(kind ? { ...rest, kind } : rest);
}
export function setWhen(s: Sketch, when: SketchWhen | undefined): Sketch {
  const { when: _w, ...rest } = s;
  return pruneSure(when ? { ...rest, when } : rest);
}
export function setWho(s: Sketch, who: WhoClue | undefined): Sketch {
  const { who: _w, ...rest } = s;
  return pruneSure(who ? { ...rest, who } : rest);
}
/** Set the words of the thing's name (none takes the clue off). How sure it was is kept while words stay. */
export function setName(s: Sketch, words: readonly string[] | undefined): Sketch {
  const { name: _n, ...rest } = s;
  return pruneSure(words?.length ? { ...rest, name: [...words] } : rest);
}
/** The most name words a sketch keeps. */
export const NAME_WORDS_MAX = 6;
/** Typed name words as the sketch keeps them: lower case, no joining words, no one-letter words, each once, at most six. */
export function nameWords(text: string): string[] {
  const ws = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !FILLER.has(w));
  return [...new Set(ws)].slice(0, NAME_WORDS_MAX);
}
/** How the sketch says name words: “budget q3”. */
export const namePhrase = (words: readonly string[]): string => `“${words.join(" ")}”`;

/**
 * What a view's name can be found by: its kept title, and its kept file name or site (not the generic "a PDF" or "a
 * table" a file's kind adds, and never an app id the host stamped as a sender).
 */
function nameFacets(v: RecallView): Facet[] {
  const { from: _f, intent: _i, ...params } = v.params ?? {};
  const t = titleFacet(v, 0);
  return [...(t ? [t] : []), ...paramFacets({ ...v, params }, 0).filter((f) => !/^an? /.test(f.phrase) && f.phrase !== "code")];
}
/** The best a typed word fits any word of the facets, counted only from `wordFit` 0.75 (a typo or a beginning). */
function nameWordFit(w: string, fs: readonly Facet[]): number {
  let best = 0;
  for (const f of fs) for (const x of f.words) best = Math.max(best, wordFit(w, x));
  return best >= 0.75 ? best : 0;
}
/** How well a view's kept name holds the words: their mean fit, with the words found and missed. */
export function nameFit(v: RecallView, words: readonly string[]): { fit: number; found: string[]; missed: string[] } {
  const fs = nameFacets(v);
  const found: string[] = [], missed: string[] = [];
  let sum = 0;
  for (const w of words) {
    const f = nameWordFit(w, fs);
    if (f > 0) { found.push(w); sum += f; } else missed.push(w);
  }
  return { fit: words.length ? sum / words.length : 0, found, missed };
}
/**
 * Whether a typed word could be part of a kept name somewhere in the record: a word in some view's kept title, file name
 * or site. Typed words that fit nothing kept are never made a name clue, so they cannot empty the list.
 */
export function keptNameFits(r: RecallRecord): (w: string) => boolean {
  const fs = r.entries.flatMap((e) => viewsOf(e).flatMap((v) => nameFacets(v)));
  return (w) => nameWordFit(w, fs) > 0;
}

/** A "Roughly when" chip as a window, read at `now`. */
export function whenChip(chip: RecallWhenChip, label: string, now: number): SketchWhen {
  const [from, to] = whenWindow(chip, now);
  return { chip, label, from, to };
}

/** Where the thing stands relative to the cell `other`, in the sketch. */
export function sketchSide(thing: SketchCell, other: SketchCell): Exclude<BesideSide, "beside"> {
  if (thing === SKETCH_DOCK) return "below";
  if (other === SKETCH_DOCK) return "above";
  return thing < other ? "left" : "right";
}

const CELL_WORDS = ["on the left", "in the middle", "on the right", "in the dock"] as const;
/** How the sketch names a cell: "on the left", "in the dock". */
export const cellWords = (c: SketchCell): string => CELL_WORDS[c];

/** Where view `a` stood on its screen, in the sketch's words (a lone pane is every column at once). */
function placeOf(e: Pick<RecallEntry, "panes" | "dock">, a: number): SketchCell | "only" {
  const cols = e.panes.length;
  if (e.dock && a === cols) return SKETCH_DOCK;
  if (cols === 1) return "only";
  return a === 0 ? 0 : a === cols - 1 ? 2 : 1;
}
/** How well where the view stood fits where the thing was drawn: the middle of a two-pane screen half fits either side. */
function placeFit(want: SketchCell, got: SketchCell | "only"): number {
  if (got === want) return 1;
  if (want === SKETCH_DOCK || got === SKETCH_DOCK) return 0.4;
  if (got === "only" || want === 1) return 0.75;
  return 0.5;
}

/** How well a view is the kind of thing remembered: 1, a little for a near word, 0. */
export function kindFit(v: RecallView, kind: SketchKind, appName: AppName = keepName): number {
  const k = SKETCH_KINDS.find((x) => x.id === kind);
  if (!k) return 0;
  const vals = Object.values(v.params ?? {}).filter((x): x is string => typeof x === "string");
  if (kind === "page" && vals.some((x) => /^https?:\/\//i.test(x))) return 1;
  if (kind === "file" && vals.some((x) => !/^https?:\/\//i.test(x) && (/[\\/]/.test(x) || /\.[a-z0-9]{1,5}$/i.test(x)))) return 1;
  const fs = viewFacets(v, 0, appName);
  const s = Math.max(...k.words.map((w) => bestFacet(w, fs).score));
  return s >= 0.85 ? 1 : s >= 0.75 ? s : 0;
}

/**
 * The kept thing a view showed, as the sketch can place it: its kept title, else its kept file or site (never an app id
 * the host stamped as a sender), or undefined when it kept neither.
 */
export function keptPlace(v: RecallView): SketchPlace | undefined {
  if (v.title) return { key: `t:${v.title}`, label: titlePhrase(v.title) };
  const { from: _f, intent: _i, ...params } = v.params ?? {};
  const p = viewPlace({ ...v, params });
  return p ? { key: `p:${p}`, label: p } : undefined;
}

/** A kept thing the sketch offers to place: its app, the thing, and how a chip names it in full ("Notes, “Atlas notes”"). */
export interface SketchPlaceChoice { appId: string; place: SketchPlace; name: string }

/**
 * The kept things the sketch can place around the question mark: those that stood beside another pane at least once in
 * the record, the most often first (the newest on a tie), at most `max`. Only what the record already keeps on this
 * device: a title only with "Keep titles too" on, else the file or site.
 */
export function sketchPlaces(r: RecallRecord, appName: AppName = keepName, max = 6): SketchPlaceChoice[] {
  const seen = new Map<string, SketchPlaceChoice & { n: number; order: number }>();
  let order = 0;
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k];
    if (!e) continue;
    const views = viewsOf(e);
    if (views.length < 2) continue;
    for (const v of views) {
      const place = keptPlace(v);
      if (!place) continue;
      const id = placeChoiceId(v.appId, place);
      const had = seen.get(id);
      if (had) { had.n++; continue; }
      seen.set(id, { appId: v.appId, place, name: `${appName(v.appId, v.app) || v.app || v.appId}, ${place.label}`, n: 1, order: order++ });
    }
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.order - b.order).slice(0, Math.max(0, max)).map(({ appId, place, name }) => ({ appId, place, name }));
}
/** One id for an app's kept thing, for a chip. */
export const placeChoiceId = (appId: string, place: SketchPlace): string => `${appId}|${place.key}`;

/** How well a neighbour of the right app that is another kept thing fits a placed thing: half (a maybe that missed). */
const OTHER_THING = 0.5;

export interface SketchHit {
  entry: RecallEntry;
  /** The thing, numbered as `viewsOf` numbers an entry's views. */
  index: number;
  view: RecallView;
  /** "Reader, q3-report.pdf". */
  label: string;
  /** Why it is here: "Left of Notes, Yesterday 3 PM". */
  reason: string;
  /** The sure clues it fits ("Notes", "a PDF"), and the maybe clues it fits or missed, in plain words. */
  sure: string[];
  misses: string[];
  score: number;
  at: number;
  /** Same thing, same key (app, view and kept site or file): "Not it" hides by this. */
  key: string;
  /** Times it was said Not it in earlier searches (state/recallThingNotIt.ts); `score` is already lowered by them. */
  notIt?: number;
}

const thingKey = (v: RecallView) => `${v.appId}/${v.viewId}/${JSON.stringify(v.params ?? {})}`;
/** The key a sketch result hides by after Not it (`SketchHit.key`), for a view found another way (a typed "Things I had" row). */
export const sketchThingKey = thingKey;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The things a sketch points to, best first, one per distinct thing (its best-fitting moment, the newest on a tie).
 * Clues: what it was (1), each app placed around it (1, times how well its side fits), roughly when (1), who put it on
 * screen (1; a view from a layout recorded before who was kept fits half, and never a sure who), and where the
 * thing stood on the screen (half a clue, only beside another). A sure clue leaves out a view that misses it: a sure app
 * must have stood on the drawn side, a sure kind must fit, a sure time must hold. A view needs `FUZZY_MIN` to show.
 */
export function sketchRecall(r: RecallRecord, s: Sketch, now: number, o: { limit?: number; appName?: AppName; locale?: string; hidden?: ReadonlySet<string>; /** Not it marks on things from earlier searches: each lowers that thing's fit, never leaves it out. */ notIt?: NotItMarks } = {}): SketchHit[] {
  if (!sketchHasClue(s) || !r.entries.length) return [];
  const appName = o.appName ?? keepName;
  const sure = new Set(s.sure ?? []);
  const best = new Map<string, SketchHit>();
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k];
    if (!e) continue;
    const views = viewsOf(e);
    next: for (let a = 0; a < views.length; a++) {
      const v = views[a];
      if (!v) continue;
      const key = thingKey(v);
      if (o.hidden?.has(key)) continue;
      let sum = 0, weight = 0, at = e.until;
      const fits: string[] = [], sureFits: string[] = [], misses: string[] = [], sides: string[] = [];
      let whoNote = "";
      if (s.kind) {
        const label = SKETCH_KINDS.find((x) => x.id === s.kind)?.label ?? s.kind;
        const f = kindFit(v, s.kind, appName);
        if (sure.has(sketchKey.kind) && f <= 0) continue;
        sum += f; weight += 1;
        if (f >= 1) (sure.has(sketchKey.kind) ? sureFits : fits).push(lower(label));
        else misses.push(`not ${lower(label)}`);
      }
      if (s.name?.length) {
        const nf = nameFit(v, s.name);
        const isSure = sure.has(sketchKey.name);
        if (isSure && nf.missed.length) continue;
        sum += nf.fit; weight += 1;
        if (nf.found.length) (isSure ? sureFits : fits).push(`${namePhrase(nf.found)} in its name`);
        if (nf.missed.length) misses.push(`no ${namePhrase(nf.missed)} in its name`);
      }
      const used = new Set<number>([a]);
      for (const n of s.near) {
        const want = sketchSide(s.thing, n.cell);
        const isSure = sure.has(sketchKey.near(n.cell));
        // A placed kept thing fits fully only when that very thing stood there; another view of its app fits half, and
        // never when the thing is marked sure.
        let nb: { fit: number; b: number; got: NonNullable<ReturnType<typeof sideOf>>; same: boolean } | undefined;
        for (let b = 0; b < views.length; b++) {
          const bv = views[b];
          if (used.has(b) || bv?.appId !== n.appId) continue;
          const got = sideOf(e, a, b);
          if (!got) continue;
          const same = !n.place || keptPlace(bv)?.key === n.place.key;
          if (isSure && !same) continue;
          const fit = sideFit(want, got) * (same ? 1 : OTHER_THING);
          if (!nb || fit > nb.fit) nb = { fit, b, got, same };
        }
        const nbView = nb ? views[nb.b] : undefined;
        const app = nbView ? appName(nbView.appId, nbView.app) || nbView.app : appName(n.appId, n.appId);
        // The placed thing names itself when it stood there ("Left of “Atlas notes”"); else the app does.
        const name = n.place && (!nb || nb.same) ? n.place.label : app;
        if (!nb) {
          if (isSure) continue next;
          weight += 1; misses.push(`no ${name}`); continue;
        }
        if (isSure && nb.got.side !== want) continue next;
        used.add(nb.b);
        sum += nb.fit; weight += 1;
        sides.push(`${SIDE_WORDS[nb.got.side]} ${name}`);
        if (!nb.same && n.place) misses.push(`${app}, not ${n.place.label}`);
        if (nb.got.side !== want) misses.push(`${lower(SIDE_WORDS[nb.got.side])} ${name}, not ${WANT_WORDS[want].replace(/ of$/, "")}`);
        else if (nb.same) (isSure ? sureFits : fits).push(name);
      }
      if (s.when) {
        const tf = timeFit(e, s.when);
        if (sure.has(sketchKey.when) && tf.fit < 1) continue;
        sum += tf.fit; weight += 1; at = tf.at;
        const label = lower(s.when.label);
        if (tf.fit >= 1) (sure.has(sketchKey.when) ? sureFits : fits).push(label);
        else misses.push(tf.fit > 0 ? `close to ${label}` : `not ${label}`);
      }
      if (s.who) {
        const wf = whoFit(e, v, s.who);
        if (sure.has(sketchKey.who) && wf < 1) continue;
        sum += wf; weight += 1;
        const name = (id: string) => appName(id, "");
        if (wf >= 1) {
          (sure.has(sketchKey.who) ? sureFits : fits).push(whoPhrase(s.who, name));
          // A maybe who that fits is said in the reason ("…, from the Agent"); a sure one is said under Sure.
          if (!sure.has(sketchKey.who)) whoNote = whoPhrase(s.who, name);
        }
        else misses.push(whoMiss(whoOf(e, v), s.who, name));
      }
      const pf = placeFit(s.thing, placeOf(e, a));
      sum += pf * 0.5; weight += 0.5;
      if (pf <= 0.5) misses.push(`not ${cellWords(s.thing)}`);
      const raw = weight ? sum / weight : 0;
      if (raw < FUZZY_MIN) continue;
      // Said Not it in an earlier search: ranks lower, never left out (the threshold is met before the mark counts).
      const marks = thingNotItCount(o.notIt, key);
      const score = raw * thingNotItFactor(marks);
      const prev = best.get(key);
      if (prev && prev.score >= score) continue;
      const reason = [...sides, describeWhen(at, now, o.locale), whoNote].filter(Boolean).join(", ");
      best.set(key, { entry: e, index: a, view: v, label: thingLabel(v, appName), reason, sure: sureFits, misses, score, at, key, ...(marks ? { notIt: marks } : {}) });
    }
  }
  return [...best.values()].sort((x, y) => y.score - x.score || y.at - x.at).slice(0, o.limit ?? 6);
}

/** A result's line: "Left of Notes, Yesterday 3 PM. Sure: Notes. Missed: not a PDF." */
export function sketchLine(h: Pick<SketchHit, "reason" | "sure" | "misses">): string {
  return [h.reason, h.sure.length ? `Sure: ${h.sure.join(", ")}` : "", h.misses.length ? `Missed: ${h.misses.join(", ")}` : ""].filter(Boolean).join(". ");
}

/** How the sketch names a clue, for the How sure row and the loosen line: "Notes, on the right", "A PDF", "Yesterday". */
export function sketchClueName(s: Sketch, key: string, appName: (appId: string) => string = (id) => id): string {
  if (key === sketchKey.kind) return SKETCH_KINDS.find((k) => k.id === s.kind)?.label ?? "";
  if (key === sketchKey.when) return s.when?.label ?? "";
  if (key === sketchKey.name) return s.name?.length ? `${namePhrase(s.name)} in its name` : "";
  // An id given back as its own name is an app that is not installed: whoLabel names it by its id's last part.
  if (key === sketchKey.who) return s.who ? whoLabel(s.who, (id) => { const n = appName(id); return n === id ? "" : n; }) : "";
  const n = s.near.find((x) => sketchKey.near(x.cell) === key);
  return n ? `${n.place?.label ?? appName(n.appId)}, ${cellWords(n.cell)}` : "";
}

/** The sketch with one clue loosened: a sure clue becomes a maybe, a maybe is taken off. */
export function loosenSketchClue(s: Sketch, key: string): Sketch {
  if (sketchLevel(s, key) === "sure") return setSketchLevel(s, key, "maybe");
  if (key === sketchKey.kind) return setKind(s, undefined);
  if (key === sketchKey.when) return setWhen(s, undefined);
  if (key === sketchKey.who) return setWho(s, undefined);
  if (key === sketchKey.name) return setName(s, undefined);
  const cell = Number(key.slice("near:".length)) as SketchCell;
  return clearCell(s, cell);
}

/** The sketch with one word taken out of the name ("budget q4" becomes "budget"); how sure the name was is kept. */
export function dropNameWord(s: Sketch, word: string): Sketch {
  return setName(s, (s.name ?? []).filter((w) => w !== word));
}

/**
 * The one word of a name of two words or more whose taking out brings the most things back, keeping the rest of the name
 * at its level (a sure name stays sure of the words left). On a tie, the word typed last. Null when no single word does.
 */
export function nameWordLoosening(r: RecallRecord, s: Sketch, now: number, o: { appName?: AppName; hidden?: ReadonlySet<string> } = {}): { word: string; sketch: Sketch; back: number } | null {
  const words = s.name ?? [];
  if (words.length < 2) return null;
  let best: { word: string; sketch: Sketch; back: number } | null = null;
  for (const word of words) {
    const sketch = dropNameWord(s, word);
    const back = sketchRecall(r, sketch, now, { ...o, limit: 50 }).length;
    if (back && (!best || back >= best.back)) best = { word, sketch, back };
  }
  return best;
}

/**
 * A loosening: one word taken out of a name of several words ("word", the rest kept at its level), a sure clue made a
 * maybe, a placed kept thing widened to any view of its app ("app"), or a clue taken off.
 */
export interface SketchLoosening { key: string; to: "word" | "maybe" | "app" | "drop"; sketch: Sketch; back: number; word?: string }
const LOOSER: Record<SketchLoosening["to"], number> = { word: 0, maybe: 0, app: 1, drop: 2 };
/**
 * When nothing is left (every result said "Not it", or the sure clues leave nothing): the one clue whose loosening brings
 * the most things back, one word out of a name of several or a sure clue made a maybe before a placed thing is widened to
 * its app, and any of these before a clue is taken off. Null when no single loosening brings any back.
 */
export function weakestSketchClue(r: RecallRecord, s: Sketch, now: number, o: { appName?: AppName; hidden?: ReadonlySet<string> } = {}): SketchLoosening | null {
  let best: SketchLoosening | null = null;
  for (const key of sketchKeys(s)) {
    // A sure clue is first made a maybe; when that brings nothing back, taking it off is offered instead.
    // A placed kept thing can first be widened to any view of its app, keeping its side.
    const cell = key.startsWith("near:") ? (Number(key.slice("near:".length)) as SketchCell) : undefined;
    const placed = cell !== undefined && s.near.some((n) => n.cell === cell && n.place);
    // A name of several words first loses only the one word that brings the most back, the rest kept as sure as it was:
    // one word misremembered should not cost the words the person is sure of.
    const several = key === sketchKey.name && (s.name?.length ?? 0) > 1;
    const tries: SketchLoosening["to"][] = [...(several ? ["word" as const] : []), ...(sketchLevel(s, key) === "sure" ? ["maybe" as const] : []), ...(placed ? ["app" as const] : []), "drop"];
    for (const to of tries) {
      let found: SketchLoosening | null = null;
      if (to === "word") {
        const w = nameWordLoosening(r, s, now, o);
        if (w) found = { key, to, sketch: w.sketch, back: w.back, word: w.word };
      } else {
        const sketch = to === "maybe" ? setSketchLevel(s, key, "maybe")
          : to === "app" && cell !== undefined ? widenNear(setSketchLevel(s, key, "maybe"), cell)
          : loosenSketchClue(setSketchLevel(s, key, "maybe"), key);
        const back = sketchRecall(r, sketch, now, { ...o, limit: 50 }).length;
        if (back) found = { key, to, sketch, back };
      }
      if (!found) continue;
      if (!best || LOOSER[to] < LOOSER[best.to] || (LOOSER[to] === LOOSER[best.to] && found.back > best.back)) best = found;
      break;
    }
  }
  return best;
}

/** How many things a sketch is asked for when counting what a loosening adds: more than the record could ever fit. */
const NOT_IT_WIDE = 1000;
/**
 * After "Not it", while things are still left (command.html#recall: "Not it loosens your weakest clue instead of starting
 * over"; "a wrong guess teaches Mini which clue to relax"): the one sure clue whose loosening adds the most things that do
 * not fit the sketch now, so the person can widen the search from the clues they set instead of starting over. A sure
 * name of several words first loses one word, the rest kept sure; any other sure clue is made a maybe. A maybe only ranks,
 * so it is never offered here, and nothing is ever taken off or widened to an app this way. `back` counts only things
 * that are new to the list: ones already fitting, and ones said "Not it", are not counted. Null when no sure clue adds any.
 * It only offers; the sketch changes on the person's press (frame/RecallSketch.tsx).
 */
export function notItLoosening(r: RecallRecord, s: Sketch, now: number, o: { appName?: AppName; hidden?: ReadonlySet<string> } = {}): SketchLoosening | null {
  const sureKeys = sketchKeys(s).filter((k) => sketchLevel(s, k) === "sure");
  if (!sureKeys.length) return null;
  const wide = { ...o, limit: NOT_IT_WIDE };
  const fitting = new Set(sketchRecall(r, s, now, wide).map((h) => h.key));
  const added = (sketch: Sketch) => sketchRecall(r, sketch, now, wide).filter((h) => !fitting.has(h.key)).length;
  let best: SketchLoosening | null = null;
  for (const key of sureKeys) {
    let found: SketchLoosening | null = null;
    if (key === sketchKey.name && (s.name?.length ?? 0) > 1) {
      for (const word of s.name ?? []) {
        const sketch = dropNameWord(s, word);
        const back = added(sketch);
        // On a tie, the word typed last, as when nothing is left (`nameWordLoosening`).
        if (back && (!found || back >= found.back)) found = { key, to: "word", sketch, back, word };
      }
    }
    if (!found) {
      const sketch = setSketchLevel(s, key, "maybe");
      const back = added(sketch);
      if (back) found = { key, to: "maybe", sketch, back };
    }
    if (found && (!best || found.back > best.back)) best = found;
  }
  return best;
}

/**
 * Start a sketch from a typed "beside" clue ("the pdf left of notes yesterday"): the thing on one side, the neighbour on
 * the other (under: the thing in the dock), what it was from the thing's words, and the time. Null when the words name
 * no neighbour that is in the record. How-sure words typed beside a clue ("the pdf definitely left of notes", "I think
 * yesterday") seed its level as if S had been pressed: what it was, the neighbour and the time each start sure when typed
 * so, else as maybes. A neighbour typed only as "beside" stays a maybe, because a sure app in the sketch must stand on the
 * side drawn and "beside" names no side.
 *
 * Who (`senders`, the who choices with their names): "from the Agent", "the Agent sent", "I opened it myself" seed the
 * Who row, sure when typed so ("definitely from the Agent"). Those words are taken out before the rest is read, so the
 * sender is never read as the neighbour. Who alone, with no neighbour, still starts a sketch (with what it was, if typed).
 *
 * A kept thing (`places`, from `sketchPlaces`): when the neighbour's words name a kept title, file or site by a word its
 * app's name does not have ("next to the Atlas notes", "left of q3-report"), that one thing is placed, not just its app.
 *
 * Words of its name (`nameFits`, from `keptNameFits`): the thing's words that are not a kind, not an app's name and fit
 * some kept title, file name or site ("the budget table next to notes") become the name clue. A how-sure word marks the
 * part it stands by: "definitely the budget table" is sure of the name, "the budget definitely table" of the kind.
 */
export function sketchFromQuery(query: string, apps: readonly { id: string; name: string }[], now: number, senders: readonly { id: string; name: string }[] = [], places: readonly SketchPlaceChoice[] = [], nameFits?: (w: string) => boolean): Sketch | null {
  const typedWho = senders.length ? readWho(query, senders) : null;
  const whoOnly = (): Sketch | null => {
    if (!typedWho) return null;
    const words = typedWho.rest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const kind = SKETCH_KINDS.find((k) => words.some((w) => k.words.includes(w)))?.id;
    return { thing: 0, near: [], ...(kind ? { kind } : {}), who: typedWho.who, ...(typedWho.sure ? { sure: [sketchKey.who] } : {}) };
  };
  const isKind = (w: string) => SKETCH_KINDS.some((k) => k.words.includes(w));
  const isApp = (w: string) => apps.some((x) => wordsIn(x.name).some((n) => wordFit(w, n) >= 0.8));
  const isName = (w: string) => !!nameFits && !isKind(w) && !isApp(w) && w.length > 1 && nameFits(w);
  const read = readBesideQuery(typedWho ? typedWho.rest : query, now, undefined, (w) => (isName(w) ? "name" : "kind"));
  if (!read) return whoOnly();
  const { clue, time, levels } = read;
  const parts = read.parts ?? new Map<string, "sure" | "maybe">();
  const kept = placeFromWords(clue.near, places, apps);
  const app = kept ? { id: kept.appId } : apps.map((x) => ({ x, fit: Math.max(0, ...clue.near.map((w) => Math.max(...x.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((n) => wordFit(w, n)), 0))) }))
    .filter((y) => y.fit >= 0.75).sort((p, q) => q.fit - p.fit)[0]?.x;
  if (!app) return whoOnly();
  const [thing, cell]: [SketchCell, SketchCell] = clue.side === "right" ? [1, 0] : clue.side === "below" ? [SKETCH_DOCK, 0] : clue.side === "above" ? [0, SKETCH_DOCK] : [0, 1];
  const kind = SKETCH_KINDS.find((k) => clue.thing.some((w) => k.words.includes(w)))?.id;
  const name = [...new Set(clue.thing.filter(isName))].slice(0, NAME_WORDS_MAX);
  const sure = [
    ...(kind && parts.get("kind") === "sure" ? [sketchKey.kind] : []),
    ...(name.length && parts.get("name") === "sure" ? [sketchKey.name] : []),
    ...(clue.side !== "beside" && levels.get("near") === "sure" ? [sketchKey.near(cell)] : []),
    ...(time && levels.get("time") === "sure" ? [sketchKey.when] : []),
    ...(typedWho?.sure ? [sketchKey.who] : []),
  ];
  return { thing, near: [{ cell, appId: app.id, ...(kept ? { place: kept.place } : {}) }], ...(kind ? { kind } : {}), ...(name.length ? { name } : {}), ...(time ? { when: { ...time } } : {}), ...(typedWho ? { who: typedWho.who } : {}), ...(sure.length ? { sure } : {}) };
}

const wordsIn = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/**
 * The kept thing typed neighbour words name: every word fits the thing or its app, and at least one word fits the thing
 * and not its app's name (so "next to notes" stays the app, and "next to the atlas notes" is the note). The one that fits
 * the most such words, the first (most often kept beside something) on a tie.
 */
function placeFromWords(near: readonly string[], places: readonly SketchPlaceChoice[], apps: readonly { id: string; name: string }[]): SketchPlaceChoice | undefined {
  const words = near.filter((w) => !FILLER.has(w));
  if (!words.length) return undefined;
  const fits = (w: string, ns: readonly string[]) => ns.some((n) => wordFit(w, n) >= 0.75);
  let best: { p: SketchPlaceChoice; n: number } | undefined;
  for (const p of places) {
    const own = wordsIn(p.place.label).filter((x) => x.length > 1);
    const app = wordsIn(apps.find((a) => a.id === p.appId)?.name ?? p.name.split(",")[0] ?? "");
    if (!words.every((w) => fits(w, own) || fits(w, app))) continue;
    const n = words.filter((w) => fits(w, own) && !fits(w, app)).length;
    if (n && (!best || n > best.n)) best = { p, n };
  }
  return best?.p;
}

/** What a typed search is read against when it starts a sketch: the apps, who put things on screen, kept things and kept name words. */
export interface SketchSeedChoices {
  apps: { id: string; name: string }[];
  senders: { id: string; name: string }[];
  places: SketchPlaceChoice[];
  nameFits: (w: string) => boolean;
}
/** The choices a sketch reads a typed search with, from the record alone (frame/RecallSketch.tsx and the palette share them). */
export function sketchSeedChoices(r: RecallRecord, appName: AppName = keepName): SketchSeedChoices {
  const apps = recallChoices(r, appName).apps;
  const senderName = (id: string) => apps.find((a) => a.id === id)?.name ?? appName(id, "");
  return {
    apps,
    senders: whoChoices(r.entries).map((id) => ({ id, name: senderName(id) })),
    places: sketchPlaces(r, appName, Number.POSITIVE_INFINITY),
    nameFits: keptNameFits(r),
  };
}
/** The sketch a typed search starts, exactly as the sketch itself starts it (`sketchFromQuery`). Null when it starts none. */
export function seedSketch(r: RecallRecord, query: string, now: number, appName: AppName = keepName, c: SketchSeedChoices = sketchSeedChoices(r, appName)): Sketch | null {
  return sketchFromQuery(query, c.apps, now, c.senders, c.places, c.nameFits);
}

/** The one word the sketch would offer to take out of a sure name typed in the search, with the name and how many come back. */
export interface TypedWordLoosening { word: string; name: readonly string[]; back: number }
/**
 * For the palette's loosen row: when a typed search starts a sketch whose sure name of several words leaves nothing, and
 * the sketch's own loosen line would offer to take one word out (`weakestSketchClue` "word"), that word. The row then names
 * the same word the sketch offers ("Take “pricing” out of the name?"), instead of the whole thing. Nothing is loosened here;
 * only the person's press in the sketch takes the word out. Null in every other case.
 */
export function typedWordLoosening(r: RecallRecord, query: string, now: number, o: { appName?: AppName } = {}): TypedWordLoosening | null {
  if (!r.entries.length) return null;
  const appName = o.appName ?? keepName;
  const s = seedSketch(r, query, now, appName);
  if (!s || (s.name?.length ?? 0) < 2 || sketchLevel(s, sketchKey.name) !== "sure") return null;
  if (sketchRecall(r, s, now, { appName, limit: 1 }).length) return null;
  const l = weakestSketchClue(r, s, now, { appName });
  if (l?.to !== "word" || !l.word || !s.name) return null;
  return { word: l.word, name: s.name, back: l.back };
}
