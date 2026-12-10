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
import { whenWindow, type RecallEntry, type RecallRecord, type RecallView, type RecallWhenChip } from "./layoutRecall";
import { SIDE_WORDS, WANT_WORDS, readBesideQuery, sideFit, sideOf, thingLabel, type BesideSide } from "./recallBeside";
import { FUZZY_MIN, bestFacet, describeWhen, timeFit, viewFacets, viewsOf, wordFit, type TimeSpec } from "./recallMatch";
import { readWho, whoFit, whoLabel, whoMiss, whoOf, whoPhrase, type WhoClue } from "./recallWho";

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

/** An app the person remembers in a cell around the thing. */
export interface SketchNear { cell: SketchCell; appId: string }

export interface Sketch {
  /** Where the thing stood. */
  thing: SketchCell;
  near: readonly SketchNear[];
  kind?: SketchKind;
  when?: SketchWhen;
  /** Who put it on screen: the person ("me") or the app that sent or handed it over (state/recallWho.ts). */
  who?: WhoClue;
  /** The clues marked sure (`sketchKey` values); every other placed clue is a maybe. */
  sure?: readonly string[];
}
export const emptySketch: Sketch = { thing: 0, near: [] };

/** The key a clue's level is kept under. */
export const sketchKey = { near: (cell: SketchCell) => `near:${cell}`, kind: "kind", when: "when", who: "who", place: "place" } as const;
export const sketchLevel = (s: Sketch, key: string): "sure" | "maybe" => (s.sure?.includes(key) ? "sure" : "maybe");

/** The clue keys the sketch holds (the place of the thing counts only beside another clue). */
export function sketchKeys(s: Sketch): string[] {
  return [...(s.kind ? [sketchKey.kind] : []), ...s.near.map((n) => sketchKey.near(n.cell)), ...(s.when ? [sketchKey.when] : []), ...(s.who ? [sketchKey.who] : [])];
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
/** Put `appId` in `cell`, or take it out when it is already there. The thing's own cell takes no app. */
export function placeNear(s: Sketch, cell: SketchCell, appId: string): Sketch {
  if (cell === s.thing) return s;
  const here = s.near.find((n) => n.cell === cell);
  const near = here?.appId === appId ? s.near.filter((n) => n.cell !== cell) : [...s.near.filter((n) => n.cell !== cell), { cell, appId }];
  return pruneSure({ ...s, near: near.sort((a, b) => a.cell - b.cell) });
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
}

const thingKey = (v: RecallView) => `${v.appId}/${v.viewId}/${JSON.stringify(v.params ?? {})}`;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The things a sketch points to, best first, one per distinct thing (its best-fitting moment, the newest on a tie).
 * Clues: what it was (1), each app placed around it (1, times how well its side fits), roughly when (1), who put it on
 * screen (1; a view from a layout recorded before who was kept fits half, and never a sure who), and where the
 * thing stood on the screen (half a clue, only beside another). A sure clue leaves out a view that misses it: a sure app
 * must have stood on the drawn side, a sure kind must fit, a sure time must hold. A view needs `FUZZY_MIN` to show.
 */
export function sketchRecall(r: RecallRecord, s: Sketch, now: number, o: { limit?: number; appName?: AppName; locale?: string; hidden?: ReadonlySet<string> } = {}): SketchHit[] {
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
      const used = new Set<number>([a]);
      for (const n of s.near) {
        const want = sketchSide(s.thing, n.cell);
        let nb: { fit: number; b: number; got: NonNullable<ReturnType<typeof sideOf>> } | undefined;
        for (let b = 0; b < views.length; b++) {
          if (used.has(b) || views[b]?.appId !== n.appId) continue;
          const got = sideOf(e, a, b);
          if (!got) continue;
          const fit = sideFit(want, got);
          if (!nb || fit > nb.fit) nb = { fit, b, got };
        }
        const isSure = sure.has(sketchKey.near(n.cell));
        const nbView = nb ? views[nb.b] : undefined;
        const name = nbView ? appName(nbView.appId, nbView.app) || nbView.app : appName(n.appId, n.appId);
        if (!nb) {
          if (isSure) continue next;
          weight += 1; misses.push(`no ${name}`); continue;
        }
        if (isSure && nb.got.side !== want) continue next;
        used.add(nb.b);
        sum += nb.fit; weight += 1;
        sides.push(`${SIDE_WORDS[nb.got.side]} ${name}`);
        if (nb.got.side !== want) misses.push(`${lower(SIDE_WORDS[nb.got.side])} ${name}, not ${WANT_WORDS[want].replace(/ of$/, "")}`);
        else (isSure ? sureFits : fits).push(name);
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
      const score = weight ? sum / weight : 0;
      if (score < FUZZY_MIN) continue;
      const prev = best.get(key);
      if (prev && prev.score >= score) continue;
      const reason = [...sides, describeWhen(at, now, o.locale), whoNote].filter(Boolean).join(", ");
      best.set(key, { entry: e, index: a, view: v, label: thingLabel(v, appName), reason, sure: sureFits, misses, score, at, key });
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
  // An id given back as its own name is an app that is not installed: whoLabel names it by its id's last part.
  if (key === sketchKey.who) return s.who ? whoLabel(s.who, (id) => { const n = appName(id); return n === id ? "" : n; }) : "";
  const n = s.near.find((x) => sketchKey.near(x.cell) === key);
  return n ? `${appName(n.appId)}, ${cellWords(n.cell)}` : "";
}

/** The sketch with one clue loosened: a sure clue becomes a maybe, a maybe is taken off. */
export function loosenSketchClue(s: Sketch, key: string): Sketch {
  if (sketchLevel(s, key) === "sure") return setSketchLevel(s, key, "maybe");
  if (key === sketchKey.kind) return setKind(s, undefined);
  if (key === sketchKey.when) return setWhen(s, undefined);
  if (key === sketchKey.who) return setWho(s, undefined);
  const cell = Number(key.slice("near:".length)) as SketchCell;
  return clearCell(s, cell);
}

export interface SketchLoosening { key: string; to: "maybe" | "drop"; sketch: Sketch; back: number }
/**
 * When nothing is left (every result said "Not it", or the sure clues leave nothing): the one clue whose loosening brings
 * the most things back, a sure clue made a maybe before any clue is taken off. Null when no single loosening brings any back.
 */
export function weakestSketchClue(r: RecallRecord, s: Sketch, now: number, o: { appName?: AppName; hidden?: ReadonlySet<string> } = {}): SketchLoosening | null {
  let best: SketchLoosening | null = null;
  for (const key of sketchKeys(s)) {
    // A sure clue is first made a maybe; when that brings nothing back, taking it off is offered instead.
    const tries: SketchLoosening["to"][] = sketchLevel(s, key) === "sure" ? ["maybe", "drop"] : ["drop"];
    for (const to of tries) {
      const sketch = to === "maybe" ? setSketchLevel(s, key, "maybe") : loosenSketchClue(setSketchLevel(s, key, "maybe"), key);
      const back = sketchRecall(r, sketch, now, { ...o, limit: 50 }).length;
      if (!back) continue;
      if (!best || (best.to === "drop" && to === "maybe") || (best.to === to && back > best.back)) best = { key, to, sketch, back };
      break;
    }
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
 */
export function sketchFromQuery(query: string, apps: readonly { id: string; name: string }[], now: number, senders: readonly { id: string; name: string }[] = []): Sketch | null {
  const typedWho = senders.length ? readWho(query, senders) : null;
  const whoOnly = (): Sketch | null => {
    if (!typedWho) return null;
    const words = typedWho.rest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const kind = SKETCH_KINDS.find((k) => words.some((w) => k.words.includes(w)))?.id;
    return { thing: 0, near: [], ...(kind ? { kind } : {}), who: typedWho.who, ...(typedWho.sure ? { sure: [sketchKey.who] } : {}) };
  };
  const read = readBesideQuery(typedWho ? typedWho.rest : query, now);
  if (!read) return whoOnly();
  const { clue, time, levels } = read;
  const app = apps.map((x) => ({ x, fit: Math.max(0, ...clue.near.map((w) => Math.max(...x.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((n) => wordFit(w, n)), 0))) }))
    .filter((y) => y.fit >= 0.75).sort((p, q) => q.fit - p.fit)[0]?.x;
  if (!app) return whoOnly();
  const [thing, cell]: [SketchCell, SketchCell] = clue.side === "right" ? [1, 0] : clue.side === "below" ? [SKETCH_DOCK, 0] : clue.side === "above" ? [0, SKETCH_DOCK] : [0, 1];
  const kind = SKETCH_KINDS.find((k) => clue.thing.some((w) => k.words.includes(w)))?.id;
  const sure = [
    ...(kind && levels.get("thing") === "sure" ? [sketchKey.kind] : []),
    ...(clue.side !== "beside" && levels.get("near") === "sure" ? [sketchKey.near(cell)] : []),
    ...(time && levels.get("time") === "sure" ? [sketchKey.when] : []),
    ...(typedWho?.sure ? [sketchKey.who] : []),
  ];
  return { thing, near: [{ cell, appId: app.id }], ...(kind ? { kind } : {}), ...(time ? { when: { ...time } } : {}), ...(typedWho ? { who: typedWho.who } : {}), ...(sure.length ? { sure } : {}) };
}
