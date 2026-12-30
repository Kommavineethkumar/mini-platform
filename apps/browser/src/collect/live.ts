// Save what's on this page (`labsCollect`): the live half. What the page holds is scan.ts and found.ts, the hand in the page hand.ts,
// names names.ts, coming back since.ts, the note note.ts, the layer CollectLayer.tsx.
//
// The page is read when the person asks. It is never left, and no other page is opened. A file is asked for by the page itself, comes over in
// parts, and is handed to Files, the only one that writes to the workspace (`files.page.keep.v1`: new files only, one undo for all of a
// save). From a private tab nothing is remembered, no note says where the files are from, and the folder is not named after the page.
import { signal } from "@preact/signals";
import { sourceUrl } from "@mini/sdk";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { invokeWaiting, keepProblem } from "../markup/files";
import { mini } from "../mini";
import { blockFor, downloadVerdict } from "../orgPolicy";
import { evalIn, onPageClosed } from "../pages";
import { activeTab, tabs } from "../state";
import { openTab } from "../tabActions";
import { everything, findAll, firstTicks, type Found, type Item } from "./found";
import { dropScript, firstOf, getScript, handScript, lookScript, offScript, readPiece, readScript, readTaken, smallScript, startSays, takeScript, type Head, type Piece } from "./hand";
import { apart, cleanName, extOfType, fileNameOf, folderName, fromAddress, isPageType, isPicture, isProgram, losesOrder, numberedName, typeWords } from "./names";
import { besideName, isOurs, NOTE_NAME, noteText, noteWith, type NotePage, type NoteRow } from "./note";
import { readScan, scanScript } from "./scan";
import { newsOf, pageKey, PAGES_KEPT, PAGES_PREFIX, readRemembered, remember, ticksBack, type Facts, type News, type Remembered } from "./since";

/** Why a file cannot be had from here, found out before saving. */
export type Bad = "gone" | "signin" | "page" | "away" | "big";
export interface Known extends Facts { ext?: string; bad?: Bad }
export type RowState = { state: "wait" | "done" } | { state: "now"; share: number } | { state: "bad"; why: string; open?: true };
export interface Saved { folder: string; count: number; bytes: number; missed: number; stopped: boolean }
export interface Collect {
  id: string; tabId: string; private: boolean;
  phase: "reading" | "pick" | "saving" | "done" | "problem";
  problem?: "loading" | "failed" | "changed" | "gone" | "none";
  page: { url: string; title: string; host: string };
  found: Found; small: number; streams: number; cut: boolean;
  known: Record<string, Known>;
  /** The small picture of each; null once there is none to be had. */
  thumbs: Record<string, { src: string; w: number; h: number } | null>;
  was: Remembered | null; news: Record<string, News> | null;
  ticks: ReadonlySet<string>;
  /** The person has ticked something: what is found out later changes no tick. */
  touched: boolean;
  folder: string;
  /** The names at the top of the workspace; null when Files did not say. */
  there: readonly string[] | null;
  /** Numbers in front of the names; undefined while the person leaves it to Mini. */
  numbered?: boolean;
  rows: Record<string, RowState>;
  stopping?: boolean; busy?: "undo";
  saved?: Saved;
  /** Saving could not begin or had to end, in words. */
  trouble?: string;
  /** What Undo did, over the list it goes back to. */
  told?: string;
}
/** One at a time. */
export const collect = signal<Collect | null>(null);
const EMPTY: Found = { documents: [], pictures: [], media: [] };
/** One save holds at most this many files, and this much. */
export const MOST_FILES = 500, MOST_BYTES = 2 * 1024 * 1024 * 1024;
const PART_WAIT = 45_000;
/** Files takes 8 MB in one call; this much base64 is well under it. */
const HAND_OVER = 7_000_000;

export interface CollectDeps {
  run(tabId: string, script: string): Promise<unknown>;
  invoke(action: string, input: unknown): Promise<unknown>;
  kv: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void>; list(prefix: string): Promise<string[]> };
  now(): number;
  say(text: string): void;
  pause(ms: number): Promise<void>;
}
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const live: CollectDeps = {
  run: (tabId, script) => Promise.race([evalIn<unknown>(tabId, script).catch(() => null), pause(15_000).then(() => null)]),
  invoke: invokeWaiting,
  kv: { get: (key) => mini.kv.get(key), set: (key, value) => mini.kv.set(key, value), delete: (key) => mini.kv.delete(key), list: (prefix) => mini.kv.list(prefix) },
  now: () => Date.now(),
  say: (text) => { quietToast(text); },
  pause,
};
interface Run {
  d: CollectDeps; source: PageActionSource | undefined;
  /** What Undo has to take back besides the files: the note as it was, and what was remembered. */
  batch?: string; note?: { path: string; before: string; now: string; made: boolean }; noteRows: NoteRow[]; memory?: Remembered | null; savedKeys: Set<string>; numbers: number;
}
let run: Run | null = null;
const mine = (id: string) => collect.peek()?.id === id;
const change = (id: string, by: Partial<Collect> | ((c: Collect) => Partial<Collect>)) => { const c = collect.peek(); if (c?.id === id) collect.value = { ...c, ...(typeof by === "function" ? by(c) : by) }; };
const fresh = (r: Run | null): boolean => !!r?.source && isCurrentPageActionSource(r.source);

export const AGENTS = "This tab is the agent’s, so Mini saves nothing from it. Open the page in a tab of your own.";
export const BUSY = "Mini is still saving files from another page. Let it finish first.";

/** Open the list for this tab. True when something is shown for it. */
export function openCollect(tabId: string, d: CollectDeps = live): boolean {
  const now = collect.peek(), t = tabs.peek().tabs.find((x) => x.id === tabId);
  if (!t) return false;
  if (now?.phase === "saving" && now.tabId !== tabId) { d.say(BUSY); return true; }
  if (now?.phase === "saving") return true;
  if (t.agent) { d.say(AGENTS); return false; }
  const verdict = downloadVerdict();
  if (verdict.rule === "block") { d.say(verdict.heldNote ?? "Downloads are switched off here."); return false; }
  if (now) closeCollect();
  let host = ""; try { host = new URL(t.url).host; } catch { /* refused below */ }
  if (!host) return false;
  const id = `c${d.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  run = { d, source: undefined, noteRows: [], savedKeys: new Set(), numbers: 0 };
  collect.value = { id, tabId, private: !!t.private, phase: "reading", page: { url: t.url, title: t.title, host }, found: EMPTY, small: 0, streams: 0, cut: false, known: {}, thumbs: {}, was: null, news: null, ticks: new Set(), touched: false, folder: "", there: null, rows: {} };
  void read(id);
  return true;
}
export function closeCollect(): void {
  const c = collect.peek(), r = run;
  if (!c || c.phase === "saving") return;
  if (r && fresh(r)) void r.d.run(c.tabId, offScript(c.id));
  run = null; collect.value = null;
}
export const readAgain = (): void => { const c = collect.peek(), r = run; if (!c || !r || c.phase === "saving") return; change(c.id, { phase: "reading", problem: undefined, rows: {}, saved: undefined, trouble: undefined, touched: false }); void read(c.id); };

const sameAddress = (a: string, b: string) => { try { return new URL(a).href.replace(/#.*$/, "") === new URL(b).href.replace(/#.*$/, ""); } catch { return false; } };

async function read(id: string): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r) return;
  const fail = (problem: NonNullable<Collect["problem"]>) => change(id, { phase: "problem", problem });
  r.source = capturePageActionSource(c.tabId);
  if (!r.source) { fail("gone"); return; }
  if (r.source.loading) { fail("loading"); return; }
  const scan = readScan(await r.d.run(c.tabId, scanScript()));
  if (!mine(id)) return;
  if (!fresh(r)) { fail(capturePageActionSource(c.tabId) ? "changed" : "gone"); return; }
  if (!scan) { fail("failed"); return; }
  if (!sameAddress(scan.url, r.source.url)) { fail("changed"); return; }
  const found = findAll(scan), all = everything(found).filter((x) => !blockFor(x.urls[0] ?? ""));
  const keep = new Set(all.map((x) => x.key));
  for (const k of ["documents", "pictures", "media"] as const) found[k] = found[k].filter((x) => keep.has(x.key));
  const page = { url: r.source.url, title: scan.title || c.page.title, host: c.page.host };
  if (!all.length) { change(id, { page, found, small: scan.small, streams: scan.streams, phase: "problem", problem: "none" }); return; }
  const [was, list] = await Promise.all([
    c.private ? null : r.d.kv.get(pageKey(page.url)).then(readRemembered, () => null),
    r.d.invoke("files.list.v1", { path: "" }).then((v) => (v as { entries?: { name?: unknown }[] })?.entries?.flatMap((e) => (typeof e?.name === "string" ? [e.name] : [])) ?? null, () => null),
  ]);
  if (!mine(id)) return;
  r.memory = was; r.numbers = was?.n ?? 0;
  const wanted = c.private ? "Saved files" : folderName({ title: page.title, head: scan.head, host: page.host });
  // The folder of last time while it is there, else one of its own.
  const folder = was && list && isThere(list, was.folder) ? was.folder : apart([wanted], list ?? [])[0] ?? wanted;
  const news = was ? newsOf(found, was, {}) : null;
  change(id, { page, found, small: scan.small, streams: scan.streams, cut: scan.cut, was, news, folder, there: list, phase: "pick", ticks: news ? ticksBack(found, news) : firstTicks(found) });
  void look(id);
}
export const isThere = (names: readonly string[], name: string): boolean => names.some((n) => n.normalize("NFC").toLowerCase() === name.trim().normalize("NFC").toLowerCase());

/** Files the site is asked about before anything is saved: enough for a page, and no more than a person would notice. */
const ASKED = 80;
/** Fill in sizes and small pictures while the list shows. */
async function look(id: string): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r) return;
  const all = everything(c.found);
  if (await r.d.run(c.tabId, handScript(id)) !== true || !mine(id)) return;
  await r.d.run(c.tabId, lookScript(id, all.flatMap((x, i) => (x.kind !== "pictures" ? [[i, x.urls[0] ?? ""] as const] : [])).slice(0, ASKED)));
  await r.d.run(c.tabId, smallScript(id, all.flatMap((x, i) => (x.kind === "pictures" ? [[i, x.thumb ?? x.urls[0] ?? ""] as const] : []))));
  for (let idle = 0; idle < 200;) {
    if (!mine(id) || !fresh(r)) return;
    const got = readTaken(await r.d.run(c.tabId, takeScript(id)));
    if (!got || !mine(id)) return;
    if (got.facts.length || got.thumbs.length) { idle = 0; learn(id, all, got); } else idle++;
    if (!got.left) return;
    await r.d.pause(got.thumbs.length ? 30 : 100);
  }
}
/** What a site's answer about a file means for the list. */
export function knownFrom(x: Item, head: Head | null): Known {
  if (!head) return x.host ? { bad: "away" } : {};
  if (head.status === 404 || head.status === 410) return { bad: "gone" };
  if (head.status === 401 || head.status === 403) return { bad: "signin" };
  // Some sites answer this question for no file at all: nothing is known then.
  if (!head.ok) return {};
  if (isPageType(head.type)) return { bad: "page" };
  const typed = extOfType(head.type), named = fromAddress(`https://x.example/${encodeURIComponent(head.name)}`).ext;
  const ext = x.ext || named || typed;
  return { ...(head.size ? { size: head.size } : {}), ...(head.at ? { at: head.at } : {}), ...(ext && ext !== x.ext ? { ext } : {}) };
}
function learn(id: string, all: readonly Item[], got: NonNullable<ReturnType<typeof readTaken>>): void {
  change(id, (c) => {
    const known = { ...c.known }, thumbs = { ...c.thumbs };
    for (const [i, head] of got.facts) { const x = all[i]; if (x) known[x.key] = knownFrom(x, head); }
    for (const [i, t] of got.thumbs) { const x = all[i]; if (x) { thumbs[x.key] = t; if (!t && x.host) known[x.key] = { bad: "away" }; } }
    if (c.phase !== "pick") return { known, thumbs };
    const news = c.was ? newsOf(c.found, c.was, known) : null;
    let ticks = c.ticks;
    if (!c.touched) ticks = news ? ticksBack(c.found, news) : firstTicks(c.found);
    return { known, thumbs, news, ticks: new Set([...ticks].filter((key) => { const x = all.find((y) => y.key === key); return !!x && !known[key]?.bad && (c.touched || !isProgram(extOf(x, known[key]))); })) };
  });
}
export const extOf = (x: Item, k: Known | undefined): string => k?.ext ?? x.ext;

// ---------------------------------------------------------------- picking

export function tick(keys: readonly string[], on: boolean): void {
  const c = collect.peek();
  if (c?.phase !== "pick") return;
  const ticks = new Set(c.ticks);
  for (const k of keys) if (on) ticks.add(k); else ticks.delete(k);
  change(c.id, { ticks, touched: true, trouble: undefined, told: undefined });
}
export const nameFolder = (folder: string): void => { const c = collect.peek(); if (c?.phase === "pick") change(c.id, { folder, trouble: undefined }); };
export const number = (numbered: boolean): void => { const c = collect.peek(); if (c?.phase === "pick") change(c.id, { numbered }); };
export const picked = (c: Collect): Item[] => everything(c.found).filter((x) => c.ticks.has(x.key));
const plainName = (x: Item, c: Pick<Collect, "known">): string => fileNameOf(x.words, extOf(x, c.known[x.key]));
/** Numbers in front of the names keep the page's order. Mini puts them where that order is lost otherwise and means something: an album, a numbered list. */
export function wantsNumbers(c: Collect, items: readonly Item[] = picked(c)): boolean {
  if (c.numbered !== undefined) return c.numbered;
  if (c.was) return c.was.n > 0;
  return keepsPlace(c, items);
}
function keepsPlace(c: Pick<Collect, "known">, items: readonly Item[]): boolean {
  const told = items.filter((x) => x.kind === "pictures" || x.ordered);
  return told.length >= 3 && told.length * 2 > items.length && losesOrder(told.map((x) => plainName(x, c)));
}
/** Whether the choice is worth showing: the names would stand in another order without numbers. */
export const orderMatters = (c: Collect, items: readonly Item[] = picked(c)): boolean => items.length >= 3 && !(c.was && !c.was.n) && losesOrder(items.map((x) => plainName(x, c)));
/** The names the picked files get, in the page's order. `from`: how far the numbers went last time. */
export function namesFor(c: Collect, items: readonly Item[], from: number, now: Date): string[] {
  const numbers = wantsNumbers(c, items), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return apart(items.map((x, i) => {
    // The one of last time stays beside it, so the newer one says which day it is from.
    const words = c.news?.[x.key] === "changed" ? `${cleanName(x.words, 78)} ${day}` : x.words, name = fileNameOf(words, extOf(x, c.known[x.key]));
    return numbers ? numberedName(name, from + i + 1, from + items.length) : name;
  }));
}

// ---------------------------------------------------------------- saving

const words = {
  away: "It is kept on another site, which lets it be opened but not handed over. Open it to save it from there.",
  gone: "It is not on the site any more.",
  signin: "The site asks for a sign-in first. Sign in there, then try again.",
  page: "The site shows a page in its place, most often its sign-in. Open it to see.",
  big: "It is larger than 200 MB. Open it to save it with your downloads.",
  slow: "The site stopped sending it.",
  left: "The page was left before this one.",
  site: "The site did not send it.",
  program: "It is a program, although its name says otherwise. It was not saved.",
  empty: "It is empty.",
} as const;
export const badWords = (b: Bad): string => words[b];
class Miss extends Error { constructor(readonly why: string, readonly open = false) { super(why); } }
class Halt extends Error { constructor(readonly why = "") { super(why); } }
interface Kept { id: string; folder: string; part?: string; name?: string; path?: string; bytes?: number }
const readKept = (v: unknown): Kept | null => {
  const k = v as Partial<Kept> | null;
  return typeof k === "object" && k !== null && typeof k.id === "string" && typeof k.folder === "string" ? k as Kept : null;
};

/** "Save 14 files". */
export async function save(): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r || c.phase !== "pick") return;
  const items = picked(c).slice(0, MOST_FILES), folder = cleanName(c.folder, 80);
  if (!items.length) return;
  if (!folder) { change(c.id, { trouble: "Give the folder a name." }); return; }
  if (!fresh(r)) { change(c.id, { phase: "problem", problem: "changed" }); return; }
  await work(c.id, items, namesFor(c, items, r.numbers, new Date(r.d.now())), folder);
}
/** "Try again": the ones that did not arrive, into the same folder. One Undo still takes all of it back. */
export async function tryAgain(): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r || c.phase !== "done" || !c.saved) return;
  const items = everything(c.found).filter((x) => c.rows[x.key]?.state === "bad");
  if (!fresh(r)) { change(c.id, { trouble: "The page has changed since. Close this and open it again to save the rest." }); return; }
  if (items.length) await work(c.id, items, namesFor(c, items, r.numbers, new Date(r.d.now())), c.saved.folder);
}
export const stopSaving = (): void => { const c = collect.peek(); if (c?.phase === "saving") change(c.id, { stopping: true }); };

async function work(id: string, items: readonly Item[], names: readonly string[], folder: string): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r) return;
  const row = (key: string, s: RowState) => change(id, (now) => ({ rows: { ...now.rows, [key]: s } }));
  change(id, (now) => ({ phase: "saving", stopping: false, trouble: undefined, told: undefined, folder, rows: { ...now.rows, ...Object.fromEntries(items.map((x) => [x.key, { state: "wait" } as RowState])) } }));
  let bytes = 0, count = 0, trouble: string | undefined, real = c.saved?.folder ?? folder;
  const numbers = wantsNumbers(c, items), rows: NoteRow[] = [];
  // Files keeps where each file is from, while its own lab for that is on. From a private tab it is not told.
  const page = c.private ? null : sourceUrl(c.page.url), source = page ? { source: { url: page, title: c.page.title } } : {};
  const into = () => ({ ...source, ...(r.batch ? { id: r.batch } : { folder, fresh: !c.there || !isThere(c.there, folder) }) });
  await r.d.run(c.tabId, handScript(id));
  for (const [i, x] of items.entries()) {
    if (collect.peek()?.stopping) break;
    if (!fresh(r)) { for (const y of items.slice(i)) row(y.key, { state: "bad", why: words.left }); break; }
    if (bytes > MOST_BYTES) { trouble = "That is 2 GB, the most Mini saves from a page in one go. Save the rest in another."; for (const y of items.slice(i)) row(y.key, { state: "bad", why: "It did not fit in this save." }); break; }
    row(x.key, { state: "now", share: 0 });
    try {
      const k = await fetchOne(id, x, names[i] ?? "File", r, into, (share) => row(x.key, { state: "now", share }));
      r.batch = k.id; real = k.folder; count++; bytes += k.bytes ?? 0; r.savedKeys.add(x.key);
      if (numbers) r.numbers++;
      rows.push({ name: k.name ?? names[i] ?? "", said: x.said || x.words, leaf: fromAddress(x.urls[0] ?? "").leaf });
      row(x.key, { state: "done" });
    } catch (e) {
      if (e instanceof Miss) { row(x.key, { state: "bad", why: e.why, ...(e.open ? { open: true } : {}) }); continue; }
      if (e instanceof Halt && !e.why) { break; }
      // Files itself said no: the next one would fare no better.
      trouble = e instanceof Halt ? e.why : filesProblem(e);
      break;
    }
  }
  // Only the beginning of a file came, and it was dropped again: the folder made for it goes too, and the next save begins anew.
  if (r.batch && !r.savedKeys.size) {
    const empty = r.batch;
    r.batch = undefined;
    await r.d.invoke("files.write.many.undo.v1", { id: empty }).catch(() => undefined);
  }
  if (!mine(id)) return;
  const stopped = !!collect.peek()?.stopping, after = collect.peek() as Collect;
  const left = items.filter((x) => { const s = after.rows[x.key]?.state; return s === "wait" || s === "now"; });
  const settled: Record<string, RowState> = { ...after.rows };
  for (const x of left) delete settled[x.key];
  // Nothing arrived, ever: back to the list as it was, with the reason.
  if (!r.savedKeys.size && (trouble || stopped)) { change(id, { phase: "pick", rows: {}, stopping: false, trouble }); return; }
  if (rows.length && !c.private) await leaveNote(c, r, real, rows).catch(() => { trouble ??= "The files are saved. The note about where they are from could not be written."; });
  if (!c.private && r.savedKeys.size) {
    const missed = new Set([...c.ticks].filter((k) => !r.savedKeys.has(k)));
    await keepMemory(r, c.page.url, remember(r.memory ?? null, c.found, { at: r.d.now(), folder: real, n: r.numbers, saved: r.savedKeys, missed, facts: after.known })).catch(() => undefined);
  }
  const missed = Object.values(settled).filter((s) => s.state === "bad").length;
  const before = c.saved;
  change(id, { phase: "done", stopping: false, trouble, rows: settled, saved: { folder: real, count: (before?.count ?? 0) + count, bytes: (before?.bytes ?? 0) + bytes, missed, stopped: stopped && left.length > 0 } });
  if (activeTab.peek()?.id !== c.tabId) r.d.say(savedWords(collect.peek()?.saved as Saved));
}
/** "Saved 13 files in “Coastal Ecology 204”." */
export const savedWords = (s: Saved): string => (s.count ? `Saved ${s.count} ${s.count === 1 ? "file" : "files"} in “${s.folder}”` : "Nothing was saved");
const filesProblem = (e: unknown): string => {
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  // What Files says about a name or a folder is meant for the person.
  if ((code === "conflict" || code === "invalid_input") && message && message.length < 200) return message;
  return `Couldn’t save in Files. ${keepProblem(e)}`;
};

/** One file, from the page to its folder. */
async function fetchOne(id: string, x: Item, name: string, r: Run, into: () => object, tell: (share: number) => void): Promise<Kept> {
  let last: Miss | null = null;
  for (const [n, url] of x.urls.entries()) {
    try { return await fetchFrom(id, x, url, name, r, into, tell); } catch (e) {
      // A larger picture that is not there gives way to the next size.
      if (!(e instanceof Miss) || x.kind !== "pictures" || n === x.urls.length - 1) throw last && e instanceof Miss ? last : e;
      last ??= e;
    }
  }
  throw last ?? new Miss(words.site);
}
let jobNo = 0;
async function fetchFrom(id: string, x: Item, url: string, name: string, r: Run, into: () => object, tell: (share: number) => void): Promise<Kept> {
  const c = collect.peek();
  if (!c) throw new Halt();
  const { d } = r, job = ++jobNo, away = !!x.host, tabId = c.tabId;
  let part: string | undefined, kept: Kept | null = null, asked = false, first = true, final = name, quietSince = d.now(), had = 0, sent = 0, held = "";
  /** Hand what came so far to Files. */
  const hand = async (more: boolean) => {
    kept = readKept(await d.invoke("files.page.keep.v1", { ...into(), ...(kept ? { id: kept.id } : {}), name: final, data: held, ...(part ? { part } : {}), ...(more ? { more: true } : {}) }));
    if (!kept) throw new Halt(keepProblem(null));
    r.batch = kept.id; part = kept.part; held = "";
    return kept;
  };
  const check = (p: Piece) => {
    const h = p.head;
    if (p.state === "bad") throw new Miss(h?.status === 404 || h?.status === 410 ? words.gone : h?.status === 401 || h?.status === 403 ? words.signin : words.site, h?.status !== 404 && h?.status !== 410);
    if (p.state === "big") throw new Miss(words.big, true);
    if (p.state === "no") throw new Miss(away ? words.away : words.site, true);
    if (!h || !p.data || !first) return;
    // What came is held against what was asked for, once, before any of it is written.
    first = false;
    const starts = startSays(firstOf(p.data, 64)), typed = extOfType(h.type), ext = extOf(x, c.known[x.key]);
    if (starts === "page" || (isPageType(h.type) && x.kind !== "media")) throw new Miss(words.page, true);
    if ((starts === "program" || isProgram(typed)) && !isProgram(ext)) throw new Miss(words.program);
    const named = fromAddress(`https://x.example/${encodeURIComponent(h.name)}`).ext;
    const right = isPicture(typed) && x.kind === "pictures" ? typed : ext || named || typed;
    if (isProgram(right) && !isProgram(ext)) throw new Miss(words.program);
    // A picture sent as another kind than its address says ("jpg" that is a WebP) is named for what it is; "jpeg" stays "jpeg".
    if (right && right !== ext && !(typeWords(right) === "Picture" && /^(jpe?g|jfif)$/.test(right) && /^(jpe?g|jfif)$/.test(ext))) final = `${ext && final.toLowerCase().endsWith(`.${ext}`) ? final.slice(0, -ext.length - 1) : final}.${right}`;
  };
  try {
    for (;;) {
      if (collect.peek()?.stopping || !mine(id)) throw new Halt();
      if (!fresh(r)) throw new Miss(words.left);
      if (!asked) { await d.run(tabId, getScript(id, job, url)); asked = true; }
      const p = readPiece(await d.run(tabId, readScript(id, job)));
      if (!p) { if (!fresh(r)) throw new Miss(words.left); throw new Miss(words.site, true); }
      check(p);
      if (p.got !== had || p.data) { had = p.got; quietSince = d.now(); } else if (d.now() - quietSince > PART_WAIT) throw new Miss(words.slow, true);
      if (p.data) { held += p.data; sent += (p.data.length / 4) * 3; tell(p.head?.size ? Math.min(.99, sent / p.head.size) : .5); }
      if (p.state === "end" && !p.left) {
        if (!sent) throw new Miss(words.empty);
        const done = await hand(false);
        void d.run(tabId, dropScript(id, job));
        return done;
      }
      if (held.length >= HAND_OVER) await hand(true);
      if (!p.data) await d.pause(p.state === "wait" ? 60 : 30);
    }
  } catch (e) {
    void d.run(tabId, dropScript(id, job));
    if (part && r.batch) await d.invoke("files.page.keep.v1", { id: r.batch, part, drop: true }).catch(() => undefined);
    throw e;
  }
}

// ---------------------------------------------------------------- the note, the memory, the way back

const base64 = (s: string): string => { const b = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < b.length; i += 32768) bin += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(bin); };
async function readText(r: Run, path: string): Promise<{ text: string; revision: string } | null> {
  const v = (await r.d.invoke("files.read.v1", { path, maxBytes: 1_000_000, trackRecent: false })) as { preview?: { kind?: string; content?: unknown }; revision?: unknown };
  return v?.preview?.kind === "markdown" && typeof v.preview.content === "string" && typeof v.revision === "string" ? { text: v.preview.content, revision: v.revision } : null;
}
async function rewrite(r: Run, path: string, expected: string, text: string): Promise<void> {
  const now = await readText(r, path);
  if (!now || now.text !== expected) throw new Error("changed");
  await r.d.invoke("files.write.v1", { path, content: text, expectedRevision: now.revision });
}
async function leaveNote(c: Collect, r: Run, folder: string, rows: readonly NoteRow[]): Promise<void> {
  const page: NotePage = { title: c.page.title, url: sourceUrl(c.page.url), at: new Date(r.d.now()) };
  r.noteRows.push(...rows);
  if (r.note) {
    // More of the same save ("Try again"): the same note, with all of them.
    const next = r.note.made ? noteText(folder, page, r.noteRows) : noteWith(r.note.before, page, r.noteRows);
    await rewrite(r, r.note.path, r.note.now, next);
    r.note.now = next;
    return;
  }
  const there = await readText(r, `${folder}/${NOTE_NAME}`).catch(() => null);
  if (there && isOurs(there.text, page)) {
    const next = noteWith(there.text, page, r.noteRows), path = `${folder}/${NOTE_NAME}`;
    await rewrite(r, path, there.text, next);
    r.note = { path, before: there.text, now: next, made: false };
    return;
  }
  const text = noteText(folder, page, r.noteRows), k = readKept(await r.d.invoke("files.page.keep.v1", { id: r.batch, name: there ? cleanName(besideName(page), 80) : NOTE_NAME, data: base64(text) }));
  if (k?.path) r.note = { path: k.path, before: text, now: text, made: true };
}
async function keepMemory(r: Run, url: string, next: Remembered): Promise<void> {
  await r.d.kv.set(pageKey(url), next);
  const keys = await r.d.kv.list(PAGES_PREFIX);
  if (keys.length <= PAGES_KEPT) return;
  const aged = (await Promise.all(keys.map(async (key) => ({ key, at: readRemembered(await r.d.kv.get(key))?.at ?? 0 })))).sort((a, b) => b.at - a.at);
  for (const { key } of aged.slice(PAGES_KEPT)) await r.d.kv.delete(key);
}

/** One Undo: every file of this save to Trash, the note as it was, and the page as if nothing had been saved from it. */
export async function undoSave(): Promise<void> {
  const c = collect.peek(), r = run;
  if (!c || !r || c.phase !== "done" || !r.batch || c.busy || !c.saved) return;
  change(c.id, { busy: "undo", trouble: undefined });
  try {
    if (r.note && r.note.now !== r.note.before) await rewrite(r, r.note.path, r.note.now, r.note.before).catch(() => undefined);
    const v = (await r.d.invoke("files.write.many.undo.v1", { id: r.batch })) as { putAway?: unknown; leftCount?: unknown } | null;
    const n = r.savedKeys.size, stayed = typeof v?.leftCount === "number" ? v.leftCount : 0;
    if (!c.private) await (r.memory ? r.d.kv.set(pageKey(c.page.url), r.memory) : r.d.kv.delete(pageKey(c.page.url))).catch(() => undefined);
    const undone = stayed ? `Moved to Trash. ${stayed === 1 ? "1 file" : `${stayed} files`} changed since and stayed.` : `Moved ${n === 1 ? "1 file" : `${n} files`} to Trash`;
    r.batch = undefined; r.note = undefined; r.noteRows = []; r.savedKeys = new Set(); r.numbers = r.memory?.n ?? 0;
    if (mine(c.id)) change(c.id, { busy: undefined, phase: "pick", rows: {}, saved: undefined, told: undone });
  } catch (e) {
    const message = (e as { message?: string } | null)?.message;
    if (mine(c.id)) change(c.id, { busy: undefined, trouble: message && message.length < 200 ? message : "Couldn’t undo it. The files are still in their folder." });
  }
}
/** Back to the list as it was picked, when nothing arrived. */
export const backToList = (): void => { const c = collect.peek(); if (c?.phase === "done") change(c.id, { phase: "pick", saved: undefined, rows: {}, trouble: undefined }); };
export const showInFiles = (folder: string): void => { mini.ui.openView({ app: "dev.mini.files", view: "main", params: { folder } }); };
/** Open one that cannot be saved from here in a tab of its own, beside this one. */
export const openItem = (x: Item): void => { const c = collect.peek(), url = x.urls[0]; if (c && url) void openTab(url, { after: c.tabId, private: c.private }); };

onPageClosed((tabId) => { const c = collect.peek(); if (c?.tabId === tabId && c.phase !== "saving" && !tabs.peek().tabs.some((t) => t.id === tabId)) { run = null; collect.value = null; } });
/** The page moved on while the list showed: nothing in it holds any more. Once all is saved, the new page is what the person wants to see. */
export function noteMoved(): void {
  const c = collect.peek();
  if (!c || !run || fresh(run)) return;
  if (c.phase === "done") closeCollect();
  else if (c.phase === "pick") change(c.id, { phase: "problem", problem: capturePageActionSource(c.tabId) ? "changed" : "gone" });
}
