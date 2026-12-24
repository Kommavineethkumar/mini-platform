// Make a how-to guide (Labs, the Browser's own switch `labsGuide`, off by default): the live half. The ear in the page is listen.ts, the
// rules steps.ts, what leaves out.ts, the bar GuideBar.tsx, the editor GuideEditor.tsx.
//
// While the bar shows, this tab's page is asked every so often what was pressed (often while the pointer moves, seldom while it rests),
// and pictured whenever it has come to rest, so that there is a picture from BEFORE the next press. Of those only the newest few are
// kept, and the ones that belong to a step. Fields for a password, a card or a code are painted over in the picture itself as it
// arrives: what was in them is nowhere in Mini, covered or not. Everything is in memory only until the person saves, and gone when they
// close it. Nothing is heard or pictured in a private tab, an agent's tab, another tab, or while the bar does not show.
import { signal } from "@preact/signals";
import { canLassoRegion } from "../core/regionLasso";
import { copyText } from "../clipboard";
import { quietToast } from "../live";
import { fitted, flatten } from "../markup/draw";
import { invokeWaiting, keepInFiles, keepProblem, type KeepInput } from "../markup/files";
import { inks, load, type Shot } from "../markup/live";
import { covers, edit, keptArea, meet, redo, startHistory, undo, type CoverMark, type Doc, type History, type Rect } from "../markup/model";
import { readKept } from "../markup/out";
import { findDetails, lines, openDetails, readWords, steadyWords, touches, wordsScript, type Detail } from "../markup/words";
import { mini } from "../mini";
import { cover, evalIn, onPageClosed, pages, visible } from "../pages";
import { saveBlob } from "../saveText";
import { occlusionHolders } from "../shell";
import { activeTab, tabs } from "../state";
import { activate } from "../tabActions";
import { wv } from "../webview";
import { COVERS_SCRIPT, listenScript, pollScript, quietScript, readCovers, readPoll, type Poll, type Press } from "./listen";
import { fileName, noteInput, pageHtml, pictureNameFor, stepsText, TASK_TITLE_MAX, taskNotes, taskTitle, titleOf, type From, type GuidePicture, type TaskNotes } from "./out";
import { add, addLate, MAX_STEPS, openStep, partAround, pickShot, placeIn, sameWords, shows, suggestTitle, titleHost, wentThere, type Did, type Guide, type ShotFacts, type Step } from "./steps";

export type GuideShot = Shot & ShotFacts;
export interface GuideState {
  id: string;
  /** Null once its tab is gone: the editor then stands over whichever tab is in front. */
  tabId: string | null;
  phase: "recording" | "paused" | "edit";
  from: From;
  did: readonly Did[];
  shots: Readonly<Record<string, GuideShot>>;
  history: History<Guide>;
  /** Why it stopped by itself. */
  why?: string;
  busy?: "notes" | "page" | "copy" | "task";
  /** "Add as a task…" is open: what the person chose there, and where they were when it said who sees the board. */
  task?: { title: string; pictures: boolean; at: string };
  /** How far along, while pictures are being kept. */
  far?: { n: number; of: number };
  problem?: { text: string; bare?: true };
  /** `task`: Board made it, in the place `at`. */
  done?: { text: string; task?: { id: string; at: string } };
  /** The note it was saved as, and what was in it. */
  note?: { id: string; of: Guide };
  /** What was last saved, so leaving does not ask about it. */
  sent?: Guide;
}
/** One guide at a time. */
export const guide = signal<GuideState | null>(null);
const change = (by: Partial<GuideState>) => { const g = guide.peek(); if (g) guide.value = { ...g, ...by }; };

export const QUIET = 180;
/** Unused pictures kept: the page as it is, and the two before, for a press that was on its way. */
export const ROLLING = 3;
const EMPTY: Guide = { title: "", steps: [] };

export interface GuideDeps {
  /** The page's answer. Undefined when it did not give one (it is loading, or busy); null is an answer. */
  run(tabId: string, script: string): Promise<unknown>;
  capture(tabId: string): Promise<string | null>;
  load(src: string): Promise<HTMLImageElement | null>;
  /** Paint over places in a picture for good, and make a large one smaller. */
  burn(img: HTMLImageElement, src: string, area: Rect, hide: readonly Rect[]): Promise<{ img: HTMLImageElement; src: string } | null>;
  /** The tab is in front in a Browser on screen, with a page in it. */
  front(tabId: string): boolean;
  /** Nothing of the Browser's own is over the page. */
  clear(): boolean;
  now(): number;
  picture(shot: GuideShot, doc: Doc, most: number): Promise<GuidePicture | null>;
  keep(input: KeepInput): Promise<unknown>;
  note(input: ReturnType<typeof noteInput>): Promise<unknown>;
  task(data: { title: string; notes: string }): Promise<{ ok: boolean; handler?: string | null; output?: unknown; status?: string; error?: { message?: string } }>;
  /** The account, workspace and project the person is in. */
  place(): string;
  open(view: { app: string; view: string; params: Record<string, unknown> }): void;
  file(name: string, html: string): boolean;
  copy(text: string): Promise<boolean>;
  say(text: string): void;
}
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const LARGE = 1_600_000;
const live: GuideDeps = {
  // A page that shows a message of its own answers nothing until that is closed.
  run: (tabId, script) => Promise.race([evalIn<unknown>(tabId, script).then((v) => v ?? null, () => undefined), pause(2500).then(() => undefined)]),
  async capture(tabId) {
    const id = pages.peek()[tabId]?.wvId;
    if (!id) return null;
    const r = await wv.capture(id, { format: "png" }).catch(() => null);
    return r ? r.dataUrl ?? (r.data ? `data:${r.mime || "image/png"};base64,${r.data}` : r.png ? `data:image/png;base64,${r.png}` : null) : null;
  },
  load,
  async burn(img, src, area, hide) {
    if (!hide.length && src.length < LARGE) return { img, src };
    const doc: Doc = { marks: hide.map((rect, i) => ({ id: `h${i}`, kind: "cover", rect })), cut: null, shown: [] };
    const cv = flatten(img, area, area, area, doc, img.naturalWidth / area.w, inks(), false);
    if (!cv) return null;
    const next = src.length < LARGE ? cv.toDataURL("image/png") : cv.toDataURL("image/jpeg", .92), made = await load(next);
    return made && { img: made, src: next };
  },
  front: (tabId) => activeTab.peek()?.id === tabId && visible.peek() && !!pages.peek()[tabId]?.wvId,
  clear: () => !cover.peek() && occlusionHolders().length === 0,
  now: () => Date.now(),
  async picture(shot, doc, most) {
    const area = keptArea(shot.area, doc.cut), dense = shot.img.naturalWidth / shot.area.w, c = inks();
    const r = await fitted((shrink) => flatten(shot.img, shot.area, area, area, doc, Math.min(dense, 2) * shrink, c, false), most);
    return r && { ...r.picture, w: area.w, h: area.h };
  },
  keep: keepInFiles,
  note: (input) => invokeWaiting("notes.create.v1", input),
  task: (data) => mini.intents.send({ intent: "create.task", data }),
  place: () => { const c = mini.context; return JSON.stringify([c?.account, c?.workspace, c?.project]); },
  open: (view) => { mini.ui.openView(view); },
  file: (name, html) => saveBlob(name, html, "text/html;charset=utf-8"),
  copy: (text) => copyText(text),
  say: (text) => { quietToast(text); },
};

// ---------------------------------------------------------------- making one

const tabOf = (id: string | null) => (id ? tabs.peek().tabs.find((t) => t.id === id) : undefined);
/** Something only this module needs while a guide is being made. */
interface Run {
  d: GuideDeps;
  /** Presses the page may forget, and all that were ever taken. */
  got: string[]; seen: Set<string>;
  /** The page asked last. */
  page: { doc: string; url: string; born: number } | null;
  /** What was under the pointer when the page was asked last, and whether the pointer had moved just before. */
  over: { press: Press; hot: boolean } | null;
  /** The listener is in the page. */
  hears: boolean;
  rolling: GuideShot[];
  taking: boolean; took: { at: number; ms: number };
  /** Since when the page has looked different from the last picture. */
  since: number;
  /** Steps still without a good picture, and until when one may come. */
  wants: Map<string, { press: Press; until: number }>;
  /** The headings of the pages gone through, for the guide's name. */
  heads: Map<string, string>;
  timer?: ReturnType<typeof setTimeout>;
}
let run: Run | null = null;
let shotNo = 0;

export const REFUSED = "Guides are made from web pages in your own tabs, not in private or agent tabs.";
export const FULL = `This guide has ${MAX_STEPS} steps, the most it can hold. Finish it, then make another for the rest.`;
export const NOT_HERE = "Mini can’t look into this page from here, so no guide can be made of it.";

/** Begin a guide in this tab. When one is being made already, go to it. */
export function startGuide(tabId: string, d: GuideDeps = live, loop = true): boolean {
  const now = guide.peek();
  if (now) {
    if (now.tabId && now.tabId !== tabId && tabOf(now.tabId)) { d.say("You are already making a guide. Finish that one first."); void activate(now.tabId); }
    return true;
  }
  const t = tabOf(tabId);
  if (!t || !canLassoRegion(t)) { d.say(REFUSED); return false; }
  guide.value = { id: `g${d.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, tabId, phase: "recording", from: { url: t.url, title: t.title }, did: [], shots: {}, history: startHistory(EMPTY) };
  run = { d, got: [], seen: new Set(), page: null, over: null, hears: false, rolling: [], taking: false, took: { at: 0, ms: 0 }, since: 0, wants: new Map(), heads: new Map() };
  const first = openStep("open:0", t.url, d.now());
  if (first) change({ did: [first] });
  if (loop) schedule(0);
  return true;
}
function schedule(ms: number): void {
  const r = run;
  if (!r) return;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => { void tick().then((next) => { if (run === r && guide.peek()?.phase !== "edit") schedule(next); }, () => { if (run === r) schedule(1000); }); }, ms);
}

/** Take the ear out of the page. */
async function hush(): Promise<void> {
  const g = guide.peek(), r = run;
  if (!g || !r?.hears || !g.tabId) return;
  r.hears = false;
  await r.d.run(g.tabId, quietScript(g.id));
}
/** The tab closed, or is not the person's any more: the guide ends here, with what it has. */
function stopFor(why: string, tabGone: boolean): void {
  const g = guide.peek(), r = run;
  if (!g || !r) return;
  if (g.did.some((x) => x.kind !== "open")) { void hush(); finish(why); if (tabGone) change({ tabId: null }); }
  else { r.d.say(why); drop(); }
}
export const CLOSED = "The tab closed, so the guide ends here.";
export const TAKEN = "This tab is not yours alone any more, so the guide ends here.";

/** Ask the page once, take in what was pressed, and picture it when it is at rest. Answers how long to wait before asking again. */
export async function tick(): Promise<number> {
  const g = guide.peek(), r = run;
  if (!g || !r || g.phase === "edit" || !g.tabId) return 1000;
  const t = tabOf(g.tabId), tabId = g.tabId;
  if (!t) { stopFor(CLOSED, true); return 1000; }
  if (t.private || t.agent) { stopFor(TAKEN, false); return 1000; }
  if (g.phase === "paused" || !canLassoRegion(t) || !r.d.front(tabId)) { await hush(); return 400; }
  const p = await ask(tabId, g, r);
  if (run !== r || guide.peek()?.phase !== "recording") return 0;
  if (!p) return 120;
  take(p, r);
  const last = r.rolling.at(-1), stale = !last || last.doc !== p.doc || last.n !== p.n || last.area.x !== p.sx || last.area.y !== p.sy || Math.abs(last.area.w - p.vw) > 1;
  if (!stale) r.since = 0;
  else {
    r.since ||= p.now;
    // At rest, or a page that never rests (a clock, a film) after a while.
    const rested = p.quiet >= QUIET || p.now - r.since > 1500, gap = Math.max(250, r.took.ms * 2);
    if (p.ready && rested && !r.taking && r.d.now() - r.took.at >= gap && r.d.clear()) void shoot(tabId, p, r);
  }
  return p.over ? 30 : p.hot || stale ? 60 : 240;
}
async function ask(tabId: string, g: GuideState, r: Run): Promise<Poll | null> {
  let raw = await r.d.run(tabId, pollScript(g.id, r.got));
  if (raw === null) raw = await r.d.run(tabId, listenScript(g.id, r.got));
  const p = readPoll(raw);
  if (p) { r.hears = true; r.got = p.presses.map((x) => x.id); }
  return p;
}

/** Take in the page's answer: a new page, then what was pressed. */
function take(p: Poll, r: Run): void {
  const g = guide.peek();
  if (!g) return;
  let did = g.did, shots = g.shots;
  if (p.head && !r.heads.has(p.url) && r.heads.size < MAX_STEPS) r.heads.set(p.url, p.head);
  const news = p.presses.filter((x) => !r.seen.has(x.id)), left = r.over;
  // The next page is another site's, and nothing is known to have led there: a press went with the page before it could be heard. It was on
  // what the pointer was on.
  if (r.page && r.page.doc !== p.doc && left && titleHost(r.page.url) !== titleHost(p.url) && !did.some((x) => x.kind !== "open" && x.last > p.born - 1500)
    && (left.hot || (!!left.press.host && titleHost(`https://${left.press.host}`) === titleHost(p.url)))) news.unshift({ ...left.press, id: `over:${p.doc}`, t: p.born });
  r.over = p.over && { press: p.over, hot: p.hot };
  for (const x of news) {
    r.seen.add(x.id);
    const late = (did.at(-1)?.at ?? 0) > x.t + 1000, had = new Set(did.map((y) => y.id)), next = late ? addLate(did, x) : add(did, x), it = late ? next.find((y) => !had.has(y.id)) : next.at(-1);
    did = next;
    if (!it || it.shot || it.press === undefined) continue;
    const found = pickShot(r.rolling, it.press);
    if (found) { shots = { ...shots, [found.shot.id]: found.shot }; did = next.map((y) => (y === it ? { ...it, shot: found.shot.id } : y)); }
    if (!found || found.late) r.wants.set(it.id, { press: it.press, until: r.d.now() + 2500 });
  }
  if (r.page?.doc !== p.doc) {
    // Judged after the presses, which can have come over from the page before.
    const start = did.length === 1 && did[0]?.kind === "open" && !r.page;
    if (!start && did.length < MAX_STEPS && wentThere(did, p.born, r.page, p.url)) {
      const open = openStep(`open:${p.doc}`, p.url, p.now);
      if (open && did.at(-1)?.text !== open.text) did = did.at(-1)?.kind === "open" ? [...did.slice(0, -1), open] : [...did, open];
    }
    r.page = { doc: p.doc, url: p.url, born: p.born };
  }
  if (did !== g.did) {
    if (did.length >= MAX_STEPS && g.did.length < MAX_STEPS) r.d.say(FULL);
    change({ did, shots });
  }
}

/** Picture the page as it is now. Dropped when it moved meanwhile: the next turn takes another. */
async function shoot(tabId: string, p: Poll, r: Run): Promise<void> {
  r.taking = true;
  const from = r.d.now();
  try {
    const both = `JSON.stringify([${wordsScript(false)},${COVERS_SCRIPT}])`;
    const read = async () => {
      const raw = await r.d.run(tabId, both);
      let v: unknown = null;
      try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { /* no answer */ }
      const list = Array.isArray(v) ? v : [];
      return { words: readWords(list[0]), covers: readCovers(list[1]) };
    };
    const was = await read();
    if (!was.words || !was.covers || was.covers.doc !== p.doc) return;
    const src = await r.d.capture(tabId), to = r.d.now(), is = await read();
    if (!src || !is.words || !is.covers || is.covers.doc !== p.doc || is.words.sx !== was.words.sx || is.words.sy !== was.words.sy) return;
    const img = await r.d.load(src);
    if (!img) return;
    const area = { x: is.words.sx, y: is.words.sy, w: is.words.vw, h: is.words.vw * (img.naturalHeight / img.naturalWidth) };
    // On a page that moves by itself a place is only known to be near: what was there before and what was there after are both covered.
    const made = await r.d.burn(img, src, area, [...was.covers.always, ...is.covers.always].map((x) => ({ x: x.x - 1, y: x.y - 1, w: x.w + 2, h: x.h + 2 })));
    if (!made || run !== r || guide.peek()?.phase === "edit" || tabOf(tabId)?.agent) return;
    const details = new Map<string, Detail>();
    for (const x of [was, is]) {
      const fields = [...(x.words?.fields ?? []), ...(x.covers?.filled ?? []).map((q) => ({ r: q, inUrl: 0 as const }))];
      for (const y of findDetails(x.words?.words ?? [], fields)) details.set(y.id, y);
      for (const q of x.covers?.frames ?? []) { const id = `frame:${Math.round(q.x / 4)}:${Math.round(q.y / 4)}`; details.set(id, { id, kind: "field", rects: [q] }); }
    }
    const shot: GuideShot = {
      id: `s${++shotNo}`, doc: p.doc, from, to, n: was.covers.n === is.covers.n ? is.covers.n : -1,
      area, src: made.src, img: made.img, words: steadyWords(was.words, is.words), fields: [], details: [...details.values()],
    };
    r.rolling = [...r.rolling, shot].slice(-ROLLING);
    better(shot, r);
  } finally { r.taking = false; r.took = { at: r.d.now(), ms: r.d.now() - from }; }
}
/** A step that had no good picture gets this one, when it shows what was pressed. */
function better(shot: GuideShot, r: Run): void {
  const g = guide.peek();
  if (!g) return;
  let did = g.did;
  for (const [id, w] of r.wants) {
    if (w.until < r.d.now()) { r.wants.delete(id); continue; }
    if (w.press.doc !== shot.doc || !shows(shot, w.press)) continue;
    r.wants.delete(id);
    did = did.map((x) => (x.id === id ? { ...x, shot: shot.id } : x));
  }
  if (did === g.did) return;
  const used = new Set(did.map((x) => x.shot));
  change({ did, shots: Object.fromEntries(Object.entries({ ...g.shots, [shot.id]: shot }).filter(([id]) => used.has(id))) });
}

export const pauseGuide = (): void => { const g = guide.peek(); if (g?.phase === "recording") { change({ phase: "paused" }); schedule(0); } };
export const resumeGuide = (): void => { const g = guide.peek(), r = run; if (g?.phase === "paused" && r) { r.page = null; change({ phase: "recording" }); schedule(0); } };
/** Presses that make a guide: opening a page alone is none. */
export const pressesIn = (g: GuideState): number => g.did.filter((x) => x.kind !== "open").length;

/** "Finish": ask the page a last time, take the ear out, and open the editor. */
export async function finishGuide(): Promise<void> {
  const g = guide.peek(), r = run;
  if (!g || !r || g.phase === "edit") return;
  clearTimeout(r.timer);
  if (g.phase === "recording" && g.tabId && r.hears) { const p = await ask(g.tabId, g, r); if (run !== r) return; if (p) take(p, r); }
  void hush();
  finish();
}
function finish(why?: string): void {
  const g = guide.peek(), r = run;
  if (!g || !r || g.phase === "edit") return;
  clearTimeout(r.timer);
  const steps = g.did.map((d) => stepOf(d, g.shots));
  r.rolling = []; r.wants.clear();
  guide.value = { ...g, phase: "edit", history: startHistory<Guide>({ title: suggestTitle(g.did, [...r.heads.values()], g.from.title || titleHost(g.from.url)), steps }), ...(why ? { why } : {}) };
}
const RING = 5;
/** A step as the editor has it: a ring around what was pressed, covers over what Mini takes for personal, the part that matters. */
export function stepOf(d: Did, shots: Readonly<Record<string, GuideShot>>): Step {
  const shot = d.shot ? shots[d.shot] : undefined, base = { id: d.id, text: d.text, ...(d.link ? { link: d.link } : {}) };
  if (!shot || !d.press) return { ...base, ...(d.kind === "open" ? {} : { late: "none" as const }), doc: { marks: [], cut: null, shown: [] }, part: null };
  const good = shows(shot, d.press), r = placeIn(d.press, shot.area);
  const ring = good ? meet({ x: r.x - RING, y: r.y - RING, w: r.w + RING * 2, h: r.h + RING * 2 }, { x: shot.area.x + 2, y: shot.area.y + 2, w: shot.area.w - 4, h: shot.area.h - 4 }) : null;
  const hide: CoverMark[] = openDetails(shot.details, shot.area, [], []).flatMap((x) => x.rects.map((rect, i) => ({ id: `${d.id}:${x.id}:${i}`, kind: "cover" as const, rect, found: x.id })));
  const part = ring && partAround(ring, shot.area, shot.words);
  return { ...base, shot: shot.id, ...(good ? {} : { late: "late" as const }), part, doc: { marks: [...hide, ...(ring ? [{ id: RING_ID, kind: "box" as const, rect: ring, note: "" }] : [])], cut: part, shown: [] } };
}
export const RING_ID = "ring";

/** Forget all of it. */
export function drop(): void {
  void hush();
  if (run) clearTimeout(run.timer);
  run = null; kept.clear();
  guide.value = null;
}
/** The tab this was made in closed while the guide was being edited: the guide stays. */
onPageClosed((tabId) => { const g = guide.peek(); if (g?.tabId === tabId && g.phase === "edit" && !tabOf(tabId)) change({ tabId: null }); });

// ---------------------------------------------------------------- editing

export const editing = (): Guide | null => { const g = guide.peek(); return g?.phase === "edit" ? g.history.now : null; };
export function editGuide(next: Guide, tag?: string): void {
  const g = guide.peek();
  if (g?.phase === "edit" && !g.busy && next !== g.history.now) change({ history: edit(g.history, next, tag), problem: undefined, done: undefined });
}
export const undoGuide = (): void => { const g = guide.peek(); if (g && !g.busy) change({ history: undo(g.history), done: undefined, problem: undefined }); };
export const redoGuide = (): void => { const g = guide.peek(); if (g && !g.busy) change({ history: redo(g.history), done: undefined, problem: undefined }); };
export const hasUnsaved = (g: GuideState): boolean => (g.phase === "edit" ? g.history.now.steps.length > 0 && g.sent !== g.history.now : pressesIn(g) > 0);

/**
 * A step's picture was changed. What the person newly covered by hand is covered in the other pictures too, wherever the same words
 * are: a name at the top of a page is in all of them. Says in how many.
 */
export function setPicture(index: number, doc: Doc): number {
  const g = guide.peek(), now = editing(), step = now?.steps[index];
  if (!g || !now || !step?.shot || doc === step.doc) return 0;
  const mine = new Set(covers(step.doc).map((c) => c.id)), fresh = covers(doc).filter((c) => !c.found && !mine.has(c.id)), shot = g.shots[step.shot];
  let also = 0;
  const steps = now.steps.map((s, i) => {
    if (i === index) return { ...s, doc, part: doc.cut ?? s.part, late: undefined };
    const other = s.shot ? g.shots[s.shot] : undefined;
    if (!other || !shot || !fresh.length) return s;
    const more: CoverMark[] = [];
    fresh.forEach((c, k) => {
      const hidden = shot.words.filter((w) => touches(c.rect, w.r));
      const places = other.id === shot.id ? [c.rect] : sameWords(hidden, other.words).flatMap((run_) => lines(run_.map((w) => w.r)));
      places.forEach((rect, n) => { if (!covers(s.doc).some((x) => x.rect.x <= rect.x + 1 && x.rect.y <= rect.y + 1 && x.rect.x + x.rect.w >= rect.x + rect.w - 1 && x.rect.y + x.rect.h >= rect.y + rect.h - 1)) more.push({ id: `${c.id}:${i}:${k}:${n}`, kind: "cover", rect }); });
    });
    if (!more.length) return s;
    also++;
    return { ...s, doc: { ...s.doc, marks: [...more, ...s.doc.marks] } };
  });
  editGuide({ ...now, steps });
  return also;
}

// ---------------------------------------------------------------- saving

/** Pictures Files already has, so that trying again keeps none twice. */
const kept = new Map<string, { doc: Doc; path: string; at: string }>();
const quiet = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
const NOTE_PICTURE = 3_000_000, PAGE_PICTURE = 1_400_000;

interface Saving { g: GuideState; doc: Guide; mine(): boolean }
function begin(busy: NonNullable<GuideState["busy"]>): Saving | null {
  const g = guide.peek();
  if (g?.phase !== "edit" || g.busy || !g.history.now.steps.length) return null;
  const doc = g.history.now;
  change({ busy, problem: undefined, done: undefined, far: undefined });
  return { g, doc, mine: () => guide.peek()?.id === g.id && guide.peek()?.busy === busy };
}
const end = (by: Partial<GuideState>) => change({ busy: undefined, far: undefined, ...by });

const MOVED = "You changed workspace or project, so Mini stopped. Look where you are now, then try again. Your guide is still here.";
/** The person went to another workspace meanwhile: what they asked for was meant for the one before. */
const moved = (d: GuideDeps) => { const t = guide.peek()?.task; end({ problem: { text: MOVED }, ...(t ? { task: { ...t, at: d.place() } } : {}) }); return null; };
/** Each picture to Files (its Pictures folder), and where it is. Null when it could not be: the guide says why, unless it is gone. */
async function keepPictures(s: Saving, d: GuideDeps): Promise<(string | null)[] | null> {
  const { doc, g } = s, at = d.place(), paths: (string | null)[] = doc.steps.map(() => null);
  const all = doc.steps.flatMap((x, i) => { const shot = shotOf(g, x); return shot ? [{ x, i, shot }] : []; });
  for (const [n, { x, i, shot }] of all.entries()) {
    change({ far: { n: n + 1, of: all.length } });
    const had = kept.get(x.id);
    if (had?.doc === x.doc && had.at === at) { paths[i] = had.path; continue; }
    const p = await quiet(d.picture(shot, x.doc, NOTE_PICTURE));
    if (!s.mine()) return null;
    if (!p) { end({ problem: { text: `The picture of step ${i + 1} could not be made. Leave it out, or try again.`, bare: true } }); return null; }
    // Files keeps it where the person is now: another workspace is not where they asked for it.
    if (d.place() !== at) return moved(d);
    let answer: unknown, failed: unknown;
    try { answer = await d.keep({ name: pictureNameFor(doc, i + 1, p.mediaType), mediaType: p.mediaType, data: p.data }); } catch (e) { failed = e; }
    if (!s.mine()) return null;
    const file = readKept(answer);
    if (!file) { end({ problem: { text: `Couldn’t keep the pictures in Files. ${keepProblem(failed)} Your guide is still here.`, bare: true } }); return null; }
    kept.set(x.id, { doc: x.doc, path: file.path, at }); paths[i] = file.path;
    if (d.place() !== at) return moved(d);
  }
  return paths;
}
const shotOf = (g: GuideState, x: Step): GuideShot | undefined => (x.shot && !x.bare ? g.shots[x.shot] : undefined);

/** "Save to Notes": each picture goes to Files, then the note says where they are. */
export async function saveToNotes(withPictures = true, d: GuideDeps = run?.d ?? live): Promise<void> {
  const s = begin("notes");
  if (!s) return;
  const { doc, g } = s, paths = withPictures ? await keepPictures(s, d) : doc.steps.map(() => null);
  if (!paths) return;
  let made: unknown;
  try { made = await d.note(noteInput(doc, paths, g.from)); } catch (e) {
    if (s.mine()) end({ problem: { text: `Couldn’t save the note. ${keepProblem(e, "Notes")} Your guide is still here.` } });
    return;
  }
  if (!s.mine()) return;
  const id = typeof made === "object" && made !== null && typeof (made as { id?: unknown }).id === "string" ? (made as { id: string }).id : undefined;
  end({ sent: doc, done: { text: "Saved in Notes" }, note: id ? { id, of: doc } : undefined });
}
export const openNote = (id: string): void => { mini.ui.openView({ app: "dev.mini.notes", view: "main", params: { noteId: id, mode: "preview" } }); };

// ---------------------------------------------------------------- a task

const BOARD = "dev.mini.teamboard";
/** "Add as a task…": show what would go. Nothing has gone anywhere yet. */
export function askTask(d: GuideDeps = run?.d ?? live): void {
  const g = guide.peek(), now = editing();
  if (g && now?.steps.length && !g.busy) change({ task: { title: titleOf(now), pictures: now.steps.some((x) => shotOf(g, x)), at: d.place() }, problem: undefined, done: undefined });
}
export function setTask(by: { title?: string; pictures?: boolean }): void {
  const g = guide.peek();
  if (g?.task && !g.busy) change({ task: { ...g.task, ...by, ...(by.title === undefined ? {} : { title: by.title.slice(0, TASK_TITLE_MAX) }) }, problem: undefined });
}
export const closeTask = (): void => { if (guide.peek()?.task && !guide.peek()?.busy) change({ task: undefined, problem: undefined }); };

/** What the task will say. Files names a picture as it keeps it, and adds a number when that name is taken: until then there is room for one. */
export function taskAsIs(g: GuideState): TaskNotes {
  const doc = g.history.now;
  return taskNotes(doc, doc.steps.map((x, i) => (g.task?.pictures && shotOf(g, x) ? `Pictures/${pictureNameFor(doc, i + 1, "image/png")} (999)` : null)), g.from);
}

/** "Add task", in the dialog that shows it: the pictures to Files when they are wanted, then the task by Mini's own chooser. */
export async function addAsTask(d: GuideDeps = run?.d ?? live): Promise<void> {
  const asked = guide.peek()?.task, s = asked && begin("task");
  if (!asked || !s) return;
  const { doc, g } = s, at = d.place(), plan = taskAsIs(g);
  // The dialog said who sees the board of another place. It says it anew, and the person decides again.
  if (asked.at !== at) { end({ task: { ...asked, at }, problem: { text: MOVED_BOARD } }); return; }
  if (!plan.fits || !plan.steps.length) { end({}); return; }
  const paths = plan.steps.some((x) => x.picture) ? await keepPictures(s, d) : [];
  if (!paths) return;
  const out = taskNotes(doc, paths, g.from);
  let r: Awaited<ReturnType<GuideDeps["task"]>>;
  try { r = await d.task({ title: taskTitle(doc, asked.title), notes: out.notes }); } catch {
    if (s.mine()) end({ problem: { text: "Mini couldn’t confirm that the task was added. Your guide is still here. Look at your tasks before trying again." } });
    return;
  }
  if (!s.mine()) return;
  if (r.ok) {
    const id = r.handler === BOARD ? (r.output as { task?: { id?: unknown } | null } | null | undefined)?.task?.id : undefined;
    end({ task: undefined, sent: doc, done: { text: out.noRoom ? "Task added. It had no room to say where the pictures are. They are in Files." : "Task added", ...(typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? { task: { id, at } } : {}) } });
  } else if (r.status === "pending") end({ task: undefined, sent: doc, done: { text: "The task is waiting for your answer in Requests" } });
  else end(r.status === "cancelled" ? {} : { problem: { text: `${r.error?.message ?? "Couldn’t add the task."} Your guide is still here.` } });
}
const MOVED_BOARD = "You changed workspace or project, so the task was not added. Look at who sees the board here, then add it.";
/** "Open the task". Its id means nothing on the board of another workspace. */
export function openTask(task: { id: string; at: string }, d: GuideDeps = run?.d ?? live): void {
  if (d.place() !== task.at) { d.say("That task is on the board of another workspace or project. Go back there to open it."); return; }
  d.open({ app: BOARD, view: "main", params: { task: task.id } });
}

/** "Save as a page": one file with the pictures in it. */
export async function saveAsPage(d: GuideDeps = run?.d ?? live): Promise<void> {
  const s = begin("page");
  if (!s) return;
  const pictures: (GuidePicture | null)[] = [];
  for (const x of s.doc.steps) {
    const shot = shotOf(s.g, x);
    const p = shot ? await quiet(d.picture(shot, x.doc, PAGE_PICTURE)) : null;
    if (!s.mine()) return;
    if (shot && !p) { end({ problem: { text: `The picture of step ${pictures.length + 1} could not be made. Leave it out, or try again.` } }); return; }
    pictures.push(p);
  }
  const name = `${fileName(s.doc)}.html`, ok = d.file(name, pageHtml(s.doc, pictures, s.g.from, new Date(d.now())));
  end(ok ? { sent: s.doc, done: { text: `“${name}” is with your downloads. It opens in any browser, to print or to send.` } } : { problem: { text: "Couldn’t save the page. Try again, or save the guide to Notes." } });
}
/** "Copy the steps as text". */
export async function copySteps(d: GuideDeps = run?.d ?? live): Promise<void> {
  const s = begin("copy");
  if (!s) return;
  const ok = await d.copy(stepsText(s.doc)).catch(() => false);
  if (s.mine()) end(ok ? { done: { text: "Steps copied" } } : { problem: { text: "Couldn’t copy the steps. Try again." } });
}
